import type { WeldConstraintRef, WeldConstraintSuspensionPlan } from '@pointercad/model';

import { t } from '../i18n/t.js';
import { weldConstraintCaption } from './WeldConstraintResumeControls.js';

interface Props {
  readonly plan: WeldConstraintSuspensionPlan | null;
  readonly selected: readonly WeldConstraintRef[];
  readonly onSelectionChange: (selected: readonly WeldConstraintRef[]) => void;
  readonly disabled?: boolean;
}

/** The selected IDs are only a draft. Only the weld commit may change stored suppression. */
export function WeldConstraintConflictFields({ plan, selected, onSelectionChange, disabled = false }: Props): React.JSX.Element | null {
  if (plan === null || plan.conflicts.length === 0) return null;
  return (
    <fieldset className="pcad-section" disabled={disabled}>
      <legend className="pcad-section__title">{t('assembly.weldConstraints.conflicts')}</legend>
      <p>{t('assembly.weldConstraints.choose')}</p>
      {plan.conflicts.map((row) => {
        const sameRow = (entry: WeldConstraintRef): boolean => entry.kind === row.kind && entry.id === row.id;
        const checked = selected.some(sameRow);
        const caption = weldConstraintCaption(row);
        return (
          <label key={`${row.kind}:${row.id}`} className="pcad-field">
            <input type="checkbox" checked={checked} title={caption} onChange={(event) => {
              const entry = { kind: row.kind, id: row.id };
              const without = selected.filter((other) => !sameRow(other));
              onSelectionChange(event.currentTarget.checked ? [...without, entry] : without);
            }} />
            <span>{caption}</span>
          </label>
        );
      })}
    </fieldset>
  );
}
