/**
 * 別の文書を開いた後の「元に戻す」と選択の検査(2026-10-05 の不具合調査、R29 の画面検査で発見)。
 *
 * 開く・最近使ったファイル・新規・ひな形・自動保存からの復元・図面から元の部品へ戻る冷再開は、
 * どれも「別の文書へ切り替える」操作である。切り替えた文書は**新しい履歴から始まり**、
 * 前の文書の選択・取りかけを持ち越さない(組立・図面を開く `openAssembly`・`openDrawing`、
 * 新規・復元の `resetDocument` と同じ約束。NFR-UX-3 の確認窓は「変更を捨てて続ける」)。
 *
 * 開いた直後の Undo で前の文書へ戻ると、帯の名前と上書き先は開いたファイルのまま中身だけが
 * 前の文書になり、上書き保存で開いたファイルを前の文書の中身で壊す。ここではその経路を
 * 偽の口(記憶上のバイト列)で再現し、全ての開き方で同じ約束が守られることを確かめる。
 */

import {
  createAutoSaver,
  createMemoryAutoSaveStorage,
  encodeSaveDocument,
  readDocumentBundle,
  readDrawingBundle,
  readPcadFile,
  writeDocumentBundle,
  writeDrawingBundle,
  writePcadFile,
} from '@pointercad/io';
import {
  absoluteCoordinate,
  appendFeature,
  createAssemblyDocument,
  createAssemblyDocumentBundle,
  createDrawingDocument,
  createEmptyPartDocument,
  createEmptySketchDocument,
  createPointFeature,
  embedDrawingSource,
  EMPTY_PART_LIBRARY,
  emptyDrawingSourceLibrary,
  emptyEmbeddedPartAttachments,
  replaceSketch,
  type PartDocument,
} from '@pointercad/model';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { commitPlaceComponent, duplicateAssemblyComponent, startPlaceComponent } from '../assembly/placeComponentActions.js';
import { createDrawingFromCurrentPart } from '../drawing/createDrawingCommands.js';
import { refreshDrawingSource } from '../drawing/refreshDrawingSource.js';
import { closeDrawingWithConfirmation } from '../drawing/closeDrawing.js';
import { t } from '../i18n/t.js';
import { StatusBar } from '../shell/StatusBar.js';
import { activeDocumentKind } from '../store/documentKind.js';
import { bodyFor, resetTestStore } from '../store/testing/createTestStore.js';
import { renderCurrentStore } from '../store/testing/renderCurrentStore.testSupport.js';
import { useAppStore } from '../store/useAppStore.js';
import { createParameterTutorialSession } from '../tutorial/tutorialProgress.js';
import { restoreAutoSave } from './attachAutoSave.js';
import { openFileInBrowser, type FileGateway, type PickedFile, type PickedTypedFile } from './fileGateway.js';
import { newPart, openPart, savePart, type PartFileDeps } from './partFile.js';
import { openedOrigin, originDrawingHash, rememberOrigin, type SelectedOrigin } from './selectedOrigin.js';
import type * as ImportedPcadReadWorkerTypes from './pcadReadWorker.js';

const deps: PartFileDeps = {
  captureThumbnail: () => null,
  confirmDiscard: () => Promise.resolve(true),
  recentFilesStorage: null,
};

interface Gateway {
  /** 次の「開く」で選ばれるファイル。 */
  next: PickedFile | null;
  original?: PickedTypedFile;
  /** 上書き先を覚えているファイルの名前(開いて確定したもの)。 */
  target: string | null;
  /** 書き込んだ先の名前と中身。 */
  readonly writes: { readonly name: string; readonly bytes: Uint8Array; readonly saveAs: boolean }[];
}

/** 開いたファイルを上書き先として覚え、上書き保存ではそこへ書く偽の口。 */
function installGateway(): Gateway {
  const state: Gateway = { next: null, target: null, writes: [] };
  let pending: string | null = null;
  const gateway: FileGateway = {
    openFile: () => Promise.resolve(state.original ?? null),
    openPcad: () => {
      pending = state.next?.name ?? null;
      return Promise.resolve(state.next);
    },
    savePcad: (suggestedName, bytes, saveAs) => {
      const name = saveAs || state.target === null ? suggestedName : state.target;
      state.writes.push({ name, bytes, saveAs });
      state.target = name;
      return Promise.resolve(name);
    },
    hasSaveTarget: () => state.target !== null,
    confirmSaveTarget: () => {
      state.target = pending;
      return Promise.resolve();
    },
    clearSaveTarget: () => {
      state.target = null;
      pending = null;
    },
  };
  useAppStore.setState({ fileGateway: gateway });
  return state;
}

/** 名前と点 1 つの部品。点の id はどちらも同じ(別の文書の同名 id)。 */
function partNamed(name: string, x: number): PartDocument {
  const sketch = createEmptySketchDocument();
  const drawn = appendFeature(sketch, createPointFeature(sketch, absoluteCoordinate(x, 2, 3)));
  return { ...replaceSketch(createEmptyPartDocument(), drawn), name };
}

function pointIdOf(document: PartDocument): string {
  const feature = document.sketches.flatMap((sketch) => sketch.features).find((item) => item.kind === 'point');
  if (feature === undefined) throw new Error('point missing');
  return feature.id;
}

/** 部品 A を編集して保存し、履歴と選択と取りかけを持った状態にする。 */
async function editAndSelectPartA(gateway: Gateway): Promise<PartDocument> {
  const store = useAppStore.getState();
  store.applyDocument(partNamed('A', 1));
  store.applyDocument(partNamed('A', 5));
  await savePart(deps, false);
  expect(gateway.writes).toHaveLength(1);
  expect(useAppStore.getState().fileName).toBe(gateway.writes[0].name);
  const a = useAppStore.getState().document;
  useAppStore.getState().setSelection([pointIdOf(a)]);
  useAppStore.getState().setHovered(pointIdOf(a));
  expect(useAppStore.getState().canUndo).toBe(true);
  expect(useAppStore.getState().selection).toEqual([pointIdOf(a)]);
  return a;
}

/** 開いた直後の約束: 戻れる段が無く、選択・ホバーが空。 */
function expectFreshAfterOpen(stage: string): void {
  const state = useAppStore.getState();
  expect.soft(state.canUndo, `${stage}: canUndo`).toBe(false);
  expect.soft(state.canRedo, `${stage}: canRedo`).toBe(false);
  expect.soft(state.selection, `${stage}: selection`).toEqual([]);
  expect.soft(state.connectionSelection, `${stage}: connectionSelection`).toBeNull();
  expect.soft(state.hoveredElementId, `${stage}: hover`).toBeNull();
}

beforeEach(() => {
  resetTestStore();
  useAppStore.setState({ saveDocumentEncoder: encodeSaveDocument, documentSaveOperation: null });
});

describe('部品を開いた後の元に戻すと選択', () => {
  it('開いた直後は戻れず、押しても開いた文書のまま。上書き保存は開いたファイルへ開いた中身を書く', async () => {
    const gateway = installGateway();
    const a = await editAndSelectPartA(gateway);
    const b = partNamed('B', 9);
    gateway.next = { name: 'B.pcad', bytes: writePcadFile(b), saveTargetToken: 'B.pcad' };

    await openPart(deps);

    const opened = useAppStore.getState();
    expect(opened.document.name).toBe('B');
    expect(opened.fileName).toBe('B.pcad');
    expect(gateway.target).toBe('B.pcad');
    expectFreshAfterOpen('open B');
    opened.undo();
    const afterUndo = useAppStore.getState();
    expect(afterUndo.document).toBe(opened.document);
    expect(afterUndo.document.name).toBe('B');
    expect(afterUndo.documentVersion).toBe(opened.documentVersion);

    await savePart(deps, false);
    const written = gateway.writes.at(-1);
    expect(written?.name).toBe('B.pcad');
    const read = readPcadFile(written?.bytes ?? new Uint8Array());
    expect(read.ok).toBe(true);
    if (read.ok) expect(read.document.name).toBe('B');
    // A の文書そのものは別のファイル(A.pcad)にだけ残る。
    expect(a.name).toBe('A');
  });

  it('同じ id の点を選んでいても、開いた文書へ選択を持ち越さない', async () => {
    const gateway = installGateway();
    const a = await editAndSelectPartA(gateway);
    const b = partNamed('B', 9);
    expect(pointIdOf(b)).toBe(pointIdOf(a));
    useAppStore.getState().setActiveTool('point');
    gateway.next = { name: 'B.pcad', bytes: writePcadFile(b), saveTargetToken: 'B.pcad' };

    await openPart(deps);

    expectFreshAfterOpen('same id');
    expect(useAppStore.getState().activeTool).toBe('select');
  });

  it('組立を開いている間に部品を開いても、裏の古い部品の履歴へ戻らない', async () => {
    const gateway = installGateway();
    await editAndSelectPartA(gateway);
    useAppStore.getState().openAssembly(createAssemblyDocument('組立'));
    gateway.next = { name: 'B.pcad', bytes: writePcadFile(partNamed('B', 9)), saveTargetToken: 'B.pcad' };

    await openPart(deps);

    expect(activeDocumentKind(useAppStore.getState())).toBe('part');
    expect(useAppStore.getState().document.name).toBe('B');
    expectFreshAfterOpen('assembly -> part');
    useAppStore.getState().undo();
    expect(useAppStore.getState().document.name).toBe('B');
  });

  it('図面を開いている間に部品を開くと図面を閉じ、開いた部品を新しい履歴で出す', async () => {
    const gateway = installGateway();
    await editAndSelectPartA(gateway);
    const embedded = await embedDrawingSource(emptyDrawingSourceLibrary(),
      { sourceKind: 'part', document: createEmptyPartDocument() }, 'src.pcad', '');
    useAppStore.getState().openDrawing(createDrawingDocument('図面', embedded.source), { sources: embedded.library });
    gateway.next = { name: 'B.pcad', bytes: writePcadFile(partNamed('B', 9)), saveTargetToken: 'B.pcad' };

    await openPart(deps);

    const state = useAppStore.getState();
    expect(activeDocumentKind(state)).toBe('part');
    expect(state.drawing).toBeNull();
    expect(state.document.name).toBe('B');
    expectFreshAfterOpen('drawing -> part');
  });
});

describe('組立・図面を開く、新規、復元、冷再開も新しい履歴から始まる', () => {
  it('組立(.pcada)を開くと戻れず、選択も空', async () => {
    const gateway = installGateway();
    await editAndSelectPartA(gateway);
    const bundle = createAssemblyDocumentBundle(createAssemblyDocument('組立B'), EMPTY_PART_LIBRARY);
    const bytes = await writeDocumentBundle(bundle);
    expect((await readDocumentBundle(bytes, 'assembly')).ok).toBe(true);
    gateway.next = { name: 'B.pcada', bytes, saveTargetToken: 'B.pcada' };

    await openPart(deps);

    expect(activeDocumentKind(useAppStore.getState())).toBe('assembly');
    expectFreshAfterOpen('open assembly');
  });

  it('図面(.pcadd)を開くと戻れず、選択も空', async () => {
    const gateway = installGateway();
    await editAndSelectPartA(gateway);
    const source = { sourceKind: 'part' as const, document: createEmptyPartDocument() };
    const embedded = await embedDrawingSource(emptyDrawingSourceLibrary(), source, 'src.pcad', '');
    const bytes = await writeDrawingBundle(createDrawingDocument('図面B', embedded.source), { source });
    expect((await readDrawingBundle(bytes)).ok).toBe(true);
    gateway.next = { name: 'B.pcadd', bytes, saveTargetToken: 'B.pcadd' };

    await openPart(deps);

    expect(activeDocumentKind(useAppStore.getState())).toBe('drawing');
    expectFreshAfterOpen('open drawing');
  });

  it('新規は戻れず、選択も空', async () => {
    const gateway = installGateway();
    await editAndSelectPartA(gateway);

    await newPart(deps);

    expectFreshAfterOpen('new');
    expect(gateway.target).toBeNull();
  });

  it('自動保存の控えから復元すると戻れず、選択も空', async () => {
    const gateway = installGateway();
    await editAndSelectPartA(gateway);
    const storage = createMemoryAutoSaveStorage();
    const saver = createAutoSaver({ storage, setTimeout: () => 1, clearTimeout: () => undefined });
    const recovered = partNamed('控え', 7);
    await storage.write({ bytes: writePcadFile(recovered), savedAt: '2026-10-05T00:00:00.000Z',
      documentName: recovered.name });
    useAppStore.getState().setSelection([pointIdOf(recovered)]);

    await restoreAutoSave(saver);

    expect(useAppStore.getState().document.name).toBe('控え');
    expectFreshAfterOpen('restore');
  });

  it('図面だけの冷再開で元の部品へ戻るときも、前の部品の履歴へ戻らない', async () => {
    installGateway();
    useAppStore.getState().applyDocument(partNamed('前の部品', 1));
    useAppStore.getState().applyDocument(partNamed('前の部品', 4));
    expect(useAppStore.getState().canUndo).toBe(true);
    const part = createEmptyPartDocument();
    const embedded = await embedDrawingSource(emptyDrawingSourceLibrary(),
      { sourceKind: 'part', document: part }, 'guide.pcad', '');
    const drawing = createDrawingDocument('保存した図面', embedded.source);
    useAppStore.getState().openDrawing(drawing, { saved: true, sources: embedded.library });
    const opened = useAppStore.getState();
    const session = createParameterTutorialSession(part, opened.documentVersion);
    if (session === null) throw new Error('session missing');
    opened.setTutorialSession(session);
    opened.setTutorialDrawingProof({ document: drawing, sourcePart: part,
      sourceRef: drawing.source.sourceRef, sourceHash: drawing.source.contentHash });

    expect(await closeDrawingWithConfirmation({ confirmDiscard: vi.fn(() => Promise.resolve(true)) },
      { resumeGuidePart: true })).toBe(true);

    const returned = useAppStore.getState();
    expect(returned.drawing).toBeNull();
    expect(returned.document).toBe(part);
    expectFreshAfterOpen('cold resume');
    returned.undo();
    expect(useAppStore.getState().document).toBe(part);
  });
});

function selectedBytesOrigin(bytes: Uint8Array) {
  const finish = vi.fn(() => Promise.resolve());
  const read = vi.fn(() => Promise.resolve<Awaited<ReturnType<SelectedOrigin['read']>>>({
    status: 'readable', source: { size: bytes.byteLength, read: (offset, length) => Promise.resolve(bytes.slice(offset, offset + length)) },
    finish, close: () => Promise.resolve(),
  }));
  return { origin: { read }, finish };
}

async function setUpAssemblyOpen(origin: SelectedOrigin, duplicate = true) {
  const gateway = installGateway(), part = partNamed('支柱', 1);
  useAppStore.getState().openAssembly(createAssemblyDocument('組立'));
  gateway.original = { kind: 'pcad', fileName: '支柱.pcad', bytes: writePcadFile(part), origin };
  await startPlaceComponent();
  await commitPlaceComponent();
  const component = useAppStore.getState().assembly?.components[0];
  if (duplicate && component !== undefined) duplicateAssemblyComponent(component.id);
  const placed = useAppStore.getState();
  if (placed.assembly === null || placed.assembly.components.length !== (duplicate ? 2 : 1)
    || placed.assemblyLibrary.parts.size !== 1) throw new Error('placement failed');
  const bytes = await writeDocumentBundle(createAssemblyDocumentBundle(placed.assembly, placed.assemblyLibrary));
  gateway.next = { name: 'open.pcada', bytes, saveTargetToken: 'open.pcada' };
  return gateway;
}

function chooseDrawingBody(): void {
  const body = bodyFor('drawing-body');
  body.mesh.positions.set([0, 0, 0, 30, 10, 20, 5, 0, 0]);
  useAppStore.setState({ bodies: [body], isComputing: false });
}

describe('通常の開くで外部原本を確認する', () => {
  it('配置で選んだ原本を配置数にかかわらず一度だけ確認し、更新を知らせて抱き込みと保存先を保つ', async () => {
    const { origin, finish } = selectedBytesOrigin(writePcadFile(partNamed('支柱', 2)));
    const gateway = await setUpAssemblyOpen(origin);
    await openPart(deps);
    await vi.waitFor(() => expect(useAppStore.getState().externalOriginMessage?.parameters?.warning).toBe(t('assemblyError.partFileUpdated')));
    const opened = useAppStore.getState();
    expect(origin.read).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledTimes(1);
    expect(opened.externalOriginMessage?.parameters?.detail).toContain('元の部品を取り込み直す');
    expect([...opened.assemblyLibrary.parts.values()][0]?.sketches).toEqual(partNamed('支柱', 1).sketches);
    expectFreshAfterOpen('origin check');
    expect(gateway.target).toBe('open.pcada');
  });

  it.each([
    ['missing', 'assemblyError.partFileMissing'],
    ['unavailable', 'file.origin.assemblyUnavailable'],
  ] as const)('原本の %s を欠損と未確認で区別する', async (status, key) => {
    await setUpAssemblyOpen({ read: () => Promise.resolve({ status }) });
    await openPart(deps);
    await vi.waitFor(() => expect(useAppStore.getState().externalOriginMessage?.parameters?.warning).toBe(t(key)));
    expect(useAppStore.getState().assembly?.name).toBe('組立');
    expectFreshAfterOpen(status);
  });

  it('選んだファイルと内容が同じなら警告を出さない', async () => {
    const { origin, finish } = selectedBytesOrigin(writePcadFile(partNamed('支柱', 1)));
    await setUpAssemblyOpen(origin);
    await openPart(deps);
    await vi.waitFor(() => expect(finish).toHaveBeenCalledTimes(1));
    expect(useAppStore.getState().externalOriginMessage).toBeNull();
  });

  it('別の文書へ切り替えた後の診断は取り消す', async () => {
    let complete: (() => void) | undefined;
    const read = vi.fn((signal: AbortSignal) => new Promise<Awaited<ReturnType<SelectedOrigin['read']>>>(resolve => {
      complete = () => resolve({ status: 'missing' });
      expect(signal.aborted).toBe(false);
    }));
    await setUpAssemblyOpen({ read });
    await openPart(deps);
    expect(read).toHaveBeenCalledTimes(1);
    await newPart(deps);
    expect(read.mock.calls[0]?.[0].aborted).toBe(true);
    complete?.();
    await Promise.resolve();
    expect(useAppStore.getState().externalOriginMessage).toBeNull();
  });

  it('同じ文書では原本の案内と保存通知が帯に共存し、次の開くの取消は古い診断を止める', async () => {
    let complete: (() => void) | undefined;
    const read = vi.fn(() => new Promise<Awaited<ReturnType<SelectedOrigin['read']>>>(resolve => {
      complete = () => resolve({ status: 'missing' });
    }));
    const gateway = await setUpAssemblyOpen({ read });
    await openPart(deps);
    useAppStore.getState().setFileMessage({ key: 'file.saved', failed: false });
    complete?.();
    await vi.waitFor(() => expect(useAppStore.getState().externalOriginMessage).not.toBeNull());
    const markup = renderCurrentStore(StatusBar);
    expect(markup).toContain(t('file.saved'));
    expect(markup).toContain(t('assemblyError.partFileMissing'));

    await openPart(deps);
    const finishOldRead = complete;
    gateway.next = null;
    await openPart(deps);
    finishOldRead?.();
    await Promise.resolve();
    expect(useAppStore.getState().externalOriginMessage).toBeNull();
    expect(useAppStore.getState().assembly?.name).toBe('組立');
  });

  it('同じ選択先の再配置は権限を更新し、同じ中身と名前の別エントリは共有元を変えない', async () => {
    const expired = { read: vi.fn(() => Promise.resolve({ status: 'unavailable' as const })),
      sameEntry: vi.fn((other: SelectedOrigin) => Promise.resolve(other === renewed)) };
    const renewed = { read: vi.fn(() => Promise.resolve({ status: 'missing' as const })),
      sameEntry: vi.fn(() => Promise.resolve(false)) };
    const other = { read: vi.fn(() => Promise.resolve({ status: 'unavailable' as const })) };
    const gateway = await setUpAssemblyOpen(expired);
    const bytes = writePcadFile(partNamed('支柱', 1));
    for (const origin of [other, renewed]) {
      gateway.original = { kind: 'pcad', fileName: '支柱.pcad', bytes, origin };
      await startPlaceComponent();
      await commitPlaceComponent();
    }
    await openPart(deps);
    await vi.waitFor(() => expect(useAppStore.getState().externalOriginMessage?.parameters?.warning).toBe(t('assemblyError.partFileMissing')));
    expect(expired.sameEntry.mock.calls.map(([origin]) => origin)).toEqual([other, renewed]);
    expect(renewed.read).toHaveBeenCalledOnce();
    expect(other.read).not.toHaveBeenCalled();
  });

  it('画面内で印が退去した選択は確認不能になり、新しい画面の空欄から欠損を推測しない', async () => {
    const original = { read: vi.fn(() => Promise.resolve({ status: 'missing' as const })) };
    const gateway = await setUpAssemblyOpen(original);
    const port = useAppStore.getState().fileGateway;
    const mock = { read: () => Promise.resolve({ status: 'missing' as const }) };
    for (let n = 0; n < 512; n++) {
      rememberOrigin(port, { kind: 'part', documentId: String(n), metadata: {
        fileName: '他.pcad', path: '', contentHash: 'x', importedAt: '2026-12-01T00:00:00Z',
      } }, mock);
    }
    await openPart(deps);
    await vi.waitFor(() => expect(useAppStore.getState().externalOriginMessage?.parameters?.warning).toBe(t('file.origin.assemblyUnavailable')));
    const fresh = installGateway();
    fresh.next = gateway.next;
    await openPart(deps);
    expect(useAppStore.getState().externalOriginMessage).toBeNull();
    expect(original.read).not.toHaveBeenCalled();
  });

  it('組立内の編集を保存した後も外部原本については選択時点と比較する', async () => {
    const changed = partNamed('支柱', 2), { origin } = selectedBytesOrigin(writePcadFile(changed));
    const gateway = await setUpAssemblyOpen(origin, false);
    const before = useAppStore.getState(), component = before.assembly?.components[0];
    if (component === undefined) throw new Error('placement failed');
    const target = before.captureEditableAssemblyPart(component.id);
    if (!target.ok) throw new Error(target.reason);
    expect(await before.commitEditedAssemblyPart(target.target, changed)).toBe('applied');
    const edited = useAppStore.getState();
    if (edited.assembly === null) throw new Error('assembly missing');
    const bytes = await writeDocumentBundle(createAssemblyDocumentBundle(edited.assembly, edited.assemblyLibrary));
    gateway.next = { name: 'edited.pcada', bytes, saveTargetToken: 'edited.pcada' };
    await openPart(deps);
    await vi.waitFor(() => expect(useAppStore.getState().externalOriginMessage?.parameters?.warning).toBe(t('assemblyError.partFileUpdated')));
  });

  it('未保存の編集から図面を作って保存しても、開く時はディスク上で選んだ元の内容を基準にする', async () => {
    const gateway = installGateway();
    const original = partNamed('原本', 1), edited = partNamed('原本', 2);
    const { origin } = selectedBytesOrigin(writePcadFile(edited));
    gateway.next = { name: 'original.pcad', bytes: writePcadFile(original), saveTargetToken: 'original.pcad', origin };
    await openPart(deps);
    useAppStore.getState().applyDocument(edited);
    chooseDrawingBody();
    await expect(createDrawingFromCurrentPart()).resolves.toBe(true);
    await savePart(deps, true);
    const written = gateway.writes.at(-1);
    if (written === undefined) throw new Error('drawing not saved');
    gateway.next = { name: written.name, bytes: written.bytes, saveTargetToken: written.name };
    await openPart(deps);
    await vi.waitFor(() => expect(useAppStore.getState().externalOriginMessage?.parameters?.warning).toBe(t('drawing.error.sourceUpdated')));
    expect(origin.read).toHaveBeenCalledOnce();
  });

  it('上書きの比較基準は実際の保存結果に一致し、別名保存は以前の読み取り権限を使わない', async () => {
    const gateway = installGateway(), original = partNamed('原本', 1), edited = partNamed('原本', 2);
    const { origin } = selectedBytesOrigin(writePcadFile(original));
    gateway.next = { name: 'original.pcad', bytes: writePcadFile(original), saveTargetToken: 'original.pcad', origin };
    await openPart(deps);
    useAppStore.getState().applyDocument(edited);
    await savePart(deps, false);
    const written = gateway.writes.at(-1);
    if (written === undefined) throw new Error('part not saved');
    const opened = readPcadFile(written.bytes);
    if (!opened.ok) throw new Error(opened.error.message);
    const tracked = openedOrigin(useAppStore.getState());
    expect(tracked?.origin).toBe(origin);
    expect(await tracked?.baseline()).toEqual({ contentHash: await originDrawingHash({
      sourceKind: 'part', document: opened.document, attachments: opened.attachments,
    }) });
    await savePart(deps, true);
    expect(openedOrigin(useAppStore.getState())?.origin).toBeNull();
  });

  it('図面の「取り込み直す」で選んだ原本を、開き直したときに確認する', async () => {
    const gateway = installGateway();
    const source = { sourceKind: 'part' as const, document: partNamed('原本', 1), attachments: emptyEmbeddedPartAttachments() };
    const embedded = await embedDrawingSource(emptyDrawingSourceLibrary(), source, '原本.pcad', '');
    const drawing = createDrawingDocument('図面', embedded.source);
    useAppStore.getState().openDrawing(drawing, { saved: true, sources: embedded.library });
    const { origin } = selectedBytesOrigin(writePcadFile(partNamed('原本', 2)));
    gateway.next = { name: '原本.pcad', bytes: writePcadFile(source.document), saveTargetToken: '原本.pcad', origin };
    await expect(refreshDrawingSource()).resolves.toBe(false);
    const bytes = await writeDrawingBundle(drawing, { source });
    gateway.next = { name: 'open.pcadd', bytes, saveTargetToken: 'open.pcadd' };
    await openPart(deps);
    await vi.waitFor(() => expect(useAppStore.getState().externalOriginMessage?.parameters?.warning).toBe(t('drawing.error.sourceUpdated')));
    expect(useAppStore.getState().drawing?.source.contentHash).toBe(drawing.source.contentHash);
    expectFreshAfterOpen('checked drawing');
  });

  it('図面の外へ出る相対パスを確認不能とし、抱き込みで開く', async () => {
    const gateway = installGateway();
    const source = { sourceKind: 'part' as const, document: partNamed('原本', 1) };
    const embedded = await embedDrawingSource(emptyDrawingSourceLibrary(), source, 'other.pcad', '../other.pcad');
    const bytes = await writeDrawingBundle(createDrawingDocument('図面', embedded.source), { source });
    gateway.next = { name: 'unsafe.pcadd', bytes, saveTargetToken: 'unsafe.pcadd' };
    await openPart(deps);
    await vi.waitFor(() => expect(useAppStore.getState().externalOriginMessage?.parameters?.warning).toBe(t('file.origin.drawingUnavailable')));
    expect(useAppStore.getState().drawing?.name).toBe('図面');
    expect(useAppStore.getState().externalOriginMessage?.parameters?.detail).toContain('元の部品・アセンブリを取り込み直す');
    expect(gateway.target).toBe('unsafe.pcadd');
  });

  it('Webで選んだファイルを許可の再要求なしに確認する', async () => {
    const name = 'part.pcad', file = new File([new Uint8Array([1, 2])], name);
    const queryPermission = vi.fn(() => Promise.resolve('granted'));
    const getFile = vi.fn(() => Promise.resolve(file));
    const choose = vi.fn(() => Promise.resolve([{ name, queryPermission, getFile }]));
    const picked = await openFileInBrowser(['pcad'], { showOpenFilePicker: choose });
    if (picked?.origin === undefined) throw new Error('No origin');
    queryPermission.mockResolvedValueOnce('prompt');
    await expect(picked.origin.read(new AbortController().signal)).resolves.toEqual({ status: 'unavailable', reason: 'permission' });
    expect(getFile).toHaveBeenCalledTimes(1);
    getFile.mockRejectedValueOnce(new DOMException('missing', 'NotFoundError'));
    await expect(picked.origin.read(new AbortController().signal)).resolves.toEqual({ status: 'missing' });
    expect(choose).toHaveBeenCalledTimes(1);
  });
});

// Explicit headless read boundary: retain the real IO readers and all existing expectations.
vi.mock('./pcadReadWorker.js', async importOriginal => {
  const actual = await importOriginal<typeof ImportedPcadReadWorkerTypes>();
  const io = await import('@pointercad/io');
  return { ...actual, readPcadRangesInWorker: async (kind: 'part', source: Parameters<typeof io.readPcadFromSource>[0]) => {
    if (kind !== 'part') throw new Error('Unexpected original kind');
    return { result: await io.readPcadFromSource(source) };
  }, readPcadInWorker: async (kind: 'part' | 'assembly' | 'drawing', bytes: Uint8Array) =>
    kind === 'part' ? io.readPcadFile(bytes) : kind === 'assembly'
      ? io.readDocumentBundle(bytes, 'assembly') : io.readDrawingBundle(bytes) };
});
