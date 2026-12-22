import type { CatalogFamilyEntry } from '../types.js';

export const X14_CHECKER: readonly CatalogFamilyEntry[] = [
  { id: 'steel-checker-plate-measured', group: 'steel', kindKey: 'catalog.steel.checkerPlate', requiresSolidPlacement: 1,
    load: async () => (await import('../families/steelCheckerPlate.js')).STEEL_CHECKER_PLATE_FAMILY },
];
