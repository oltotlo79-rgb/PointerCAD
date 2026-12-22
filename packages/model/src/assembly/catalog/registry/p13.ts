import type { CatalogFamilyEntry } from '../types.js';
import { FIXED_FLANGED_COUPLING_ENTRY, FLEXIBLE_FLANGED_COUPLING_ENTRY } from './measuredCouplingIdentity.js';
import { OPEN_EXTENSION_SPRING, TORSION_SPRING_ARMS } from './measuredSpringIdentity.js';
import { DISC_SPRING_ENTRY } from './p13Identity.js';
import { RETAINING_SHAFT_ENTRY } from './retainingShaftIdentity.js';

export const P13_CATALOG_FAMILIES: readonly CatalogFamilyEntry[] = [
  { ...DISC_SPRING_ENTRY, load: async () => (await import('../families/discSpringCatalog.js')).DISC_SPRING_CATALOG_FAMILY },
  { ...RETAINING_SHAFT_ENTRY, requiresSolidPlacement: 1, load: async () => (await import('../families/retainingGrooveShaft.js')).RETAINING_GROOVE_SHAFT_FAMILY },
  { ...FIXED_FLANGED_COUPLING_ENTRY, requiresSolidPlacement: 1, load: async () => (await import('../families/measuredFlangedCoupling.js')).FIXED_FLANGED_COUPLING_MEASURED_FAMILY },
  { ...FLEXIBLE_FLANGED_COUPLING_ENTRY, requiresSolidPlacement: 1, load: async () => (await import('../families/measuredFlangedCoupling.js')).FLEXIBLE_FLANGED_COUPLING_MEASURED_FAMILY },
  { ...OPEN_EXTENSION_SPRING, requiresSolidPlacement: true,
    load: async () => (await import('../families/measuredSpring.js')).OPEN_EXTENSION_SPRING_FAMILY },
  { ...TORSION_SPRING_ARMS, requiresSolidPlacement: true,
    load: async () => (await import('../families/measuredSpring.js')).TORSION_SPRING_ARMS_FAMILY },
];
