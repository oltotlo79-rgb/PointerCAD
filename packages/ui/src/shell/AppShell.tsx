import { HelpLoadFailure } from '../help/HelpLoadFailure.js';
import { KeyboardControlHint } from '../help/KeyboardControlHint.js';
import { RadialCommandMenu } from '../commands/RadialCommandMenu.js';
import { lazy, Suspense, useEffect, useId, useRef } from 'react';
import { ViewportBoundary } from '../viewport/ViewportBoundary.js';
import { TutorialPanel, TutorialWelcome } from '../tutorial/TutorialPanel.js';

import {
  discardAutoSave,
  exportAutoSave,
  formatSavedAt,
  restoreAutoSave,
} from '../file/attachAutoSave.js';
import { activeHasUnsavedChanges } from '../file/assemblyFile.js';
import { ImportUnitPanel } from '../file/ImportUnitPanel.js';
import { ExportHandoffPanel } from '../file/ExportHandoffPanel.js';
import { windowTitle } from '../file/partFile.js';
import { messageText } from '../i18n/failureMessage.js';
import { t } from '../i18n/t.js';
import { deferredShell } from './deferredShell.js';
import { rememberDialogOpener } from './dialogFocus.js';
import { ConstraintValuePopover } from '../sketch/ConstraintValuePopover.js';
import { SketchTextInputHost } from '../sketch/SketchTextInputHost.js';
import { NumericInputPopover } from '../sketch/NumericInputPopover.js';
import { activeDocumentKind, activeFileName, editingDocumentKind } from '../store/documentKind.js';
import { useAppStore } from '../store/useAppStore.js';
import { partSourceRequestIsCurrent, type DiscardChoice, type PartSourceConfirmRequest } from '../store/fileSlice.js';
import { FeatureTree } from './FeatureTree.js';
import { PlotPointIcon } from './icons.js';
import { PropertyPanel } from './PropertyPanel.js';
import { StatusBar } from './StatusBar.js';
import { Toolbar } from './Toolbar.js';
import { dispatchCommandKey } from '../commands/commandRegistry.js';

/**
 * 3D 表示は three.js を伴って重いので、画面の枠より後から読み込む(NFR-PF-5)。
 * 名前付き輸出を default へ包み直すのは、lazy が default 輸出だけを受け取るため。
 */
const ViewportCanvas = lazy(async () => {
  const viewportModule = await import('../viewport/ViewportCanvas.js');
  return { default: viewportModule.ViewportCanvas };
});

// Empty-part startup does not need help, a drawing workspace or the strength editor.
// Keep their loading failures local, so the document and save controls stay available.
const HelpHost = deferredShell(async () => ({ default: (await import('../help/HelpHost.js')).HelpHost }), true, HelpLoadFailure);
const DrawingPropertyPanel = deferredShell(async () => ({ default: (await import('../drawing/DrawingWorkspace.js')).DrawingPropertyPanel }));
const DrawingStatusBar = deferredShell(async () => ({ default: (await import('../drawing/DrawingWorkspace.js')).DrawingStatusBar }));
const DrawingToolbar = deferredShell(async () => ({ default: (await import('../drawing/DrawingWorkspace.js')).DrawingToolbar }));
const DrawingTree = deferredShell(async () => ({ default: (await import('../drawing/DrawingWorkspace.js')).DrawingTree }));
const DrawingViewport = deferredShell(async () => ({ default: (await import('../drawing/DrawingWorkspace.js')).DrawingViewport }));
const StrengthPropertyPanel = deferredShell(async () => ({ default: (await import('../strength/StrengthPropertyPanel.js')).StrengthPropertyPanel }));
const AssemblyTree = deferredShell(async () => ({ default: (await import('./AssemblyTree.js')).AssemblyTree }));
const ManualOrthogonalJointPanel = deferredShell(async () => ({ default: (await import('../assembly/ManualOrthogonalJointPanel.js')).ManualOrthogonalJointPanel }));
const AssemblyPropertyPanel = deferredShell(async () => ({ default: (await import('../assembly/AssemblyPropertyPanel.js')).AssemblyPropertyPanel }));
const AssemblyOverlays = deferredShell(async () => ({ default: (await import('./AssemblyOverlays.js')).AssemblyOverlays }), true);

/**
 * 画面の5区画(ツールバー / ツリー / ビューポート+ビューキューブ / プロパティ / ステータスバー)。
 * 区画は増やさない(rules/04-設計の規律.md、要件§7.1)。
 *
 * **アセンブリを開くと、区画の数はそのままで中身だけが入れ替わる**(
 * タブを増やさない)。どちらを開いているかの判定は `store/documentKind.ts` の
 * `activeDocumentKind` 1 か所にあり、ここはその答えで分けるだけにする。
 */
type ShellState = ReturnType<typeof useAppStore.getState>;

function renderRestoreOverlay(restorePrompt: NonNullable<ShellState['restorePrompt']>,
  autoSaver: NonNullable<ShellState['autoSaver']>, recoveryKind: NonNullable<ShellState['recoveryRecord']>['kind'] | undefined,
  unsaved: boolean): React.JSX.Element {
  return (
    <div className="pcad-viewport__overlay">
      <div className="pcad-card pcad-restore">
        <p className="pcad-restore__title">
          {t(restorePrompt.unrecoverable ? 'restore.unrecoverableTitle' :
            recoveryKind === 'assembly' ? 'assembly.restoreTitle' : 'restore.title')}
        </p>
        {/*
          カードが出ている間に何か描き始めた(= 未保存の変更がある)ら、
          復元すると消えてしまう旨へ文言を切り替える。
        */}
        <p className="pcad-restore__body">
          {t(
            restorePrompt.unrecoverable
              ? 'restore.unrecoverableBody'
              : unsaved
                ? 'restore.bodyDirty'
                : 'restore.body',
          )}
        </p>
        <dl className="pcad-restore__details">
          <dt>{t('restore.savedAt')}</dt>
          <dd>{formatSavedAt(restorePrompt.savedAt)}</dd>
          <dt>{t(recoveryKind === 'drawing' ? 'restore.drawingName' : 'restore.documentName')}</dt>
          <dd>{restorePrompt.documentName}</dd>
          {restorePrompt.unrecoverable && restorePrompt.reasonKey !== undefined ? (
            <>
              <dt>{t('restore.reason')}</dt>
              <dd>{messageText({ key: restorePrompt.reasonKey, parameters: restorePrompt.reasonParameters })}</dd>
            </>
          ) : null}
        </dl>
        <div className="pcad-restore__actions">
          {restorePrompt.unrecoverable ? (
            <button title={t('controlGuide.button.backupExport')}
              type="button"
              className="pcad-button pcad-button--action pcad-button--primary"
              onClick={() => {
                void exportAutoSave(autoSaver);
              }}
            >
              {t('restore.export')}
            </button>
          ) : (
            <button title={t('controlGuide.button.backupRestore')}
              type="button"
              className="pcad-button pcad-button--action pcad-button--primary"
              onClick={() => {
                void restoreAutoSave(autoSaver);
              }}
            >
              {t('restore.restore')}
            </button>
          )}
          <button title={t('controlGuide.button.backupDiscard')}
            type="button"
            className="pcad-button pcad-button--action"
            onClick={() => {
              void discardAutoSave(autoSaver);
            }}
          >
            {t('restore.discard')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function AppShell(): React.JSX.Element {
  /*
   * いま開いている文書の種類。文字列で取り出すので、
   * 部品を編集しているあいだは何度文書が変わっても値が変わらず、描き直しも起きない
   * (NFR-PF-1)。木・ツールバー・プロパティの中身の入れ替えは以後の段が足す。
   */
  const documentKind = useAppStore(editingDocumentKind);
  const helpShown = useAppStore(state => state.helpTopicId !== null || state.failedHelpTopicId !== null);
  const activeDocumentId = useAppStore(state => state.activeDocumentId);
  const helpDocument = useRef(activeDocumentId);
  useEffect(() => {
    // Preserve HelpHost's document-change behaviour even while its chunk is still loading.
    if (helpDocument.current !== activeDocumentId) {
      helpDocument.current = activeDocumentId;
      useAppStore.getState().closeHelp();
    }
  }, [activeDocumentId]);
  const strengthOpen = useAppStore(state => state.strengthSession !== null);
  const isComputing = useAppStore((state) => state.isComputing);
  // 幾何カーネルをまだ読み込み終えていないか。初回の計算中だけ帯と札の
  // 文言を分け、固まったように見えないようにする。
  const kernelLoaded = useAppStore((state) => state.kernelLoaded);
  /*
   * 最初の一歩の案内(NFR-UX-6)を出すかどうか。**部品まるごとが空のときだけ**出す。
   * 編集中のスケッチの要素数だけで決めていた頃は、立体を作ったあとに新しいスケッチを
   * 足した瞬間に、画面に立体があるのに「点をプロットして最初の形を
   * 作りましょう」と出てしまっていた。真偽で取り出すので、空でなくなった瞬間にだけ
   * 描き直す(NFR-PF-1)。
   */
  const isEmptyPart = useAppStore(
    (state) =>
      // アセンブリを開いているあいだは部品の案内を出さない。
      activeDocumentKind(state) === 'part' &&
      state.document.solids.length === 0 &&
      state.document.references.length === 0 &&
      state.document.sketches.every((sketch) => sketch.features.length === 0),
  );
  /*
   * アセンブリ版の最初の一歩の案内(NFR-UX-6)。部品を 1 つも置いていない
   * アセンブリを開いているときだけ出す。部品側とまったく同じ作りで、区画は増やさない。
   */
  const isEmptyAssembly = useAppStore(
    (state) => state.assembly !== null && state.assembly.components.length === 0,
  );
  const viewportSize = useAppStore((state) => state.viewportSize);
  const snapIndicator = useAppStore((state) => state.snapIndicator);
  const fileName = useAppStore(activeFileName);
  // 真偽で取り出すので、文書が変わっても「保存していない」かどうかが変わったときだけ
  // 描き直す(打つたびに画面全体を作り直さない、NFR-PF-1)。
  const unsaved = useAppStore(activeHasUnsavedChanges);
  // 復元の案内(FR-805)。控えを書く人がいないうちは押しても何もできないので、
  // 2 つが揃っているときだけカードを出す。
  const restorePrompt = useAppStore((state) => state.restorePrompt);
  const recoveryKind = useAppStore((state) => state.recoveryRecord?.kind);
  const autoSaver = useAppStore((state) => state.autoSaver);
  // 読み込んだファイルの単位を訊いている最中か(FR-811)。
  const importUnitAsked = useAppStore((state) => state.importUnitAsked);
  const viewportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = viewportRef.current;
    if (element === null) {
      return;
    }
    // ビューポートの実寸はストアへ入れる。ツールバーもポップアップもここから読み、
    // DOM を直接探しに行かない(rules/04-設計の規律.md「状態はストア1本」)。
    const report = (): void => {
      useAppStore.getState().setViewportSize([element.clientWidth, element.clientHeight]);
    };
    const observer = new ResizeObserver(report);
    observer.observe(element);
    report();
    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      dispatchCommandKey(event, 'bubble');
    };
    globalThis.addEventListener('keydown', onKeyDown);
    return () => {
      globalThis.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  useEffect(() => {
    const onCaptureKeyDown = (event: KeyboardEvent): void => {
      dispatchCommandKey(event, 'capture');
    };
    globalThis.addEventListener('keydown', onCaptureKeyDown, true);
    return () => {
      globalThis.removeEventListener('keydown', onCaptureKeyDown, true);
    };
  }, []);

  useEffect(() => {
    // 窓の見出しに、開いているファイル名と保存していない印を出す(FR-806、NFR-UX-7)。
    globalThis.document.title = windowTitle(fileName, unsaved);
  }, [fileName, unsaved]);

  return (
    /*
      いま開いている文書の種類を根の要素へ書く。区画は 5 つの
      ままで、種類ごとの見た目の違いはこの 1 つの札から CSS で決める(区画を増やさない、
      rules/04-設計の規律.md)。E2E もここを見れば、どちらの画面が出ているかを判定できる。
    */
    <div className="pcad-shell" data-document-kind={documentKind}>
      {helpShown ? <HelpHost /> : null}
      <KeyboardControlHint />
      <ExportHandoffPanel />
      <DiscardConfirmDialog />
      <PartSourceConfirmDialog />
      {documentKind === 'drawing' ? <DrawingToolbar /> : <Toolbar />}
      <div className="pcad-shell__body">
        {/*
          左のモデルブラウザ。**区画は増やさず、開いている文書の種類で中身だけを入れ替える**。
          部品なら履歴の木、アセンブリなら部品・合致・
          ジョイント・分解ステップの 4 つの束が同じ場所に出る。
        */}
        {documentKind === 'drawing' ? (
          <DrawingTree />
        ) : documentKind === 'assembly' ? (
          <AssemblyTree />
        ) : (
          <FeatureTree />
        )}
        <div className="pcad-viewport" ref={viewportRef}>
          {documentKind === 'drawing' ? (
            <DrawingViewport />
          ) : (
            <ViewportBoundary><Suspense
              fallback={
                <div className="pcad-viewport__overlay">
                  <div className="pcad-card">
                    <span className="pcad-spinner" aria-hidden="true" />
                    <span>{t('viewport.loading')}</span>
                  </div>
                </div>
              }
            >
              <ViewportCanvas />
            </Suspense></ViewportBoundary>
          )}
          {documentKind !== 'drawing' && importUnitAsked ? (
            /*
              読み込んだファイルの単位を訊く小窓。**この問いは
              読み込みを止めて待っている**ので、控えの案内や計算中の札より先に出す
              (答えるまで読み込みが進まないため、隠れていると操作が止まって見える)。
            */
            <div className="pcad-viewport__overlay">
              <ImportUnitPanel />
            </div>
          ) : restorePrompt !== null && autoSaver !== null ? (
            /*
              前回の作業の控えがあるときの案内(FR-805)。中央に置くが
              モーダルにしない。背後の操作は止めず、Esc でも閉じない(誤って控えを
              失わないため、閉じるのは「復元する」「破棄する」を押したときだけ)。
              計算中の札・空状態の案内とは同時に出さない。
            */
            renderRestoreOverlay(restorePrompt, autoSaver, recoveryKind, unsaved)
          ) : documentKind === 'drawing' ? null : isComputing ? (
            /*
              計算中は中央に札を出す。空状態の案内とは同時に出さない。初回だけ
              幾何カーネル(約 50MB)の読み込みを含むので文言を分ける。
              帯(StatusBar)側の同じ分岐は statusText.ts の describeStatus が持つ。
            */
            <div className="pcad-viewport__overlay">
              <div className="pcad-card">
                <span className="pcad-spinner" aria-hidden="true" />
                <span>{t(kernelLoaded ? 'statusBar.loading' : 'statusBar.loadingKernel')}</span>
              </div>
            </div>
          ) : isEmptyPart ? (
            /* 計算が終わって、まだ何もかいていないときだけ最初の一歩を案内する(NFR-UX-6)。 */
            <div className="pcad-viewport__empty-state">
              <PlotPointIcon size={18} />
              <p className="pcad-viewport__empty-text">{t('emptyState.firstStep')}</p>
              <TutorialWelcome />
            </div>
          ) : isEmptyAssembly ? (
            /* まだ部品を 1 つも置いていないアセンブリ。案内の作りは部品側と同じ。 */
            <div className="pcad-viewport__empty-state">
              <PlotPointIcon size={18} />
              <p className="pcad-viewport__empty-text">{t('assembly.emptyState')}</p>
            </div>
          ) : null}
          {/*
            その場数値入力(NFR-UX-2)。開いているときだけ自分で姿を現す。
            決まった値から何を履歴へ積むかは純関数 commitSketchInput が決め、
            決まった 1 手をストアへ反映するのは commitToStore.ts の applyNumericTransition
            (ポップアップとコマンドラインの共通の入口。ここから移した)。
          */}
          <TutorialPanel />
          {documentKind === 'assembly' ? (
            <AssemblyOverlays />
          ) : documentKind === 'part' ? (
            <><SketchTextInputHost /><NumericInputPopover
              viewportWidth={viewportSize[0]}
              viewportHeight={viewportSize[1]}
            /></>
          ) : null}
          {/*
            寸法拘束(距離・角度・半径・直径)の値をその場で聞く小さな入力
            (FR-313、NFR-UX-2)。道具のその場入力と同じ見た目・同じ操作で、
            聞くのは式 1 つだけ。開いているときだけ自分で姿を現す。
          */}
          {documentKind === 'part' ? <ConstraintValuePopover /> : null}
          {(documentKind !== 'part' && documentKind !== 'assembly') || snapIndicator === null ? null : (
            /* 吸い付いている場所の印(FR-107)。 */
            <span
              className="pcad-snap-marker"
              data-division={snapIndicator.division}
              style={{
                left: `${String(snapIndicator.screen[0])}px`,
                top: `${String(snapIndicator.screen[1])}px`,
              }}
              aria-hidden="true"
            />
          )}
        </div>
        {strengthOpen ? (
          <StrengthPropertyPanel />
        ) : documentKind === 'drawing' ? (
          <DrawingPropertyPanel />
        ) : documentKind === 'assembly' ? (
          <><AssemblyPropertyPanel /><ManualOrthogonalJointPanel /></>
        ) : (
          <PropertyPanel />
        )}
      </div>
      <RadialCommandMenu viewport={viewportRef} />
      {documentKind === 'drawing' ? <DrawingStatusBar /> : <StatusBarFollowingSelectionKeys />}
    </div>
  );
}

/**
 * 帯の文(命令の理由・締結の断りの理由)には、選択に足す・外すキーの案内(B-08 2-5)が入る。設定を変えた時に帯を描き直す。
 * StatusBar と AppShell の関数は長さの基準の表にあって増やせないので、購読はこの外側の部品に置く。
 */
function StatusBarFollowingSelectionKeys(): React.JSX.Element {
  useAppStore((state) => state.displaySettings.selectionModifier);
  return <StatusBar />;
}

/**
 * 保存していない変更を失う操作(新規・開く・図面を閉じる・ひな形から新規など)の前の確認。
 *
 * ブラウザー標準の `confirm` はデスクトップ版で英語の OK/Cancel になり、日本語の画面から浮くので
 * 使わない(lint が拒否する)。答えは窓を閉じる前の確認(`unsavedChangesGuard.ts`・本体の
 * `closeGuard.ts`)と同じ「保存して続ける・保存せずに続ける・戻る」の 3 つにそろえる。
 * 答えるまで後ろの操作を止める確認なので、この窓だけはモーダルにする。Esc は「戻る」と同じで、
 * 最初の焦点も何も失わない「戻る」に置く(NFR-UX-3)。
 */
function DiscardConfirmDialog(): React.JSX.Element | null {
  const request = useAppStore((state) => state.discardConfirm);
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const messageId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (request === null || element === null) return;
    const restoreFocus = rememberDialogOpener(element);
    if (!element.open) element.showModal();
    cancel.current?.focus();
    return () => {
      if (element.open) element.close();
      restoreFocus();
    };
  }, [request]);
  if (request === null) return null;
  const answer = (choice: DiscardChoice): void => {
    useAppStore.getState().answerDiscardConfirm(choice);
  };
  return (
    <dialog ref={dialog} className="pcad-discard-confirm" role="alertdialog" aria-modal="true" aria-labelledby={titleId}
      aria-describedby={messageId} data-help-topic="save-and-open"
      onCancel={(event) => { event.preventDefault(); answer('cancel'); }}
      onKeyDown={(event) => {
        // 画面全体の近道のキーより先に Esc を「戻る」として受ける(全体の処理が既定の動きを止めても閉じられる)。
        if (event.key === 'Escape') { event.preventDefault(); answer('cancel'); }
        event.stopPropagation();
      }}>
      <h2 id={titleId}>{t('file.discardConfirm.title')}</h2>
      <p id={messageId}>{t(request.messageKey)}</p>
      <div className="pcad-restore__actions">
        <button type="button" className="pcad-button pcad-button--action pcad-button--primary"
          title={t('file.discardConfirm.saveHint')} onClick={() => { answer('save'); }}>
          {t('file.discardConfirm.save')}
        </button>
        <button type="button" className="pcad-button pcad-button--action"
          title={t('file.discardConfirm.discardHint')} onClick={() => { answer('discard'); }}>
          {t('file.discardConfirm.discard')}
        </button>
        <button ref={cancel} type="button" className="pcad-button pcad-button--action"
          title={t('file.discardConfirm.cancelHint')} onClick={() => { answer('cancel'); }}>
          {t('file.discardConfirm.cancel')}
        </button>
      </div>
    </dialog>
  );
}

/** The answer and cleanup are fenced to the request that created this dialog. */
export function PartSourceConfirmDialog(): React.JSX.Element | null {
  const state = useAppStore();
  const request = state.partSourceConfirm;
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const messageId = useId();
  const lifecycle = useRef(0);
  const current = request === null ? false : partSourceRequestIsCurrent(request);
  useEffect(() => {
    if (request === null) return;
    const generation = ++lifecycle.current;
    const answer = (approved: boolean): void => {
      useAppStore.getState().answerPartSourceConfirm(request.requestId, approved);
    };
    if (!current) { answer(false); return; }
    const element = dialog.current;
    if (element === null) { answer(false); return; }
    return mountPartSourceConfirmDialog(request.requestId, element,
      () => { cancel.current?.focus(); },
      rememberDialogOpener(element),
      () => lifecycle.current !== generation);
  }, [request, current]);
  if (request === null) return null;
  return partSourceConfirmDialogElement(request, dialog, cancel, titleId, messageId);
}

/** Exact native lifecycle used by the host; failures never approve a request. */
export function mountPartSourceConfirmDialog(
  requestId: string,
  element: Pick<HTMLDialogElement, 'open' | 'showModal' | 'close'>,
  focusCancel: () => void,
  restoreFocus: () => void,
  hasReplacementEffect: () => boolean,
): () => void {
  const cleanup = (): void => {
    try {
      if (element.open) element.close();
    } catch {
      // Removing the owner below also removes its dialog if native close fails.
    } finally {
      try { restoreFocus(); }
      catch {
        // Focus restoration cannot prevent exact-owner cancellation.
      } finally {
        cancelPartSourceConfirmAfterUnmount(requestId, hasReplacementEffect);
      }
    }
  };
  try {
    if (!element.open) element.showModal();
    focusCancel();
  } catch {
    cleanup();
    useAppStore.getState().answerPartSourceConfirm(requestId, false);
  }
  return cleanup;
}

/** Deferred cleanup keeps StrictMode replay from cancelling a live owner. */
export function cancelPartSourceConfirmAfterUnmount(requestId: string, hasReplacementEffect: () => boolean): void {
  queueMicrotask(() => {
    if (!hasReplacementEffect()) useAppStore.getState().answerPartSourceConfirm(requestId, false);
  });
}

/** The host uses this exact element and its captured callbacks. */
export function partSourceConfirmDialogElement(
  request: PartSourceConfirmRequest,
  dialog: React.RefObject<HTMLDialogElement | null>,
  cancel: React.RefObject<HTMLButtonElement | null>,
  titleId: string,
  messageId: string,
): React.JSX.Element {
  const answer = (approved: boolean): void => {
    useAppStore.getState().answerPartSourceConfirm(request.requestId, approved);
  };
  return (
    <dialog ref={dialog} className="pcad-discard-confirm" role="alertdialog" aria-modal="true"
      aria-labelledby={titleId} aria-describedby={messageId} data-help-topic="replace-subassembly"
      onCancel={(event) => { event.preventDefault(); answer(false); }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') { event.preventDefault(); answer(false); }
        event.stopPropagation();
      }}>
      <h2 id={titleId}>{t('assembly.refresh.confirmTitle')}</h2>
      <div id={messageId}>
        <p>{t('assembly.refresh.legacyExplanation')}</p>
        <p>{t('assembly.refresh.sourceName').replace('{name}', () => request.sourceName)}</p>
        <p>{t('assembly.refresh.selectedFile').replace('{name}', () => request.fileName)}</p>
        <p>{t(request.countComplete ? 'assembly.refresh.occurrences' : 'assembly.refresh.incompleteOccurrences')
          .replace('{count}', String(request.occurrenceCount))}</p>
        <p>{t('assembly.refresh.referenceImpact')}</p>
      </div>
      <div className="pcad-restore__actions">
        <button type="button" className="pcad-button pcad-button--action"
          title={t('assembly.refresh.confirmSameSourceTooltip')}
          onClick={() => { answer(true); }}>{t('assembly.refresh.confirmSameSource')}</button>
        <button ref={cancel} type="button" className="pcad-button pcad-button--action"
          title={t('assembly.refresh.confirmCancelTooltip')}
          onClick={() => { answer(false); }}>{t('assembly.refresh.confirmCancel')}</button>
      </div>
    </dialog>
  );
}
