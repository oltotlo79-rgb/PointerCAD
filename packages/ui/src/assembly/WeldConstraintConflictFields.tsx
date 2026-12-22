import type { WeldConstraintRef, WeldConstraintSuspensionPlan } from '@pointercad/model';

import { t, type MessageKey } from '../i18n/t.js';
import { weldConstraintCaption } from './WeldConstraintResumeControls.js';

/** 欄の見出しと案内。止める拘束の選び方は溶接と入れ子の締結で同じで、確定する物の名だけが違う(X-07)。 */
const TEXT = {
  weld: { heading: 'assembly.weldConstraints.conflicts', guide: 'assembly.weldConstraints.choose' },
  bolt: { heading: 'assembly.boltedJoint.constraints.conflicts', guide: 'assembly.boltedJoint.constraints.choose' },
} as const satisfies Record<'weld' | 'bolt', { readonly heading: MessageKey; readonly guide: MessageKey }>;

interface Props {
  readonly plan: WeldConstraintSuspensionPlan | null;
  readonly selected: readonly WeldConstraintRef[];
  readonly onSelectionChange: (selected: readonly WeldConstraintRef[]) => void;
  readonly disabled?: boolean;
  readonly joint?: keyof typeof TEXT;
}

/** The selected IDs are only a draft. Only the weld or nested bolt commit may change stored suppression. */
export function WeldConstraintConflictFields({ plan, selected, onSelectionChange, disabled = false, joint = 'weld' }: Props): React.JSX.Element | null {
  if (plan === null || plan.conflicts.length === 0) return null;
  return (
    <fieldset className="pcad-section" disabled={disabled}>
      <legend className="pcad-section__title">{t(TEXT[joint].heading)}</legend>
      <p>{t(TEXT[joint].guide)}</p>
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
