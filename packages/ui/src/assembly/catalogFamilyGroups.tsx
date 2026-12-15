import type { CatalogRegistry } from '@pointercad/model';

import { t, type MessageKey } from '../i18n/t.js';
import { familyKindKey, type FamilyPickerCategory } from './catalogFamilyChoices.js';

const MECHANICAL_GROUPS = [
  ['catalog.familyGroup.bearings', ['cam-follower-stud-metric', 'wrapped-bush', 'roller-follower-yoke-metric',
    'angular-contact-ball-bearing', 'thrust-ball-bearing-flat-seat', 'cylindrical-roller-bearing-nu',
    'cylindrical-roller-bearing-nj', 'cylindrical-roller-bearing-nup', 'cylindrical-roller-bearing-n',
    'cylindrical-roller-bearing-nf', 'needle-roller-bearing-rna']],
  ['catalog.familyGroup.screws', ['cross-recessed-pan-head-screw', 'cross-recessed-countersunk-screw',
    'socket-head-cap-screw', 'countersunk-socket-screw', 'hex-bolt-main', 'button-head-socket-screw',
    'cross-recessed-cheese-head-screw', 'set-screw-cup-point', 'set-screw-flat-point', 'set-screw-dog-point', 'set-screw-cone-point']],
  ['catalog.familyGroup.nuts', ['hex-nut-style1-extended', 'hex-nut-style2', 'hex-nut-thin', 'flange-nut']],
  ['catalog.familyGroup.washers', ['plain-washer-normal', 'plain-washer-small', 'plain-washer-large', 'spring-washer-number2', 'spring-washer-number3']],
  ['catalog.familyGroup.pins', ['parallel-pin', 'taper-pin', 'split-pin']],
  ['catalog.familyGroup.rivets', ['cold-countersunk-rivet-90', 'cold-countersunk-rivet-75']],
  ['catalog.familyGroup.keys', ['parallel-key-square']],
  ['catalog.familyGroup.retainingRings', ['e-ring', 'c-ring-shaft', 'c-ring-bore']],
  ['catalog.familyGroup.springs', ['compression-spring']],
  ['catalog.familyGroup.seals', ['oil-seal-specified', 'o-ring-p', 'o-ring-g']],
  ['catalog.familyGroup.transmission', ['timing-pulley-trapezoidal', 'timing-pulley-jis-h', 'spur-gear-specified',
    'helical-gear-specified', 'rack-gear-specified', 'spur-gear-jis-normal', 'helical-gear-jis-normal', 'rack-gear-jis-normal',
    'shaft-collar-specified', 'linear-shaft-specified', 'keyway-stepped-shaft',
    'shaft-holder-specified', 'ball-screw-specified']],
] as const satisfies readonly (readonly [MessageKey, readonly string[]])[];

const mechanicalGroupById = new Map<string, MessageKey>(
  MECHANICAL_GROUPS.flatMap(([key, ids]): [string, MessageKey][] => ids.map((id): [string, MessageKey] => [id, key])),
);

type CatalogEntries = CatalogRegistry['entries'];
type CatalogEntry = CatalogEntries[number];

function familyOption(entry: CatalogEntry): React.JSX.Element {
  return <option key={entry.id} value={entry.id}>{t(familyKindKey(entry.kindKey))}</option>;
}

/** Group the mechanical types without adding a third selection step or opening any family data. */
export function catalogFamilyOptions(group: FamilyPickerCategory, entries: CatalogEntries): React.JSX.Element[] {
  if (group !== 'mechanical') return entries.map(familyOption);
  const grouped = MECHANICAL_GROUPS.flatMap(([key]) => {
    const options = entries.filter(({ id }) => mechanicalGroupById.get(id) === key);
    return options.length === 0 ? [] : [<optgroup key={key} label={t(key)}>{options.map(familyOption)}</optgroup>];
  });
  // Keep newly registered types reachable before their category has been assigned.
  return [...grouped, ...entries.filter(({ id }) => !mechanicalGroupById.has(id)).map(familyOption)];
}
