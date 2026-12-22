import type { CatalogFamilyEntry } from '../types.js';

export const X14_ROAD_PLATE: readonly CatalogFamilyEntry[] = [
  { id: 'steel-road-plate-measured', group: 'steel', kindKey: 'catalog.steel.roadPlate', requiresSolidPlacement: 1,
    load: async () => (await import('../families/steelRoadPlate.js')).STEEL_ROAD_PLATE_FAMILY },
];
