import {
  buildStandardPartFromSource, emptyEmbeddedPartAttachments, partKeyOf, PRODUCT_CATALOG_REGISTRY, resolvePart,
  type SolidBody, type StandardPartSource,
} from '@pointercad/model';

import { issuePlacementPreview } from './placementPreviewSettlement.js';
import type { AssemblyReplacementRunner } from './replaceCommands.js';

/** The proof is owned by one native result for the full catalog source. */
const admitted = new WeakMap<readonly SolidBody[], string>();

export function requiresMeasuredSpringPlacement(familyId: string): boolean {
  return PRODUCT_CATALOG_REGISTRY.entry(familyId)?.requiresSolidPlacement === true;
}

export function verifiedCatalogPlacementMatches(source: StandardPartSource, bodies: readonly SolidBody[] | undefined): boolean {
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

export function requiresMeasuredSteelPlacement(familyId: string): boolean {
  const entry = PRODUCT_CATALOG_REGISTRY.entry(familyId);
  return entry?.group === 'steel' && typeof entry.requiresSolidPlacement === 'number';
}

export function requiresMechanicalTerminalPlacement(familyId: string): boolean {
  const entry = PRODUCT_CATALOG_REGISTRY.entry(familyId);
  return entry?.group === 'mechanical' && typeof entry.requiresSolidPlacement === 'number';
}

export function requiresVerifiedCatalogPlacement(familyId: string): boolean {
  return PRODUCT_CATALOG_REGISTRY.entry(familyId)?.requiresSolidPlacement !== undefined;
}

function hasCompleteNativeBodies(bodies: readonly SolidBody[], expected: ReadonlySet<string>): boolean {
  return bodies.length === expected.size && new Set(bodies.map(({ featureId }) => featureId)).size === expected.size
    && bodies.every((body) => expected.has(body.featureId) && body.bodyKind === 'solid' && body.isValid
      && Number.isFinite(body.volume) && body.volume > 0 && body.mesh.indices.length > 0);
}

export async function resolveVerifiedCatalogPlacement(runner: AssemblyReplacementRunner, source: StandardPartSource,
  isCurrent: () => boolean): Promise<readonly SolidBody[]> {
  if (source.catalog !== 'catalogItem' || !isCurrent()) return [];
  const count = PRODUCT_CATALOG_REGISTRY.entry(source.options.family ?? '')?.requiresSolidPlacement;
  if (count === undefined) return [];
  if (count === true) return resolveMeasuredSpringPlacement(runner, source, isCurrent);
  if (!Number.isSafeInteger(count) || count <= 0) return [];
  return resolveCatalogTerminalBodies(runner, source, count, isCurrent);
}

export function resolveSingleCatalogBody(runner: AssemblyReplacementRunner, source: StandardPartSource,
  isCurrent: () => boolean): Promise<readonly SolidBody[]> {
  return resolveCatalogTerminalBodies(runner, source, 1, isCurrent);
}

async function resolveCatalogTerminalBodies(runner: AssemblyReplacementRunner, source: StandardPartSource,
  count: number, isCurrent: () => boolean): Promise<readonly SolidBody[]> {
  if (source.catalog !== 'catalogItem' || !isCurrent()) return [];
  const document = buildStandardPartFromSource(source);
  if (document === null) return [];
  const resolved = resolvePart(document);
  const live = new Set(resolved.liveBodyIds);
  if (resolved.errors.length > 0 || live.size !== count || live.size !== resolved.liveBodyIds.length) return [];
  const bodies = await issuePlacementPreview(runner, document, emptyEmbeddedPartAttachments(),
    crypto.randomUUID(), () => !isCurrent());
  if (!isCurrent() || !hasCompleteNativeBodies(bodies, live)) return [];
  admitted.set(bodies, partKeyOf(source));
  return bodies;
}
