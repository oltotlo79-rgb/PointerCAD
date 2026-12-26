/**
 * 置いた部分組立の取り込み直しの確認の窓と、入れた後の知らせ(X-17)。文書を変えるのは窓の「取り込み直す」だけ。
 */
import { Fragment, useEffect, useId, useRef } from 'react';

import { messageText } from '../i18n/failureMessage.js';
import { t, type MessageKey } from '../i18n/t.js';
import { rememberDialogOpener } from '../shell/dialogFocus.js';
import { DraggableWindowTitle } from '../sketch/DraggableWindowTitle.js';
import { useAppStore } from '../store/useAppStore.js';
import type { SubAssemblyRefreshPlan, SubAssemblyRefreshState } from './refreshSubAssembly.js';
import { confirmSubAssemblyRefresh, dismissSubAssemblyRefresh, lostReferenceNames } from './refreshSubAssemblyActions.js';

const LOSS_KIND_KEYS: Readonly<Record<SubAssemblyRefreshPlan['losses'][number]['kind'], MessageKey>> = {
  mate: 'assembly.refreshSub.lossMate',
  joint: 'assembly.refreshSub.lossJoint',
  dimension: 'assembly.refreshSub.lossDimension',
  connection: 'assembly.refreshSub.lossConnection',
  drive: 'assembly.refreshSub.lossDrive',
};
const LOSS_REASON_KEYS: Readonly<Record<SubAssemblyRefreshPlan['losses'][number]['reason'], MessageKey>> = {
  gone: 'assembly.refreshSub.lossGone',
  changed: 'assembly.refreshSub.lossChanged',
};
type Relink = SubAssemblyRefreshPlan['relinks'][number];
/** 部品の固定・作図面の結び付けの、行き先ごとの見出しと 1 行の文。 */
const RELINK_GROUPS: readonly (Pick<Relink, 'kind' | 'outcome'> & { readonly title: MessageKey; readonly item: MessageKey })[] = [
  { kind: 'attachment', outcome: 'detached', title: 'assembly.refreshSub.detachedAttachments', item: 'assembly.refreshSub.relinkAttachment' },
  { kind: 'attachment', outcome: 'changed', title: 'assembly.refreshSub.changedAttachments', item: 'assembly.refreshSub.relinkAttachment' },
  { kind: 'contextLink', outcome: 'detached', title: 'assembly.refreshSub.detachedPlanes', item: 'assembly.refreshSub.relinkPlane' },
  { kind: 'contextLink', outcome: 'changed', title: 'assembly.refreshSub.changedPlanes', item: 'assembly.refreshSub.relinkPlane' },
];

/** 確かめる事の並び。選んだファイルが違うと気づけるよう、ファイル名と中の部品の対応の数を先に出す。 */
function refreshLines({ componentName, fileName, plan }: Extract<SubAssemblyRefreshState, { stage: 'confirm' }>): readonly string[] {
  const text = (key: MessageKey, parameters: Readonly<Record<string, string>> = {}): string => messageText({ key, parameters });
  return [
    text('assembly.refreshSub.target', { name: componentName, count: String(plan.occurrenceCount) }),
    text('assembly.refreshSub.file', { file: fileName, assembly: plan.fileAssemblyName }),
    text('assembly.refreshSub.counts', { kept: String(plan.keptCount), added: String(plan.addedCount), removed: String(plan.removedCount) }),
    ...(plan.keptCount === 0 && plan.removedCount > 0 ? [text('assembly.refreshSub.noMatch')] : []),
    ...(plan.innerSubAssemblyCount === 0 ? []
      : [text('assembly.refreshSub.inner', { count: String(plan.innerSubAssemblyCount), name: componentName })]),
    text('assembly.refreshSub.impact'),
  ];
}

/** 外れるか相手が替わる、部品の固定と作図面の結び付け。無い種類は出さない。 */
function RelinkLists({ relinks }: Pick<SubAssemblyRefreshPlan, 'relinks'>): React.JSX.Element {
  const reasonText = ({ reason }: Relink): string =>
    t(reason === 'reimported' ? 'assembly.refreshSub.relinkReimported' : LOSS_REASON_KEYS[reason]);
  return <>{RELINK_GROUPS.map(({ kind, outcome, title, item }) => {
    const found = relinks.filter((relink) => relink.kind === kind && relink.outcome === outcome);
    return found.length === 0 ? null : <Fragment key={title}>
      <p>{t(title)}</p>
      <ul>
        {found.map((relink, index) => <li key={String(index)}>
          {messageText({ key: item, parameters: { name: relink.name, reason: reasonText(relink) } })}
        </li>)}
      </ul>
    </Fragment>;
  })}</>;
}

/** 確認の窓。最初の焦点は「戻る」。Esc でも戻る。 */
export function SubAssemblyRefreshDialog(): React.JSX.Element | null {
  const refresh = useAppStore((state) => state.assemblySubRefresh);
  const documentId = useAppStore((state) => state.activeDocumentId);
  const assembly = useAppStore((state) => state.assembly);
  const library = useAppStore((state) => state.assemblyLibrary);
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const messageId = useId();
  const request = refresh?.stage === 'confirm' && refresh.documentId === documentId && refresh.document === assembly
    && refresh.library === library ? refresh : null;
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
  const { losses, relinks, changedCouplings } = request.plan;
  return (
    <dialog ref={dialog} className="pcad-discard-confirm" role="alertdialog" aria-modal="true" aria-labelledby={titleId}
      aria-describedby={messageId} data-help-topic="replace-subassembly" data-testid="refresh-subassembly"
      onCancel={(event) => { event.preventDefault(); dismissSubAssemblyRefresh(); }}
      onKeyDown={(event) => {
        // 画面全体の近道のキーより先に Esc を「戻る」として受ける(ほかの確認の窓と同じ)。
        if (event.key === 'Escape') { event.preventDefault(); dismissSubAssemblyRefresh(); }
        event.stopPropagation();
      }}>
      <h2 id={titleId}>{t('assembly.refreshSub.title')}</h2>
      <div id={messageId}>
        {refreshLines(request).map((line) => <p key={line}>{line}</p>)}
        {losses.length === 0 ? <p>{t('assembly.refreshSub.noLosses')}</p> : <>
          <p>{t('assembly.refreshSub.losses')}</p>
          <ul>
            {losses.map((loss, index) => <li key={`${loss.kind}:${String(index)}`}>
              {messageText({ key: LOSS_KIND_KEYS[loss.kind], parameters: { name: loss.name, reason: t(LOSS_REASON_KEYS[loss.reason]) } })}
            </li>)}
          </ul>
        </>}
        <RelinkLists relinks={relinks} />
        {changedCouplings.length === 0 ? null
          : <p>{messageText({ key: 'assembly.refreshSub.couplings', parameters: { ids: changedCouplings.join(t('inspection.listSeparator')) } })}</p>}
      </div>
      <div className="pcad-restore__actions">
        <button type="button" className="pcad-button pcad-button--action" title={t('assembly.refreshSub.confirmTooltip')}
          onClick={() => { confirmSubAssemblyRefresh(); }}>{t('assembly.refreshSub.confirm')}</button>
        <button ref={cancel} type="button" className="pcad-button pcad-button--action" title={t('assembly.refreshSub.cancelTooltip')}
          onClick={() => { dismissSubAssemblyRefresh(); }}>{t('assembly.refreshSub.cancel')}</button>
      </div>
    </dialog>
  );
}

/** 入れた後の形で相手が見つからなくなった合致・ジョイントの名の知らせ。元に戻すか閉じると消える。 */
export function SubAssemblyRefreshNotice(): React.JSX.Element | null {
  const names = useAppStore((state) => lostReferenceNames(state));
  if (names === '') return null;
  const title = t('assembly.refreshSub.lostTitle');
  return (
    <section className="pcad-popover pcad-popover--bolted-joint" role="dialog" aria-label={title} data-testid="refresh-subassembly-lost">
      <DraggableWindowTitle className="pcad-popover__title">{title}</DraggableWindowTitle>
      <p role="status">{messageText({ key: 'assembly.refreshSub.lostNotice', parameters: { names } })}</p>
      <div className="pcad-popover__actions">
        <button type="button" className="pcad-button" title={t('assembly.refreshSub.lostCloseTooltip')}
          onClick={() => { dismissSubAssemblyRefresh(); }}>{t('assembly.refreshSub.lostClose')}</button>
      </div>
    </section>
  );
}
