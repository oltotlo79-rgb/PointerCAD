import { evaluateExpression, expressionValueFromNumber, type ExpressionValue } from '@pointercad/expression';
import {
  addComponent, addVec3, applyPlacementToPoint, createComponentFor, crossVec3, dotVec3, exceedsMagnitude, withinMagnitude,
  applyPlacementToDirection, assemblyExpressionContext, composePlacement, findComponent, joinRigidGroup, lengthVec3,
  placedFrameMembers, quaternionFromBasis, relativePlacement, resolveSubShapeReference, scaleVec3, subVec3,
  type AssemblyDocument, type MateTarget, type RigidPlacement,
} from '@pointercad/model';

import { subShapeFrameOrigin } from '../solid/subShapeSelection.js';
import type { AssemblyView } from '../store/assemblySlice.js';
import { commitCatalogItemChoice } from './catalogFamilyChoices.js';
import { commitMate, createMateDraft, resolveCurrentMateTarget } from './mateCommands.js';

const TOLERANCE = 1e-6;

export function supportsFixedSideSeat(familyId: string, itemKey: string): boolean {
  return familyId === 'connector-box' && (itemKey === 'pipe-holder-55x37.4x30-al-fe-68g'
    || itemKey === 'pipe-holder-55x37.4x30-al-fe-69g');
}

export function supportsSideSeat(familyId: string, itemKey: string): boolean {
  return supportsFixedSideSeat(familyId, itemKey)
    || (familyId === 't-slot-foot-base' && itemKey === 'foot-59x25x12-h2-d9-steel-130g');
}

export function sideSeatDistance(source: string): number | null {
  if (!/^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/u.test(source.trim())) return null;
  const mm = Number(source);
  return Number.isFinite(mm) ? mm : null;
}

type PickedFace = Extract<MateTarget, { kind: 'subShape' }>;

function plane(document: AssemblyDocument, view: AssemblyView, ref: MateTarget) {
  if (ref.kind !== 'subShape' || ref.ref.fingerprint.kind !== 'face') return null;
  const result = resolveCurrentMateTarget(document, view, ref);
  if (!result.ok || result.target.kind !== 'plane' || result.target.direction === null) return null;
  return { point: result.target.point, normal: result.target.direction };
}

export function currentSideSeatFace(document: AssemblyDocument, view: AssemblyView, ref: MateTarget): ref is PickedFace {
  return plane(document, view, ref) !== null;
}

export function sideSeatGeometry(document: AssemblyDocument, view: AssemblyView, seat: PickedFace, end: PickedFace,
  distance: number) {
  if (!Number.isFinite(distance) || distance < 0 || seat.componentId !== end.componentId
    || seat.ref.bodyFeatureId !== end.ref.bodyFeatureId) return null;
  const surface = plane(document, view, seat);
  const terminus = plane(document, view, end);
  if (surface === null || terminus === null || exceedsMagnitude(dotVec3(surface.normal, terminus.normal), TOLERANCE)) return null;

  const partKey = view.resolved.partKeys.get(seat.componentId);
  const host = view.resolved.placements.get(seat.componentId);
  const bodies = partKey === undefined ? [] : view.bodies.get(partKey)?.filter((entry) => entry.featureId === seat.ref.bodyFeatureId) ?? [];
  if (bodies.length !== 1 || !bodies[0].isValid) return null;
  const body = bodies[0];
  if (body === undefined || host === undefined) return null;
  const seatMatch = resolveSubShapeReference(body, seat.ref);
  const endMatch = resolveSubShapeReference(body, end.ref);
  if (seatMatch.status !== 'matched' || endMatch.status !== 'matched') return null;
  const seatFace = body.faces.find((face) => face.index === seatMatch.match.reference.index);
  const endFace = body.faces.find((face) => face.index === endMatch.match.reference.index);
  const frameOrigin = subShapeFrameOrigin(body);
  const sharedEdges = body.edges.filter((edge) => edge.curveKind === 'line' && edge.length > TOLERANCE
    && seatFace?.boundaryEdgeIndices?.includes(edge.index) === true
    && endFace?.boundaryEdgeIndices?.includes(edge.index) === true);
  if (frameOrigin === null || sharedEdges.length !== 1) return null;

  const edge = applyPlacementToPoint(host, sharedEdges[0].midpoint);
  const inside = dotVec3(subVec3(surface.point, terminus.point), terminus.normal);
  if (withinMagnitude(inside, TOLERANCE)) return null;
  const endSign = inside > 0 ? 1 : -1;
  const inward = scaleVec3(terminus.normal, endSign);
  const rotation = quaternionFromBasis(inward, crossVec3(surface.normal, inward), surface.normal, TOLERANCE);
  if (rotation === null) return null;
  return { origin: addVec3(edge, scaleVec3(inward, distance)), rotation, offset: distance * endSign, endSign } as const;
}

export interface SideSeatRequest {
  readonly familyId: string;
  readonly itemKey: string;
  readonly values: Readonly<Record<string, string>> | undefined;
  readonly documentId: string;
  readonly seat: PickedFace;
  readonly end: PickedFace;
  readonly distance: number;
}

type SideSeatSelection = Pick<SideSeatRequest, 'familyId' | 'itemKey' | 'seat' | 'end' | 'distance'>;

export function sideSeatGeometryForChoice(document: AssemblyDocument, view: AssemblyView, selection: SideSeatSelection) {
  const { familyId, itemKey, seat, end, distance } = selection;
  const geometry = sideSeatGeometry(document, view, seat, end, distance);
  if (geometry === null || !supportsFixedSideSeat(familyId, itemKey)) return geometry;
  const member = placedFrameMembers(document, view.resolved.placements).find((entry) => entry.componentId === seat.componentId);
  if (member === undefined) return null;
  const travel = subVec3(member.end, member.start);
  const length = lengthVec3(travel);
  if (!Number.isFinite(length) || !(length > TOLERANCE) || distance > length) return null;

  // A profile may have slot walls or cross faces. Allow only its end and an exterior longitudinal face.
  const pose = { position: geometry.origin, rotation: geometry.rotation };
  const axis = scaleVec3(travel, 1 / length);
  const alignment = dotVec3(applyPlacementToDirection(pose, [1, 0, 0]), axis);
  const fromStart = subVec3(geometry.origin, member.start);
  const station = alignment > 0 ? distance : length - distance;
  if (!withinMagnitude(Math.abs(alignment) - 1, TOLERANCE)
    || !withinMagnitude(dotVec3(fromStart, axis) - station, TOLERANCE)) return null;
  const surfaceNormal = applyPlacementToDirection(pose, [0, 0, 1]);
  const [x, y] = [dotVec3(surfaceNormal, member.xAxis), dotVec3(surfaceNormal, member.yAxis)];
  const { minX, maxX, minY, maxY } = member.bounds;
  if (withinMagnitude(Math.abs(x) - 1, TOLERANCE)) {
    return withinMagnitude(dotVec3(fromStart, member.xAxis) - (x < 0 ? minX : maxX), TOLERANCE) ? geometry : null;
  }
  return withinMagnitude(Math.abs(y) - 1, TOLERANCE)
    && withinMagnitude(dotVec3(fromStart, member.yAxis) - (y < 0 ? minY : maxY), TOLERANCE) ? geometry : null;
}

/** The existing rigid group derives offsets from authored poses, while selection is in the solved view. */
function fixedSideSeatPlacement(document: AssemblyDocument, view: AssemblyView, hostId: string,
  world: RigidPlacement): RigidPlacement | null {
  const host = findComponent(document, hostId);
  const solved = view.resolved.placements.get(hostId);
  if (host === undefined || solved === undefined) return null;
  const context = assemblyExpressionContext(document);
  const coordinate = (entry: ExpressionValue): number => {
    const result = evaluateExpression(entry.source, context);
    return result.ok ? result.value.value : entry.value;
  };
  const [x, y, z] = host.placement.position;
  const position = [coordinate(x), coordinate(y), coordinate(z)] as const;
  if (!position.every(Number.isFinite)) return null;
  const authored = { position, rotation: host.placement.rotation };
  return composePlacement(authored, relativePlacement(solved, world));
}

export function mountedSideSeatDocument(document: AssemblyDocument, view: AssemblyView, request: SideSeatRequest):
  AssemblyDocument | null {
  if (!supportsSideSeat(request.familyId, request.itemKey)) return null;
  const geometry = sideSeatGeometryForChoice(document, view, request);
  const picked = commitCatalogItemChoice(request.familyId, request.itemKey, request.values);
  if (geometry === null || !picked.ok) return null;
  const { source, name, materialId } = picked.value;
  const fixed = supportsFixedSideSeat(request.familyId, request.itemKey);
  const world = { position: geometry.origin, rotation: geometry.rotation };
  const placement = fixed ? fixedSideSeatPlacement(document, view, request.seat.componentId, world) : world;
  if (placement === null) return null;
  const [x, y, z] = placement.position;
  const component = createComponentFor(document, source, { partName: name, placement: {
    position: [expressionValueFromNumber(x), expressionValueFromNumber(y), expressionValueFromNumber(z)],
    rotation: placement.rotation,
  } });
  const added = addComponent(document, materialId === undefined ? component : { ...component, materialId });
  if (fixed) return joinRigidGroup(added, [request.seat.componentId, component.id]);
  const seated = commitMate(added, { ...createMateDraft(request.documentId, 'coincident'),
    targets: [{ kind: 'origin', componentId: component.id, element: 'xy' }, request.seat],
    targetKinds: ['plane', 'plane'], alignmentSign: 1 });
  if (!seated.ok) return null;
  const stationed = commitMate(seated.document, { ...createMateDraft(request.documentId, 'coincident'),
    targets: [{ kind: 'origin', componentId: component.id, element: 'yz' }, request.end],
    targetKinds: ['plane', 'plane'], source: expressionValueFromNumber(geometry.offset).source,
    alignmentSign: geometry.endSign });
  return stationed.ok ? stationed.document : null;
}

