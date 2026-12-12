import { expressionErrorMessage } from '../sketch/expressionErrorText.js';
import { DraggableWindowTitle } from '../sketch/DraggableWindowTitle.js';
import { useEffect, useRef } from 'react';
import { t } from '../i18n/t.js';
import { useDialogFocus } from '../shell/dialogFocus.js';
import { useAppStore } from '../store/useAppStore.js';
import { useFilePlacementShape } from './usePlacementPreviewGeometry.js';
import { PLACEMENT_POSE_AXES, PlacementPoseFields } from './PlacementPoseFields.js';
import { placementRotationText } from './PlacementAngleEntry.js';
import { partFilePlacement, PlacePointButton } from './PlacePointButton.js';
import { cancelPlaceComponent, commitPlaceComponent, placementRotationAtCommit, updatePlaceComponentAngle, updatePlaceComponentSource } from './placeComponentActions.js';
import { placementFromSources, ZERO_PLACEMENT_SOURCES } from './placeComponent.js';

const FIELDS = [
  ['assembly.place.x', 0],
  ['assembly.place.y', 1],
  ['assembly.place.z', 2],
] as const;

/** 部品を選んだ後、ビューポート内でXYZを式として受け取る非モーダル入力。 */
export function PlaceComponentPopover(): React.JSX.Element | null {
  useFilePlacementShape();
  const placement = useAppStore((state) => state.assemblyPlacement);
  const assembly = useAppStore((state) => state.assembly);
  // 「置く」が使う置く向きの文(R-05。「3D で押して入れる」の頼みの間は今の回し、ほかは押した時に移した回し)。回していなければ出さない。
  const rotation = useAppStore((state) => {
    const current = placementRotationAtCommit(state);
    return current === undefined ? null : placementRotationText(current);
  });
  const firstField = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  // 部品を選んだ後に開く窓。閉じた時に、開いた元(「組む」のメニューの釦)へ焦点を戻す(C-03)。
  useDialogFocus(() => root.current, placement !== null && placement.kind !== 'choosing', { initial: () => firstField.current });

  useEffect(() => {
    if (placement?.kind === 'ready') {
      firstField.current?.focus();
      firstField.current?.select();
    }
  }, [placement?.requestId, placement?.kind]);

  if (placement === null || assembly === null) return null;
  if (placement.kind === 'choosing') {
    return (
      <div className="pcad-popover" role="status" style={{ left: '16px', top: '16px' }}>
        <DraggableWindowTitle className="pcad-popover__title">{t('assembly.place.choosing')}</DraggableWindowTitle>
      </div>
    );
  }
  const sources = placement.sources;
  const evaluation = placementFromSources(assembly, sources);
  const angles = placement.angleSources ?? ZERO_PLACEMENT_SOURCES;
  const canCommit = evaluation.ok && placementFromSources(assembly, angles).ok;
  const committing = placement.kind === 'committing';
  const previewLoading = placement.previewGeometry?.phase === 'loading' ? t('assembly.place.previewLoading') : undefined;

  const submit = (): void => {
    if (canCommit && !committing) void commitPlaceComponent();
  };

  return (
    <div
      ref={root}
      className="pcad-popover"
      role="dialog"
      aria-label={t('assembly.place.title')}
      style={{ left: '16px', top: '16px' }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          cancelPlaceComponent();
        } else if (event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          submit();
        }
      }}
    >
      <DraggableWindowTitle className="pcad-popover__title">{t('assembly.place.title')}</DraggableWindowTitle>
      <div className="pcad-popover__fields">
        {FIELDS.map(([labelKey, index]) => {
          const error = evaluation.ok ? null : evaluation.errors[index];
          const value = evaluation.ok ? evaluation.placement.position[index] : null;
          return (
            <label key={labelKey} className={'pcad-field' + (error === null ? '' : ' pcad-field--error')}>
              <span className="pcad-field__label">{t(labelKey)}</span>
              <input
                title={t('assembly.guide.placeCoordinate')} ref={index === 0 ? firstField : null}
                className="pcad-field__input"
                data-placement-pose-field={`position-${PLACEMENT_POSE_AXES[index]}`}
                value={sources[index]}
                disabled={committing}
                aria-invalid={error === null ? undefined : true}
                onChange={(event) => {
                  updatePlaceComponentSource(index, event.currentTarget.value);
                }}
              />
              <span className="pcad-field__unit">{t('assembly.place.unit')}</span>
              <span className="pcad-field__message">
                {error === null ? (value === null ? '' : `= ${value.display}`) : expressionErrorMessage(error)}
              </span>
            </label>
          );
        })}
      </div>
      <PlacementPoseFields assembly={assembly} sources={angles} angles disabled={committing} onChange={updatePlaceComponentAngle} />
      <p className="pcad-popover__hint">{t('assembly.place.hint')}</p>
      <p role="status" className="pcad-status-line" title={previewLoading}>{previewLoading}</p>
      {rotation === null ? null : <p className="pcad-popover__hint" aria-live="polite">{rotation}</p>}
      <PlacePointButton file placement={committing ? null : partFilePlacement} />
      <div className="pcad-popover__actions">
        <button
          type="button"
          className="pcad-button pcad-button--action"
          aria-disabled={!canCommit || committing}
          title={t('assembly.place.commitTooltip')}
          onMouseDown={(event) => event.preventDefault()}
          onClick={submit}
        >
          {t(committing ? 'assembly.place.committing' : 'assembly.place.commit')}
        </button>
        <button
          type="button"
          className="pcad-button"
          title={t('assembly.place.cancelTooltip')}
          onMouseDown={(event) => event.preventDefault()}
          onClick={cancelPlaceComponent}
        >
          {t('assembly.place.cancel')}
        </button>
      </div>
    </div>
  );
}
