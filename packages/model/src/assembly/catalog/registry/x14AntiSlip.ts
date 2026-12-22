import type { CatalogFamilyEntry } from '../types.js';

export const X14_ANTI_SLIP: readonly CatalogFamilyEntry[] = [
  { id: 'x14-anti-slip-plates', group: 'steel', kindKey: 'catalog.x14.antiSlipPlates', requiresSolidPlacement: 1,
    load: async () => (await import('../families/x14Sections/antiSlipPlateFamily.js')).X14_ANTI_SLIP_PLATE_FAMILY },
];
