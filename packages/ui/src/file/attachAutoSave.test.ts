/**
 * 自動保存の見張りとクラッシュ復元の検査(計画書 docs/plans/P2-ソリッド基礎.md タスク24
 * 手順7、「検証」の表)。
 *
 * ブラウザの API は使わない。保管庫は記憶上の偽物、時計とタイマーは `packages/io` の
 * `createAutoSaver` の差し替え口から注入し、時間は手で進める。IndexedDB そのものの
 * 読み書きは Node では確かめられないので E2E(タスク27)へ送る
 * (docs/報告記録.md 2026-09-02 14:50 の④と同じ理由)。
 */

import { encodeSaveDocument, pcadWriteErrorFromDiagnostic, type PcadWriteDiagnostic, type SaveEncodingControl,
  AUTO_SAVE_INTERVAL_MS,
  PCAD_DOCUMENT_ENTRY,
  createAutoSaver,
  createMemoryAutoSaveStorage,
  readDocumentBundle,
  writeDocumentBundle,
  readPcadFile,
  serializeDocument,
  writePcadFile,
  type AutoSaveIdentity,
  type AutoSaveRecord,
  type AutoSaver,
  type AutoSaveStorage,
  type AutoSaveTimerHandle,
} from '@pointercad/io';
import {
  absoluteCoordinate,
  appendFeature,
  createEmptyPartDocument,
  createAssemblyDocument,
  createAssemblyDocumentBundle,
  createPartDocumentBundle,
  addComponent,
  createComponentFor,
  embedPart,
  EMPTY_PART_LIBRARY,
  emptyEmbeddedPartAttachments,
  createEmptySketchDocument,
  createPointFeature,
  replaceSketch,
  type PartDocument,
} from '@pointercad/model';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createInitialDocumentState } from '../store/initialDocumentState.js';
import { useAppStore } from '../store/useAppStore.js';
import {
  attachAutoSave,
  clearAutoSaveFailure,
  createAutoSaveStorageForBrowser,
  createUnsavedOnlyStorage,
  discardAutoSave,
  exportAutoSave,
  formatSavedAt,
  loadAutoSavePrompt,
  reportAutoSaveFailure,
  restoreAutoSave,
  startAutoSave,
  type VisibilityTarget,
} from './attachAutoSave.js';
import { PcadSaveWorkerError } from './pcadSaveWorker.js';
import { autoSaveFailureDetail, autoSaveVersionAction, documentSaveFailure, saveFailureDetail } from './saveWriteFailure.js';
import { t } from '../i18n/t.js';

/** 検査で保存時刻を固定する。 */
const SAVED_AT = '2026-09-03T09:30:00.000Z';
const FIXED_NOW = new Date(SAVED_AT).getTime();

/** 点を 1 つかいた部品。空の部品と中身が違うので「保存していない変更」になる。 */
function partWithPoint(): PartDocument {
  const sketch = createEmptySketchDocument();
  const drawn = appendFeature(sketch, createPointFeature(sketch, absoluteCoordinate(1, 2, 3)));
  return replaceSketch(createEmptyPartDocument(), drawn);
}

/** 待っている書き込みが片付くまで、いったん実行を手放す。 */
function flush(): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

interface ManualTimer {
  readonly schedule: (handler: () => void, ms: number) => AutoSaveTimerHandle;
  readonly cancel: (handle: AutoSaveTimerHandle) => void;
  /** 予約されたときの間隔(ミリ秒)を、予約された順に並べたもの。 */
  readonly scheduledMs: number[];
  /** 予約中の 1 件を実行する(自動保存は常に「次の 1 回」だけを予約する)。 */
  readonly fire: () => void;
  readonly pendingCount: () => number;
}

/** `setTimeout` / `clearTimeout` の代わりに注入する、手で進められる偽のタイマー。 */
function createManualTimer(): ManualTimer {
  let nextId = 0;
  const pending = new Map<number, () => void>();
  const scheduledMs: number[] = [];
  return {
    schedule: (handler, ms) => {
      const id = nextId;
      nextId += 1;
      pending.set(id, handler);
      scheduledMs.push(ms);
      return id;
    },
    cancel: (handle) => {
      if (typeof handle === 'number') {
        pending.delete(handle);
      }
    },
    scheduledMs,
    fire: () => {
      const [entry] = pending;
      if (entry === undefined) {
        return;
      }
      const [id, handler] = entry;
      pending.delete(id);
      handler();
    },
    pendingCount: () => pending.size,
  };
}

interface RecordingStorage {
  readonly storage: AutoSaveStorage;
  /** 書かれたものを書かれた順に並べたもの。 */
  readonly writes: AutoSaveRecord[];
  readonly clearCount: () => number;
  readonly stored: () => AutoSaveRecord | null;
}

/** 何回書かれたか・消されたかを数える記憶上の保管庫。 */
function createRecordingStorage(initial: AutoSaveRecord | null = null): RecordingStorage {
  let stored: AutoSaveRecord | null = initial;
  const writes: AutoSaveRecord[] = [];
  let clearCount = 0;
  return {
    storage: {
      read: () => Promise.resolve(stored),
      write: (record) => {
        writes.push(record);
        stored = record;
        return Promise.resolve();
      },
      clear: () => {
        clearCount += 1;
        stored = null;
        return Promise.resolve();
      },
    },
    writes,
    clearCount: () => clearCount,
    stored: () => stored,
  };
}

/** 画面の見え隠れを知らせる偽物。`hide` で `visibilitychange` を起こす。 */
interface FakeVisibility {
  readonly target: VisibilityTarget;
  readonly hide: () => void;
  readonly show: () => void;
  readonly listenerCount: () => number;
}

function createFakeVisibility(): FakeVisibility {
  const listeners = new Set<() => void>();
  let state = 'visible';
  const target: VisibilityTarget = {
    get visibilityState() {
      return state;
    },
    addEventListener: (_type, listener) => {
      listeners.add(listener);
    },
    removeEventListener: (_type, listener) => {
      listeners.delete(listener);
    },
  };
  const notify = (): void => {
    for (const listener of [...listeners]) {
      listener();
    }
  };
  return {
    target,
    hide: () => {
      state = 'hidden';
      notify();
    },
    show: () => {
      state = 'visible';
      notify();
    },
    listenerCount: () => listeners.size,
  };
}

/**
 * 検査用の控えを書く人。保管庫は**本番と同じように**「未保存のときだけ書く」包みを
 * 通し、時計とタイマーは差し替える。
 */
function createTestSaver(
  storage: AutoSaveStorage,
  timer: ManualTimer,
  identity?: AutoSaveIdentity,
): AutoSaver {
  return createAutoSaver({
    storage: createUnsavedOnlyStorage(storage),
    ...identity,
    now: () => FIXED_NOW,
    setTimeout: timer.schedule,
    clearTimeout: timer.cancel,
  });
}

/** 控え 1 件。中身は本物の `.pcad` にする(復元は「開く」と同じ経路を通るため)。 */
function recordOf(document: PartDocument, documentName = document.name): AutoSaveRecord {
  return { savedAt: SAVED_AT, bytes: writePcadFile(document, { savedAt: SAVED_AT }), documentName };
}

function firstRecord(records: readonly AutoSaveRecord[]): AutoSaveRecord {
  const record = records[0];
  if (record === undefined) {
    throw new Error('控えがありません');
  }
  return record;
}

/** ZIP の CRC-32。未来版の `document.json` を無圧縮 ZIP へ包むための検査用実装。 */
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) === 0 ? 0 : 0xedb88320);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** 1 エントリだけの無圧縮 ZIP。pcad の書式を変えず、未来の schema を作る検査に使う。 */
/**
 * `declaredExpanded` を省略すると `content.length`(正常な ZIP)。
 * P12-26 で「虚偽サイズ」「圧縮爆弾」の控えを作るときだけ、実際の長さと違う値を渡す
 * (CRC は常に実際の `content` から正しく計算するので、宣言サイズだけが嘘になる)。
 */
function storedZip(name: string, content: Uint8Array, declaredExpanded = content.length): Uint8Array {
  const nameBytes = new TextEncoder().encode(name);
  const localSize = 30 + nameBytes.length + content.length;
  const centralSize = 46 + nameBytes.length;
  const bytes = new Uint8Array(localSize + centralSize + 22);
  const view = new DataView(bytes.buffer);
  const checksum = crc32(content);

  view.setUint32(0, 0x04034b50, true);
  view.setUint16(4, 20, true);
  view.setUint16(6, 0x0800, true);
  view.setUint16(8, 0, true);
  view.setUint32(14, checksum, true);
  view.setUint32(18, content.length, true);
  view.setUint32(22, declaredExpanded, true);
  view.setUint16(26, nameBytes.length, true);
  bytes.set(nameBytes, 30);
  bytes.set(content, 30 + nameBytes.length);

  const central = localSize;
  view.setUint32(central, 0x02014b50, true);
  view.setUint16(central + 4, 20, true);
  view.setUint16(central + 6, 20, true);
  view.setUint16(central + 8, 0x0800, true);
  view.setUint16(central + 10, 0, true);
  view.setUint32(central + 16, checksum, true);
  view.setUint32(central + 20, content.length, true);
  view.setUint32(central + 24, declaredExpanded, true);
  view.setUint16(central + 28, nameBytes.length, true);
  bytes.set(nameBytes, central + 46);

  const end = central + centralSize;
  view.setUint32(end, 0x06054b50, true);
  view.setUint16(end + 8, 1, true);
  view.setUint16(end + 10, 1, true);
  view.setUint32(end + 12, centralSize, true);
  view.setUint32(end + 16, central, true);
  return bytes;
}

/** このアプリより新しい schema の、正しい ZIP で包まれた `.pcad`。 */
function futureRecord(document: PartDocument): AutoSaveRecord {
  const current = serializeDocument(document, { savedAt: SAVED_AT });
  const future = current.replace(/"schema"\s*:\s*\d+/, '"schema": 999');
  if (future === current) {
    throw new Error('schema was not found');
  }
  return {
    savedAt: SAVED_AT,
    bytes: storedZip(PCAD_DOCUMENT_ENTRY, new TextEncoder().encode(future)),
    documentName: '未来版の部品',
  };
}

/**
 * 圧縮爆弾: 宣言した展開後サイズ(1バイト)より、実際に入っている中身がずっと大きい控え
 * (P12-26。要件 NFR-RE-1・NFR-SE-1)。もっと大きな規模(512MiB 境界)の確認は
 * `packages/io/src/pcad/readArchiveAllocation.test.ts` 側で済んでいるので、ここでは
 * 確保前に安全に断られることと、控え・今の文書が変わらないことだけを確かめる。
 */
function zipBombRecord(): AutoSaveRecord {
  return {
    savedAt: SAVED_AT,
    bytes: storedZip(PCAD_DOCUMENT_ENTRY, new Uint8Array(4096).fill(48), 1),
    documentName: '圧縮爆弾の控え',
  };
}

/** 虚偽サイズ: 展開後の上限(512MiB、`packages/io/src/limits.ts`)を上回る値を宣言した控え。 */
function forgedSizeRecord(): AutoSaveRecord {
  return {
    savedAt: SAVED_AT,
    bytes: storedZip(PCAD_DOCUMENT_ENTRY, new TextEncoder().encode('{}'), 600 * 1024 * 1024),
    documentName: '虚偽サイズの控え',
  };
}

/** CRC不一致: 宣言サイズは正しいまま、中身だけが壊れている控え。 */
function crcMismatchRecord(): AutoSaveRecord {
  const content = serializeDocument(partWithPoint(), { savedAt: SAVED_AT });
  const bytes = storedZip(PCAD_DOCUMENT_ENTRY, new TextEncoder().encode(content));
  const dataStart = 30 + new TextEncoder().encode(PCAD_DOCUMENT_ENTRY).length;
  bytes[dataStart] = (bytes[dataStart] + 1) & 0xff; // 中身だけ変え、CRC欄は変えない
  return { savedAt: SAVED_AT, bytes, documentName: 'CRC不一致の控え' };
}

beforeEach(() => {
  useAppStore.setState({ ...createInitialDocumentState(), saveDocumentEncoder: encodeSaveDocument, recoverySaveState: null });
});

describe('復元用保存の進行状態', () => {
  it.each(['edit', 'switch', 'detach'])('圧縮中の%sを過去の成功で最新の控えありにしない', async kind => {
    useAppStore.setState({ assembly: null, drawing: null, activeDocumentId: crypto.randomUUID() });
    const storage = createMemoryAutoSaveStorage();
    let control: SaveEncodingControl | undefined;
    let finish: () => Promise<void> = () => Promise.resolve();
    const detach = startAutoSave({ storage, encodeSave: (input, current) => {
      control = current; current?.onProgress?.('compressing');
      return new Promise<Uint8Array>((resolve, reject) => {
        finish = async () => { try { resolve(await encodeSaveDocument(input)); } catch (error) { reject(error instanceof Error ? error : new Error(String(error))); } };
      });
    } });
    try {
      const original = partWithPoint(); useAppStore.getState().applyDocument(original);
      expect(useAppStore.getState().recoverySaveState?.stage).toBe('pending');
      const saving = useAppStore.getState().autoSaver?.saveNow(createPartDocumentBundle(original));
      expect(useAppStore.getState().recoverySaveState?.stage).toBe('compressing');
      if (kind === 'edit') useAppStore.getState().applyDocument({ ...original, name: '追加編集' });
      else if (kind === 'switch') useAppStore.getState().resetDocument(createEmptyPartDocument());
      else detach();
      const after = useAppStore.getState().recoverySaveState;
      control?.onProgress?.('compressing'); await finish(); await saving;
      if (kind === 'edit') {
        expect(useAppStore.getState().recoverySaveState?.stage).toBe('pending');
        const records = await storage.listRecords(); expect(records).toHaveLength(1);
        expect(readPcadFile(records[0].bytes)).toMatchObject({ ok: true, document: original });
      } else {
        expect(control?.signal?.aborted).toBe(true);
        expect(useAppStore.getState().recoverySaveState).toBe(after);
        expect(await storage.listRecords()).toHaveLength(0);
      }
    } finally { detach(); }
  });
});

describe('保管庫を選ぶ(§0.a-0.11)', () => {
  it('IndexedDB が無ければ unavailable の理由で失敗し、成功扱いにしない', async () => {
    const storage = createAutoSaveStorageForBrowser({});
    const record = recordOf(createEmptyPartDocument(), '部品1');

    await expect(storage.write(record)).rejects.toMatchObject({ reason: 'unavailable' });

    expect(await storage.read()).toBeNull();
  });

  it('IndexedDB があると判定しても実体が無ければ、書き込み失敗を隠さない', async () => {
    // 選ばれた保管庫は本物の globalThis.indexedDB を見に行く。Node には無いので
    // 選択に使った scope と実際の保存先は別なので、unavailable の理由で失敗する。
    const storage = createAutoSaveStorageForBrowser({ indexedDB: {} });

    await expect(storage.write(recordOf(createEmptyPartDocument(), '部品1'))).rejects.toMatchObject({
      reason: 'unavailable',
    });

    expect(await storage.read()).toBeNull();
  });
});

describe('文書の変化を見張る(FR-805)', () => {
  it('文書を変えずに時間を進めても控えを書かない', async () => {
    const recording = createRecordingStorage();
    const timer = createManualTimer();
    const detach = attachAutoSave({
      saver: createTestSaver(recording.storage, timer),
      visibility: null,
    });

    timer.fire();
    await flush();

    expect(recording.writes).toEqual([]);
    detach();
  });

  it('間隔が来るまでは控えを書かない(予約だけがある)', () => {
    const recording = createRecordingStorage();
    const timer = createManualTimer();
    const detach = attachAutoSave({
      saver: createTestSaver(recording.storage, timer),
      visibility: null,
    });

    useAppStore.getState().applyDocument(partWithPoint());

    expect(timer.scheduledMs).toEqual([AUTO_SAVE_INTERVAL_MS]);
    expect(timer.pendingCount()).toBe(1);
    expect(recording.writes).toEqual([]);
    detach();
  });

  it('文書を変えてから間隔が来ると 1 回だけ書き、控えから同じ部品が読める', async () => {
    const recording = createRecordingStorage();
    const timer = createManualTimer();
    const detach = attachAutoSave({
      saver: createTestSaver(recording.storage, timer),
      visibility: null,
    });
    const document = partWithPoint();

    useAppStore.getState().applyDocument(document);
    timer.fire();
    await flush();

    expect(recording.writes).toHaveLength(1);
    expect(recording.writes[0].savedAt).toBe(SAVED_AT);
    expect(recording.writes[0].documentName).toBe(document.name);
    const read = readPcadFile(recording.writes[0].bytes);
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.document).toEqual(document);
    }
    detach();
  });

  it('続けてもう一度間隔が来ても、変更が無ければ増えない', async () => {
    const recording = createRecordingStorage();
    const timer = createManualTimer();
    const detach = attachAutoSave({
      saver: createTestSaver(recording.storage, timer),
      visibility: null,
    });

    useAppStore.getState().applyDocument(partWithPoint());
    timer.fire();
    await flush();
    timer.fire();
    await flush();

    expect(recording.writes).toHaveLength(1);
    detach();
  });

  it('手で保存した後は、控えを作り直さない(次の起動で古いほうを勧めない)', async () => {
    const recording = createRecordingStorage();
    const timer = createManualTimer();
    const detach = attachAutoSave({
      saver: createTestSaver(recording.storage, timer),
      visibility: null,
    });
    const document = partWithPoint();

    useAppStore.getState().applyDocument(document);
    // 手で保存できた状態(savePart が呼ぶもの)。文書そのものは変わらない。
    useAppStore.getState().setFileState('部品1.pcad', document);
    timer.fire();
    await flush();

    expect(recording.writes).toEqual([]);
    detach();
  });

  it('見張りをやめると、以後は間隔が来ても書かない', async () => {
    const recording = createRecordingStorage();
    const timer = createManualTimer();
    const detach = attachAutoSave({
      saver: createTestSaver(recording.storage, timer),
      visibility: null,
    });

    useAppStore.getState().applyDocument(partWithPoint());
    detach();
    timer.fire();
    await flush();

    expect(recording.writes).toEqual([]);
    expect(timer.pendingCount()).toBe(0);
  });

  it('画面が隠れたとき、未保存の変更があれば間隔を待たずに書く', async () => {
    const recording = createRecordingStorage();
    const timer = createManualTimer();
    const visibility = createFakeVisibility();
    const detach = attachAutoSave({
      saver: createTestSaver(recording.storage, timer),
      visibility: visibility.target,
    });

    useAppStore.getState().applyDocument(partWithPoint());
    visibility.hide();
    await flush();

    expect(recording.writes).toHaveLength(1);
    detach();
    expect(visibility.listenerCount()).toBe(0);
  });

  it('画面が隠れても、未保存の変更が無ければ書かない', async () => {
    const recording = createRecordingStorage();
    const timer = createManualTimer();
    const visibility = createFakeVisibility();
    const detach = attachAutoSave({
      saver: createTestSaver(recording.storage, timer),
      visibility: visibility.target,
    });

    visibility.hide();
    await flush();

    expect(recording.writes).toEqual([]);
    detach();
  });
});

describe('起動時の案内(§2.9)', () => {
  it('控えがあれば、時刻と名前を案内へ入れる', async () => {
    const recording = createRecordingStorage(recordOf(partWithPoint(), '部品1'));
    const timer = createManualTimer();

    await loadAutoSavePrompt(createTestSaver(recording.storage, timer));

    expect(useAppStore.getState().restorePrompt).toEqual({
      savedAt: SAVED_AT,
      documentName: '部品1',
    });
  });

  it('控えが無ければ案内を出さない', async () => {
    const recording = createRecordingStorage();
    const timer = createManualTimer();

    await loadAutoSavePrompt(createTestSaver(recording.storage, timer));

    expect(useAppStore.getState().restorePrompt).toBeNull();
  });

  it('未来の schema の控えは捨てず、復元不可の理由を案内へ入れる', async () => {
    const future = futureRecord(partWithPoint());
    const recording = createRecordingStorage(future);
    const timer = createManualTimer();

    await loadAutoSavePrompt(createTestSaver(recording.storage, timer));

    expect(useAppStore.getState().restorePrompt).toEqual({
      savedAt: SAVED_AT,
      documentName: '未来版の部品',
      unrecoverable: true,
      reasonKey: 'file.error.tooNew',
    });
    expect(recording.clearCount()).toBe(0);
    expect(recording.stored()).toBe(future);
  });

  it('片付けの後に読み終わった結果では案内を出さない(StrictMode の二重実行)', async () => {
    const recording = createRecordingStorage(recordOf(partWithPoint(), '部品1'));
    const timer = createManualTimer();

    await loadAutoSavePrompt(createTestSaver(recording.storage, timer), {
      shouldApply: () => false,
    });

    expect(useAppStore.getState().restorePrompt).toBeNull();
  });
});

describe('案内の返事', () => {
  it('3欄つきの saver でも旧控えを復元し、復元元だけを残して案内の状態を片付ける', async () => {
    const document = partWithPoint();
    const storage = createMemoryAutoSaveStorage();
    await storage.write(recordOf(document, '旧控えの部品'));
    const saver = createTestSaver(storage, createManualTimer(), {
      kind: 'part', documentId: 'doc-1', sessionId: 'win-1',
    });
    await loadAutoSavePrompt(saver, { record: firstRecord(await storage.listRecords()) });

    expect(useAppStore.getState().restorePrompt).toEqual({
      savedAt: SAVED_AT,
      documentName: '旧控えの部品',
    });
    await restoreAutoSave(saver);

    const state = useAppStore.getState();
    expect(state.document).toEqual(document);
    expect(state.fileName).toBeNull();
    expect(state.savedDocument).toBeNull();
    expect(state.restorePrompt).toBeNull();
    expect(state.recoveryRecord).toBeNull();
    expect(await storage.listRecords()).toHaveLength(1);
  });

  it('3欄つきの saver でも案内に出した旧控えを破棄する', async () => {
    const storage = createMemoryAutoSaveStorage();
    await storage.write(recordOf(partWithPoint(), '旧控えの部品'));
    const saver = createTestSaver(storage, createManualTimer(), {
      kind: 'part', documentId: 'doc-1', sessionId: 'win-1',
    });
    await loadAutoSavePrompt(saver, { record: firstRecord(await storage.listRecords()) });

    await discardAutoSave(saver);

    expect(await storage.listRecords()).toEqual([]);
    expect(useAppStore.getState().restorePrompt).toBeNull();
  });

  it('自分の控えと旧控えがあるときは、案内に出した最新の旧控えだけを破棄する', async () => {
    const storage = createMemoryAutoSaveStorage();
    const own = {
      ...recordOf(partWithPoint(), '自分の控え'),
      kind: 'part' as const,
      documentId: 'doc-1',
      sessionId: 'win-1',
    };
    const legacy = {
      ...recordOf(partWithPoint(), '最新の旧控え'),
      savedAt: '2026-09-03T10:30:00.000Z',
    };
    await storage.write(own);
    await storage.write(legacy);
    const saver = createTestSaver(storage, createManualTimer(), {
      kind: 'part', documentId: 'doc-1', sessionId: 'win-1',
    });
    await loadAutoSavePrompt(saver, { record: firstRecord(await storage.listRecords()) });

    await discardAutoSave(saver);

    expect(await storage.listRecords()).toEqual([own]);
    expect(useAppStore.getState().restorePrompt).toBeNull();
  });

  it('「復元する」で控えの部品が入り、案内が閉じる', async () => {
    const document = partWithPoint();
    const recording = createRecordingStorage(recordOf(document, '部品1'));
    const timer = createManualTimer();
    const saver = createTestSaver(recording.storage, timer);
    await loadAutoSavePrompt(saver);

    await restoreAutoSave(saver);

    const state = useAppStore.getState();
    expect(state.document).toEqual(document);
    expect(state.restorePrompt).toBeNull();
    // 控えはファイルに書いたものとは限らないので、未保存の部品として扱う。
    expect(state.fileName).toBeNull();
    expect(state.savedDocument).toBeNull();
    // 破棄を選ぶまで控えは残す(復元した直後にもう一度落ちても始められるように)。
    expect(recording.stored()).not.toBeNull();
  });

  it('読めた控えを復元すると、前の文書の保存先を1回解除する', async () => {
    const recording = createRecordingStorage(recordOf(partWithPoint(), '部品1'));
    const timer = createManualTimer();
    const saver = createTestSaver(recording.storage, timer);
    let clearSaveTargetCount = 0;
    useAppStore.getState().setFileGateway({
      openPcad: () => Promise.resolve(null),
      savePcad: () => Promise.resolve(null),
      hasSaveTarget: () => false,
      clearSaveTarget: () => {
        clearSaveTargetCount += 1;
      },
    });

    await restoreAutoSave(saver);

    expect(clearSaveTargetCount).toBe(1);
  });

  it('「復元する」を押したときに控えが消えていれば、案内を閉じるだけ', async () => {
    const recording = createRecordingStorage();
    const timer = createManualTimer();
    const saver = createTestSaver(recording.storage, timer);
    useAppStore.getState().setRestorePrompt({ savedAt: SAVED_AT, documentName: '部品1' });

    const before = useAppStore.getState().document;

    await restoreAutoSave(saver);

    const state = useAppStore.getState();
    expect(state.restorePrompt).toBeNull();
    expect(state.document).toBe(before);
    expect(state.document).toEqual({ ...createEmptyPartDocument(), id: before.id });
  });

  it('読めない控えに復元を試しても消さず、復元不可の案内を保つ', async () => {
    const future = futureRecord(partWithPoint());
    const recording = createRecordingStorage(future);
    const timer = createManualTimer();
    const saver = createTestSaver(recording.storage, timer);

    await restoreAutoSave(saver);

    expect(recording.clearCount()).toBe(0);
    expect(recording.stored()).toBe(future);
    expect(useAppStore.getState().restorePrompt).toMatchObject({
      unrecoverable: true,
      reasonKey: 'file.error.tooNew',
    });
  });

  it('読めない控えを復元しても、前の文書の保存先を解除しない', async () => {
    const recording = createRecordingStorage(futureRecord(partWithPoint()));
    const timer = createManualTimer();
    const saver = createTestSaver(recording.storage, timer);
    let clearSaveTargetCount = 0;
    useAppStore.getState().setFileGateway({
      openPcad: () => Promise.resolve(null),
      savePcad: () => Promise.resolve(null),
      hasSaveTarget: () => false,
      clearSaveTarget: () => {
        clearSaveTargetCount += 1;
      },
    });

    await restoreAutoSave(saver);

    expect(clearSaveTargetCount).toBe(0);
  });

  it.each([
    ['圧縮爆弾(宣言よりずっと大きく展開される控え)', zipBombRecord] as const,
    ['虚偽サイズ(展開後の上限を超える値を宣言した控え)', forgedSizeRecord] as const,
    ['CRC不一致(宣言サイズは正しいが中身が壊れた控え)', crcMismatchRecord] as const,
  ])('%s に復元を試みても、控えを消さず、今の文書も変えない(P12-26)', async (_label, makeRecord) => {
    const record = makeRecord();
    const recording = createRecordingStorage(record);
    const timer = createManualTimer();
    const saver = createTestSaver(recording.storage, timer);
    const before = useAppStore.getState().document;

    await restoreAutoSave(saver);

    // 控えは破棄を選ぶまで残す(復元できないまま消すと、直せる望みも無くなる)。
    expect(recording.clearCount()).toBe(0);
    expect(recording.stored()).toBe(record);
    // 読めなかった控えを部品として適用しないので、今の文書は変わらない(NFR-RE-1)。
    expect(useAppStore.getState().document).toBe(before);
    expect(useAppStore.getState().restorePrompt).toMatchObject({
      unrecoverable: true,
      reasonKey: 'file.error.corrupted',
    });
  });

  it('「控えを書き出す」は元のバイト列を既存の pcad 保存口へそのまま渡す', async () => {
    const future = futureRecord(partWithPoint());
    const recording = createRecordingStorage(future);
    const timer = createManualTimer();
    const saver = createTestSaver(recording.storage, timer);
    const written: { readonly name: string; readonly kind: string; readonly bytes: Uint8Array }[] = [];
    useAppStore.getState().setFileGateway({
      openPcad: () => Promise.resolve(null),
      savePcad: () => Promise.resolve(null),
      hasSaveTarget: () => false,
      saveFileAs: (name, kind, bytes) => {
        written.push({ name, kind, bytes });
        return Promise.resolve(true);
      },
    });

    await exportAutoSave(saver);

    expect(written).toEqual([
      { name: '未来版の部品.pcad', kind: 'pcad', bytes: future.bytes },
    ]);
    expect(written[0]?.bytes).toBe(future.bytes);
    expect(recording.clearCount()).toBe(0);
    expect(recording.stored()).toBe(future);
    expect(useAppStore.getState().fileMessage).toEqual({
      key: 'restore.exported',
      failed: false,
    });
  });

  it('「破棄する」で控えが消え、案内が閉じる', async () => {
    const recording = createRecordingStorage(recordOf(partWithPoint(), '部品1'));
    const timer = createManualTimer();
    const saver = createTestSaver(recording.storage, timer);
    await loadAutoSavePrompt(saver);

    await discardAutoSave(saver);

    expect(recording.clearCount()).toBe(1);
    expect(recording.stored()).toBeNull();
    expect(useAppStore.getState().restorePrompt).toBeNull();
  });
});

describe('起動時の配線', () => {
  it('控えを書く人をストアへ差し出し、片付けで取り下げる', async () => {
    const recording = createRecordingStorage();
    const timer = createManualTimer();
    const saver = createTestSaver(recording.storage, timer);

    const detach = startAutoSave({ saver });
    expect(useAppStore.getState().autoSaver).toBe(saver);
    await flush();

    detach();
    expect(useAppStore.getState().autoSaver).toBeNull();
    expect(timer.pendingCount()).toBe(0);
  });

  it('自動保存の失敗を帯へ入れ、次の成功で古い失敗だけを消す', () => {
    reportAutoSaveFailure();

    expect(useAppStore.getState().fileMessage).toEqual({
      key: 'autoSave.failed',
      failed: true,
    });

    clearAutoSaveFailure();
    expect(useAppStore.getState().fileMessage).toBeNull();
  });
});

describe('文書・窓ごとのアセンブリの控え', () => {
  it.each(['open', 'new'] as const)('assembly から part の %s で saver を1回だけ切り替え、旧文書へ保存しない', async (action) => {
    const storage = createMemoryAutoSaveStorage();
    const timer = createManualTimer();
    const assembly = createAssemblyDocument('assembly');
    useAppStore.getState().openAssembly(assembly);
    useAppStore.getState().applyAssembly({ ...assembly, name: 'edited' });
    const oldId = useAppStore.getState().activeDocumentId;
    const created: AutoSaver[] = [];
    const detach = startAutoSave({ storage, sessionId: 'window-A', createSaver: (options) => {
      const saver = createAutoSaver({ ...options, setTimeout: timer.schedule, clearTimeout: timer.cancel });
      created.push(saver);
      return saver;
    } });
    const stop = vi.spyOn(created[0], 'stop');
    const markOld = vi.spyOn(created[0], 'markDirty');
    const document = partWithPoint();
    try {
      const store = useAppStore.getState();
      if (action === 'open') store.applyDocument(document, { replacesDocument: true });
      else store.resetDocument(document);
      expect(stop).toHaveBeenCalledOnce();
      expect(markOld).not.toHaveBeenCalled();
      expect(created).toHaveLength(2);
      expect(timer.pendingCount()).toBe(1);
      const newId = useAppStore.getState().activeDocumentId;
      expect(newId).not.toBe(oldId);
      timer.fire();
      await vi.waitFor(async () => expect(await storage.listRecords()).toHaveLength(1));
      const [record] = await storage.listRecords();
      expect(record).toMatchObject({ kind: 'part', documentId: newId, sessionId: 'window-A' });
      const outcome = await readDocumentBundle(record.bytes, 'part');
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) throw new Error('part required');
      expect(outcome.bundle.document).toEqual(document);
    } finally {
      detach();
      stop.mockRestore();
      markOld.mockRestore();
    }
    expect(timer.pendingCount()).toBe(0);
  });

  it('文書切替で旧 saver を停止し、新しい kind / documentId / sessionId へ保存する', async () => {
    const storage = createMemoryAutoSaveStorage();
    const timer = createManualTimer();
    const created: AutoSaver[] = [];
    const detach = startAutoSave({ storage, sessionId: 'window-A', createSaver: (options) => {
      const saver = createAutoSaver({ ...options, setTimeout: timer.schedule, clearTimeout: timer.cancel });
      created.push(saver);
      return saver;
    } });
    const first = created[0];
    const stop = vi.spyOn(first, 'stop');
    const embedded = await embedPart(EMPTY_PART_LIBRARY, createEmptyPartDocument(), 'a.pcad', './a.pcad', {
      attachments: { ...emptyEmbeddedPartAttachments(), shapes: new Map([['shape', Uint8Array.of(3)]]) },
    });
    const empty = createAssemblyDocument('assembly');
    useAppStore.getState().openAssembly(empty);
    const identity = useAppStore.getState().activeDocumentId;
    const document = addComponent(empty, createComponentFor(empty, { kind: 'part', partRef: embedded.partRef }));
    useAppStore.getState().applyAssembly(document, embedded.library);
    expect(stop).toHaveBeenCalledOnce();
    expect(created).toHaveLength(2);
    await useAppStore.getState().autoSaver?.saveNow(createAssemblyDocumentBundle(document, embedded.library));
    const records = await storage.listRecords();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ kind: 'assembly', documentId: identity, sessionId: 'window-A' });
    const outcome = await readDocumentBundle(records[0].bytes, 'assembly');
    expect(outcome.ok).toBe(true);
    if (!outcome.ok || outcome.bundle.kind !== 'assembly') throw new Error('assembly required');
    expect(outcome.bundle.embeddedDocuments.get(embedded.partRef)?.attachments.shapes.get('shape')).toEqual(Uint8Array.of(3));
    useAppStore.getState().undo();
    expect(useAppStore.getState().activeDocumentId).toBe(identity);
    expect(created).toHaveLength(2);
    detach();
    expect(timer.pendingCount()).toBe(0);
  });


  it('drag previewはdirty通知せず、確定文書だけを控えへ書く', async () => {
    const recording = createRecordingStorage();
    const timer = createManualTimer();
    const document = createAssemblyDocument('drag autosave');
    useAppStore.getState().openAssembly(document);
    const state = useAppStore.getState();
    const saver = createTestSaver(recording.storage, timer, {
      kind: 'assembly',
      documentId: state.activeDocumentId,
      sessionId: 'window-drag',
    });
    const markDirty = vi.spyOn(saver, 'markDirty');
    const detach = attachAutoSave({ saver });
    const pendingBeforePreview = timer.pendingCount();
    try {
      useAppStore.setState({
        assemblyDragOverlay: {
          document,
          library: state.assemblyLibrary,
          documentId: state.activeDocumentId,
          version: state.documentVersion,
          generation: state.requestedGeneration,
          placements: new Map(),
          validatedIds: [],
        },
        assemblyDragNotice: 'dragging',
      });
      expect(markDirty).not.toHaveBeenCalled();
      expect(timer.pendingCount()).toBe(pendingBeforePreview);

      const committed = { ...document, name: 'drag committed' };
      useAppStore.getState().applyAssembly(committed);
      expect(markDirty).toHaveBeenCalledTimes(1);
      expect(timer.pendingCount()).toBe(pendingBeforePreview);
      timer.fire();
      await vi.waitFor(() => expect(recording.writes).toHaveLength(1));
      const record = recording.writes[0];
      expect(record).toMatchObject({ kind: 'assembly', documentId: state.activeDocumentId,
        sessionId: 'window-drag' });
      const outcome = await readDocumentBundle(record.bytes, 'assembly');
      if (!outcome.ok || outcome.bundle.kind !== 'assembly') throw new Error('assembly required');
      expect(outcome.bundle.document).toEqual(committed);
      expect(Object.hasOwn(outcome.bundle.document, 'assemblyDragOverlay')).toBe(false);
    } finally {
      detach();
      markDirty.mockRestore();
    }
  });

  it('part と assembly、別の窓の控えを区別し、assembly だけを復元する', async () => {
    const storage = createMemoryAutoSaveStorage();
    const document = createAssemblyDocument('recover');
    const records: AutoSaveRecord[] = [
      { kind: 'part', documentId: 'same-id', sessionId: 'window-old', savedAt: SAVED_AT,
        documentName: 'part', bytes: await writeDocumentBundle(createPartDocumentBundle(partWithPoint())) },
      { kind: 'assembly', documentId: 'same-id', sessionId: 'window-old', savedAt: SAVED_AT,
        documentName: document.name, bytes: await writeDocumentBundle(createAssemblyDocumentBundle(document)) },
    ];
    for (const record of records) await storage.write(record);
    useAppStore.getState().openAssembly(createAssemblyDocument('new'));
    const timer = createManualTimer();
    const detach = startAutoSave({ storage, sessionId: 'window-new', createSaver: (options) =>
      createAutoSaver({ ...options, setTimeout: timer.schedule, clearTimeout: timer.cancel }) });
    await vi.waitFor(() => expect(useAppStore.getState().recoveryRecord?.kind).toBe('assembly'));
    const saver = useAppStore.getState().autoSaver;
    if (saver === null) throw new Error('saver required');
    await restoreAutoSave(saver);
    expect(useAppStore.getState().assembly).toEqual(document);
    expect(await storage.listRecords()).toHaveLength(2);
    detach();
  });

  it('壊れた assembly の控えは理由を示して保持し、指定した窓の控えだけ破棄する', async () => {
    const storage = createMemoryAutoSaveStorage();
    const record: AutoSaveRecord = { kind: 'assembly', documentId: 'd', sessionId: 's1',
      documentName: 'broken', savedAt: SAVED_AT, bytes: Uint8Array.of(0) };
    await storage.write(record);
    await storage.write({ ...record, sessionId: 's2' });
    const saver = createAutoSaver({ storage, kind: 'assembly', documentId: 'd', sessionId: 's1' });
    await loadAutoSavePrompt(saver);
    expect(useAppStore.getState().restorePrompt?.unrecoverable).toBe(true);
    await restoreAutoSave(saver);
    expect(await storage.listRecords()).toHaveLength(2);
    await discardAutoSave(saver);
    expect((await storage.listRecords()).map((entry) => entry.sessionId)).toEqual(['s2']);
    saver.stop();
  });
});

describe('控えの時刻の見せ方', () => {
  it('その場所の時計の読みで「2026/09/03 18:30」の形にする', () => {
    expect(formatSavedAt('2026-09-03T18:30:00')).toBe('2026/09/03 18:30');
  });

  it('世界共通の書き方(末尾が Z)も同じ形になる', () => {
    expect(formatSavedAt(SAVED_AT)).toMatch(/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/);
  });

  it('読み取れない文字列はそのまま返す(案内を出せないよりはまし)', () => {
    expect(formatSavedAt('いつか')).toBe('いつか');
  });
});


describe('保存間隔の変更は現在の文書の保存キューへ接続する', () => {
  it('文書と保存処理を保ったまま間隔を更新し、他の設定や再通知で時刻を延ばさない', async () => {
    const previousSettings = useAppStore.getState().displaySettings;
    useAppStore.getState().setDisplaySettings({ ...previousSettings, autoSaveIntervalMs: 300_000 });
    const storage = createMemoryAutoSaveStorage(), timer = createManualTimer(), created: AutoSaver[] = [];
    const detach = startAutoSave({ storage, sessionId: 'interval-window', createSaver: options => {
      const saver = createAutoSaver({ ...options, setTimeout: timer.schedule, clearTimeout: timer.cancel });
      created.push(saver); return saver;
    } });
    try {
      const document = partWithPoint(); useAppStore.getState().applyDocument(document);
      const original = useAppStore.getState(), saver = original.autoSaver;
      const version = original.documentVersion, identity = original.activeDocumentId;
      const generation = original.requestedGeneration;
      const writes = timer.scheduledMs.length;
      original.setDisplaySettings({ ...original.displaySettings, autoSaveIntervalMs: 60_000 });
      expect(useAppStore.getState().autoSaver).toBe(saver); expect(created).toHaveLength(1);
      expect(timer.scheduledMs.slice(writes)).toEqual([60_000]); expect(timer.pendingCount()).toBe(1);
      const current = useAppStore.getState();
      current.setDisplaySettings({ ...current.displaySettings, theme: 'light' });
      useAppStore.getState().setDisplaySettings({ ...useAppStore.getState().displaySettings });
      expect(timer.scheduledMs.slice(writes)).toEqual([60_000]);
      expect(useAppStore.getState().documentVersion).toBe(version);
      expect(useAppStore.getState().activeDocumentId).toBe(identity);
      expect(useAppStore.getState().requestedGeneration).toBe(generation);
      timer.fire(); await vi.waitFor(async () => expect(await storage.listRecords()).toHaveLength(1));
      const [record] = await storage.listRecords();
      const opened = readPcadFile(record.bytes);
      if (!opened.ok || opened.kind !== 'part') throw new Error('保存した部品を読み取れません');
      expect(opened.document).toEqual(document);
    } finally { detach(); useAppStore.getState().setDisplaySettings(previousSettings); }
    expect(timer.pendingCount()).toBe(0);
  });

  it('間隔を変えた直後に別の文書を開いても、旧控えと新しい文書の保存先を混ぜない', async () => {
    const previousSettings = useAppStore.getState().displaySettings;
    useAppStore.getState().setDisplaySettings({ ...previousSettings, autoSaveIntervalMs: 300_000 });
    const storage = createMemoryAutoSaveStorage(), timer = createManualTimer();
    const detach = startAutoSave({ storage, sessionId: 'interval-switch', createSaver: options =>
      createAutoSaver({ ...options, setTimeout: timer.schedule, clearTimeout: timer.cancel }) });
    try {
      const old = partWithPoint(); useAppStore.getState().applyDocument(old);
      const oldState = useAppStore.getState(), oldId = oldState.activeDocumentId;
      await oldState.autoSaver?.saveNow(createPartDocumentBundle(old));
      const [preserved] = await storage.listRecords();
      oldState.setDisplaySettings({ ...oldState.displaySettings, autoSaveIntervalMs: 60_000 });
      const assembly = createAssemblyDocument('間隔変更後の組立'); useAppStore.getState().openAssembly(assembly);
      const edited = { ...assembly, name: '変更した組立' }; useAppStore.getState().applyAssembly(edited);
      const nextId = useAppStore.getState().activeDocumentId;
      expect(nextId).not.toBe(oldId); expect(timer.pendingCount()).toBe(1); expect(timer.scheduledMs.at(-1)).toBe(60_000);
      timer.fire(); await vi.waitFor(async () => expect(await storage.listRecords()).toHaveLength(2));
      const records = await storage.listRecords();
      expect(records.find(record => record.documentId === oldId)).toEqual(preserved);
      const current = records.find(record => record.documentId === nextId);
      if (current === undefined) throw new Error('新しい文書の控えがありません');
      const opened = await readDocumentBundle(current.bytes, 'assembly');
      if (!opened.ok || opened.bundle.kind !== 'assembly') throw new Error('組立を開けません');
      expect(opened.bundle.document).toEqual(edited);
    } finally { detach(); useAppStore.getState().setDisplaySettings(previousSettings); }
  });
});

it('fresh autosave module import requires no entropy and failed start has no saver or storage effects', async () => {
  // Keep the real already-created store while isolating only module lifetime identity.
  const store = useAppStore;
  const storage = createMemoryAutoSaveStorage();
  const listRecords = vi.spyOn(storage, 'listRecords');
  const write = vi.spyOn(storage, 'write');
  const createSaver = vi.fn((options: Parameters<typeof createAutoSaver>[0]) => createAutoSaver(options));
  const before = store.getState();
  vi.resetModules();
  vi.doMock('../store/useAppStore.js', () => ({ useAppStore: store }));
  vi.stubGlobal('crypto', {});
  try {
    const fresh = await import('./attachAutoSave.js');
    expect(store.getState()).toBe(before);
    expect(store.getState()).toEqual(before);
    expect(listRecords).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    const stop = fresh.startAutoSave({ storage, createSaver });
    expect(createSaver).not.toHaveBeenCalled();
    expect(listRecords).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(store.getState()).toEqual({ ...before, fileMessage: {
      key: 'autoSave.failed', failed: true, detail: 'Secure document identity is unavailable' } });
    const failed = store.getState();
    stop();
    expect(store.getState()).toBe(failed);
    expect(createSaver).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    vi.doUnmock('../store/useAppStore.js');
    vi.resetModules();
  }
});

it('actual autosave restore failure retains old authored/runtime owner, recovery bytes and storage', async () => {
  const recovered = partWithPoint();
  const storage = createMemoryAutoSaveStorage();
  await storage.write(recordOf(recovered, 'Recovery source'));
  const saver = createTestSaver(storage, createManualTimer());
  await loadAutoSavePrompt(saver, { record: firstRecord(await storage.listRecords()) });
  const records = await storage.listRecords();
  const before = useAppStore.getState();
  const clearSaveTarget = vi.fn();
  useAppStore.setState({ fileGateway: { ...before.fileGateway, clearSaveTarget } });
  const owner = useAppStore.getState();
  vi.stubGlobal('crypto', {});
  try {
    await restoreAutoSave(saver);
    expect(clearSaveTarget).not.toHaveBeenCalled();
    expect(useAppStore.getState()).toEqual({ ...owner, fileMessage: {
      key: 'autoSave.failed', failed: true, detail: 'Secure document identity is unavailable' } });
    expect(await storage.listRecords()).toEqual(records);
    expect(useAppStore.getState().restorePrompt).toBe(owner.restorePrompt);
    expect(useAppStore.getState().recoveryRecord).toBe(owner.recoveryRecord);
  } finally { vi.unstubAllGlobals(); }
});

// Explicit headless read boundary: retain the real IO readers and all existing expectations.
vi.mock('./pcadReadWorker.js', async importOriginal => {
  const actual = await importOriginal<typeof recoveryReadHost>();
  const io = await import('@pointercad/io');
  return { ...actual, readPcadInWorker: async (kind: 'part' | 'assembly' | 'drawing', bytes: Uint8Array) =>
    kind === 'part' ? io.readPcadFile(bytes) : kind === 'assembly'
      ? io.readDocumentBundle(bytes, 'assembly') : io.readDrawingBundle(bytes) };
});

import * as recoveryReadHost from './pcadReadWorker.js';
import type { PcadReadRequest } from './pcadReadProtocol.js';

function recoveryReadHarness() {
  const probes: { port: recoveryReadHost.PcadReadWorkerPort; request: PcadReadRequest | null;
    late: recoveryReadHost.PcadReadWorkerPort['onmessage']; terminate: ReturnType<typeof vi.fn> }[] = [];
  const read = recoveryReadHost.createPcadFileReader(() => {
    const terminate = vi.fn();
    const probe: (typeof probes)[number] = { request: null, late: null, terminate,
      port: { onmessage: null, onerror: null, onmessageerror: null, terminate, postMessage: (request, transfer) => {
        probe.request = structuredClone(request, { transfer }); probe.late = probe.port.onmessage;
      } } };
    probes.push(probe); return probe.port;
  });
  const spy = vi.spyOn(recoveryReadHost, 'readPcadInWorker').mockImplementation(read);
  return { spy, async posted(index = 0) {
    await vi.waitFor(() => { expect(probes[index]?.request).toBeTruthy(); });
    return probes[index];
  } };
}
function retainedRecoveryState() {
  const s = useAppStore.getState();
  return [s.activeDocumentId, s.document, s.undoStack, s.assembly, s.assemblyLibrary, s.assemblyUndoStack,
    s.drawing, s.drawingSources, s.drawingUndoStack, s.importedShapes, s.importedMeshes, s.canvases, s.drawingImportedShapes,
    s.fileName, s.savedDocument, s.assemblyFileName, s.savedAssembly, s.drawingFileName, s.savedDrawing, s.fileGateway];
}
function expectRetainedRecoveryState(expected: ReturnType<typeof retainedRecoveryState>): void {
  retainedRecoveryState().forEach((value, index) => expect(value).toBe(expected[index]));
}
async function lifecycleRecoveryRecord(kind: 'part' | 'assembly' | 'drawing'): Promise<AutoSaveRecord> {
  const io = await import('@pointercad/io'), model = await import('@pointercad/model');
  const part = { ...model.createEmptyPartDocument(), name: 'recovered' };
  if (kind === 'part') return { kind, savedAt: SAVED_AT, documentName: 'recovered', bytes: io.writePcadFile(part) };
  if (kind === 'assembly') return { kind, savedAt: SAVED_AT, documentName: 'recovered', bytes:
    await io.writeDocumentBundle(model.createAssemblyDocumentBundle(model.createAssemblyDocument('recovered'))) };
  const source = { sourceKind: 'part' as const, document: part };
  const embedded = await model.embedDrawingSource(model.emptyDrawingSourceLibrary(), source, 'source.pcad', '');
  return { kind, savedAt: SAVED_AT, documentName: 'recovered', bytes: await io.writeDrawingBundle(
    model.createDrawingDocument('recovered', embedded.source), { source }) };
}
async function recoveryLifecycleReply(request: PcadReadRequest) {
  const io = await import('@pointercad/io');
  return { id: request.id, kind: request.kind, result: request.kind === 'part' ? io.readPcadFile(request.bytes)
    : request.kind === 'assembly' ? await io.readDocumentBundle(request.bytes, 'assembly') : await io.readDrawingBundle(request.bytes) };
}

describe('E04 recovery lifecycle through the real asynchronous host', () => {
  for (const kind of ['part', 'assembly', 'drawing'] as const) {
    for (const event of ['normal', 'edit', 'switch', 'discard', 'dispose', 'newRead', 'error', 'failure', 'terminate'] as const) {
      it(`${kind}: ${event} owns prompt/restore reads and never applies a cancelled or late result`, async () => {
        const record = await lifecycleRecoveryRecord(kind), original = record.bytes.slice(), harness = recoveryReadHarness();
        const clearSaveTarget = vi.fn(), confirmSaveTarget = vi.fn(() => Promise.resolve());
        useAppStore.setState({ fileGateway: { openPcad: () => Promise.resolve(null), savePcad: () => Promise.resolve(null),
          hasSaveTarget: () => true, clearSaveTarget, confirmSaveTarget } });
        useAppStore.getState().applyDocument({ ...useAppStore.getState().document, name: 'old' });
        useAppStore.getState().addImportedAttachments(new Map([['old-shape', Uint8Array.of(7, 8)]]), new Map());
        const discard = vi.fn(() => Promise.resolve());
        const saver: AutoSaver = { markDirty: () => undefined, saveNow: () => Promise.resolve(), stop: () => undefined,
          readLatest: () => Promise.resolve(record), discard };
        let stop: (() => void) | null = null;
        try {
          const prompting = event === 'dispose' ? null : loadAutoSavePrompt(saver, { record });
          if (event === 'dispose') stop = startAutoSave({ saver });
          const prompt = await harness.posted();
          if (prompt.request === null) throw new Error('Prompt read missing');
          prompt.port.onmessage?.(new MessageEvent('message', { data: await recoveryLifecycleReply(prompt.request) }));
          if (prompting !== null) await prompting;
          else await vi.waitFor(() => { expect(useAppStore.getState().restorePrompt).not.toBeNull(); });
          expect(prompt.terminate).toHaveBeenCalledTimes(1);
          let applications = 0;
          const unsubscribe = useAppStore.subscribe((next, previous) => {
            if (kind === 'part' ? next.document !== previous.document : kind === 'assembly'
              ? next.assembly !== previous.assembly : next.drawing !== previous.drawing) applications += 1;
          });
          try {
            const restoring = restoreAutoSave(saver), probe = await harness.posted(1);
            if (probe.request === null) throw new Error('Restore read missing');
            const reply = await recoveryLifecycleReply(probe.request);
            let expected = retainedRecoveryState();
            if (event === 'edit') {
              useAppStore.getState().applyDocument({ ...useAppStore.getState().document, name: 'edited while restoring' });
              expected = retainedRecoveryState(); applications = 0;
            } else if (event === 'switch') {
              useAppStore.getState().resetDocument(createEmptyPartDocument()); expected = retainedRecoveryState(); applications = 0;
            } else if (event === 'discard') { await discardAutoSave(saver); expected = retainedRecoveryState(); }
            else if (event === 'dispose') { stop?.(); stop = null; }
            else if (event === 'newRead') {
              const nextRestoring = restoreAutoSave(saver), next = await harness.posted(2);
              if (next.request === null) throw new Error('Next restore read missing');
              next.port.onmessage?.(new MessageEvent('message', { data: await recoveryLifecycleReply(next.request) }));
              await nextRestoring; expected = retainedRecoveryState();
              expect(next.terminate).toHaveBeenCalledTimes(1);
            } else if (event === 'error') probe.port.onmessageerror?.(new MessageEvent('messageerror'));
            else if (event === 'failure') probe.port.onmessage?.(new MessageEvent('message', { data: {
              id: probe.request.id, kind, result: { ok: false, error: { code: 'notZip', message: 'archiveUnreadable', reason: 'archiveUnreadable', parameters: {} } },
            } }));
            else {
              if (event === 'terminate') probe.terminate.mockImplementation(() => { throw new Error('termination failed'); });
              probe.port.onmessage?.(new MessageEvent('message', { data: reply }));
            }
            await restoring;
            if (event === 'normal') expected = retainedRecoveryState();
            expect(probe.terminate).toHaveBeenCalledTimes(1);
            const promptAfter = useAppStore.getState().restorePrompt, recordAfter = useAppStore.getState().recoveryRecord;
            probe.late?.(new MessageEvent('message', { data: reply }));
            expectRetainedRecoveryState(expected);
            expect(useAppStore.getState().restorePrompt).toBe(promptAfter); expect(useAppStore.getState().recoveryRecord).toBe(recordAfter);
            expect(applications).toBe(event === 'normal' || event === 'newRead' ? 1 : 0);
            expect(confirmSaveTarget).not.toHaveBeenCalled();
            if (event !== 'normal' && event !== 'newRead' && event !== 'switch') expect(clearSaveTarget).not.toHaveBeenCalled();
            if (event === 'failure') expect(promptAfter?.unrecoverable).toBe(true);
            if (event === 'discard') { expect(discard).toHaveBeenCalledOnce(); expect(promptAfter).toBeNull(); }
            expect(record.bytes.byteLength).toBe(original.length); expect(record.bytes).toEqual(original);
          } finally { unsubscribe(); }
        } finally { stop?.(); harness.spy.mockRestore(); }
      });
    }
  }
});

describe('保存の例外が運ぶ符号の文', () => {
  const carried = (diagnostic: PcadWriteDiagnostic): PcadSaveWorkerError => new PcadSaveWorkerError('rejected', 'raw detail', false,
    { cause: pcadWriteErrorFromDiagnostic(diagnostic, 'raw detail') });

  it.each([
    ['sheetMetal.flatReferencePart', '展開図の元部品が一致しません。元と同じ部品ファイルを選んでください。'],
    ['sheetMetal.flatReferenceFeature', '展開図の元になる板金フィーチャーが見つかりません。'],
    ['sheetMetal.flatReferencePlacement', '展開図の固定面か継ぎ目が不正です。'],
  ] as const)('%s は、通常の保存の失敗の詳細にも日本語で出す', (key, text) => {
    expect(documentSaveFailure(carried({ code: 'flatReference', key })))
      .toEqual({ key: 'file.saveEncodingFailed', failed: true, detail: text });
  });

  it('大きすぎる時と版が足りない時も符号の名を出さず、符号の無い例外だけを呼ぶ側に任せる', () => {
    expect(saveFailureDetail(carried({ code: 'archiveTooLarge' }))).toBe('ファイルが大きすぎるため開けません。');
    const version = saveFailureDetail(carried({ code: 'requiresVersion', field: 'thicken', requiredVersion: 24, actualVersion: 23,
      documentName: '部品1' }));
    expect(version).toContain('24');
    expect(version).toContain('部品1');
    expect(version).not.toContain('raw detail');
    expect(saveFailureDetail(carried({ code: 'invalidInput', field: 'featureNotes' }))).toBe(t('file.saveInvalid.featureNotes'));
    expect(saveFailureDetail(new Error('disk'))).toBeUndefined();
  });

  it.each([
    ['unresolvedMath', 15, '未解決の式を保存するには保存形式の版16が必要です。'],
    ['mathGeometry', 16, '図形を測る定義を保存するには保存形式の版17が必要です。'],
    ['referenceOrigin', 17, '意味起点を保存するには保存形式の版18が必要です。'],
    ['canvasRectification', 17, '下絵の四隅補正を保存するには保存形式の版18が必要です。'],
    ['cylindricalHole', 19, '円筒の側面の穴を保存するには保存形式の版20が必要です。'],
    ['planarHole', 21, '面内X・Yの穴を保存するには保存形式の版22が必要です。'],
    ['sketchFaceHoles', 22, '穴つきの面を保存するには保存形式の版23が必要です。'],
    ['frameJoints', 22, 'フレームの接続の記録を保存するには保存形式の版23が必要です。'],
    ['accessorySets', 22, '付属の組の記録を保存するには保存形式の版23が必要です。'],
    ['edgeDistanceHole', 23, '辺からの距離の穴を保存するには保存形式の版24が必要です。'],
    ['sweepShape', 23, 'スイープのねじれ・終わりの大きさ・肉厚を保存するには保存形式の版24が必要です。'],
    ['surfaceBlend', 23, '滑らかなつなぎを保存するには保存形式の版24が必要です。'],
    ['thicken', 23, '厚み付けを保存するには保存形式の版24が必要です。'],
    ['sheetConvert', 23, '板金への変換を保存するには保存形式の版24が必要です。'],
    ['surfaceOffset', 23, '面全体のオフセットを保存するには保存形式の版24が必要です。'],
    ['drives', 29, 'ベルト・チェーンの記録を保存するには保存形式の版30が必要です。'],
    ['edgeDistanceHole', 21, '面内X・Yの穴を保存するには保存形式の版22が必要です。'],
  ] as const)('自動保存の詳細: %s(版 %i)', (field, actualVersion, text) => {
    const error = pcadWriteErrorFromDiagnostic({ code: 'requiresVersion', field, requiredVersion: actualVersion + 1, actualVersion,
      documentName: '部品1' }, field);
    expect(autoSaveFailureDetail(error)).toBe(text);
    expect(autoSaveFailureDetail(new PcadSaveWorkerError('rejected', field, false, { cause: error }))).toBe(text);
  });

  it('自動保存の詳細: 版が足りない時は、例外の文が欄の名でなくても欄の文を出す', () => {
    const message = 'Point-slot issuance requires document schema 18';
    const text = '点配置の番号の記録を保存するには保存形式の版18が必要です。';
    const error = pcadWriteErrorFromDiagnostic({ code: 'requiresVersion', field: 'patternSlots', requiredVersion: 18, actualVersion: 17,
      documentName: '部品1' }, message);
    expect(autoSaveFailureDetail(error)).toBe(text);
    expect(autoSaveFailureDetail(new PcadSaveWorkerError('rejected', message, false, { cause: error }))).toBe(text);
  });

  it.each([
    'unresolvedMath', 'mathGeometry', 'referenceOrigin', 'canvasRectification', 'steelStock', 'beamInputs',
    'cylindricalHole', 'jointOccurrence', 'steelBend', 'extendedConstraints', 'planarHole', 'sketchFaceHoles', 'frameJoints',
    'accessorySets', 'edgeDistanceHole', 'sweepShape', 'surfaceBlend', 'thicken', 'sheetConvert', 'surfaceOffset', 'orientedMate',
    'orientedPlaneMate', 'manualOrthogonalJoints', 'assemblyDimensions', 'assemblyAngleRadius', 'drives',
  ] as const)('自動保存の版が足りない時は、次にできる事を続ける: %s', (field) => {
    const error = pcadWriteErrorFromDiagnostic({ code: 'requiresVersion', field, requiredVersion: 30, actualVersion: 22,
      documentName: '部品1' }, field);
    const action = autoSaveVersionAction(error);
    expect(action).toContain(`「${t('toolbar.history.undo')}」`);
    expect(action.endsWith('「保存」を押してください。')).toBe(true);
    expect(autoSaveVersionAction(new PcadSaveWorkerError('rejected', field, false, { cause: error }))).toBe(action);
  });

  it('点の並びの番号は元に戻しても残るので、ファイルを開き直す操作を案内する', () => {
    const action = autoSaveVersionAction(pcadWriteErrorFromDiagnostic({ code: 'requiresVersion', field: 'patternSlots',
      requiredVersion: 18, actualVersion: 17, documentName: '部品1' }, 'patternSlots'));
    expect(action).toContain(`「${t('toolbar.file.open')}」`);
    expect(action).not.toContain(t('toolbar.history.undo'));
    expect(action.endsWith('「保存」を押してください。')).toBe(true);
  });

  it('図面では、部品・組立の操作でなく、元を取り込み直す操作を案内する', () => {
    const versionError = (field: 'thicken' | 'referenceOrigin'): Error => pcadWriteErrorFromDiagnostic({ code: 'requiresVersion', field,
      requiredVersion: 24, actualVersion: 17, documentName: '部品1' }, field);
    for (const field of ['thicken', 'referenceOrigin'] as const) {
      expect(autoSaveVersionAction(versionError(field), 'drawing')).toContain(`「${t('drawing.sourceRefresh.title')}」`);
    }
    expect(autoSaveVersionAction(versionError('thicken'), 'drawing')).not.toContain(t('toolbar.history.undo'));
    expect(autoSaveVersionAction(versionError('referenceOrigin'), 'drawing')).toContain(`「${t('toolbar.history.undo')}」`);
    expect(autoSaveVersionAction(new Error('disk'), 'drawing')).toBe('');
  });

  it('版が足りない時のほかは、次にできる事を足さない', () => {
    expect(autoSaveVersionAction(new Error('disk'))).toBe('');
    expect(autoSaveVersionAction(pcadWriteErrorFromDiagnostic({ code: 'internal', field: 'historyTarget' }, 'historyTarget'))).toBe('');
  });

  it.each([
    ['historyTarget', '設計メモまたはフォルダの対象が見つからないため保存できません。'],
    ['mathParameterSerial', '係数の参照番号が不正です。'],
  ])('自動保存の詳細: 内部の断り %s', (field, text) => {
    expect(autoSaveFailureDetail(pcadWriteErrorFromDiagnostic({ code: 'internal', field }, field))).toBe(text);
  });

  it.each([
    ['featureFolders', '履歴フォルダの内容を保存できません。'],
    ['featureNotes', '設計メモの内容を保存できません。'],
    ['mathValue', '数学入力の計算値を有限の数で保存できません。'],
    ['functionPoint', '関数上の点の参照と選択条件を保存できません。'],
    ['mathGeometry', '図形を測る定義の参照先・単位・許容差を確認してください。'],
  ] as const)('自動保存の詳細: 書けない内容 %s', (field, text) => {
    expect(autoSaveFailureDetail(pcadWriteErrorFromDiagnostic({ code: 'invalidInput', field }, field))).toBe(text);
  });

  it.each([
    [{ code: 'writeBoundary', reason: 'meshChunkLength' }, '三角形の区切りの長さが合いません。'],
    [{ code: 'writeBoundary', reason: 'storedPrefix' }, 'ZIP の非圧縮先頭ブロックの指定が正しくありません。'],
    [{ code: 'writeBoundary', reason: 'entryNameLength' }, 'ZIP の項目名が長すぎます。'],
    [{ code: 'writeBoundary', reason: 'drawingParameterTableVersion' }, '係数の表を保存するには保存形式の版24が必要です。'],
    [{ code: 'functionDefinition', reason: 'nonFiniteScalar' }, '有限な実数を入力してください。'],
    [{ code: 'functionDefinition', reason: 'invalidRange' }, '範囲は有限の最小値 < 最大値にしてください。'],
    [{ code: 'functionDefinition', reason: 'invalidTolerance' }, '精度は0より大きい長さで指定してください。'],
    [{ code: 'functionDefinition', reason: 'invalidSurfaceFormula' }, '面を描く関数の形式を選んでください。'],
  ] as const)('保存の境界の断り %o は、通常の保存と自動保存の詳細に同じ文で出す', (diagnostic, text) => {
    const error = new PcadSaveWorkerError('rejected', diagnostic.reason, false,
      { cause: pcadWriteErrorFromDiagnostic(diagnostic, diagnostic.reason) });
    expect(documentSaveFailure(error)).toEqual({ key: 'file.saveEncodingFailed', failed: true, detail: text });
    expect(autoSaveFailureDetail(error)).toBe(text);
  });

  it('自動保存の詳細: 大きすぎる時は文にし、符号を運ばない例外の文は変えない', () => {
    expect(autoSaveFailureDetail(carried({ code: 'archiveTooLarge' }))).toBe('ファイルが大きすぎるため開けません。');
    expect(autoSaveFailureDetail(carried({ code: 'invalidInput', field: 'featureNotes' }))).toBe('raw detail');
    expect(autoSaveFailureDetail(new Error('disk'))).toBe('disk');
  });
});
