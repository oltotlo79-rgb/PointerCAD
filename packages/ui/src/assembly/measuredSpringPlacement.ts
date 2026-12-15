import {
  buildStandardPartFromSource, emptyEmbeddedPartAttachments, partKeyOf, PRODUCT_CATALOG_REGISTRY,
  type SolidBody, type StandardPartSource,
} from '@pointercad/model';

import { issuePlacementPreview } from './placementPreviewSettlement.js';
import type { AssemblyReplacementRunner } from './replaceCommands.js';

/** The proof is owned by one native result for the full catalog source. */
const admitted = new WeakMap<readonly SolidBody[], string>();

export function requiresMeasuredSpringPlacement(familyId: string): boolean {
  return PRODUCT_CATALOG_REGISTRY.entry(familyId)?.requiresSolidPlacement === true;
}

export function measuredSpringPlacementMatches(source: StandardPartSource, bodies: readonly SolidBody[] | undefined): boolean {
  return bodies !== undefined && admitted.get(bodies) === partKeyOf(source);
}

export async function resolveMeasuredSpringPlacement(runner: AssemblyReplacementRunner, source: StandardPartSource,
  isCurrent: () => boolean): Promise<readonly SolidBody[]> {
  if (!isCurrent()) return [];
  const document = buildStandardPartFromSource(source);
  const feature = document?.solids[0];
  if (document === null || document.solids.length !== 1 || feature?.kind !== 'spring' || feature.catalogEnds === undefined) return [];
  const bodies = await issuePlacementPreview(runner, document, emptyEmbeddedPartAttachments(),
    crypto.randomUUID(), () => !isCurrent());
  const body = bodies[0];
  if (!isCurrent() || bodies.length !== 1 || body?.featureId !== feature.id || body.bodyKind !== 'solid'
    || !body.isValid || !Number.isFinite(body.volume) || body.volume <= 0 || body.mesh.indices.length === 0) return [];
  admitted.set(bodies, partKeyOf(source));
  return bodies;
}
