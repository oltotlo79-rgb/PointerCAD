import { DraggableWindowTitle } from '../sketch/DraggableWindowTitle.js';
import { useRef } from 'react';
import { expressionValueFromNumber } from '@pointercad/expression';
import { t, type MessageKey } from '../i18n/t.js';
import { useDialogFocus } from '../shell/dialogFocus.js';
import { useAppStore } from '../store/useAppStore.js';
import { catalogSourceLabel } from './catalogFamilyChoices.js';
import { cancelReplacementPreview, confirmReplacementPreview, startReplaceSelectedComponent } from './replaceActions.js';

export function replacementPreviewText(total: number, unmatched: number,
  key: MessageKey = 'assemblyError.replaceUnmatchedMates'): string {
  return t(key)
    .replace('{total}', String(total))
    .replace('{count}', String(unmatched));
}

/** 窓の題・説明・釦の文言。部品の差し替え(A-46)と、形の表し方の切り替え(X-15c。同じ部品のまま形だけ替える)で分ける。 */
interface PopoverKeys {
  readonly title: MessageKey;
  readonly unmatched: MessageKey;
  readonly confirm: MessageKey;
  readonly confirmGuide: MessageKey;
  readonly cancelGuide: MessageKey;
}
const REPLACEMENT_KEYS: PopoverKeys = {
  title: 'assembly.tool.replacePart', unmatched: 'assemblyError.replaceUnmatchedMates', confirm: 'assembly.replace.confirm',
  confirmGuide: 'controlGuide.button.replacementApply', cancelGuide: 'controlGuide.button.replacementCancel',
};
const REPRESENTATION_KEYS: PopoverKeys = {
  title: 'assembly.representation.title', unmatched: 'assembly.representation.unmatched', confirm: 'assembly.representation.confirm',
  confirmGuide: 'controlGuide.button.representationApply', cancelGuide: 'controlGuide.button.representationCancel',
};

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
  const outer = preview.prepared?.outerReferences;
  const endCapLengthChange = preview.prepared?.endCapLengthChange;
  const catalogBatchCount = preview.prepared?.catalogBatchCount;
  const blocked = preview.refusal !== undefined;
  // 形の表し方の切り替え(replaceActions.ts の startRepresentationChange)だけが、替えた部品の一覧を持つ。
  const keys = preview.prepared?.changedComponentIds === undefined ? REPLACEMENT_KEYS : REPRESENTATION_KEYS;
  const missingDimensions = keys === REPRESENTATION_KEYS ? plan?.unresolvedDimensionIds?.length ?? 0 : 0;
  const batchDescription = catalogBatchCount === undefined || plan?.nextSource.kind !== 'standardPart' ? null
    : t('assembly.replace.catalogBatchPreview').replace('{count}', String(catalogBatchCount))
      .replace('{target}', catalogSourceLabel(plan.nextSource));
  const description = preview.refusal !== undefined ? t(preview.refusal.key) : batchDescription ?? (endCapLengthChange === undefined
    ? replacementPreviewText((plan?.affectedCount ?? 0) + (outer?.affectedCount ?? 0),
      (plan?.unmatchedCount ?? 0) + (outer?.unmatchedCount ?? 0), keys.unmatched)
    : t('assembly.replace.endCapPreview')
      .replace('{before}', expressionValueFromNumber(endCapLengthChange.before).display)
      .replace('{after}', expressionValueFromNumber(endCapLengthChange.after).display));
  return (
    <div
      ref={root}
      className="pcad-popover"
      role="dialog"
      aria-label={t(keys.title)}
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
      <DraggableWindowTitle className="pcad-popover__title">{t(keys.title)}</DraggableWindowTitle>
      {missingDimensions === 0 || (plan?.unmatchedCount ?? 0) > 0 ? <p className="pcad-popover__hint">
        {description}
      </p> : null}
      {missingDimensions > 0 ? <p className="pcad-popover__hint">
        {t('assembly.representation.unmatchedDimensions').replace('{count}', String(missingDimensions))}
      </p> : null}
      {keys === REPRESENTATION_KEYS ? <p className="pcad-popover__hint">{t('assembly.representation.drawingReferenceNotice')}</p> : null}
      <div className="pcad-popover__actions">
        {blocked || endCapLengthChange !== undefined || catalogBatchCount !== undefined
          ? <button title={t('controlGuide.button.replacementFromFile')} type="button" className="pcad-button"
            onClick={() => { void chooseFileForReplacementPreview(); }}>{t('assembly.replace.chooseFileInstead')}</button> : null}
        {blocked ? null : <button title={t(keys.confirmGuide)} type="button" className="pcad-button pcad-button--action"
          onClick={confirmReplacementPreview}>{t(keys.confirm)}</button>}
        <button title={t(keys.cancelGuide)} type="button" className="pcad-button"
          onClick={cancelReplacementPreview}>{t('assembly.place.cancel')}</button>
      </div>
    </div>
  );
}
