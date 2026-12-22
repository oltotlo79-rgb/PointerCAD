/**
 * 「ファイル」の区画の配線(FR-806、FR-812、FR-814、FR-807)。
 *
 * 画面の組み立て(`Toolbar.tsx`)から**押したときに何が起きるか**を分けてある。
 * 一覧ごとに 1 ファイルへ分けた。
 */

import { analyzeParameters } from '@pointercad/model';
import { useCallback, useEffect, useRef } from 'react';

import { createDrawingFromCurrentPart } from '../../drawing/createDrawingCommands.js';
import { createDrawingFromTemplateFile } from '../../drawing/drawingTemplateActions.js';
import { activeHasUnsavedChanges, newAssembly } from '../../file/assemblyFile.js';
import { openPartExamples } from '../../examples/openPartExample.js';
import { queueDocumentSave } from '../../file/documentSaveQueue.js';
import { captureDocumentIdentity, compareDocumentIdentity } from '../../store/documentRequest.js';
import { createExchangeDeps } from '../../file/exchangeActions.js';
import { exportBaseNameOf } from '../../file/exchangeFile.js';
import type * as ExchangePanelModule from '../../file/ExchangePanel.js';
import { hasFileSystemAccess, PCAD_EXTENSION } from '../../file/fileGateway.js';
import {
  createDefaultPartFileDeps,
  displayFileName,
  newPart,
  openPart,
  savePart,
  type PartFileDeps,
} from '../../file/partFile.js';
import {
  browserPrintOf,
  desktopPrintOf,
  formatPrintedAt,
  mountPrintSheetIn,
  printViewport,
} from '../../file/printView.js';
import {
  createIndexedDbTemplateStorage,
  newFromTemplate,
  saveTemplate,
  sortTemplates,
  type TemplateDeps,
  type TemplateSource,
} from '../../file/templateFile.js';
import { t } from '../../i18n/t.js';
import { currentCommandLabel } from '../../commands/commandLabels.js';
import type { CommandDocumentKind } from '../../commands/commandDefinitions.js';
import type { ShortcutAssignments } from '../../commands/shortcutAssignments.js';
import { mergeTemplateToolDefaults, templateToolDefaults } from '../../settings/numericToolDefaults.js';
import { useAppStore } from '../../store/useAppStore.js';
import { deferredShell } from '../deferredShell.js';
import { startupViewState } from '../startupPresentation.js';
import { watchPageLeaving } from '../startupRecovery.js';
import { prepareDocumentSession, SecurePartIdentityError, type PreparedDocumentSession } from '../../store/fileSlice.js';
import {
  type FileMenuActionId,
  type FileMenuItemId,
  isRecentFileMenuId,
  isStoredTemplateMenuId,
  type NamedMenuEntry,
  storedTemplateIdOf,
} from './fileMenuItems.js';
import { TOOLTIP_LINE_BREAK } from './toolbarShared.js';

export { FILE_ACTIONS } from './fileToolbarDescriptors.js';
import type { FileActionId } from './fileToolbarDescriptors.js';

/**
 * ファイルのボタンのツールチップ。保存のときは「名前を付けて保存」の出し方も添える。
 * 場所を選べない環境(File System Access API の無いブラウザ)では、ダウンロードで
 * 保存されることも添える(NFR-UX-5「できないことは理由とともに」)。
 */
export function fileTooltip(id: FileActionId, assignments: ShortcutAssignments, documentKind: CommandDocumentKind): string {
  const label = currentCommandLabel(`file.${id}`, assignments, documentKind);
  if (id !== 'save') {
    return label;
  }
  const lines = [label, t('toolbar.file.saveAsHint')];
  if (!hasFileSystemAccess()) {
    lines.push(t('file.fsaUnavailable'));
  }
  return lines.join(TOOLTIP_LINE_BREAK);
}

/**
 * ファイルのボタンを押したときの処理(FR-806)。
 * 保存は Shift を押しながらだと「名前を付けて保存」になる(ボタンを増やさないため)。
 */
export function runFileAction(id: FileActionId, saveAs: boolean): void {
  const deps = createDefaultPartFileDeps();
  switch (id) {
    case 'new':
      void newPart(deps);
      return;
    case 'open':
      void openPart(deps);
      return;
    case 'save':
      void savePart(deps, saveAs);
      return;
  }
}

/** 部品・アセンブリのどちらからでも、既存の確認と保存先初期化を通って空の組立を始める。 */
export function runNewAssembly(deps: PartFileDeps = createDefaultPartFileDeps(), options?: Parameters<typeof newAssembly>[1]): Promise<void> {
  return newAssembly(deps, options);
}

// ---------------------------------------------------------------------------
// ひな形・印刷・最近使ったファイル(FR-807、FR-810、FR-814)
// ---------------------------------------------------------------------------

/**
 * ひな形の手続きが要る口一式(`createExchangeDeps` と同じ役目)。
 *
 * 置き場は**ブラウザの中**にする。デスクトップ版も同じ口を使うので、
 * 「ひな形として保存」「ひな形から新規」の操作は Web 版とまったく同じになる(要件§1.5)。
 * ファイル(`.pcadt`)にも書けるので、環境をまたいで持ち運べる。
 */
function createTemplateDeps(): TemplateDeps {
  return {
    gateway: useAppStore.getState().fileGateway,
    storage: createIndexedDbTemplateStorage(),
  };
}

/** 置き場に残っているひな形を、一覧に出す形(新しい順)で読む。 */
export async function loadTemplateEntries(): Promise<readonly NamedMenuEntry[]> {
  const stored = await createTemplateDeps().storage.list();
  return sortTemplates(stored).map((entry) => ({ id: entry.id, name: entry.name }));
}

/**
 * ひな形に付ける名前。ファイルの名前から `.pcad` を落としたもの。
 *
 * 拡張子を残すと一覧に「歯車.pcad」と並び、部品のファイルなのかひな形なのかが
 * 読み取れなくなる。まだ一度も保存していないときは空を返し、`saveTemplate` が
 * 部品の名前(「部品1」)へ落とす——名前を決める規則を 2 か所に書かないため。
 */
function templateNameOf(fileName: string | null): string {
  const trimmed = (fileName ?? '').trim();
  return trimmed.toLowerCase().endsWith(PCAD_EXTENSION)
    ? trimmed.slice(0, trimmed.length - PCAD_EXTENSION.length)
    : trimmed;
}

/**
 * いまの部品をひな形として保存する(FR-814)。
 *
 * 名前は開いているファイルの名前(まだ保存していなければ部品の名前)を使う。
 * 既存のひな形形式が持つ5項目へ、現在の端末設定を写す(FR-1104)。
 */
async function runSaveAsTemplate(): Promise<void> {
  const state = useAppStore.getState();
  const toolDefaults = templateToolDefaults(state.displaySettings.numericToolDefaults, {
    variables: state.parameterAnalysis.variables, exactVariables: state.parameterAnalysis.exactVariables,
    nonLengthVariables: state.nonLengthVariables,
  });
  if (toolDefaults === null) {
    state.setFileMessage({ key: 'settings.toolDefaults.invalidCurrent', failed: true });
    return;
  }
  const identity = captureDocumentIdentity(state);
  const deps = { ...createTemplateDeps(), gateway: state.fileGateway, encodeSave: state.saveDocumentEncoder };
  return queueDocumentSave(state, async (isCurrent, control) => {
    const stillCurrent = (): boolean => isCurrent()
      && compareDocumentIdentity(identity, useAppStore.getState()) === 'current';
    const outcome = await saveTemplate(deps, {
      document: state.document,
      lengthUnit: state.displaySettings.lengthUnit,
      toolDefaults,
      name: templateNameOf(state.fileName),
    }, { ...control, isCurrent: stillCurrent });
    if (!stillCurrent() || (!outcome.ok && 'cancelled' in outcome)) return;
    state.setFileMessage(outcome.ok
      ? { key: 'template.saved', failed: false }
      : { key: outcome.messageKey, failed: true,
        ...(outcome.parameters === undefined ? {} : { parameters: outcome.parameters }) });
  });
}

/**
 * ひな形から新しい部品を始める(FR-814)。
 *
 * **失うものがあれば先に確認する**(NFR-UX-3。「新規」と同じ確認)。読み切れたときだけ
 * 差し替えるので、断られた場合はいまの部品を触らない(NFR-RE-1)。
 *
 * 差し替えの順は「単位 → 文書 → ファイルの名前」。単位は文書の欄ではないので
 * 先に配り、**再計算が走るのは `resetDocument` の 1 回だけ**にする。
 */
export async function runNewFromTemplate(source: TemplateSource): Promise<void> {
  const before = useAppStore.getState();
  const stillCurrent = (): boolean => {
    const current = useAppStore.getState();
    return current.activeDocumentId === before.activeDocumentId && current.documentVersion === before.documentVersion
      // documentVersionは文書の差替え時だけ進む。通常編集は文書そのものの同一性で検出する。
      && current.document === before.document && current.assembly === before.assembly && current.drawing === before.drawing
      && current.fileGateway === before.fileGateway;
  };
  if (
    activeHasUnsavedChanges(before) &&
    !(await createDefaultPartFileDeps().confirmDiscard('file.discardConfirm'))
  ) {
    return;
  }
  if (!stillCurrent()) return;
  const outcome = await newFromTemplate(createTemplateDeps(), source);
  const store = useAppStore.getState();
  if (!stillCurrent()) return;
  if (!outcome.ok) {
    if ('cancelled' in outcome) {
      // 窓を取り消した。何も起きなかったので断りも出さない。
      return;
    }
    store.setFileMessage({
      key: 'missing' in outcome ? 'template.missing' : outcome.messageKey,
      failed: true,
    });
    return;
  }
  const templateAnalysis = analyzeParameters(outcome.document.parameters, Object.values(outcome.toolDefaults));
  const numericToolDefaults = mergeTemplateToolDefaults(store.displaySettings.numericToolDefaults,
    outcome.toolDefaults, templateAnalysis);
  if (numericToolDefaults === null) {
    store.setFileMessage({ key: 'settings.toolDefaults.invalidTemplate', failed: true }); return;
  }
  let preparedSession: PreparedDocumentSession;
  try { preparedSession = prepareDocumentSession(); }
  catch (error) {
    if (!(error instanceof SecurePartIdentityError)) throw error;
    store.setFileMessage({ key: 'command.unavailable.action', failed: true });
    return;
  }
  // 読み込みと初期値の確認が成功し、元の文書が同じときだけ保存先を解除する。
  // 組立からの切替ではresetDocumentが解除するため二重に呼ばない。
  if (store.assembly === null) store.fileGateway.clearSaveTarget?.();
  store.setDisplaySettings({ ...store.displaySettings, lengthUnit: outcome.lengthUnit, numericToolDefaults });
  // 履歴のスタックごと作り直す(ひな形から始めた前へは戻れない。「新規」と同じ)。
  store.resetDocument(outcome.document, preparedSession);
  store.setFileState(null, null);
  if (outcome.notice !== null) {
    // 形の入ったひな形だった。断りではないので、そのまま開いたうえで 1 行知らせる。
    useAppStore.getState().setFileMessage({ key: 'template.hasHistory', failed: false });
  }
}

/**
 * いま見えている 1 コマを印刷する(FR-810、FR-908)。
 *
 * デスクトップ版は口(`FileGateway.print`)へ渡し、Web 版は紙面を足して `window.print()`。
 * **絵を作る口はビューポートが差し出した `capturePrintFrame`**(白い下地・長辺 2000)で、
 * サムネイルの口は使わない(FR-908)。
 */
async function runPrint(): Promise<void> {
  const state = useAppStore.getState();
  const capture = state.capturePrintFrame;
  const outcome = await printViewport(
    {
      title: displayFileName(state.fileName),
      printedAt: formatPrintedAt(new Date()),
    },
    {
      // まだ 3D 表示部が読み込まれていないときは口が空。断りの文言は `printViewport` が持つ。
      capture: capture === null ? (): null => null : capture,
      printOnDesktop: desktopPrintOf(state.fileGateway),
      mount: mountPrintSheetIn(),
      print: browserPrintOf(),
    },
  );
  if (outcome.status === 'refused') {
    // 断りだけは伝える。取り消し(利用者がやめた)と成功は何も出さない(NFR-UX-3)。
    useAppStore.getState().setError(outcome.message);
  }
}

/**
 * 「ファイル」の畳んだ一覧から選んだときの処理(FR-812)。
 *
 * 決まった操作は `FileMenuActionId` を網羅する `switch` にしてあるのが要点で、
 * **配線を書かずに一覧へ行を足すと型検査が落ちる**(押しても何も起きない行を画面に
 * 出さないための仕掛け)。数の決まらない行(保存したひな形・最近使ったファイル)は
 * 接頭辞で見分けてから、同じ 1 か所で配る。
 *
 * 書き出しと読み込みの形式パネルを開く手立てを引数で受ける。読み込みはDWGを
 * ファイル選択より先に案内し、直接読める形式は次のクリックで選択窓を開く。
 */
export function runFileMenuAction(
  id: FileMenuItemId,
  openExportPanel: () => void,
  onTemplatesChanged: () => void,
  openImportPanel: () => void,
  openComparison: () => void,
): void {
  if (isStoredTemplateMenuId(id)) {
    void runNewFromTemplate({ from: 'stored', id: storedTemplateIdOf(id) });
    return;
  }
  if (isRecentFileMenuId(id)) {
    /*
     * 最近使ったファイル(FR-807)。**その場では開かない。**
     * 覚えているのは名前だけで場所は持たない(NFR-SE-1)ので、できるのは「開く」の窓を
     * 出すところまでである。窓へ名前を初期値として渡す口は今の `openPcad` に無いので、
     * 「開く」をそのまま呼ぶ(口を広げるとデスクトップ版の窓にも手が要る)。
     */
    void openPart(createDefaultPartFileDeps());
    return;
  }
  runFileMenuActionId(id, openExportPanel, onTemplatesChanged, openImportPanel, openComparison);
}

/** 保存点は既存の一覧を開くだけ。文書・原本・通常保存先はこの入口で変更しない。 */
export function openNamedSavePoints(): void {
  useAppStore.getState().setUtilityPanelOpen('savePoints', true);
}

/** 決まった操作の配り先(網羅 `switch`。行を足すと型検査がここを落とす)。 */
function runFileMenuActionId(
  id: FileMenuActionId,
  openExportPanel: () => void,
  onTemplatesChanged: () => void,
  openImportPanel: () => void,
  openComparison: () => void,
): void {
  switch (id) {
    case 'savePoints':
      openNamedSavePoints();
      return;
    case 'compareDocuments':
      openComparison();
      return;
    case 'newDrawingFromPart':
      void createDrawingFromCurrentPart();
      return;
    case 'newDrawingFromTemplate':
      void createDrawingFromTemplateFile();
      return;
    case 'newAssembly':
      void runNewAssembly();
      return;
    case 'saveAs':
      // 保存ボタンを Shift を押しながら押したときと同じ道筋(判断を 2 か所に書かない)。
      void savePart(createDefaultPartFileDeps(), true);
      return;
    case 'exportShape':
      openExportPanel();
      return;
    case 'importShape':
      openImportPanel();
      return;
    case 'saveAsTemplate':
      // 置き場へ入り終えてから一覧を読み直す(先に読むと、いま残したひな形が並ばない)。
      void runSaveAsTemplate().then(onTemplatesChanged);
      return;
    case 'newFromTemplate':
      void runNewFromTemplate({ from: 'file' });
      return;
    case 'openExample':
      // 一覧を開くだけ。選んだ作例は窓が新規と同じ確認を通して開く(J-06b)。
      openPartExamples();
      return;
    case 'print':
      void runPrint();
      return;
  }
}

let exchangeModule: Promise<typeof ExchangePanelModule> | null = null;
let cancelPendingPreparation: (() => void) | null = null;

function loadExchangeModule(): Promise<typeof ExchangePanelModule> {
  // 選んだ時の要求は空き時間を待たない。先行読込中なら、その1本に合流する。
  cancelExportPanelPreparation();
  exchangeModule ??= import('../../file/ExchangePanel.js').catch((error: unknown) => {
    exchangeModule = null;
    throw error;
  });
  return exchangeModule;
}

export function cancelExportPanelPreparation(): void {
  cancelPendingPreparation?.();
}

function canPrepareExportPanel(page: Document): boolean {
  return page.visibilityState === 'visible' && page.hasFocus()
    && page.documentElement.dataset['startupStage'] === 'splash-hidden' && startupViewState(page) === 'ready';
}

/** 最初の編集が使える状態で、実際に書き出しの行を指した後の空き時間だけに1本用意する。 */
export function prepareFileMenuItem(id: FileMenuItemId, button: HTMLButtonElement): void {
  if (id !== 'exportShape' || exchangeModule !== null || cancelPendingPreparation !== null) return;
  const page = button.ownerDocument;
  const view = page.defaultView;
  if (view === null || typeof view.requestIdleCallback !== 'function' || !canPrepareExportPanel(page)) return;

  const owner = useAppStore.getState().activeDocumentId;
  const leaving = watchPageLeaving(view);
  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  const cancel = (): void => {
    cancelPendingPreparation = null;
    view.cancelIdleCallback(idle);
    listeners.abort();
    leaving.dispose();
    stopWatchingDocument();
  };
  const idle = view.requestIdleCallback(deadline => {
    const wanted = deadline.timeRemaining() > 0 && !leaving.active() && canPrepareExportPanel(page)
      && button.isConnected && (page.activeElement === button || button.matches(':hover'));
    cancel();
    // 任意の準備が失敗した時は表示を変えず、通常の選択が改めて読み込む。
    if (wanted) void loadExchangeModule().catch(() => undefined);
  });
  const stopWatchingDocument = useAppStore.subscribe(state => {
    if (state.activeDocumentId !== owner) cancel();
  });
  cancelPendingPreparation = cancel;
  view.addEventListener('keydown', cancel, options);
  view.addEventListener('pointerdown', cancel, options);
  view.addEventListener('input', cancel, options);
  view.addEventListener('blur', cancel, options);
  view.addEventListener('pagehide', cancel, options);
  page.addEventListener('visibilitychange', cancel, options);
}

const ExchangePanel = deferredShell<ExchangePanelModule.ExchangePanelProps>(async () => ({
  default: (await loadExchangeModule()).ExchangePanel,
}));

/**
 * 書き出しのパネルの入れ物。
 *
 * 中身は `file/ExchangePanel.tsx`。ここがするのは**置き場所と閉じ方**だけで、
 * `SettingsPanel` とまったく同じ作り(覆いを作らないので、開いている間も背後の
 * 視点操作はそのまま効く。NFR-UX-2)。
 */
export function ExportPanelHost({
  onClose,
}: {
  readonly onClose: () => void;
}): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null);
  const abortAttemptRef = useRef<(() => void) | null>(null);
  const fileName = useAppStore((state) => state.fileName);
  const closePanel = useCallback((): void => { abortAttemptRef.current?.(); onClose(); }, [onClose]);

  useEffect(() => {
    // 外を押したら閉じる。覆いを作らないので、押した先の操作はそのまま通る。
    const onPointerDown = (event: PointerEvent): void => {
      const container = containerRef.current;
      if (container !== null && event.target instanceof Node && !container.contains(event.target)) {
        closePanel();
      }
    };
    globalThis.addEventListener('pointerdown', onPointerDown);
    return () => {
      globalThis.removeEventListener('pointerdown', onPointerDown);
    };
  }, [closePanel]);

  return (
    <div className="pcad-menu pcad-menu--exchange" ref={containerRef} onKeyDown={(event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        closePanel();
      }
    }}>
      <ExchangePanel
        onClose={closePanel}
        abortAttemptRef={abortAttemptRef}
        deps={createExchangeDeps(exportBaseNameOf(fileName))}
        onFinished={(notices) => {
          /*
            **書き出せたときの案内を失敗の口へ入れない**。
            `setError` はステータスバーで「計算に失敗しました:」を頭に付けて赤くするので、
            うまくいったのに失敗したように見えていた。成功の 1 行そのものは
            `ExchangePanel` が `setFileMessage`(`failed: false`)で立てている。
            弾いた立体・落とした三角形の案内は、その成功の 1 行と同じ調子で添える。
          */
          if (notices.length > 0) {
            useAppStore.getState().setExchangeNotice(notices.join(' '));
          }
        }}
        onFailed={(message) => {
          useAppStore.getState().setError(message);
        }}
      />
    </div>
  );
}
