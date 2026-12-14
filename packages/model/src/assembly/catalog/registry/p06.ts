import type { CatalogFamilyEntry } from '../types.js';

const hint = { key: 'catalog.mechanical.gear.hint', rowLabel: 'specified' } as const;

export const P06_CATALOG_FAMILIES: readonly CatalogFamilyEntry[] = [
  { id: 'spur-gear-specified', group: 'mechanical', kindKey: 'catalog.mechanical.kind.gear.spur', hint,
    load: async () => (await import('../families/involuteGear.js')).SPUR_GEAR_FAMILY },
  { id: 'helical-gear-specified', group: 'mechanical', kindKey: 'catalog.mechanical.kind.gear.helical', hint,
    load: async () => (await import('../families/involuteGear.js')).HELICAL_GEAR_FAMILY },
  { id: 'rack-gear-specified', group: 'mechanical', kindKey: 'catalog.mechanical.kind.gear.rack', hint,
    load: async () => (await import('../families/involuteGear.js')).RACK_GEAR_FAMILY },
  { id: 'spur-gear-jis-normal', group: 'mechanical', kindKey: 'catalog.mechanical.kind.gear.spurJis',
    hint: { key: 'catalog.mechanical.gear.jisHint', rowLabel: 'default' },
    load: async () => (await import('../families/involuteGear.js')).SPUR_JIS_GEAR_FAMILY },
  { id: 'helical-gear-jis-normal', group: 'mechanical', kindKey: 'catalog.mechanical.kind.gear.helicalJis',
    hint: { key: 'catalog.mechanical.gear.jisHint', rowLabel: 'default' },
    load: async () => (await import('../families/involuteGear.js')).HELICAL_JIS_GEAR_FAMILY },
  { id: 'rack-gear-jis-normal', group: 'mechanical', kindKey: 'catalog.mechanical.kind.gear.rackJis',
    hint: { key: 'catalog.mechanical.gear.jisHint', rowLabel: 'default' },
    load: async () => (await import('../families/involuteGear.js')).RACK_JIS_GEAR_FAMILY },
];
