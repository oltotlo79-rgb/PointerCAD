import { t } from '../i18n/t.js';
import type { FrameLayoutView } from './frameLayoutInput.js';
import type { SteelInnerSeat } from './slottedPlacementPriority.js';

function faceName(seat: SteelInnerSeat): string {
  const axis = seat.face.axis === 0 ? 'X' : 'Y';
  const direction = (seat.face.outward > 0 ? '+' : '−') + axis;
  const coordinate = String(Number(seat.face.coordinate.toFixed(3)));
  return t('catalog.frameLayout.innerSeat.face')
    .replace('{direction}', direction).replace('{axis}', axis).replace('{coordinate}', coordinate)
    .replace('{id}', () => seat.componentId).replace('{name}', () => seat.name);
}

export function FrameInnerSeatFields({ options, onChoose }: {
  readonly options: NonNullable<FrameLayoutView['innerSeats']>;
  readonly onChoose: (endpoint: number, faceId: string) => void;
}): React.JSX.Element {
  return <>{options.map(({ endpoint, candidates, chosen }) => {
    const line = String(Math.floor(endpoint / 2) + 1);
    const label = t(endpoint % 2 === 0 ? 'catalog.frameLayout.innerSeat.start' : 'catalog.frameLayout.innerSeat.end').replace('{line}', line);
    const faces = candidates.map(seat => ({ id: seat.id, name: faceName(seat) }));
    const face = faces.find(candidate => candidate.id === chosen);
    const stale = chosen !== '' && face === undefined;
    const result = face === undefined
      ? t(stale ? 'catalog.frameLayout.innerSeat.staleGuide' : 'catalog.frameLayout.innerSeat.standardGuide')
      : t('catalog.frameLayout.innerSeat.faceGuide').replace('{face}', () => face.name);
    const title = t('catalog.frameLayout.innerSeat.guide').replace('{result}', () => result);
    return <label key={endpoint} className="pcad-field">
      <span className="pcad-field__label">{label}</span>
      <select className="pcad-field__input" title={title} value={chosen} onChange={event => { onChoose(endpoint, event.currentTarget.value); }}>
        <option value="">{t('catalog.frameLayout.innerSeat.standard')}</option>
        {stale
          ? <option value={chosen} disabled>{t('catalog.frameLayout.innerSeat.stale')}</option> : null}
        {faces.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
      </select>
    </label>;
  })}</>;
}
