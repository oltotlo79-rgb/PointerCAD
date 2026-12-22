import { messageText } from '../i18n/failureMessage.js';
import { autoSaveFailureDetail, autoSaveVersionAction, drawingSaveInputFailure } from './saveWriteFailure.js';
import { PcadSaveWorkerError } from './pcadSaveWorker.js';
/**
 * 自動保存の見張りとクラッシュ復元。
 *
 * 対応要件: FR-805(5 分ごとの自動保存)、NFR-RE-2(異常終了しても直前の作業を失わない)、
 * NFR-UX-2(モーダルを増やさない)。
 *
 * 中身の判断(間隔をどう数えるか、変更が無いときに書かないこと、書き込み中の重複を避けること)は
 * すべて `packages/io` の `createAutoSaver` が持っている。ここがするのは次の 4 つだけで、
 * 同じ判断を作り直さない。
 *  - 部品文書が変わったことを見張って `markDirty` へ伝える。
 *  - 起動時に控えを読み、復元できるかどうかに応じた案内を出す。
 *  - 案内の「復元する」「控えを書き出す」「破棄する」を実行する。
 *  - ブラウザで使う IndexedDB の保管庫を選び、無ければ失敗を通知する。
 *
 * 配線を `.tsx` へ直書きせず、ここへ切り出して検査できるようにする。
 * `PointerCadApp.tsx` は `startAutoSave` を
 * 呼んで、片付けの手を受け取るだけにする。
 */

import {
  autoSaveRecordIdentity,
  createAutoSaver,
  createIndexedDbAutoSaveStorage,
  type AutoSaveDocument,
  type SaveDocumentEncoder,
  type SaveDocumentInput,
  type AutoSaveRecord,
  type AutoSaverOptions,
  type AutoSaver,
  type AutoSaveStorage,
} from '@pointercad/io';
import { createAssemblyDocumentBundle, createPartDocumentBundle, drawingSourceInputOf, partLibraryOfBundle } from '@pointercad/model';

import { currentPcadAttachments } from '../store/attachKernel.js';
import type { AppState } from '../store/appState.js';
import { beginDocumentRequest, captureDocumentIdentity, compareDocumentIdentity, type DocumentIdentity } from '../store/documentRequest.js';
import { useAppStore } from '../store/useAppStore.js';
import { createSecureUuid, prepareDocumentSession, SecurePartIdentityError,
  type PreparedDocumentSession } from '../store/fileSlice.js';
import { saveFileAsThrough, withPcadExtension, withPcadaExtension, withPcaddExtension } from './fileGateway.js';
import { openErrorReason } from './partFile.js';
import { showPlaneLinkNotice } from './planeLinkNotice.js';
import { readPcadInWorker } from './pcadReadWorker.js';
import { cancelOpenReads } from './documentOpenGuard.js';
import { activeHasUnsavedChanges } from './assemblyFile.js';
import { activeDocument } from '../store/documentKind.js';
import { hasSaveRecoveryCopy } from './saveFailure.js';
import { readAutoSaveIntervalMs } from '../settings/autoSaveSettings.js';
import { cancelDocumentSaves } from './documentSaveQueue.js';
import { captureSaveSnapshot } from './pcadSaveSnapshot.js';
import { analysisResultsToSave } from '../beam/savedBeamResults.js';
import { openedSolidResults } from '../solidAnalysis/savedSolidResults.js';

// ---------------------------------------------------------------------------
// 保管庫を選ぶ
// ---------------------------------------------------------------------------

/** `indexedDB` を持つかもしれない実行環境(`as` を使わずに絞るための形)。 */
interface IndexedDbScope {
  readonly indexedDB: object;
}

function hasIndexedDb(scope: object): scope is IndexedDbScope {
  return 'indexedDB' in scope && typeof scope.indexedDB === 'object' && scope.indexedDB !== null;
}

class IndexedDbUnavailableError extends Error {
  readonly reason = 'unavailable' as const;

  constructor() {
    super('IndexedDB is unavailable');
    this.name = 'IndexedDbUnavailableError';
  }
}

/**
 * ブラウザで使える保管庫を選ぶ。
 *
 * IndexedDB が無ければ、読み込みは候補なし、書き込みと削除は `unavailable` の理由つきで
 * 失敗する。記憶上へ黙って落とすと、控えが残っていないのに成功したように見えるため。
 * 失敗は `createAutoSaver` の `onError` が状態欄へ知らせ、操作そのものは止めない(NFR-RE-1)。
 *
 * 調べる相手を引数で受けるのは、検査で偽の `globalThis` を渡せるようにするため
 * (`fileGateway.ts` の `hasFileSystemAccess` と同じ流儀)。なお実際の読み書き先を決めるのは
 * `packages/io` 側で、そちらは本物の `globalThis.indexedDB` を見る。だから偽の欄を持つ
 * `scope` を渡すと「IndexedDB の保管庫を選んだが、実体が無ければ理由つきで失敗する」形になる。
 */
export function createAutoSaveStorageForBrowser(scope: object = globalThis): AutoSaveStorage {
  if (hasIndexedDb(scope)) {
    return createIndexedDbAutoSaveStorage();
  }
  return {
    read: () => Promise.resolve(null),
    write: () => Promise.reject(new IndexedDbUnavailableError()),
    clear: () => Promise.reject(new IndexedDbUnavailableError()),
  };
}

/**
 * 「書こうとした時点でまだ保存していない変更があるときだけ書く」保管庫。
 *
 * `createAutoSaver` は「前に控えを書いたときから文書が変わったか」で判断する。それだけだと、
 * **控えを書く前に利用者が手で保存した**場合を拾えない(手で保存しても文書そのものは
 * 変わらないので、次の 5 分で同じ中身の控えができ、次の起動で「前回の作業が残っています」と
 * 出てしまう)。ここで最後にもう一度だけ、いまの文書が本当に未保存かを確かめる。
 *
 * 判定は `hasUnsavedChanges` そのもので、間隔の管理も変更の記録も持たない
 * (同じ判断を 2 つ作らない)。
 */
export function createUnsavedOnlyStorage(inner: AutoSaveStorage): AutoSaveStorage {
  return {
    read: (identity) => inner.read(identity),
    write: (record) => {
      const state = useAppStore.getState();
      if ((record.documentId === undefined || record.documentId === state.activeDocumentId) &&
        !activeHasUnsavedChanges(state)) {
        return Promise.resolve();
      }
      return inner.write(record);
    },
    clear: (identity) => inner.clear(identity),
    ...(inner.listRecords === undefined ? {} : { listRecords: () => inner.listRecords?.() ?? Promise.resolve([]) }),
  };
}

// ---------------------------------------------------------------------------
// 画面が隠れたことを知る口(タブを閉じる直前の控え)
// ---------------------------------------------------------------------------

/**
 * 画面の見え隠れを知らせるもの。ブラウザでは `document` がこれにあたる。
 * 使う欄だけを書き写し、`as` を使わずに型ガードで絞る(`fileGateway.ts` と同じ流儀)。
 */
export interface VisibilityTarget {
  readonly visibilityState: string;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

function isVisibilityTarget(value: unknown): value is VisibilityTarget {
  return (
    typeof value === 'object' &&
    value !== null &&
    'visibilityState' in value &&
    typeof value.visibilityState === 'string' &&
    'addEventListener' in value &&
    typeof value.addEventListener === 'function' &&
    'removeEventListener' in value &&
    typeof value.removeEventListener === 'function'
  );
}

/** いまの実行環境の `document`。持っていなければ null(Node の検査)。 */
function browserVisibilityTarget(): VisibilityTarget | null {
  const scope: object = globalThis;
  if (!('document' in scope)) {
    return null;
  }
  return isVisibilityTarget(scope.document) ? scope.document : null;
}

// ---------------------------------------------------------------------------
// 文書の変化を見張る
// ---------------------------------------------------------------------------

function recoveryDocument(state: AppState, bundleParts: boolean): AutoSaveDocument | null {
  const active = activeDocument(state);
  if (active.kind === 'drawing') {
    const entry = state.drawingSources.sources.find((item) => item.metadata.sourceRef === active.document.source.sourceRef
      && item.metadata.contentHash === active.document.source.contentHash);
    const source = entry === undefined ? null : drawingSourceInputOf(entry);
    if (source === null) { reportAutoSaveFailure(); return null; }
    return { kind: 'drawing', document: active.document, source };
  }
  return active.kind === 'assembly' ? createAssemblyDocumentBundle(active.document, active.library, analysisResultsToSave(state, active.document))
    // A static solid result is not put in the recovery copy (統括の決定 2026-11-22 08:25): the copy is written on every
    // document change, and handing the result to the save Worker stops the main thread for tens to hundreds of ms.
    : bundleParts ? createPartDocumentBundle(active.document, currentPcadAttachments(active.document)) : active.document;
}

export interface AttachAutoSaveOptions {
  readonly bundleParts?: boolean;
  /** 控えを書く人(`packages/io` の `createAutoSaver` が作る)。 */
  readonly saver: AutoSaver;
  /**
   * 画面が隠れたことを知らせるもの。既定はブラウザの `document`(無ければ張らない)。
   * `null` を渡すと張らない。検査では偽物を渡して `visibilitychange` を起こす。
   */
  readonly visibility?: VisibilityTarget | null;
}

/**
 * 部品文書の変化を見張り、控えを書く人へ伝える(FR-805)。**戻り値を呼ぶと見張りをやめる。**
 *
 * 保存していない変更が無いとき(手で保存した直後、Undo で保存した形へ戻ったとき)は
 * 伝えない。伝えると、変わっていない中身の控えを作り直すことになる。
 *
 * あわせて、画面が隠れたとき(タブを閉じる・別のタブへ移る直前)に未保存の変更があれば、
 * 5 分を待たずにその場で控えを書く。閉じる操作を止めることはできない(ブラウザは
 * 書き終わりを待ってくれない)ので、これは「間に合えば残る」程度の保険として扱う。
 */
export function attachAutoSave(options: AttachAutoSaveOptions): () => void {
  const { saver } = options;

  const unsubscribe = useAppStore.subscribe((next, previous) => {
    if (next.document === previous.document && next.assembly === previous.assembly &&
      next.drawing === previous.drawing && next.drawingSources === previous.drawingSources &&
      next.assemblyLibrary === previous.assemblyLibrary && next.importedShapes === previous.importedShapes &&
      next.importedMeshes === previous.importedMeshes && next.canvases === previous.canvases) {
      return;
    }
    if (!activeHasUnsavedChanges(next)) {
      return;
    }
    const document = recoveryDocument(next, options.bundleParts === true);
    if (document !== null) {
      saver.markDirty(document);
      if (next.autoSaver === saver && next.recoverySaveState?.stage !== 'preparing' &&
        next.recoverySaveState?.stage !== 'compressing' && next.recoverySaveState?.stage !== 'writing') {
        useAppStore.setState({ recoverySaveState: { documentId: next.activeDocumentId, saver, stage: 'pending' } });
      }
    }
  });

  const visibility =
    options.visibility === undefined ? browserVisibilityTarget() : options.visibility;
  const onVisibilityChange = (): void => {
    if (visibility === null || visibility.visibilityState !== 'hidden') {
      return;
    }
    const state = useAppStore.getState();
    if (!activeHasUnsavedChanges(state)) {
      return;
    }
    const document = recoveryDocument(state, options.bundleParts === true);
    if (document !== null) void saver.saveNow(document);
  };
  if (visibility !== null) {
    visibility.addEventListener('visibilitychange', onVisibilityChange);
  }

  return () => {
    unsubscribe();
    if (visibility !== null) {
      visibility.removeEventListener('visibilitychange', onVisibilityChange);
    }
    saver.stop();
  };
}

// ---------------------------------------------------------------------------
// 起動時の案内と、その返事
// ---------------------------------------------------------------------------

const recoveryReaders = new Map<string, { readonly saver: AutoSaver; readonly cancel: () => void }>();

function cancelRecoveryReads(saver?: AutoSaver): void {
  for (const owner of recoveryReaders.values()) {
    if (saver === undefined || owner.saver === saver) owner.cancel();
  }
}

function beginRecoveryRead(channel: 'restore' | 'restorePrompt', saver: AutoSaver, shouldApply?: () => boolean) {
  cancelRecoveryReads();
  const request = beginDocumentRequest(channel);
  const controller = new AbortController();
  let finished = false, unsubscribe = (): void => undefined;
  const finish = (): void => {
    if (finished) return;
    finished = true;
    unsubscribe();
    if (recoveryReaders.get(channel) === owner) recoveryReaders.delete(channel);
    controller.abort();
  };
  const owner = { saver, cancel: finish };
  recoveryReaders.set(channel, owner);
  const isCurrent = () => !finished && request.isCurrent() && shouldApply?.() !== false;
  unsubscribe = useAppStore.subscribe(() => { if (!isCurrent()) finish(); });
  return {
    isCurrent,
    control: { signal: controller.signal, isCurrent },
    finish,
  };
}

export interface LoadAutoSavePromptOptions {
  readonly record?: AutoSaveRecord | null;
  /**
   * 読み終わった時点で、まだ案内を出してよいか。false を返すと画面へは何も出さない。
   * React の StrictMode は起動の手続きを 2 回走らせるので、1 回目の片付けの後に
   * 遅れて届いた結果で案内を出さないために使う。
   */
  readonly shouldApply?: () => boolean;
}

/**
 * 起動時に控えを読み、復元の案内を出す。この版で読めない控えも消さず、理由と
 * `.pcad` のまま書き出す導線を出す。新しい版の控えと壊れた控えを黙って同じ扱いにしない。
 */
export async function loadAutoSavePrompt(
  saver: AutoSaver,
  options: LoadAutoSavePromptOptions = {},
): Promise<void> {
  const read = beginRecoveryRead('restorePrompt', saver, options.shouldApply);
  try {
  const record = options.record === undefined ? await saver.readLatest() : options.record;
  const mayApply = read.isCurrent;
  if (!mayApply()) return;
  useAppStore.setState({ recoveryRecord: record });

  if (record === null) {
    if (mayApply()) {
      useAppStore.getState().setRestorePrompt(null);
    }
    return;
  }
  const outcome = await readPcadInWorker(record.kind ?? 'part', record.bytes, read.control);
  if (!mayApply()) return;
  if (!outcome.ok) {
    if (mayApply()) {
      useAppStore.getState().setRestorePrompt({
        savedAt: record.savedAt,
        documentName: record.documentName,
        unrecoverable: true,
        ...openErrorReason(outcome.error),
      });
    }
    return;
  }
  if (mayApply()) {
    useAppStore
      .getState()
      .setRestorePrompt({ savedAt: record.savedAt, documentName: record.documentName });
  }
  } catch (error) { if (read.isCurrent()) reportAutoSaveFailure(error); }
  finally { read.finish(); }
}

/**
 * 案内の「復元する」。控えの部品を開き、案内を閉じる。
 *
 * 復元した部品は**まだどのファイルにも保存されていない**扱いにする(名前は「名称未設定」に
 * 戻る)。控えは前回の作業の途中の姿であって、ファイルに書いた中身とは限らないため。
 * 控えそのものは消さない。破棄を選ぶまで残すので、復元した直後にもう一度
 * 落ちても同じところから始められる。
 */
export async function restoreAutoSave(saver: AutoSaver): Promise<void> {
  const before = useAppStore.getState();
  // 押した時点の文書と比べる。版の番号は通常の編集で増えないので、参照で調べる共通の判定を使う。
  // 変わっていたら何もせず、案内を残す。
  const read = beginRecoveryRead('restore', saver);
  const isCurrent = read.isCurrent;
  try {
  const record = await recoveryRecordOf(saver);
  if (!isCurrent()) return;
  if (record === null) {
    useAppStore.getState().setRestorePrompt(null);
    return;
  }
  if (record.kind === 'drawing') {
    const outcome = await readPcadInWorker('drawing', record.bytes, read.control);
    if (!isCurrent()) return;
    if (!outcome.ok) { showRecoveryReadFailure(record, outcome.error.code); return; }
    let preparedSession: PreparedDocumentSession;
    try { preparedSession = prepareDocumentSession(); }
    catch (error) {
      if (!(error instanceof SecurePartIdentityError)) throw error;
      reportAutoSaveFailure(error);
      return;
    }
    before.openDrawing(outcome.document, {
      preparedSession,
      sources: { sources: [{ metadata: outcome.document.source, ...outcome.source }] },
      importedShapes: outcome.source.sourceKind === 'part' ? outcome.source.attachments?.shapes : undefined,
    });
    // 原本の控えは成功保存まで保持。文書のIDと元sessionを結び付けて別窓を消さない。
    if (record.documentId !== undefined) useAppStore.setState({ activeDocumentId: record.documentId });
    before.setRestorePrompt(null);
    // 空の用紙設定だけを復元した場合も、新規の未変更図面とは区別する。
    useAppStore.setState({ recoveryRecord: record, drawingInitialName: null });
    showPlaneLinkNotice(outcome.droppedPlaneLinks);
    return;
  }
  if (record.kind === 'assembly') {
    const outcome = await readPcadInWorker('assembly', record.bytes, read.control);
    if (!isCurrent()) return;
    if (!outcome.ok) { showRecoveryReadFailure(record, outcome.error.code); return; }
    if (outcome.bundle.kind !== 'assembly') return;
    const state = useAppStore.getState();
    let preparedSession: PreparedDocumentSession;
    try { preparedSession = prepareDocumentSession(); }
    catch (error) {
      if (!(error instanceof SecurePartIdentityError)) throw error;
      reportAutoSaveFailure(error);
      return;
    }
    state.openAssembly(outcome.bundle.document, partLibraryOfBundle(outcome.bundle), { preparedSession,
      analysisResults: outcome.bundle.analysisResults, analysisResultsDropped: outcome.analysisResultIssue !== undefined });
    // 復元後は新しい窓の session で同じ文書を引き継ぐ。元の控えは消さない。
    if (record.documentId !== undefined) useAppStore.setState({ activeDocumentId: record.documentId });
    state.setRestorePrompt(null);
    useAppStore.setState({ recoveryRecord: null });
    showPlaneLinkNotice(outcome.droppedPlaneLinks);
    return;
  }
  const outcome = await readPcadInWorker('part', record.bytes, read.control);
  if (!isCurrent()) return;
  if (!outcome.ok) {
    // 読めない控えは消さない。版を更新して復元するか、元のバイト列を書き出せるよう案内を保つ。
    useAppStore.getState().setRestorePrompt({
      savedAt: record.savedAt,
      documentName: record.documentName,
      unrecoverable: true,
      ...openErrorReason(outcome.error),
    });
    return;
  }
  const store = useAppStore.getState();
  let preparedSession: PreparedDocumentSession;
  try { preparedSession = prepareDocumentSession(); }
  catch (error) {
    if (!(error instanceof SecurePartIdentityError)) throw error;
    reportAutoSaveFailure(error);
    return;
  }
  store.resetDocument(outcome.document, preparedSession);
  if (record.documentId !== undefined) useAppStore.setState({ activeDocumentId: record.documentId });
  /*
   * 形そのもの(読み込んだ B-rep・三角形・下絵)は文書の外にあるので、**文書を作り直した
   * 後に**入れ直す(`resetDocument` が前の部品の表を空にするので、先に入れると消える。
   * ストアの `resetDocument` の注釈と同じ順序)。
   */
  store.setImportedAttachments(outcome.attachments.shapes, outcome.attachments.meshes);
  store.setCanvasImages(outcome.attachments.canvases);
  store.setFileState(null, null);
  // 控えには立体の結果を入れない。控えから戻した事を組にして置き、窓は「計算し直してください」の 1 行を出す
  // (入れていた古い控えの結果は、開く時と同じく戻せる)。
  store.setSolidOpenedResults(openedSolidResults(outcome.document, outcome.analysisResults, outcome.analysisResultIssue,
    'recovery'));
  store.fileGateway.clearSaveTarget?.();
  store.setRestorePrompt(null);
  useAppStore.setState({ recoveryRecord: null });
  } catch (error) { if (isCurrent()) reportAutoSaveFailure(error); }
  finally { read.finish(); }
}

function showRecoveryReadFailure(record: AutoSaveRecord, code: Parameters<typeof openErrorReason>[0]): void {
  useAppStore.getState().setRestorePrompt({ savedAt: record.savedAt, documentName: record.documentName,
    unrecoverable: true, ...openErrorReason(code) });
}

function recoveryRecordOf(saver: AutoSaver): Promise<AutoSaveRecord | null> {
  const state = useAppStore.getState();
  const record = state.restorePrompt === null ? null : state.recoveryRecord;
  return saver.readLatest(record === null ? undefined : autoSaveRecordIdentity(record));
}

/** 案内の「破棄する」。控えを消して案内を閉じる。 */
export async function discardAutoSave(saver: AutoSaver): Promise<void> {
  cancelRecoveryReads(saver);
  const request = beginDocumentRequest('restore');
  const record = await recoveryRecordOf(saver);
  if (!request.isCurrent()) return;
  await saver.discard(record === null ? undefined : autoSaveRecordIdentity(record));
  if (!request.isCurrent()) return;
  useAppStore.getState().setRestorePrompt(null);
  useAppStore.setState({ recoveryRecord: null });
}

/** 読めない控えを、内容を変えず既存のファイル保存の口から `.pcad` として書き出す。 */
export async function exportAutoSave(saver: AutoSaver): Promise<void> {
  const record = await recoveryRecordOf(saver);
  if (record === null) {
    useAppStore.getState().setRestorePrompt(null);
    return;
  }
  const store = useAppStore.getState();
  try {
    const saved = await saveFileAsThrough(
      store.fileGateway,
      record.kind === 'drawing' ? withPcaddExtension(record.documentName)
        : record.kind === 'assembly' ? withPcadaExtension(record.documentName) : withPcadExtension(record.documentName),
      record.kind === 'drawing' ? 'pcadd' : record.kind === 'assembly' ? 'pcada' : 'pcad',
      record.bytes,
    );
    if (saved) {
      useAppStore.getState().setFileMessage({ key: 'restore.exported', failed: false });
    }
  } catch (error) {
    useAppStore.getState().setFileMessage({ key: hasSaveRecoveryCopy(error) ? 'file.saveRecoveryCopyRetained' : 'restore.exportFailed', failed: true });
  }
}

/** 自動保存の失敗を、通常のファイル操作と同じ状態欄へ明示する。 */
export function reportAutoSaveFailure(error?: unknown): void {
  useAppStore.getState().setFileMessage({ key: 'autoSave.failed', failed: true,
    ...(error instanceof Error ? { detail: error.message } : typeof error === 'string' ? { detail: error } : {}) });
}

/** 例外が運ぶ符号を画面の文にする。例外でない値はそのまま。 */
function autoSaveDetail(error: unknown, kind?: 'drawing'): unknown {
  return error instanceof Error ? autoSaveFailureDetail(error) + autoSaveVersionAction(error, kind) : error;
}

function drawingAutoSaveDetail(error: unknown): unknown {
  const failure = drawingSaveInputFailure(error);
  if (failure !== undefined) return messageText(failure);
  if (import.meta.env.DEV) console.error('PointerCAD drawing autosave', error);
  return error instanceof PcadSaveWorkerError && error.internal ? undefined : autoSaveDetail(error, 'drawing');
}

/** 次の自動保存が成功したら、自動保存由来の古い失敗だけを状態欄から消す。 */
export function clearAutoSaveFailure(): void {
  const state = useAppStore.getState();
  if (state.fileMessage?.key === 'autoSave.failed') {
    state.setFileMessage(null);
  }
}

// ---------------------------------------------------------------------------
// 起動時の配線
// ---------------------------------------------------------------------------

export interface StartAutoSaveOptions {
  /** 製品はストアのWorker口。headless検査は実IOを明示注入する。 */
  readonly encodeSave?: SaveDocumentEncoder;
  /** 控えを書く人。既定はブラウザ用の保管庫を使うもの。検査では時計とタイマーを差し替えて渡す。 */
  readonly saver?: AutoSaver;
  readonly storage?: AutoSaveStorage;
  readonly sessionId?: string;
  readonly createSaver?: (options: AutoSaverOptions) => AutoSaver;
}

let windowSessionId: string | undefined;

function startDocumentAutoSave(options: StartAutoSaveOptions): () => void {
  let sessionId: string;
  try { sessionId = options.sessionId ?? (windowSessionId ??= createSecureUuid()); }
  catch (error) {
    if (!(error instanceof SecurePartIdentityError)) throw error;
    reportAutoSaveFailure(error);
    return () => {};
  }
  const storage = options.storage ?? createAutoSaveStorageForBrowser();
  const factory = options.createSaver ?? createAutoSaver;
  let detached = false;
  let identity = '';
  let intervalMs: number | null = null;
  let revision = 0;
  let stopCurrent: (() => void) | null = null;
  let saver: AutoSaver | null = null;
  const promptedKinds = new Set<string>();

  function switchDocument(): void {
    const state = useAppStore.getState();
    const active = activeDocument(state);
    const nextIdentity = `${active.kind}:${active.documentId}`;
    const nextInterval = readAutoSaveIntervalMs(state.displaySettings);
    if (identity === nextIdentity) {
      if (intervalMs !== nextInterval) { intervalMs = nextInterval; saver?.setIntervalMs?.(nextInterval); }
      return;
    }
    intervalMs = nextInterval;
    identity = nextIdentity;
    revision += 1;
    const currentRevision = revision;
    stopCurrent?.();
    if (saver !== null) cancelRecoveryReads(saver);
    let encodingIdentity: DocumentIdentity | null = null;
    const reportState = (stage: 'pending' | 'preparing' | 'compressing' | 'writing' | 'saved' | 'failed', error?: unknown): void => {
      if (detached || currentRevision !== revision || useAppStore.getState().autoSaver !== current) return;
      useAppStore.setState({ recoverySaveState: { documentId: active.documentId, saver: current, stage,
        ...(error instanceof Error ? { detail: error.message } : typeof error === 'string' ? { detail: error } : {}) } });
    };
    const current = factory({ storage: createUnsavedOnlyStorage(storage), kind: active.kind,
      documentId: active.documentId, sessionId, intervalMs: nextInterval,
      encode: (bundle, savedAt, signal) => {
        encodingIdentity = captureDocumentIdentity(useAppStore.getState());
        const input: SaveDocumentInput = bundle.kind === 'drawing'
          ? { kind: 'drawing', document: bundle.document, options: { source: bundle.source, savedAt } }
          : bundle.kind === 'assembly' ? { kind: 'assembly', bundle, options: { savedAt } }
            : { kind: 'part', document: bundle.document, options: { attachments: bundle.attachments, savedAt } };
        return (options.encodeSave ?? state.saveDocumentEncoder)(captureSaveSnapshot(input), { signal, onProgress: reportState });
      },
      onWriting: () => { reportState('writing'); },
      onError: error => {
        if (detached || currentRevision !== revision) return;
        const detail = active.kind === 'drawing' ? drawingAutoSaveDetail(error) : autoSaveDetail(error);
        reportAutoSaveFailure(detail);
        reportState('failed', detail);
      },
      onSuccess: () => { if (!detached && currentRevision === revision) {
        clearAutoSaveFailure();
        reportState(encodingIdentity !== null && compareDocumentIdentity(encodingIdentity, useAppStore.getState()) === 'current' ? 'saved' : 'pending');
      } },
    });
    saver = current;
    state.setAutoSaver(current);
    useAppStore.setState({ recoverySaveState: activeHasUnsavedChanges(state)
      ? { documentId: active.documentId, saver: current, stage: 'pending' } : null });
    stopCurrent = attachAutoSave({ saver: current, bundleParts: true });
    if (activeHasUnsavedChanges(useAppStore.getState())) {
      const document = recoveryDocument(useAppStore.getState(), true);
      if (document !== null) current.markDirty(document);
    }
    const shouldApply = () => !detached && currentRevision === revision;
    if (promptedKinds.has(active.kind)) return;
    const startup = promptedKinds.size === 0 && active.kind === 'part' && !activeHasUnsavedChanges(state);
    promptedKinds.add(active.kind);
    if (storage.listRecords === undefined) {
      void loadAutoSavePrompt(current, { shouldApply });
    } else {
      void storage.listRecords().then((records) => {
        if (!shouldApply()) return;
        const record = records.filter((item) => startup || (item.kind ?? 'part') === active.kind)
          .sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0] ?? null;
        if (record !== null) promptedKinds.add(record.kind ?? 'part');
        return loadAutoSavePrompt(current, { shouldApply, record });
      }).catch(() => { if (shouldApply()) reportAutoSaveFailure(); });
    }
  }
  const unsubscribe = useAppStore.subscribe(switchDocument);
  switchDocument();
  return () => {
    detached = true;
    unsubscribe();
    stopCurrent?.();
    if (saver !== null) cancelRecoveryReads(saver);
    cancelOpenReads();
    cancelDocumentSaves(useAppStore.getState().fileGateway);
    if (useAppStore.getState().autoSaver === saver) useAppStore.getState().setAutoSaver(null);
  };
}

/**
 * 自動保存を始める(`PointerCadApp.tsx` が起動時に 1 回呼ぶ)。**戻り値を呼ぶと片付ける。**
 *
 * 控えを書く人をストアへ差し出し、控えがあれば案内を出し、文書の見張りを始める。
 * React の StrictMode ではこの手続きが 2 回走るが、1 回目は片付けの後に案内を出さないので
 * カードが二重に出ることはない。
 */
export function startAutoSave(options: StartAutoSaveOptions = {}): () => void {
  if (options.saver === undefined) return startDocumentAutoSave(options);
  const saver =
    options.saver ??
    createAutoSaver({
      storage: createUnsavedOnlyStorage(createAutoSaveStorageForBrowser()),
      /*
       * 控えにも添付(読み込んだ形・下絵)を一緒に入れる。
       * **渡さないと、読み込んだ形を含む文書の控えが復元できない**——`.pcad` の読み手は
       * 文書が指している添付が欠けていると断るので、添付なしで書いた控えは
       * 「開けない控え」になる(`packages/io` の `findMissingAttachment`)。
       */
      attachmentsOf: (document) => currentPcadAttachments(document),
      onError: reportAutoSaveFailure,
      onSuccess: clearAutoSaveFailure,
    });
  let detached = false;

  useAppStore.getState().setAutoSaver(saver);
  void loadAutoSavePrompt(saver, { shouldApply: () => !detached });
  const detach = attachAutoSave({ saver });

  return () => {
    detached = true;
    cancelRecoveryReads(saver);
    cancelOpenReads();
    detach();
    if (useAppStore.getState().autoSaver === saver) {
      useAppStore.getState().setAutoSaver(null);
    }
  };
}

// ---------------------------------------------------------------------------
// 表示
// ---------------------------------------------------------------------------

/**
 * 控えを書いた時刻を、その場所の時計の読み方で表す(例: `2026/09/03 18:30`)。
 *
 * 控えの中では世界共通の書き方(ISO 8601、UTC)で持っているが、案内カードに出すのは
 * 利用者の時計の読みでなければ「さっきの作業」と結び付かない(NFR-UX-5)。
 * 読み取れない文字列はそのまま返す(案内を出せないよりはましなため)。
 */
export function formatSavedAt(savedAt: string): string {
  const time = new Date(savedAt).getTime();
  if (!Number.isFinite(time)) {
    return savedAt;
  }
  return new Intl.DateTimeFormat('ja-JP', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(time);
}
