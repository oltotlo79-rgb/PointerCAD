import type { CurrentOriginIndex, EdgeOrigin, FaceOrigin, OriginBinding, ShapeAddress } from '../subShapeOrigin.js';
import type { SolidFaceInfo } from '../types.js';
import { composeSubShapeOrigins, withinOriginLimits, type SemanticStepInput } from './composeSubShapeOrigins.js';
import type { SubShapeHistoryEntry } from './subShapeHistory.js';
import { originIdentityKey } from './subShapeOrigins.js';

const untracked = (reason: 'missing-native-map' | 'unsupported-operation' | 'limit'): CurrentOriginIndex =>
  ({ version: 1, state: 'untracked', reason });
const addressKey = (address: ShapeAddress): string => `${address.kind}:${address.index}`;

type TrackedOrigins = Extract<CurrentOriginIndex, { state: 'tracked' }>;
type ExtrusionFace = Extract<FaceOrigin, { kind: 'extrude-side' | 'extrude-cap' | 'extrude-curve-side' | 'extrude-curve-cap' }>;

function claimsAddress(binding: OriginBinding, kind: ShapeAddress['kind'], index: number): boolean {
  const matches = (address: ShapeAddress): boolean => address.kind === kind && address.index === index;
  if (binding.state === 'unique' || binding.state === 'merged') return matches(binding.current);
  return binding.state === 'split' && binding.candidates.some(matches);
}

function uniqueExtrusionFace(origins: TrackedOrigins, index: number): ExtrusionFace | null {
  const claims = origins.bindings.filter((binding) => claimsAddress(binding, 'face', index));
  const first = claims[0];
  if (claims.length !== 1 || first?.state !== 'unique' || first.origin.shapeKind !== 'face') return null;
  const identity = first.origin.identity;
  if (identity.kind !== 'extrude-cap' && identity.kind !== 'extrude-side'
    && identity.kind !== 'extrude-curve-cap' && identity.kind !== 'extrude-curve-side') return null;
  const key = originIdentityKey(first.origin);
  return origins.bindings.filter((binding) => originIdentityKey(binding.origin) === key).length === 1 ? identity : null;
}

export function isUnnamedBlendEdge(origins: TrackedOrigins, index: number): boolean {
  if (origins.bindings.some((binding) => claimsAddress(binding, 'edge', index))) return false;
  const regions = origins.fingerprintFallback;
  if (regions === undefined) return !origins.bindings.some((binding) => binding.origin.shapeKind === 'edge');
  const matches = regions.filter(({ current }) => current.kind === 'edge' && current.index === index);
  return matches.length === 1 && matches[0].reason === 'unsupported-producer';
}

/** Describe an unnamed edge for a new blend face, without publishing a new reference to the input edge. */
export function proveExtrusionBlendSource(origins: TrackedOrigins, faces: readonly SolidFaceInfo[],
  nativeNeighbors: readonly number[], edgeIndex: number): EdgeOrigin | null {
  if (nativeNeighbors.length !== 2 || nativeNeighbors[0] === nativeNeighbors[1]) return null;
  const [first, second] = nativeNeighbors;
  const a = uniqueExtrusionFace(origins, first), b = uniqueExtrusionFace(origins, second);
  if (a === null || b === null || a.featureId !== b.featureId || a.profile.sketchId !== b.profile.sketchId
    || a.profile.faceFeatureId !== b.profile.faceFeatureId) return null;
  const one = faces.filter((face) => face.index === first), two = faces.filter((face) => face.index === second);
  const firstBoundary = one[0]?.boundaryEdgeIndices, secondBoundary = two[0]?.boundaryEdgeIndices;
  if (one.length !== 1 || two.length !== 1 || firstBoundary === undefined || secondBoundary === undefined) return null;
  const shared = firstBoundary.filter((index) => secondBoundary.includes(index));
  if (shared.length !== 1 || shared[0] !== edgeIndex) return null;
  const aKey = originIdentityKey(a), bKey = originIdentityKey(b);
  if (aKey === bKey) return null;
  const pair: readonly [FaceOrigin, FaceOrigin] = aKey < bKey ? [a, b] : [b, a];
  return { kind: 'face-intersection-edge', featureId: a.featureId, faces: pair };
}

/** Builder history carries old identities. Only a selected, unique native edge may name a new blend face. */
export function semanticOperationOrigins(
  featureId: string,
  inputs: readonly SemanticStepInput[],
  history: readonly SubShapeHistoryEntry[],
  blend?: { readonly operation: 'fillet' | 'chamfer'; readonly selectedEdgeIndices: readonly number[];
    readonly provenUnnamedEdges?: ReadonlyMap<number, EdgeOrigin> },
  options?: { readonly allowUntrackedRegions?: boolean },
): CurrentOriginIndex {
  if (inputs.length === 0 || (options?.allowUntrackedRegions !== true && inputs.some((input) => input.origins.state === 'untracked'))) {
    return untracked('unsupported-operation');
  }
  const inherited = composeSubShapeOrigins({ featureId, inputs, allowUntrackedRegions: options?.allowUntrackedRegions }, history);
  if (inherited.state !== 'tracked' || blend === undefined) return inherited;
  const primary = inputs[0];
  if (primary.origins.state !== 'tracked') return inherited;
  type Region = NonNullable<typeof inherited.fingerprintFallback>[number];
  const occupied = new Set<string>();
  for (const binding of inherited.bindings) {
    if (binding.state === 'unique' || binding.state === 'merged') occupied.add(addressKey(binding.current));
    if (binding.state === 'split') for (const address of binding.candidates) occupied.add(addressKey(address));
  }
  const claims: { faces: ShapeAddress[]; binding?: OriginBinding; reason?: Region['reason'] }[] = [];
  const claimCounts = new Map<string, number>();
  for (const index of new Set(blend.selectedEdgeIndices)) {
    const entry = history.find((item) => item.sourceId === primary.sourceId
      && item.input.kind === 'edge' && item.input.index === index);
    const faceMap = new Map<string, ShapeAddress>();
    for (const current of entry?.generated ?? []) if (current.kind === 'face') faceMap.set(addressKey(current), current);
    const faces = [...faceMap.values()];
    for (const current of faces) claimCounts.set(addressKey(current), (claimCounts.get(addressKey(current)) ?? 0) + 1);
    // Every selected edge's actual Generated claims count, including unnamed or
    // ambiguous sources. A later valid source cannot launder a shared new face.
    const sourceClaims = primary.origins.bindings.filter((binding) => claimsAddress(binding, 'edge', index));
    const [source] = sourceClaims;
    const named = sourceClaims.length === 1 && source?.state === 'unique' && source.origin.shapeKind === 'edge'
      ? source.origin.identity : undefined;
    const evidence = blend.provenUnnamedEdges?.get(index);
    const proven = blend.operation === 'chamfer' && evidence !== undefined && faces.length === 1
      && isUnnamedBlendEdge(primary.origins, index) ? evidence : undefined;
    const identity = named ?? proven;
    if (identity !== undefined) {
      const origin = { version: 1 as const, shapeKind: 'face' as const,
        identity: { kind: 'blend-face' as const, featureId, operation: blend.operation, source: identity } };
      if (!withinOriginLimits(origin)) return untracked('limit');
      const [first, second, ...rest] = faces;
      const binding: OriginBinding = first === undefined ? { origin, state: 'missing', reason: 'history-missing' }
        : second === undefined ? { origin, state: 'unique', current: first }
          : { origin, state: 'split', candidates: [first, second, ...rest] };
      claims.push({ faces, binding });
    } else {
      const regions = primary.origins.fingerprintFallback?.filter(region =>
        region.current.kind === 'edge' && region.current.index === index) ?? [];
      claims.push({ faces, ...(sourceClaims.length === 0 && regions.length === 1
        ? { reason: regions[0].reason } : {}) });
    }
  }
  const added: OriginBinding[] = [];
  const fingerprintFallback: Region[] = [...(inherited.fingerprintFallback ?? [])].filter(region =>
    !claimCounts.has(addressKey(region.current)));
  for (const claim of claims) {
    const conflict = claim.faces.some(current => occupied.has(addressKey(current))
      || (claimCounts.get(addressKey(current)) ?? 0) !== 1);
    if (claim.binding !== undefined) {
      added.push(conflict ? { origin: claim.binding.origin, state: 'untracked', reason: 'missing-native-map' } : claim.binding);
    } else if (!conflict && claim.reason !== undefined && claim.faces.length === 1) {
      fingerprintFallback.push({ current: claim.faces[0], reason: claim.reason });
    }
  }
  return { ...inherited, bindings: [...inherited.bindings, ...added],
    ...(inherited.fingerprintFallback !== undefined || claims.some(claim => claim.reason !== undefined)
      ? { fingerprintFallback } : {}) };
}
