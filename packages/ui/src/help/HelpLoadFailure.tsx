import { useEffect, useId, useRef, useState } from 'react';
import { t } from '../i18n/t.js';
import { rememberDialogOpener } from '../shell/dialogFocus.js';
import { useAppStore } from '../store/useAppStore.js';

/** A native modal window makes everything outside itself unreachable, whatever the z-index of the notice is. */
const modalIsOpen = (): boolean => document.querySelector('dialog:modal') !== null;
const closeHelp = (): void => { useAppStore.getState().closeHelp(); };

interface NoticeActions { readonly onRetry: () => void }

/**
 * The failed load of the help window. Without a modal window it is a notice in the corner, and the editor (saving
 * included) stays usable beside it. F1 also works inside modal windows (the formula editor and others), where the corner
 * cannot be reached: asking there reports in a modal window of its own, above the other one. A window that opens later
 * leaves the corner notice alone and keeps its focus until help is asked for inside it.
 */
export function HelpLoadFailure({ onRetry }: NoticeActions): React.JSX.Element {
  const topicId = useAppStore((state) => state.helpTopicId);
  const [covered, setCovered] = useState(modalIsOpen);
  const reported = useRef(false);
  useEffect(() => {
    const state = useAppStore.getState();
    if (covered || state.helpTopicId === null) return;
    if (!reported.current) { reported.current = true; state.setHelpAside(); return; }
    // Help was asked for again while the corner notice was shown.
    if (modalIsOpen()) setCovered(true); else onRetry();
  }, [covered, topicId, onRetry]);
  if (covered) return <CoveredFailure onRetry={onRetry} />;
  return <CornerFailure onRetry={() => {
    const state = useAppStore.getState();
    if (state.failedHelpTopicId !== null) state.openHelpTopic(state.failedHelpTopicId);
    onRetry();
  }} />;
}

/**
 * Keys pressed inside the corner notice. Escape closes only the notice: data-own-escape keeps the capture commands (the
 * strength panel would close with its input) from taking it first. Undo and redo stop here, because the focus is on the
 * notice, not on the drawing; so do plain keys such as 1 to 4. The file keys (Ctrl/Cmd+S and others) pass.
 */
function cornerKeyDown(event: React.KeyboardEvent): void {
  const primary = event.ctrlKey || event.metaKey, history = primary && ['z', 'y'].includes(event.key.toLowerCase());
  if (primary && !history) return;
  event.stopPropagation();
  if (history || event.key === 'Escape') event.preventDefault();
  if (event.key === 'Escape') closeHelp();
}

function CornerFailure({ onRetry }: NoticeActions): React.JSX.Element {
  const notice = useRef<HTMLDivElement>(null);
  // The notice never takes the focus. When it goes while holding the focus, the focus returns to where help was asked.
  useEffect(() => rememberDialogOpener(notice.current), []);
  return <div ref={notice} className="pcad-card pcad-deferred-notice" role="alert" data-own-escape="" onKeyDown={cornerKeyDown}>
    <p>{t('bootstrap.failed')}</p>
    <button type="button" className="pcad-button" title={t('viewport.retry')} onClick={onRetry}>{t('viewport.retry')}</button>
    <button type="button" className="pcad-button" title={t('help.close')} onClick={closeHelp}>{t('help.close')}</button>
  </div>;
}

function CoveredFailure({ onRetry }: NoticeActions): React.JSX.Element {
  const topicId = useAppStore((state) => state.helpTopicId);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId(), messageId = useId();
  useEffect(() => {
    const element = dialog.current, restoreFocus = rememberDialogOpener(element);
    // The first button, Retry, receives the focus from showModal.
    element?.showModal();
    return () => { element?.close(); restoreFocus(); };
  }, []);
  // F1 pressed in this window keeps asking for the same chapter (data-help-topic).
  return <dialog ref={dialog} className="pcad-discard-confirm pcad-deferred-notice" role="alertdialog" aria-modal="true"
    aria-labelledby={titleId} aria-describedby={messageId} data-help-topic={topicId ?? undefined}
    onCancel={(event) => { event.preventDefault(); closeHelp(); }} onKeyDown={(event) => { event.stopPropagation(); }}>
    <h2 id={titleId}>{t('help.title')}</h2>
    <p id={messageId}>{t('help.loadFailed')}</p>
    <div className="pcad-restore__actions">
      <button type="button" className="pcad-button pcad-button--action pcad-button--primary"
        title={t('controlGuide.help.retryChapter')} onClick={onRetry}>{t('help.retry')}</button>
      <button type="button" className="pcad-button pcad-button--action"
        title={t('help.close')} onClick={closeHelp}>{t('help.close')}</button>
    </div>
  </dialog>;
}
