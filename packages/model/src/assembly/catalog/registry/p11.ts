import { CATALOG_FAMILY_ID } from '../familyIds.js';
import type { CatalogFamilyEntry } from '../types.js';

export const P11_CATALOG_FAMILIES: readonly CatalogFamilyEntry[] = [
  { id: CATALOG_FAMILY_ID.headlessTaperKey, group: 'mechanical', kindKey: 'catalog.mechanical.kind.headlessTaperKey',
    load: async () => (await import('../families/headlessTaperKey.js')).HEADLESS_TAPER_KEY },
  { id: CATALOG_FAMILY_ID.woodruffKeyRoundBottom, group: 'mechanical', kindKey: 'catalog.mechanical.kind.woodruffKeyRoundBottom',
    load: async () => (await import('../families/woodruffKeys.js')).WOODRUFF_KEY_ROUND_BOTTOM },
  { id: CATALOG_FAMILY_ID.woodruffKeyFlatBottom, group: 'mechanical', kindKey: 'catalog.mechanical.kind.woodruffKeyFlatBottom',
    load: async () => (await import('../families/woodruffKeys.js')).WOODRUFF_KEY_FLAT_BOTTOM },
  { id: CATALOG_FAMILY_ID.squareNut, group: 'mechanical', kindKey: 'catalog.mechanical.kind.squareNut',
    load: async () => (await import('../families/squareNut.js')).SQUARE_NUT_FAMILY },
  { id: CATALOG_FAMILY_ID.coldCountersunkRivet90, group: 'mechanical', kindKey: 'catalog.mechanical.kind.coldCountersunkRivet',
    load: async () => (await import('../families/coldCountersunkRivet.js')).COLD_COUNTERSUNK_RIVET_FAMILY },
  { id: CATALOG_FAMILY_ID.coldCountersunkRivet75, group: 'mechanical', kindKey: 'catalog.mechanical.kind.coldCountersunkRivet75',
    load: async () => (await import('../families/coldCountersunkRivet.js')).COLD_COUNTERSUNK_RIVET_75_FAMILY },
];
