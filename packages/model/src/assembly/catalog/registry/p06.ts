import { CATALOG_FAMILY_ID } from '../familyIds.js';
import type { CatalogFamilyEntry } from '../types.js';

const hint = { key: 'catalog.mechanical.gear.hint', rowLabel: 'specified' } as const;

export const P06_CATALOG_FAMILIES: readonly CatalogFamilyEntry[] = [
  { id: CATALOG_FAMILY_ID.spurGearSpecified, group: 'mechanical', kindKey: 'catalog.mechanical.kind.gear.spur', hint,
    load: async () => (await import('../families/involuteGear.js')).SPUR_GEAR_FAMILY },
  { id: CATALOG_FAMILY_ID.helicalGearSpecified, group: 'mechanical', kindKey: 'catalog.mechanical.kind.gear.helical', hint,
    load: async () => (await import('../families/involuteGear.js')).HELICAL_GEAR_FAMILY },
  { id: CATALOG_FAMILY_ID.rackGearSpecified, group: 'mechanical', kindKey: 'catalog.mechanical.kind.gear.rack', hint,
    load: async () => (await import('../families/involuteGear.js')).RACK_GEAR_FAMILY },
  { id: CATALOG_FAMILY_ID.spurGearJisNormal, group: 'mechanical', kindKey: 'catalog.mechanical.kind.gear.spurJis',
    hint: { key: 'catalog.mechanical.gear.jisHint', rowLabel: 'default' },
    load: async () => (await import('../families/involuteGear.js')).SPUR_JIS_GEAR_FAMILY },
  { id: CATALOG_FAMILY_ID.helicalGearJisNormal, group: 'mechanical', kindKey: 'catalog.mechanical.kind.gear.helicalJis',
    hint: { key: 'catalog.mechanical.gear.jisHint', rowLabel: 'default' },
    load: async () => (await import('../families/involuteGear.js')).HELICAL_JIS_GEAR_FAMILY },
  { id: CATALOG_FAMILY_ID.rackGearJisNormal, group: 'mechanical', kindKey: 'catalog.mechanical.kind.gear.rackJis',
    hint: { key: 'catalog.mechanical.gear.jisHint', rowLabel: 'default' },
    load: async () => (await import('../families/involuteGear.js')).RACK_JIS_GEAR_FAMILY },
];
