import type { AssemblyDocument } from '@pointercad/model';

import { t, type MessageKey } from '../i18n/t.js';
import { expressionErrorMessage } from '../sketch/expressionErrorText.js';
import { placementFromSources, type PlacementSources } from './placeComponent.js';

const POSITION_FIELDS = ['assembly.place.x', 'assembly.place.y', 'assembly.place.z'] as const;
const ANGLE_FIELDS = ['assembly.place.rotateX', 'assembly.place.rotateY', 'assembly.place.rotateZ'] as const;
const INDICES = [0, 1, 2] as const;
export const PLACEMENT_POSE_AXES = ['x', 'y', 'z'] as const;

export function PlacementPoseFields({ assembly, sources, angles = false, disabled, onChange }: {
  readonly assembly: AssemblyDocument;
  readonly sources: PlacementSources;
  readonly angles?: boolean;
  readonly disabled?: boolean;
  readonly onChange: (index: 0 | 1 | 2, source: string) => void;
}): React.JSX.Element {
  const evaluation = placementFromSources(assembly, sources);
  const labels: readonly [MessageKey, MessageKey, MessageKey] = angles ? ANGLE_FIELDS : POSITION_FIELDS;
  return (
    <div className="pcad-popover__fields" data-placement-adjustment="true">
      {INDICES.map((index) => {
        const error = evaluation.ok ? null : evaluation.errors[index];
        return (
          <label key={index} className={'pcad-field' + (error === null ? '' : ' pcad-field--error')}>
            <span className="pcad-field__label">{t(labels[index])}</span>
            <input className="pcad-field__input" value={sources[index]} disabled={disabled} title={t(angles ? 'propertyPanel.assemblyPose.angleGuide' : 'propertyPanel.assemblyPose.positionGuide')}
              data-placement-pose-field={`${angles ? 'rotation' : 'position'}-${PLACEMENT_POSE_AXES[index]}`}
              aria-invalid={error === null ? undefined : true}
              onChange={(event) => onChange(index, event.currentTarget.value)} />
            <span className="pcad-field__unit">{angles ? '°' : t('assembly.place.unit')}</span>
            {error === null ? null : <span className="pcad-field__message">{expressionErrorMessage(error)}</span>}
          </label>
        );
      })}
    </div>
  );
}
