/**
 * W-07 複写の「この配置だけ別の部品にして直す」: 片方の配置の部品の ref だけが写しに替わり(素性の行が 1 行増える。ほかの配置は
 * 元の ref のまま)、そのまま組立内で編集に入れる。写しに替えたのは元に戻す 1 回で戻る。保存して読み戻しても 2 つの ref が残る。
 * 平面の結び付けが替えた配置を指していれば、その ref だけを新しい ref へ書き替える。共有でない・ほかの理由で断る時は何も変えない。
 */
import { readDocumentBundle, writeDocumentBundle } from '@pointercad/io';
import {
  absoluteCoordinate, addComponent, createAssemblyDocument, createAssemblyDocumentBundle, createComponentFor, createEmptyPartDocument,
  embedPart, EMPTY_PART_LIBRARY, type AssemblyDocument, type ContextReferenceLink, type PartDocument, type PartLibrary,
} from '@pointercad/model';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appendCoordinatePoints, commitWorkPlane } from '../sketch/referenceCommands.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { SeparatePartEditButton } from './SeparatePartEditButton.js';
import { beginSeparatedPartEdit } from './separatePartEdit.js';

beforeEach(resetTestStore);
afterEach(() => { vi.restoreAllMocks(); resetTestStore(); });

const IMPORTED_AT = '2026-12-07T00:00:00.000Z';
const state = () => useAppStore.getState();

/** 3 つの点で決めた作図面を 1 つ持つ部品(平面の結び付けの先になれる。partEditPlaneCopy.ts と同じ作り)。 */
function planePart(name: string): { readonly part: PartDocument; readonly planeId: string; readonly pointIds: readonly [string, string, string] } {
  const local = appendCoordinatePoints({ ...createEmptyPartDocument(), name },
    [absoluteCoordinate(0, 0, 0), absoluteCoordinate(10, 0, 0), absoluteCoordinate(0, 10, 0)]);
  const [p1, p2, p3] = local.points;
  if (p1?.kind !== 'point' || p2?.kind !== 'point' || p3?.kind !== 'point') throw new Error('points');
  const plane = commitWorkPlane(local.document, { kind: 'threePoints', p1, p2, p3 });
  return { part: plane.document, planeId: plane.featureId, pointIds: [p1.pointId, p2.pointId, p3.pointId] };
}

const PLATE = planePart('板');
const BASE = planePart('台');

/** 部品 1(part-1。板)を 2 か所(A・B)に置き、部品 2(part-2。台)を 1 か所(C)に置いた組立を開く。 */
async function openShared(links?: readonly ContextReferenceLink[]): Promise<{ document: AssemblyDocument; library: PartLibrary }> {
  const first = await embedPart(EMPTY_PART_LIBRARY, PLATE.part, '板.pcad', './板.pcad', { importedAt: IMPORTED_AT });
  const second = await embedPart(first.library, BASE.part, '台.pcad', './台.pcad', { importedAt: IMPORTED_AT });
  let document = createAssemblyDocument('組立');
  for (const [id, partRef] of [['comp-a', first.partRef], ['comp-b', first.partRef], ['comp-c', second.partRef]] as const) {
    document = addComponent(document, { ...createComponentFor(document, { kind: 'part', partRef }), id });
  }
  if (links !== undefined) document = { ...document, contextReferences: links };
  state().openAssembly(document, second.library);
  return { document, library: second.library };
}

function refOf(document: AssemblyDocument | null, id: string): string | null {
  const source = document?.components.find((component) => component.id === id)?.source;
  return source?.kind === 'part' ? source.partRef : null;
}

/**
 * 先の配置(target。部品は板か台)と元の配置(source)を結ぶ平面の結び付け。元の面は消えた扱い(sourceInvalidated)にして、
 * 入れる時の照らし(model の pruneContextPlaneLinks)が見るのを先の部品の ref と作図面だけにする。
 */
function planeLink(id: string, target: readonly [string, string], source: readonly [string, string]): ContextReferenceLink {
  const targetPart = target[1] === 'part-2' ? BASE : PLATE;
  return { id, targetComponentId: target[0], targetReferenceId: targetPart.planeId, sourceComponentId: source[0],
    source: { bodyFeatureId: 'box-1', index: 0, fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1, position: [0, 0, 0],
      axis: [0, 0, 1], radius: null } },
    plane: { targetPartRef: target[1], targetPartId: targetPart.part.id, sourcePartRef: source[1], sourcePartId: 'source-id',
      sourceInvalidated: true, pointIds: targetPart.pointIds } };
}

describe('複写の「この配置だけ別の部品にして直す」(W-07)', () => {
  it('A だけが部品の写し(part-3)に替わって組立内で編集に入り、B・C は元のまま。元に戻す 1 回で戻る', async () => {
    const { document, library } = await openShared();
    expect(state().beginAssemblyPartEdit('comp-a')).toBe(false);
    expect(beginSeparatedPartEdit('comp-a')).toBeNull();
    expect(state().partEdit).toMatchObject({ componentId: 'comp-a', partRef: 'part-3' });
    const separated = state().assembly;
    expect(['comp-a', 'comp-b', 'comp-c'].map((id) => refOf(separated, id))).toEqual(['part-3', 'part-1', 'part-2']);
    const files = state().assemblyLibrary.partFiles;
    expect(files.map((file) => file.ref)).toEqual(['part-1', 'part-2', 'part-3']);
    expect(files[2]).toEqual({ ...files[0], ref: 'part-3' });
    expect(state().assemblyLibrary.parts.get('part-3')).toBe(library.parts.get('part-1'));
    expect(state().assemblyLibrary.attachments.get('part-3')).toBe(library.attachments.get('part-1'));
    expect(state().assemblyUndoStack?.past).toHaveLength(1);
    state().endAssemblyPartEdit();
    state().undo();
    expect(state().assembly?.components).toEqual(document.components);
    expect(state().assemblyLibrary.partFiles.map((file) => file.ref)).toEqual(['part-1', 'part-2']);
  });

  it('写しに替えた組立は保存して読み戻せ、A は part-3、B は part-1 を指したまま、2 つの ref が同じ中身で残る', async () => {
    await openShared();
    expect(beginSeparatedPartEdit('comp-a')).toBeNull();
    state().endAssemblyPartEdit();
    const { assembly, assemblyLibrary } = state();
    if (assembly === null) throw new Error('no assembly');
    const read = await readDocumentBundle(await writeDocumentBundle(createAssemblyDocumentBundle(assembly, assemblyLibrary),
      { savedAt: IMPORTED_AT }), 'assembly');
    if (!read.ok || read.bundle.kind !== 'assembly') throw new Error('読み戻せません。');
    expect(refOf(read.bundle.document, 'comp-a')).toBe('part-3');
    expect(refOf(read.bundle.document, 'comp-b')).toBe('part-1');
    expect(read.bundle.embeddedDocuments.get('part-3')?.document).toEqual(read.bundle.embeddedDocuments.get('part-1')?.document);
  });

  it('平面の結び付けは、A を先か元にして part-1 を書いた物だけを part-3 へ書き替え、入れる時の照らしで外れない(B を指す物は変えない)', async () => {
    const toA = planeLink('link-1', ['comp-a', 'part-1'], ['comp-c', 'part-2']);
    const fromA = planeLink('link-2', ['comp-c', 'part-2'], ['comp-a', 'part-1']);
    const toB = planeLink('link-3', ['comp-b', 'part-1'], ['comp-c', 'part-2']);
    await openShared([toA, fromA, toB]);
    expect(beginSeparatedPartEdit('comp-a')).toBeNull();
    const links = state().assembly?.contextReferences ?? [];
    expect(links.map((link) => [link.plane?.targetPartRef, link.plane?.sourcePartRef])).toEqual([
      ['part-3', 'part-2'], ['part-2', 'part-3'], ['part-1', 'part-2']]);
    expect(links[2]).toBe(toB);
  });

  it('共有でない配置・ほかの部品を直している時は、何も変えずに断る。釦は共有の配置にだけ出す', async () => {
    const { document } = await openShared();
    expect(beginSeparatedPartEdit('comp-c')).toBe('assembly.partEdit.unavailable');
    expect(beginSeparatedPartEdit('comp-missing')).toBe('assembly.partEdit.refusal.componentMissing');
    expect(state().beginAssemblyPartEdit('comp-c')).toBe(true);
    expect(beginSeparatedPartEdit('comp-a')).toBe('assembly.partEdit.refusal.editing');
    state().endAssemblyPartEdit();
    expect(state().assembly).toBe(document);
    expect(state().assemblyUndoStack?.past ?? []).toHaveLength(0);
    vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
    expect(renderToStaticMarkup(<SeparatePartEditButton componentId="comp-a" partRef="part-1" />))
      .toContain('data-testid="assembly-separate-part-edit"');
    expect(renderToStaticMarkup(<SeparatePartEditButton componentId="comp-c" partRef="part-2" />)).toBe('');
  });

  it('写しの ref で保存できない添付は、写す前に添付の理由で断り、写しを残さない', async () => {
    const { document, library } = await openShared();
    const shared = library.attachments.get('part-1');
    if (shared === undefined) throw new Error('attachments');
    // 保存の名前に使えない添付の名前(斜線を含む)。元の配置の照らしは「複写」で先に断るので、写しの後の照らしで初めて分かる。
    const broken: PartLibrary = { ...library, attachments: new Map(library.attachments).set('part-1', {
      ...shared, shapes: new Map([['shape/1', new Uint8Array([1])]]) }) };
    state().openAssembly(document, broken);
    expect(beginSeparatedPartEdit('comp-a')).toBe('assembly.partEdit.refusal.attachments');
    expect(state().assembly).toBe(document);
    expect(state().assemblyLibrary.partFiles.map((file) => file.ref)).toEqual(['part-1', 'part-2']);
    expect(state().assemblyUndoStack?.past ?? []).toHaveLength(0);
    expect(state().partEdit).toBeNull();
  });
});
