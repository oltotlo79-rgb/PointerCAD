import { X14_CHECKER } from './x14Checker.js';
import { X14_EXPANDED } from './x14Expanded.js';
import { X14_ANTI_SLIP } from './x14AntiSlip.js';
import { X14_BARS_AND_PIPES } from './x14BarsAndPipes.js';
import { X14_SECTIONS } from './x14Sections.js';
import { X14_MEASURED_SECTIONS } from './x14MeasuredSections.js';
import { X14_ROAD_PLATE } from './x14RoadPlate.js';
import type { CatalogFamilyEntry } from '../types.js';

export const X14_CATALOG_FAMILIES: readonly CatalogFamilyEntry[] = [
  { id: 'steel-rectangular-plate-stock', group: 'steel', kindKey: 'catalog.steel.rectangularPlate',
    load: async () => (await import('../families/steelPlateStock.js')).STEEL_PLATE_STOCK_FAMILY },
  ...X14_BARS_AND_PIPES,
  ...X14_SECTIONS,
  ...X14_MEASURED_SECTIONS,
  ...X14_ROAD_PLATE,
  ...X14_CHECKER,
  ...X14_EXPANDED,
  ...X14_ANTI_SLIP,
];
