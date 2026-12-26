/** 部分組立の取り込み直しの前の確認が、中の部品への固定・中の輪に掛けたベルト・中の部品との作図面の結び付けを数える(組立の版 36)。 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expressionValueFromNumber } from '@pointercad/expression';
import {
  appendSolid, createAssemblyDocument, createAssemblyDocumentBundle, createEmptyPartDocument, createPrimitiveFeature,
  emptyEmbeddedPartAttachments,
  type AssemblyComponent, type AssemblyDocument, type ComponentSource, type ContextReferenceLink, type PartDocument, type PartLibrary,
} from '@pointercad/model';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { planSubAssemblyRefresh, type SubAssemblyRefreshPlan } from './refreshSubAssembly.js';
import { SubAssemblyRefreshDialog } from './SubAssemblyRefreshDialog.js';

const ZERO = expressionValueFromNumber(0);
const HERE: AssemblyComponent['placement'] = { position: [ZERO, ZERO, ZERO], rotation: [0, 0, 0, 1] };
const part = (partRef: string): ComponentSource => ({ kind: 'part', partRef });
const unit = (assemblyRef: string): ComponentSource => ({ kind: 'subAssembly', assemblyRef });
function component(id: string, source: ComponentSource, attachedPath?: readonly [string, string, ...string[]]): AssemblyComponent {
  return { id, name: `名 ${id}`, source, placement: HERE, fixed: false, visible: true, suppressed: false,
    ...(attachedPath === undefined ? {} : { attachedTo: { path: attachedPath, placement: HERE } }) };
}
const assembly = (name: string, components: readonly AssemblyComponent[]): AssemblyDocument =>
  ({ ...createAssemblyDocument(name), components });

/** 箱 1 つと、3 つの点で決まる作図面「合わせ面」を持つ部品。 */
function partDocument(id: string): PartDocument {
  const empty = createEmptyPartDocument();
  const points = ['p1', 'p2', 'p3'].map((point): PartDocument['references'][number] => ({ id: point, name: point, visible: true,
    kind: 'referencePoint', definition: { kind: 'coordinate', at: { mode: 'absolute', x: ZERO, y: ZERO, z: ZERO } } }));
  return { ...appendSolid(empty, { ...createPrimitiveFeature(empty, 'box'), id: 'box-1' }), id, references: [...points,
    { id: 'plane-1', name: '合わせ面', visible: true, kind: 'referencePlane', plane: { kind: 'threePoints',
      p1: { kind: 'point', pointId: 'p1' }, p2: { kind: 'point', pointId: 'p2' }, p3: { kind: 'point', pointId: 'p3' } } }] };
}

/** 部品の参照 → 元の部品の文書の id。 */
function library(parts: Readonly<Record<string, string>>, assemblies: Readonly<Record<string, AssemblyDocument>> = {}): PartLibrary {
  const refs = Object.entries(parts);
  return {
    parts: new Map(refs.map(([ref, id]) => [ref, partDocument(id)])),
    attachments: new Map(refs.map(([ref]) => [ref, emptyEmbeddedPartAttachments()])),
    partFiles: refs.map(([ref, id]) => ({ ref, fileName: `${id}.pcad`, path: '', contentHash: `h-${id}`, attachmentsDigest: 'none',
      importedAt: '2026-01-01T00:00:00.000Z' })),
    assemblies: new Map(Object.entries(assemblies)),
  };
}

/** 根の部品 base と、部分組立 A(定義 assembly-1 = arm・cap)。 */
const UNIT = assembly('unit', [component('arm', part('part-2')), component('cap', part('part-3'))]);
const LIBRARY = library({ 'part-1': 'base-id', 'part-2': 'arm-id', 'part-3': 'cap-id' }, { 'assembly-1': UNIT });
const ROWS = [component('base', part('part-1')), component('A', unit('assembly-1'))];

/** 選んだファイル。cap を消した物・cap の id に別の部品 lid が入った物・部品は同じ物。 */
const file = (parts: Readonly<Record<string, string>>) => createAssemblyDocumentBundle(
  assembly('unit', Object.keys(parts).map((id, index) => component(id, part(`part-${String(index + 1)}`)))),
  library(Object.fromEntries(Object.values(parts).map((id, index) => [`part-${String(index + 1)}`, id] as const))));
const WITHOUT_CAP = file({ arm: 'arm-id' });
const WITH_LID = file({ arm: 'arm-id', cap: 'lid-id' });
const SAME = file({ arm: 'arm-id', cap: 'cap-id' });

function planned(document: AssemblyDocument, chosen: ReturnType<typeof file>, own = LIBRARY): SubAssemblyRefreshPlan {
  const result = planSubAssemblyRefresh(document, own, 'A', chosen);
  if (result?.ok !== true) throw new Error('the refresh was not planned');
  return result.plan;
}

const FACE: ContextReferenceLink['source'] = { bodyFeatureId: 'box-1', index: 0,
  fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1, position: [0, 0, 0], axis: [0, 0, 1], radius: null },
  origin: { version: 1, shapeKind: 'face', identity: { kind: 'box-face', featureId: 'box-1', role: 'top' } } };
/** 中の arm の作図面を根の base の面へ結び付けた物と、根の base の作図面を中の cap の面へ結び付けた物。 */
const TO_ARM: ContextReferenceLink = { id: 'link-1', targetComponentId: 'A', targetPath: ['arm'], targetReferenceId: 'plane-1',
  sourceComponentId: 'base', source: FACE, plane: { targetPartRef: 'part-2', targetPartId: 'arm-id', sourcePartRef: 'part-1',
    sourcePartId: 'base-id', pointIds: ['p1', 'p2', 'p3'] } };
const FROM_CAP: ContextReferenceLink = { id: 'link-2', targetComponentId: 'base', targetReferenceId: 'plane-1',
  sourceComponentId: 'A', sourcePath: ['cap'], source: FACE, plane: { targetPartRef: 'part-1', targetPartId: 'base-id',
    sourcePartRef: 'part-3', sourcePartId: 'cap-id', pointIds: ['p1', 'p2', 'p3'] } };

beforeEach(resetTestStore);
afterEach(() => { vi.restoreAllMocks(); resetTestStore(); });

describe('取り込み直しの前に数える、中の部品を指す物', () => {
  it('中の部品への固定は、相手が消えると外れる物、同じ id に別の部品が入ると相手が替わる物になる', () => {
    const document = assembly('parent', [...ROWS, component('pin', part('part-1'), ['A', 'cap']), component('clip', part('part-1'), ['A', 'arm'])]);
    const gone = planned(document, WITHOUT_CAP), changed = planned(document, WITH_LID);
    expect(gone.relinks).toEqual([{ kind: 'attachment', name: '名 pin', outcome: 'detached', reason: 'gone' }]);
    expect(changed.relinks).toEqual([{ kind: 'attachment', name: '名 pin', outcome: 'changed', reason: 'changed' }]);
    expect([gone.losses, changed.losses]).toEqual([[], []]);
    expect(planned(document, SAME).relinks).toEqual([]);
  });

  it('中の輪に掛けたベルトは、相手が無くなる物に作った部品の名で並ぶ。根の輪だけのベルトは数えない', () => {
    const belt = (id: string, componentIds: readonly string[], cap: boolean): NonNullable<AssemblyDocument['drives']>[number] => ({
      id, kind: 'vBelt', designation: { profile: 'v-a' }, selection: 900, componentIds,
      members: [{ componentId: 'base' }, cap ? { componentId: 'A', path: ['cap'] } : { componentId: 'base-2' }] });
    const document: AssemblyDocument = { ...assembly('parent', [...ROWS, component('base-2', part('part-1')),
      component('belt-1', part('part-1')), component('belt-2', part('part-1'))]),
    drives: [belt('drive-1', ['belt-1'], true), belt('drive-2', ['belt-2'], false)] };
    expect(planned(document, WITHOUT_CAP).losses).toEqual([{ kind: 'drive', name: '名 belt-1', reason: 'gone' }]);
    expect(planned(document, WITH_LID).losses).toEqual([{ kind: 'drive', name: '名 belt-1', reason: 'changed' }]);
    expect(planned(document, SAME).losses).toEqual([]);
  });

  it('作図面の結び付けは、先が中の部品なら外れ、元が中の部品なら残って元の面に付かなくなる', () => {
    const document: AssemblyDocument = { ...assembly('parent', ROWS), contextReferences: [TO_ARM, FROM_CAP] };
    expect(planned(document, SAME).relinks).toEqual([
      { kind: 'contextLink', name: '名 A / 名 arm / 合わせ面', outcome: 'detached', reason: 'reimported' },
      { kind: 'contextLink', name: '名 base / 合わせ面', outcome: 'changed', reason: 'reimported' }]);
    expect(planned({ ...document, contextReferences: [FROM_CAP] }, WITHOUT_CAP).relinks)
      .toEqual([{ kind: 'contextLink', name: '名 base / 合わせ面', outcome: 'detached', reason: 'gone' }]);
    expect(planned({ ...document, contextReferences: [FROM_CAP] }, WITH_LID).relinks)
      .toEqual([{ kind: 'contextLink', name: '名 base / 合わせ面', outcome: 'changed', reason: 'changed' }]);
  });

  it('ほかの部分組立が持つ固定も数え、外れる物は一式の中で外す', () => {
    const outer = assembly('outer', [component('U', unit('assembly-1')), component('pin', part('part-1'), ['U', 'cap'])]);
    const own: PartLibrary = { ...LIBRARY, assemblies: new Map([['assembly-1', UNIT], ['assembly-2', outer]]) };
    const plan = planned(assembly('parent', [...ROWS, component('O', unit('assembly-2'))]), WITHOUT_CAP, own);
    expect(plan.relinks).toEqual([{ kind: 'attachment', name: '名 pin', outcome: 'detached', reason: 'gone' }]);
    expect(plan.library.assemblies?.get('assembly-2')?.components[1].attachedTo).toBeUndefined();
    expect(own.assemblies?.get('assembly-2')).toBe(outer);
  });
});

describe('取り込み直しの確認の窓', () => {
  function shown(document: AssemblyDocument, chosen: ReturnType<typeof file>): string {
    vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
    useAppStore.getState().openAssembly(document, LIBRARY);
    const state = useAppStore.getState();
    if (state.assembly === null) throw new Error('the assembly was not opened');
    useAppStore.setState({ assemblySubRefresh: { stage: 'confirm', documentId: state.activeDocumentId, document: state.assembly,
      library: state.assemblyLibrary, componentId: 'A', componentName: '名 A', fileName: 'unit.pcada',
      plan: planned(document, chosen), droppedPlaneLinks: undefined } });
    return renderToStaticMarkup(<SubAssemblyRefreshDialog />);
  }

  it('外れる固定と相手が替わる固定を、消さずに残す物と別の文で出す', () => {
    const document = assembly('parent', [...ROWS, component('pin', part('part-1'), ['A', 'cap'])]);
    const gone = shown(document, WITHOUT_CAP);
    expect(gone).toContain('<p>次の部品は、固定した相手が無くなるので、固定が外れます。</p>'
      + '<ul><li>固定した部品「名 pin」(相手の部品がファイルに無い)</li></ul>');
    expect(gone).toContain('<p>相手の部品が無くなる合致・ジョイント・寸法・締結・溶接はありません。</p>');
    const changed = shown(document, WITH_LID);
    expect(changed).toContain('<p>次の部品は、同じ場所に入った別の部品に固定されます。入れ替えた後に、位置を確かめるか、固定を外してください。</p>'
      + '<ul><li>固定した部品「名 pin」(相手の場所に別の部品が入っている)</li></ul>');
    expect(changed).not.toContain('固定が外れます');
  });

  it('外れる作図面と、元の面に付かなくなる作図面を別の文で出し、無い時はどちらも出さない', () => {
    const document: AssemblyDocument = { ...assembly('parent', ROWS), contextReferences: [TO_ARM, FROM_CAP] };
    const html = shown(document, SAME);
    expect(html).toContain('結び付け直してください。</p><ul><li>作図面「名 A / 名 arm / 合わせ面」(取り込み直した部品は新しい物として入る)</li></ul>'
      + '<p>次の作図面は、結び付けた元の部品が入れ替わるので、');
    expect(html).toContain('<li>作図面「名 base / 合わせ面」(取り込み直した部品は新しい物として入る)</li>');
    expect(shown(assembly('parent', ROWS), SAME)).not.toContain('作図面');
  });
});
