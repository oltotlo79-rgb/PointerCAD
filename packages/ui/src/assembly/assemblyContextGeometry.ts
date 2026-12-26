import { addVec3, applyPlacementToDirection, applyPlacementToPoint, relativePlacement, resolveSubShapeReference,
  type ContextPlanePoints, type JointOccurrencePath, type MateSubShapeGeometry, type SubShapeRef,
} from '@pointercad/model';
import { subShapeElementId, subShapeRefOf } from '../solid/subShapeSelection.js';
import type { AppState } from '../store/appState.js';
import { assemblyBackgroundLibrary, assemblyCalculation } from '../store/partEditActions.js';
import type { AssemblyMateFaceHit } from '../viewport/createAssemblyLayer.js';
import { assemblyOccurrenceAt } from './mateTargetOccurrence.js';

/** Only the solved placements paired with these exact source bodies may be used together. */
export function currentAssemblyContext(state: AppState) {
  const { assembly, assemblyView: view } = state;
  const calculation = assemblyCalculation(state);
  if (assembly === null || view === null || view.sourceDocument !== assembly
    || view.source?.library !== assemblyBackgroundLibrary(state) || calculation.isComputing || calculation.recomputeCancelled
    || calculation.lastOutcome !== 'success' || calculation.requestedGeneration !== calculation.completedGeneration
    || view.diagnosis?.converged === false || view.meshOwnership?.publicationCurrent() === false
    || state.assemblyDrag !== null || state.assemblyMotionPlaying || state.assemblyMotionPlacements !== null
    || state.assemblyExplodeDraft !== null) return null;
  return view;
}

/** 元の部品のボディと、直す部品から見た配置。どちらの部品も根からの道で指す(部分組立の中の部品も使える)。 */
export function contextSource(state: AppState, targetPath: JointOccurrencePath, sourcePath: JointOccurrencePath, bodyFeatureId: string) {
  const view = currentAssemblyContext(state), document = state.assembly;
  if (view === null || document === null) return null;
  const target = assemblyOccurrenceAt(document, view.resolved, targetPath), source = assemblyOccurrenceAt(document, view.resolved, sourcePath);
  const targetPart = target?.component.source, sourcePart = source?.component.source;
  if (target === null || source === null || targetPart?.kind !== 'part' || sourcePart?.kind !== 'part'
    || target.component.suppressed || source.component.suppressed || !source.visible || targetPart.partRef === sourcePart.partRef) return null;
  const { partKey } = source;
  if (partKey === undefined || partKey !== sourcePart.partRef) return null;
  const part = assemblyBackgroundLibrary(state).parts.get(partKey);
  const targetPose = target.placement, sourcePose = source.placement;
  const bodies = view.bodies.get(partKey) ?? [];
  const [body, duplicate] = bodies.filter(candidate => candidate.featureId === bodyFeatureId);
  if (part === undefined || targetPose === undefined || sourcePose === undefined || body === undefined
    || duplicate !== undefined || !body.isValid) return null;
  return { body, bodies, view, partKey, partId: part.id, pose: relativePlacement(targetPose, sourcePose),
    inversePose: relativePlacement(sourcePose, targetPose) };
}

type PickedContextFace = NonNullable<ReturnType<typeof contextSource>> & {
  readonly reference: SubShapeRef;
  readonly geometry: Extract<MateSubShapeGeometry, { kind: 'face' }>;
};

/** The hit index is scoped to this render; it is never the persisted identity. */
export function pickedContextFace(state: AppState, targetPath: JointOccurrencePath, hit: AssemblyMateFaceHit): PickedContextFace | null {
  const source = contextSource(state, targetPath, hit.occurrencePath ?? [hit.componentId], hit.bodyFeatureId);
  if (source === null || source.partKey !== hit.partKey) return null;
  const reference = subShapeRefOf(source.bodies, subShapeElementId(hit.bodyFeatureId, 'face', hit.faceIndex));
  if (reference === null || reference.fingerprint.kind !== 'face') return null;
  const resolved = resolveSubShapeReference(source.body, reference);
  return resolved.status === 'matched' && resolved.match.reference.index === hit.faceIndex && resolved.match.geometry.kind === 'face'
    ? { ...source, reference, geometry: resolved.match.geometry } : null;
}

export function contextPlanePoints(
  source: NonNullable<ReturnType<typeof contextSource>>, reference: SubShapeRef, requireOrigin: boolean,
): ContextPlanePoints | null {
  if (requireOrigin && reference.origin?.shapeKind !== 'face') return null;
  const resolved = resolveSubShapeReference(source.body, reference);
  if (resolved.status !== 'matched') return null;
  const geometry = resolved.match.geometry;
  if (geometry.kind !== 'face' || geometry.surfaceKind !== 'plane' || geometry.planarBasis === undefined) return null;
  const { origin, xAxis, yAxis } = geometry.planarBasis;
  const point = applyPlacementToPoint(source.pose, origin);
  const points: ContextPlanePoints = [point, addVec3(point, applyPlacementToDirection(source.pose, xAxis)),
    addVec3(point, applyPlacementToDirection(source.pose, yAxis))];
  return points.every(position => position.every(Number.isFinite)) ? points : null;
}
