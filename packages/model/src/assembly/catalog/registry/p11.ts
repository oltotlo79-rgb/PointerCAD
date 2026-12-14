import type { CatalogFamilyEntry } from '../types.js';

export const P11_CATALOG_FAMILIES: readonly CatalogFamilyEntry[] = [
  { id: 'cold-countersunk-rivet-90', group: 'mechanical', kindKey: 'catalog.mechanical.kind.coldCountersunkRivet',
    load: async () => (await import('../families/coldCountersunkRivet.js')).COLD_COUNTERSUNK_RIVET_FAMILY },
  { id: 'cold-countersunk-rivet-75', group: 'mechanical', kindKey: 'catalog.mechanical.kind.coldCountersunkRivet75',
    load: async () => (await import('../families/coldCountersunkRivet.js')).COLD_COUNTERSUNK_RIVET_75_FAMILY },
];
