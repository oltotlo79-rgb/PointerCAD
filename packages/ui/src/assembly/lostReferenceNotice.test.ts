/**
 * 部品の差し替えと削除で外れたアセンブリの中の参照を、名つきで 1 回知らせる(X-24)。画面の口(差し替えの予告の確定・削除)を
 * 通し、元に戻すと参照も戻る事を確かめる。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import {
  addComponent, appendReference, createAssemblyDocument, createComponentFor, createEmptyPartDocument, embedPart, EMPTY_PART_LIBRARY,
  nestedComponentEditScope,
  type AssemblyDocument, type ComponentSource, type ContextReferenceLink, type PartDocument, type PartLibrary,
} from '@pointercad/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { messageText } from '../i18n/failureMessage.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { deleteAssemblyComponents } from './placeComponentActions.js';
import { confirmReplacementPreview } from './replaceActions.js';
import { prepareComponentReplacement } from './replaceCommands.js';

beforeEach(resetTestStore);

const SAVED_AT = '2026-12-22T00:00:00.000Z';
const state = () => useAppStore.getState();
const notice = (): string | null => {
  const { fileMessage } = state();
  return fileMessage === null ? null : messageText(fileMessage);
};
const lostText = (count: number, names: string): string =>
  `部品の変更で、アセンブリの中の参照 ${String(count)} 件が外れました(${names})。元に戻すと参照も戻ります。必要なら参照を作り直してください。`;

const BOLT: ComponentSource = { kind: 'standardPart', catalog: 'hexBolt', size: 'M8', options: {},
  catalogRevision: 'test-catalog', generatorRevision: 'test-generator' };
const part = (partRef: string): ComponentSource => ({ kind: 'part', partRef });

/** 基準点「点1」〜「点4」を持つ部品。 */
function pointPart(id: string): PartDocument {
  return [1, 2, 3, 4].reduce<PartDocument>((document, index) => appendReference(document, { id: `point-${String(index)}`,
    name: `点${String(index)}`, visible: true, kind: 'referencePoint', definition: { kind: 'coordinate', at: { mode: 'absolute',
      x: expressionValueFromNumber(index), y: expressionValueFromNumber(0), z: expressionValueFromNumber(0) } } }),
  { ...createEmptyPartDocument(), id, name: id });
}

/** `target` の基準点を台(component-2)の面の中心に合わせる参照。 */
const link = (serial: number, target = 'component-1'): ContextReferenceLink => ({ id: `${target}-${String(serial)}`,
  targetComponentId: target, targetReferenceId: `point-${String(serial)}`, sourceComponentId: 'component-2',
  source: { bodyFeatureId: 'box-1', index: 0,
    fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1, position: [0, 0, 0], axis: [0, 0, 1], radius: null } } });

/** 点1〜点3 を通る作図面「合わせ面」を持つ部品。 */
function planePart(id: string): PartDocument {
  return appendReference(pointPart(id), { id: 'plane-1', name: '合わせ面', visible: true, kind: 'referencePlane', plane: { kind: 'threePoints',
    p1: { kind: 'point', pointId: 'point-1' }, p2: { kind: 'point', pointId: 'point-2' }, p3: { kind: 'point', pointId: 'point-3' } } });
}

/** 板(component-1、part-1)・台(component-2、part-2)・蓋(component-3、part-3)の組立。 */
async function unit(contextReferences: readonly ContextReferenceLink[]):
  Promise<{ readonly document: AssemblyDocument; readonly library: PartLibrary }> {
  let library = EMPTY_PART_LIBRARY, document = createAssemblyDocument('unit');
  for (const name of ['板', '台', '蓋']) {
    const embedded = await embedPart(library, pointPart(name), `${name}.pcad`, '', { importedAt: SAVED_AT });
    library = embedded.library;
    document = addComponent(document, { ...createComponentFor(document, part(embedded.partRef)), name });
  }
  return { document: { ...document, contextReferences }, library };
}

async function openUnit(contextReferences: readonly ContextReferenceLink[]): Promise<void> {
  const { document, library } = await unit(contextReferences);
  state().openAssembly(document, library);
}

/** 根の部品、または道 `nestedPath` の部品を `source` へ差し替える予告を置いて確定する。 */
function replace(componentId: string, source: ComponentSource, nestedPath?: readonly string[]): void {
  const { assembly, assemblyLibrary: library, activeDocumentId: documentId } = state();
  if (assembly === null) throw new Error('no assembly');
  const owner = nestedPath === undefined ? assembly : nestedComponentEditScope(assembly, library, nestedPath)?.owner;
  const prepared = owner === undefined ? null : prepareComponentReplacement(owner, componentId, source, []);
  if (prepared === null) throw new Error('the replacement was not prepared');
  useAppStore.setState({ assemblyReplacementPreview: { documentId, prepared, library,
    ...(nestedPath === undefined ? {} : { nested: { root: assembly, path: nestedPath, bodies: [] } }) } });
  confirmReplacementPreview();
}

describe('差し替えで外れる参照の知らせ', () => {
  it('先の部品を規格部品へ差し替えると基準点の名で知らせ、元に戻すと参照が戻って知らせは消える', async () => {
    await openUnit([link(1)]);
    replace('component-1', BOLT);
    expect(state().assembly?.contextReferences).toEqual([]);
    expect(notice()).toBe(lostText(1, '板 の 点1'));
    state().undo();
    expect(state().assembly?.contextReferences).toEqual([link(1)]);
    expect(notice()).toBeNull();
  });

  it('4 件からは先頭の 3 件だけ名を並べ、残りは数で知らせる', async () => {
    await openUnit([1, 2, 3, 4].map(serial => link(serial)));
    replace('component-1', BOLT);
    expect(notice()).toBe(lostText(4, '板 の 点1、板 の 点2、板 の 点3 ほか 1 件'));
  });

  it('元の部品を先と同じ部品へ差し替えて循環になる参照を知らせる', async () => {
    await openUnit([link(1)]);
    replace('component-2', part('part-1'));
    expect(state().assembly?.contextReferences).toEqual([]);
    expect(notice()).toBe(lostText(1, '板 の 点1'));
  });

  it('差し替えで先が重なった参照は、外れた後の 1 件だけを知らせる', async () => {
    await openUnit([link(1), link(1, 'component-3')]);
    replace('component-3', part('part-1'));
    expect(state().assembly?.contextReferences).toEqual([link(1)]);
    expect(notice()).toBe(lostText(1, '蓋 の 点1'));
  });

  it('部分組立の中の部品の差し替えでも知らせ、元に戻すと部分組立の中の参照が戻る', async () => {
    const child = await unit([link(1)]);
    const empty = createAssemblyDocument('parent');
    state().openAssembly(addComponent(empty, createComponentFor(empty, { kind: 'subAssembly', assemblyRef: 'sub-1' })),
      { ...child.library, assemblies: new Map([['sub-1', child.document]]) });
    const links = () => [...state().assemblyLibrary.assemblies?.values() ?? []].map(({ contextReferences }) => contextReferences);
    replace('component-1', BOLT, ['component-1', 'component-1']);
    expect(links()).toEqual([[]]);
    expect(notice()).toBe(lostText(1, '板 の 点1'));
    state().undo();
    expect(links()).toEqual([[link(1)]]);
  });

  it('根と途中の組立から中の部品の作図面を指す結び付けも、中の差し替えで外れて 1 回ずつ数え、元に戻すと戻る', async () => {
    const base = await unit([]);
    const { library, partRef } = await embedPart(base.library, planePart('合わせ板'), '合わせ板.pcad', '', { importedAt: SAVED_AT });
    const partId = (ref: string): string => library.parts.get(ref)?.id ?? '';
    const planeLink = (...targetPath: [string, ...string[]]): ContextReferenceLink => ({ ...link(1), id: 'plane-link', targetPath,
      targetReferenceId: 'plane-1', plane: { targetPartRef: partRef, targetPartId: partId(partRef), sourcePartRef: 'part-2',
        sourcePartId: partId('part-2'), sourceInvalidated: true, pointIds: ['point-1', 'point-2', 'point-3'] } });
    /** 部分組立(component-1、組立と同じ名)と台(component-2)を置き、中の部品への結び付けを 1 つ持つ組立。 */
    const around = (name: string, assemblyRef: string, linked: ContextReferenceLink): AssemblyDocument => {
      const empty = createAssemblyDocument(name);
      const placed = addComponent(empty, { ...createComponentFor(empty, { kind: 'subAssembly', assemblyRef }), name });
      return { ...addComponent(placed, createComponentFor(placed, part('part-2'))), contextReferences: [linked] };
    };
    const inner: AssemblyDocument = { ...addComponent(base.document, { ...createComponentFor(base.document, part(partRef)), name: '合わせ板' }),
      contextReferences: [link(1, 'component-4')] };
    const middle = around('内', 'inner', planeLink('component-4'));
    state().openAssembly(around('外', 'middle', planeLink('component-1', 'component-4')),
      { ...library, assemblies: new Map([['inner', inner], ['middle', middle]]) });
    const links = () => [state().assembly, ...state().assemblyLibrary.assemblies?.values() ?? []]
      .map(document => document?.contextReferences?.map(({ id }) => id));
    const before = links();
    expect(before).toEqual([['plane-link'], ['component-4-1'], ['plane-link']]);
    replace('component-4', BOLT, ['component-1', 'component-1', 'component-4']);
    expect(links()).toEqual([[], [], []]);
    expect(notice()).toBe(lostText(3, '外 / 合わせ板 の 合わせ面、内 / 合わせ板 の 合わせ面、合わせ板 の 点1'));
    state().undo();
    expect(links()).toEqual(before);
    expect(notice()).toBeNull();
  });

  it('参照に関わらない部品の差し替えでは知らせない', async () => {
    await openUnit([link(1)]);
    replace('component-3', BOLT);
    expect(state().assembly?.components[2]?.source.kind).toBe('standardPart');
    expect(state().assembly?.contextReferences).toEqual([link(1)]);
    expect(notice()).toBeNull();
  });
});

describe('削除で外れる参照の知らせ', () => {
  it.each(['component-1', 'component-2'])('参照の先か元の %s を消すと知らせ、元に戻すと参照が戻る', async (id) => {
    await openUnit([link(1)]);
    deleteAssemblyComponents([id]);
    expect(state().assembly?.contextReferences).toEqual([]);
    expect(notice()).toBe(lostText(1, '板 の 点1'));
    state().undo();
    expect(state().assembly?.contextReferences).toEqual([link(1)]);
  });

  it('参照に関わらない部品の削除では知らせない', async () => {
    await openUnit([link(1)]);
    deleteAssemblyComponents(['component-3']);
    expect(state().assembly?.components).toHaveLength(2);
    expect(notice()).toBeNull();
  });
});
