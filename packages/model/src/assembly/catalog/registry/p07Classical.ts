import { CATALOG_FAMILY_ID } from '../familyIds.js';
import type { CatalogFamilyEntry } from '../types.js';

export const P07_CLASSICAL_CATALOG_FAMILIES: readonly CatalogFamilyEntry[] = [
  {
    id: CATALOG_FAMILY_ID.classicalVPulley, group: 'mechanical', kindKey: 'catalog.mechanical.classicalVPulley.kind',
    hint: { key: 'catalog.mechanical.classicalVPulley.hint', rowLabel: 'specified' },
    load: async () => (await import('../families/classicalVPulley.js')).CLASSICAL_V_PULLEY_FAMILY,
  },
];
