import { DraggableWindowTitle } from '../sketch/DraggableWindowTitle.js';
import { useRef } from 'react';
import { expressionValueFromNumber } from '@pointercad/expression';
import { t } from '../i18n/t.js';
import { useDialogFocus } from '../shell/dialogFocus.js';
import { useAppStore } from '../store/useAppStore.js';
import { catalogSourceLabel } from './catalogFamilyChoices.js';
import { cancelReplacementPreview, confirmReplacementPreview, startReplaceSelectedComponent } from './replaceActions.js';

export function replacementPreviewText(total: number, unmatched: number): string {
  return t('assemblyError.replaceUnmatchedMates')
    .replace('{total}', String(total))
    .replace('{count}', String(unmatched));
}

export async function chooseFileForReplacementPreview(startFile = startReplaceSelectedComponent): Promise<void> {
  const state = useAppStore.getState();
  const preview = state.assemblyReplacementPreview;
  if (preview === null || state.activeDocumentId !== preview.documentId) return;
  const target = preview.prepared === null ? preview.refusal : preview.prepared.plan;
  if (state.assembly !== target.before) return;
  cancelReplacementPreview();
  state.setSelection([target.componentId]);
  await startFile();
}

/** 選び直せない参照があるときだけ出る、その場の確認。背景の操作は塞がない。 */
export function ReplacementPopover(): React.JSX.Element | null {
  const preview = useAppStore((state) => state.assemblyReplacementPreview);
  const root = useRef<HTMLDivElement>(null);
  // 開いた時は窓の中へ、閉じた時は開いた元へ焦点を戻す(C-03)。
  useDialogFocus(() => root.current, preview !== null);
  if (preview === null) return null;
  const plan = preview.prepared?.plan;
  const endCapLengthChange = preview.prepared?.endCapLengthChange;
  const catalogBatchCount = preview.prepared?.catalogBatchCount;
  const blocked = preview.refusal !== undefined;
  const batchDescription = catalogBatchCount === undefined || plan?.nextSource.kind !== 'standardPart' ? null
    : t('assembly.replace.catalogBatchPreview').replace('{count}', String(catalogBatchCount))
      .replace('{target}', catalogSourceLabel(plan.nextSource));
  const description = preview.refusal !== undefined ? t(preview.refusal.key) : batchDescription ?? (endCapLengthChange === undefined
    ? replacementPreviewText(plan?.affectedCount ?? 0, plan?.unmatchedCount ?? 0)
    : t('assembly.replace.endCapPreview')
      .replace('{before}', expressionValueFromNumber(endCapLengthChange.before).display)
      .replace('{after}', expressionValueFromNumber(endCapLengthChange.after).display));
  return (
    <div
      ref={root}
      className="pcad-popover"
      role="dialog"
      aria-label={t('assembly.tool.replacePart')}
      style={{ left: '16px', top: '16px' }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          cancelReplacementPreview();
        } else if (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement)) {
          event.preventDefault();
          event.stopPropagation();
          confirmReplacementPreview();
        }
      }}
    >
      <DraggableWindowTitle className="pcad-popover__title">{t('assembly.tool.replacePart')}</DraggableWindowTitle>
      <p className="pcad-popover__hint">
        {description}
      </p>
      <div className="pcad-popover__actions">
        {blocked || endCapLengthChange !== undefined || catalogBatchCount !== undefined
          ? <button title={t('controlGuide.button.replacementFromFile')} type="button" className="pcad-button"
            onClick={() => { void chooseFileForReplacementPreview(); }}>{t('assembly.replace.chooseFileInstead')}</button> : null}
        {blocked ? null : <button title={t('controlGuide.button.replacementApply')} type="button" className="pcad-button pcad-button--action"
          onClick={confirmReplacementPreview}>{t('assembly.replace.confirm')}</button>}
        <button title={t('controlGuide.button.replacementCancel')} type="button" className="pcad-button"
          onClick={cancelReplacementPreview}>{t('assembly.place.cancel')}</button>
      </div>
    </div>
  );
}
