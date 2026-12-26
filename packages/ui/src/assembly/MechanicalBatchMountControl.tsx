import { t } from '../i18n/t.js';
import { displayNumber } from '../sketch/numericInputPresentation.js';
import { activeComponentPick } from '../store/componentPickActions.js';
import { useAppStore } from '../store/useAppStore.js';
import { mateTargetComponentName } from './mateTargetOccurrence.js';
import { fittedSleeveSupportDimensions } from './mechanicalMount.js';

export function renderFittedSleevePickGuide(pick: NonNullable<ReturnType<typeof activeComponentPick>>): React.JSX.Element | null {
  if (pick.placement?.kind !== 'catalogItem') return null;
  const support = fittedSleeveSupportDimensions(pick.placement.familyId, pick.placement.itemKey);
  if (support === null) return null;
  const choosingAxis = pick.mountAxis === undefined;
  const seatKey = support.kind === 'sinteredSleeve' ? 'assembly.mechanicalMount.sleeveSeat'
    : 'assembly.mechanicalMount.fittedSleeveSeat';
  const instructions = t(choosingAxis ? 'assembly.mechanicalMount.sleeveAxis' : seatKey)
    .replace('{diameter}', displayNumber(support.diameter).text)
    .replace('{length}', displayNumber(support.length).text)
    .replace('{outerDiameter}', displayNumber(support.outerDiameter).text);
  return <p className="pcad-popover__hint" aria-live="polite">
    {pick.notice === 'notPlaced' ? t(choosingAxis ? 'assembly.mechanicalMount.sleeveAxisRejected'
      : 'assembly.mechanicalMount.sleeveSeatRejected') : null}
    {instructions}
  </p>;
}

export function MechanicalBatchMountControl(): React.JSX.Element | null {
  const pick = useAppStore((state) => {
    const active = activeComponentPick(state);
    return active?.purpose === 'placementMount' && active.mountBatch !== undefined ? active : null;
  });
  const assembly = useAppStore((state) => state.assembly);
  const resolved = useAppStore((state) => state.assemblyView?.resolved);
  if (pick === null || assembly === null || pick.mountBatch === undefined) return null;

  const sites = pick.mountBatch;
  const sleeveGuide = renderFittedSleevePickGuide(pick);
  return <section aria-label={t('assembly.mechanicalMount.batchLabel')}>
    {sleeveGuide ?? <p className="pcad-popover__hint" aria-live="polite">
      {t(pick.mountAxis === undefined ? 'assembly.mechanicalMount.batchAxis' : 'assembly.mechanicalMount.seat')}
    </p>}
    {pick.mountAxis === undefined ? null : <button type="button" className="pcad-button" onClick={() => {
      useAppStore.getState().resetMechanicalMountAxis();
    }} title={t('assembly.mechanicalMount.axisAgain')}>{t('assembly.mechanicalMount.axisAgain')}</button>}
    {sleeveGuide === null && pick.notice === 'notPlaced' ? <p role="alert">{t('assembly.mechanicalMount.invalid')}</p> : null}
    {sites.length > 0 ? <ol>
      {sites.map(({ axis, contact }, index) => {
        const name = mateTargetComponentName(assembly, resolved, axis);
        return <li key={axis.kind === 'subShape' ? JSON.stringify([axis.componentId, axis.ref.bodyFeatureId, axis.ref.index, ...contact])
          : JSON.stringify([axis.componentId, axis.element])}>
          {name}{' '}{t('assembly.mechanicalMount.batchPosition').replace('{position}', contact.map((mm) => displayNumber(mm).text).join(', '))}{' '}
          <button type="button" className="pcad-button" onClick={() => {
            useAppStore.getState().removeMechanicalMountSite(index);
          }} title={t('assembly.mechanicalMount.batchRemove')}>{t('assembly.mechanicalMount.batchRemove')}</button>
        </li>;
      })}
    </ol> : null}
    <div className="pcad-popover__actions">
      <button type="button" className="pcad-button pcad-button--action" disabled={sites.length < 2 || pick.mountAxis !== undefined} title={t('assembly.mechanicalMount.batchConfirm').replace('{count}', String(sites.length))}
        onClick={() => { useAppStore.getState().confirmMechanicalMountBatch(); }}>
        {t('assembly.mechanicalMount.batchConfirm').replace('{count}', String(sites.length))}
      </button>
      <button type="button" className="pcad-button" onClick={() => { useAppStore.getState().cancelComponentPick(); }} title={t('assembly.mechanicalMount.batchCancel')}>
        {t('assembly.mechanicalMount.batchCancel')}
      </button>
    </div>
  </section>;
}
