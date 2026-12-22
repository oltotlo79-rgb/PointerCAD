import { MEASURED_JOINT_BODY_COUNT } from '../families/x14Sections/measuredJointLayout.js';
import type { CatalogFamilyEntry } from '../types.js';

export const X14_MEASURED_SECTIONS: readonly CatalogFamilyEntry[] = [
  { id: 'x14-rail-50-measured', group: 'steel', kindKey: 'catalog.x14.rail50Measured',
    load: async () => (await import('../families/x14Sections/measuredRailFamilies.js')).X14_MEASURED_50_RAIL_FAMILY },
  { id: 'x14-rail-joints-measured', group: 'steel', kindKey: 'catalog.x14.jointsMeasured',
    requiresSolidPlacement: MEASURED_JOINT_BODY_COUNT,
    load: async () => (await import('../families/x14Sections/measuredRailFamilies.js')).X14_MEASURED_JOINT_FAMILY },
];
