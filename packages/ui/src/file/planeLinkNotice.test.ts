/**
 * 前の版が保存した、先の部品の参照だけが違う平面の結び付けを持つファイル(X-22)を、画面の口から開く。外した事を作図面の名つきで
 * 1 回知らせ、保存し直した後は知らせずに開く。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { createAutoSaver, createMemoryAutoSaveStorage, readDocumentBundle, writeDocumentBundle } from '@pointercad/io';
import {
  addComponent, createAssemblyDocument, createAssemblyDocumentBundle, createComponentFor, createEmptyPartDocument, embedPart,
  EMPTY_PART_LIBRARY, type AssemblyDocument, type PartDocument, type PartLibrary,
} from '@pointercad/model';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { startPlaceSubAssembly } from '../assembly/replaceActions.js';
import { messageText } from '../i18n/failureMessage.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { openAssembly } from './assemblyFile.js';
import { loadAutoSavePrompt, restoreAutoSave } from './attachAutoSave.js';
import type { PartFileDeps } from './partFile.js';
import type * as PcadReadWorker from './pcadReadWorker.js';
import { showPlaneLinkNotice } from './planeLinkNotice.js';

vi.mock('./pcadReadWorker.js', async importOriginal => {
  const actual = await importOriginal<typeof PcadReadWorker>();
  const io = await import('@pointercad/io');
  return { ...actual, readPcadInWorker: (_kind: 'assembly', bytes: Uint8Array) => io.readDocumentBundle(bytes, 'assembly') };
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

describe('知らせの欄', () => {
  it('作図面の名が引けない時は部品の名で知らせ、別の知らせが在る時は 1 つの文にまとめる', () => {
    showPlaneLinkNotice([{ componentName: '板' }], { key: 'file.helixSplitReselect', failed: false, parameters: { count: '2' } });
    expect(notice()).toContain('前の版で選んだ 2 か所');
    expect(notice()).toContain('(作図面: 板 の作図面)');
  });

  it('外した物が無い時は、別の知らせをそのまま出し、無ければ何も出さない', () => {
    showPlaneLinkNotice(undefined);
    expect(state().fileMessage).toBeNull();
    const other = { key: 'file.openFailed', failed: true } as const;
    showPlaneLinkNotice(undefined, other);
    expect(state().fileMessage).toEqual(other);
  });
});
