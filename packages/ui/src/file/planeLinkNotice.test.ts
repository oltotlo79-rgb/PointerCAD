/**
 * 前の版が保存した、先の部品の参照だけが違う平面の結び付けを持つファイル(X-22)を、画面の口から開く。外した事を作図面の名つきで
 * 1 回知らせ、保存し直した後は知らせずに開く。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { createAutoSaver, createMemoryAutoSaveStorage, readDocumentBundle, writeDocumentBundle, writeDrawingBundle } from '@pointercad/io';
import {
  addComponent, createAssemblyDocument, createAssemblyDocumentBundle, createComponentFor, createDrawingDocument, createEmptyPartDocument,
  embedDrawingSource, embedPart, emptyDrawingSourceLibrary, EMPTY_PART_LIBRARY,
  type AssemblyDocument, type ContextReferenceLink, type PartDocument, type PartLibrary,
} from '@pointercad/model';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { startPlaceSubAssembly } from '../assembly/replaceActions.js';
import { commitStandardPartChoice, defaultStandardPartChoice } from '../assembly/standardPartPicker.js';
import { refreshDrawingSource } from '../drawing/refreshDrawingSource.js';
import { messageText } from '../i18n/failureMessage.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { openAssembly } from './assemblyFile.js';
import { loadAutoSavePrompt, restoreAutoSave } from './attachAutoSave.js';
import { applyPickedDrawing } from './drawingFile.js';
import type { PartFileDeps } from './partFile.js';
import type * as PcadReadWorker from './pcadReadWorker.js';
import { showPlaneLinkNotice } from './planeLinkNotice.js';

vi.mock('./pcadReadWorker.js', async importOriginal => {
  const actual = await importOriginal<typeof PcadReadWorker>();
  const io = await import('@pointercad/io');
  return { ...actual, readPcadInWorker: (kind: 'assembly' | 'drawing', bytes: Uint8Array) =>
    kind === 'drawing' ? io.readDrawingBundle(bytes) : io.readDocumentBundle(bytes, 'assembly') };
});

beforeEach(resetTestStore);

const SAVED_AT = '2026-12-22T00:00:00.000Z';
const deps: PartFileDeps = { captureThumbnail: () => null, confirmDiscard: () => Promise.resolve(true), recentFilesStorage: null };
const state = () => useAppStore.getState();
const notice = (): string | null => {
  const { fileMessage } = state();
  return fileMessage === null ? null : messageText(fileMessage);
};
const DROPPED = 'アセンブリの中の参照 1 件を解除しました(作図面: 板 の 合わせ面)。前の版で部品を差し替えたり部分組立を置いたりした時に、'
  + '参照が今の部品とつながらなくなっていたためです。作図面は最後の位置に残っています。必要なら参照を作り直してください。';

/** 板の作図面と台の面の結び付けが、今は無い部品 part-9 を先に持つ組立と、その一式。 */
async function staleUnit(): Promise<{ readonly document: AssemblyDocument; readonly library: PartLibrary }> {
  const plate: PartDocument = { ...createEmptyPartDocument(), id: 'plate', references: [{ id: 'plane-1', kind: 'referencePlane',
    name: '合わせ面', visible: true, plane: { kind: 'workPlane', planeId: 'xy', offset: expressionValueFromNumber(5) } }] };
  const first = await embedPart(EMPTY_PART_LIBRARY, plate, 'plate.pcad', '', { importedAt: SAVED_AT });
  const second = await embedPart(first.library, { ...createEmptyPartDocument(), id: 'base' }, 'base.pcad', '', { importedAt: SAVED_AT });
  let document = createAssemblyDocument('unit');
  for (const [partRef, name] of [[first.partRef, '板'], [second.partRef, '台']] as const) {
    document = addComponent(document, { ...createComponentFor(document, { kind: 'part', partRef }), name });
  }
  return { library: second.library, document: { ...document, contextReferences: [{ id: 'link-1',
    targetComponentId: 'component-1', targetReferenceId: 'plane-1', sourceComponentId: 'component-2',
    source: { bodyFeatureId: 'box-1', index: 0,
      fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1, position: [0, 0, 0], axis: [0, 0, 1], radius: null },
      origin: { version: 1, shapeKind: 'face', identity: { kind: 'box-face', featureId: 'box-1', role: 'top' } } },
    plane: { targetPartRef: 'part-9', targetPartId: 'plate', sourcePartRef: second.partRef, sourcePartId: 'base',
      pointIds: ['p1', 'p2', 'p3'] } }] } };
}

const fileOf = (document: AssemblyDocument, library: PartLibrary): Promise<Uint8Array> =>
  writeDocumentBundle(createAssemblyDocumentBundle(document, library), { savedAt: SAVED_AT });

/** 選ぶ窓が `bytes` のファイルを返す時の「開く」。既定の口は openPcadSource を持ち、「開く」はそちらを先に使う。 */
async function openFile(bytes: Uint8Array): Promise<void> {
  useAppStore.setState({ fileGateway: { ...state().fileGateway,
    openPcadSource: () => Promise.resolve({ name: 'unit.pcada', bytes, saveTargetToken: null }) } });
  await openAssembly(deps);
}

describe('先の部品の参照だけが違う平面の結び付けを持つファイル', () => {
  it('開くと結び付けだけが外れて作図面の名つきで知らせ、保存し直したファイルは知らせずに開く', async () => {
    const { document, library } = await staleUnit();
    await openFile(await fileOf(document, library));
    expect(state().assembly?.components).toHaveLength(2);
    expect(state().assembly?.contextReferences).toEqual([]);
    expect(notice()).toBe(DROPPED);
    const { assembly, assemblyLibrary } = state();
    if (assembly === null) throw new Error('no assembly');
    await openFile(await fileOf(assembly, assemblyLibrary));
    expect(state().assembly?.components).toHaveLength(2);
    expect(notice()).toBeNull();
  });

  it('自動保存の控えから戻した時も知らせる', async () => {
    const { document, library } = await staleUnit();
    const storage = createMemoryAutoSaveStorage();
    await storage.write({ kind: 'assembly', documentId: 'd', sessionId: 's', documentName: 'unit', savedAt: SAVED_AT,
      bytes: await fileOf(document, library) });
    const saver = createAutoSaver({ storage, kind: 'assembly', documentId: 'd', sessionId: 's' });
    await loadAutoSavePrompt(saver);
    await restoreAutoSave(saver);
    expect(state().assembly?.contextReferences).toEqual([]);
    expect(notice()).toBe(DROPPED);
    saver.stop();
  });

  it('部分組立として置いた時も知らせる', async () => {
    const { document, library } = await staleUnit();
    const bytes = await fileOf(document, library);
    state().openAssembly(createAssemblyDocument('parent'));
    await startPlaceSubAssembly({ choose: () => Promise.resolve({ name: 'unit.pcada', bytes, saveTargetToken: null }),
      read: (picked) => readDocumentBundle(picked, 'assembly') });
    expect([...state().assemblyLibrary.assemblies?.values() ?? []].map(({ contextReferences }) => contextReferences)).toEqual([[]]);
    expect(notice()).toBe(DROPPED);
  });
});

describe('基準点の結び付けの元の部品を消して保存した、前の版のファイル(X-25)', () => {
  it('結び付けだけが外れて開き、基準点の名つきで 1 回知らせ、保存し直したファイルは知らせずに開く', async () => {
    const point: PartDocument['references'][number] = { id: 'point-1', name: '点1', visible: true, kind: 'referencePoint',
      definition: { kind: 'coordinate', at: { mode: 'absolute', x: expressionValueFromNumber(1), y: expressionValueFromNumber(2),
        z: expressionValueFromNumber(3) } } };
    const { partRef, library } = await embedPart(EMPTY_PART_LIBRARY, { ...createEmptyPartDocument(), references: [point] },
      'plate.pcad', '', { importedAt: SAVED_AT });
    const empty = createAssemblyDocument('unit');
    const placed = addComponent(empty, { ...createComponentFor(empty, { kind: 'part', partRef }), name: '板' });
    await openFile(await fileOf({ ...placed, contextReferences: [{ id: 'link-1', targetComponentId: 'component-1',
      targetReferenceId: 'point-1', sourceComponentId: 'component-2', source: { bodyFeatureId: 'box-1', index: 0,
        fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1, position: [0, 0, 0], axis: [0, 0, 1], radius: null } } }] }, library));
    expect(state().assembly?.contextReferences).toEqual([]);
    expect(state().fileMessage?.failed).toBe(false);
    expect(notice()).toContain('アセンブリの中の参照 1 件を解除しました(板 の 点1)。');
    const { assembly, assemblyLibrary } = state();
    if (assembly === null) throw new Error('no assembly');
    expect([...assemblyLibrary.parts.values()].map(({ references }) => references)).toEqual([[point]]);
    await openFile(await fileOf(assembly, assemblyLibrary));
    expect(state().assembly?.components).toHaveLength(1);
    expect(notice()).toBeNull();
  });
});

describe('ほかの理由で外れた結び付けを持つファイル(X-25)', () => {
  const REASON = '相手の部品が無い、別の部品や規格部品に替わっている、同じ点を決める参照が重なる、参照が循環しているなど、前の版で保存した時に'
    + '参照がつながらなくなっていたためです。基準点と作図面は、それを持つ部品が残っていれば最後の位置のままです。必要なら参照を作り直してください。';

  /** 先の部品の参照が今の部品と同じ、壊れていない作図面の結び付けを持つ組立。 */
  async function linkedUnit() {
    const { document, library } = await staleUnit();
    const [target] = document.components, [link] = document.contextReferences ?? [];
    if (target?.source.kind !== 'part' || link?.plane === undefined) throw new Error('link');
    return { document, library, link: { ...link, plane: { ...link.plane, targetPartRef: target.source.partRef } } };
  }

  it('先が規格部品に替わった作図面の結び付けは、作図面が残るとは言わない文で知らせる', async () => {
    const { document, library, link } = await linkedUnit();
    const bolt = commitStandardPartChoice('hexBolt', defaultStandardPartChoice('hexBolt').key, '30');
    if (!bolt.ok) throw new Error('bolt');
    const components = document.components.map((component) => component.id === 'component-1'
      ? { ...component, source: bolt.value.source } : component);
    await openFile(await fileOf({ ...document, components, contextReferences: [link] }, library));
    expect(state().assembly?.components[0]?.source.kind).toBe('standardPart');
    expect(state().assembly?.contextReferences).toEqual([]);
    expect(notice()).toBe(`アセンブリの中の参照 1 件を解除しました(板 の 合わせ面)。${REASON}`);
  });

  it('先が別の部品か、その作図面を持たない部品に替わった結び付けは、作図面が残るとは言わない文で知らせる', async () => {
    const { document, library, link } = await linkedUnit();
    const plate = library.parts.get(link.plane.targetPartRef);
    if (plate === undefined) throw new Error('plate');
    const edited = await embedPart(library, { ...plate, references: plate.references.map((reference) => ({ ...reference, id: 'plane-2' })) },
      'plate.pcad', '', { importedAt: SAVED_AT });
    for (const [partRef, name] of [[link.plane.sourcePartRef, '板 の 合わせ面'], [edited.partRef, '板 の作図面']] as const) {
      const components = document.components.map((component) => component.id === 'component-1'
        ? { ...component, source: { kind: 'part' as const, partRef } } : component);
      await openFile(await fileOf({ ...document, components, contextReferences: [link] }, edited.library));
      expect(state().assembly?.components[0]?.source).toEqual({ kind: 'part', partRef });
      expect(state().assembly?.contextReferences).toEqual([]);
      expect(notice()).toBe(`アセンブリの中の参照 1 件を解除しました(${name})。${REASON}`);
    }
  });

  it('元の部品が無い作図面と基準点の結び付けは、理由の部分まで同じ 1 つの文で知らせる', async () => {
    const { document, library, link } = await linkedUnit();
    const point: ContextReferenceLink = { id: 'link-2', targetComponentId: 'component-1', targetReferenceId: 'point-9',
      sourceComponentId: 'component-9', source: link.source };
    await openFile(await fileOf({ ...document, contextReferences: [{ ...link, sourceComponentId: 'component-9' }, point] }, library));
    expect(state().assembly?.contextReferences).toEqual([]);
    expect(notice()).toBe(`アセンブリの中の参照 2 件を解除しました(板 の 合わせ面、板 の基準点)。${REASON}`);
  });

  it('壊れていない作図面の結び付けは残り、何も知らせない', async () => {
    const { document, library, link } = await linkedUnit();
    await openFile(await fileOf({ ...document, contextReferences: [link] }, library));
    expect(state().assembly?.contextReferences).toEqual([link]);
    expect(notice()).toBeNull();
  });
});

describe('その組立を参照元に持つ図面', () => {
  const sourceOf = (document: AssemblyDocument, library: PartLibrary) => ({ sourceKind: 'assembly' as const, document, library });

  it('前の版で保存した図面を開いた時も知らせる', async () => {
    const { document, library } = await staleUnit();
    const source = sourceOf(document, library);
    const embedded = await embedDrawingSource(emptyDrawingSourceLibrary(), source, 'unit.pcada', '', { importedAt: SAVED_AT });
    const bytes = await writeDrawingBundle(createDrawingDocument('図面', embedded.source), { source });
    await applyPickedDrawing({ name: 'unit.pcadd', bytes, saveTargetToken: null }, deps);
    expect(state().drawing?.name).toBe('図面');
    expect(notice()).toBe(DROPPED);
  });

  it('図面の元のファイルを取り込み直した時も、図面の帯で知らせる', async () => {
    const embedded = await embedDrawingSource(emptyDrawingSourceLibrary(),
      sourceOf(createAssemblyDocument('前の組立'), EMPTY_PART_LIBRARY), 'unit.pcada', '', { importedAt: SAVED_AT });
    state().openDrawing(createDrawingDocument('図面', embedded.source), { sources: embedded.library, saved: true, fileName: 'unit.pcadd' });
    const { document, library } = await staleUnit();
    const bytes = await fileOf(document, library);
    useAppStore.setState({ fileGateway: { ...state().fileGateway,
      openPcad: () => Promise.resolve({ name: 'unit.pcada', bytes, saveTargetToken: null }) } });
    expect(await refreshDrawingSource()).toBe(true);
    expect(state().drawingMessage).toBe(`元の内容を取り込みました。図面を作り直しています。 ${DROPPED}`);
  });
});

describe('知らせの欄', () => {
  it('4 件からは先頭の 3 件だけ名を並べ、残りは数で知らせる', () => {
    showPlaneLinkNotice(['板1', '板2', '板3'].map(componentName => ({ componentName, planeName: '合わせ面' })));
    expect(notice()).toContain('3 件を解除しました(作図面: 板1 の 合わせ面、板2 の 合わせ面、板3 の 合わせ面)。');
    showPlaneLinkNotice(['板1', '板2', '板3', '板4', '板5'].map(componentName => ({ componentName, planeName: '合わせ面' })));
    expect(notice()).toContain('5 件を解除しました(作図面: 板1 の 合わせ面、板2 の 合わせ面、板3 の 合わせ面 ほか 2 件)。');
  });

  it('作図面の名が引けない時は部品の名で知らせ、別の知らせが在る時は 1 つの文にまとめる', () => {
    showPlaneLinkNotice([{ componentName: '板' }], { key: 'file.helixSplitReselect', failed: false, parameters: { count: '2' } });
    expect(notice()).toContain('前の版で選んだ 2 か所');
    expect(notice()).toContain('(作図面: 板 の作図面)');
  });

  it('基準点と作図面を合わせて 1 つの文にし、名が引けない基準点と無くなった部品も分かる名で出す(X-25)', () => {
    showPlaneLinkNotice([{ componentName: '板', planeName: '合わせ面' }, { componentName: '台', pointName: '点1' },
      { componentName: '台', pointName: null }]);
    expect(notice()).toContain('参照 3 件を解除しました(板 の 合わせ面、台 の 点1、台 の基準点)。');
    showPlaneLinkNotice([{ componentName: null, pointName: null }]);
    expect(notice()).toContain('参照 1 件を解除しました(無くなった部品 の基準点)。');
  });

  it('外した物が無い時は、別の知らせをそのまま出し、無ければ何も出さない', () => {
    showPlaneLinkNotice(undefined);
    expect(state().fileMessage).toBeNull();
    const other = { key: 'file.openFailed', failed: true } as const;
    showPlaneLinkNotice(undefined, other);
    expect(state().fileMessage).toEqual(other);
  });
});
