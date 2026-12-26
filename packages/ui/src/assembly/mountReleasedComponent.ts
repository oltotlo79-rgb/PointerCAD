import { addVec3, belowMagnitude, lengthVec3, mateTargetForOccurrence, rigidGroupMemberIds, scaleVec3, subVec3, withinMagnitude } from '@pointercad/model';
import type { AssemblyDocument, JointOccurrencePath, MateTarget, SolidBody } from '@pointercad/model';

import { subShapeElementId, subShapeRefOf } from '../solid/subShapeSelection.js';
import type { AssemblyMateFaceHit, AssemblyMountDrop } from '../viewport/createAssemblyLayer.js';
import type { AssemblyDragState } from './dragComponentActions.js';
import { assemblyOccurrenceAt } from './mateTargetOccurrence.js';
import { hasCircularMountBoundary, hasReleasedFlangedSeat, mechanicalMountContact, mountRingRadiusMatches, mountSeatRadiiMatch,
  releasedMountProfile, remountOnContact, type ReleasedMountProfile } from './mechanicalMount.js';

const TOLERANCE_MM = 1e-6;
type Face = SolidBody['faces'][number];
/**
 * notMounted: no fitting hole, or not a mount target. The release stays the ordinary move, as without a drop mount.
 * failed: a hole of the seat size was found but the mount cannot be decided or placed. The drag is cancelled.
 */
export type MountResult = { readonly kind: 'notMounted' } | { readonly kind: 'failed' }
  | { readonly kind: 'mounted'; readonly document: AssemblyDocument };
const notMounted: MountResult = { kind: 'notMounted' };
const failed: MountResult = { kind: 'failed' };

function localSeatRadii(body: SolidBody, kind: 'ring' | 'shaft', targetExterior: boolean): number[] {
  const seats = body.faces.filter(face => face.surfaceKind === 'plane' && face.axis !== null
    && withinMagnitude(face.centroid[2], TOLERANCE_MM) && withinMagnitude(Math.abs(face.axis[2]) - 1, TOLERANCE_MM));
  return body.faces.flatMap(face => face.surfaceKind === 'cylinder' && face.cylinderSpan != null
    && face.axisOrigin != null && face.axis !== null && face.radius !== null
    && withinMagnitude(face.axisOrigin[0], TOLERANCE_MM) && withinMagnitude(face.axisOrigin[1], TOLERANCE_MM)
    && withinMagnitude(Math.abs(face.axis[2]) - 1, TOLERANCE_MM)
    && (kind === 'ring' ? face.cylinderExterior === !targetExterior : face.cylinderExterior === true && !targetExterior)
    && seats.some(seat => hasCircularMountBoundary(body, face, seat)) ? [face.radius] : []);
}

/** Only the current sleeve with both catalog end faces can be fitted again. */
function hasFittedSleeveEnds(body: SolidBody, profile: Extract<ReleasedMountProfile, { kind: 'shaftSleeve' }>): boolean {
  const { innerRadius, outerRadius, length } = profile.sleeve;
  if (body.bodyKind !== 'solid') return false;
  const bores = body.faces.filter(face => {
    if (face.surfaceKind !== 'cylinder' || face.cylinderExterior !== false || face.radius === null
      || face.axisOrigin == null || face.axis === null || face.cylinderSpan == null
      || !withinMagnitude(face.radius - innerRadius, TOLERANCE_MM)
      || !withinMagnitude(Math.hypot(face.axisOrigin[0], face.axisOrigin[1]), TOLERANCE_MM)
      || !withinMagnitude(Math.abs(face.axis[2]) - 1, TOLERANCE_MM)) return false;
    const { axisOrigin, axis, cylinderSpan } = face;
    const ends = cylinderSpan.map(offset => axisOrigin[2] + offset * axis[2]);
    return withinMagnitude(Math.min(...ends), TOLERANCE_MM) && withinMagnitude(Math.max(...ends) - length, TOLERANCE_MM);
  });
  const bore = bores[0];
  if (bores.length !== 1 || bore === undefined) return false;
  return [0, length].every(height => {
    const ends = body.faces.filter(face => face.surfaceKind === 'plane' && face.axis !== null
      && withinMagnitude(face.centroid[2] - height, TOLERANCE_MM)
      && withinMagnitude(Math.abs(face.axis[2]) - 1, TOLERANCE_MM)
      && face.boundaryEdgeIndices?.length === 2 && hasCircularMountBoundary(body, bore, face));
    if (ends.length !== 1) return false;
    const boundaries = body.edges.filter(edge => ends[0]?.boundaryEdgeIndices?.includes(edge.index) === true);
    return boundaries.length === 2 && [innerRadius, outerRadius].every(radius => boundaries.some(edge =>
      edge.curveKind === 'circle' && edge.axisOrigin != null && edge.axis !== null && edge.radius !== null
      && withinMagnitude(Math.hypot(edge.axisOrigin[0], edge.axisOrigin[1]), TOLERANCE_MM)
      && withinMagnitude(edge.axisOrigin[2] - height, TOLERANCE_MM)
      && withinMagnitude(Math.abs(edge.axis[2]) - 1, TOLERANCE_MM)
      && withinMagnitude(edge.radius - radius, TOLERANCE_MM)
      && withinMagnitude(edge.length - 2 * Math.PI * radius, TOLERANCE_MM)));
  });
}

function targetAt(body: SolidBody, path: JointOccurrencePath, face: Face): MateTarget | null {
  const ref = subShapeRefOf([body], subShapeElementId(body.featureId, 'face', face.index));
  return ref === null ? null : mateTargetForOccurrence(path, ref);
}

/** 離した面の部品の、根からの道(部分組立の中の部品の当たりだけが、長さ 2 以上の道を持つ)。 */
function hitPath(hit: AssemblyMateFaceHit): JointOccurrencePath {
  return hit.occurrencePath ?? [hit.componentId];
}

function nearbyContacts(drag: AssemblyDragState, hit: AssemblyMateFaceHit, body: SolidBody, drop: AssemblyMountDrop, profile: ReleasedMountProfile) {
  const path = hitPath(hit);
  return body.faces.flatMap(cylinder => {
    const radius = cylinder.radius, exterior = cylinder.cylinderExterior;
    if (cylinder.surfaceKind !== 'cylinder' || cylinder.cylinderSpan == null || radius === null || exterior === undefined) return [];
    if (profile.kind === 'ring' && !mountRingRadiusMatches(profile, radius, exterior)) return [];
    const axis = targetAt(body, path, cylinder);
    if (axis === null) return [];
    return body.faces.flatMap(plane => {
      if (plane.surfaceKind !== 'plane' || (hit.faceIndex !== cylinder.index && hit.faceIndex !== plane.index)
        || !hasCircularMountBoundary(body, cylinder, plane)) return [];
      const seat = targetAt(body, path, plane);
      const contact = seat === null ? null : mechanicalMountContact(drag.document, drag.view, profile, axis, seat);
      if (seat === null || contact === null) return [];
      const radial = subVec3(drop.worldPoint, contact.point);
      const distance = lengthVec3(radial);
      if (plane.index === hit.faceIndex && (!(distance > 0)
        || !drop.nearPointer(addVec3(contact.point, scaleVec3(radial, radius / distance))))) return [];
      return [{ axis, seat, exterior, radius, distance }];
    });
  });
}

/** Only a drop on a current native, matching circle with an actual seat is a mount. */
export function mountReleasedComponent(drag: AssemblyDragState, hit: AssemblyMateFaceHit): MountResult {
  const id = drag.prepared.componentId;
  const component = drag.document.components.find(item => item.id === id);
  // A rigid group has one ownership/solve path. Use the ordinary drag for the whole group.
  if (component === undefined || rigidGroupMemberIds(drag.document, id).length !== 1) return notMounted;
  const profile = releasedMountProfile(component.source);
  if (profile === null || drag.document.mates.some(mate => !mate.suppressed && [mate.a.componentId, mate.b.componentId].includes(id))
    || drag.document.joints.some(joint => !joint.suppressed && [joint.a.componentId, joint.b.componentId].includes(id))) return notMounted;
  // The path must lead to the part that was drawn there: its partKey is the one of the hit.
  const path = hitPath(hit), host = assemblyOccurrenceAt(drag.document, drag.view.resolved, path);
  if (host === null || !host.visible || host.component.suppressed || path[0] === id || host.partKey !== hit.partKey) return notMounted;
  const body = drag.view.bodies.get(hit.partKey)?.find(candidate => candidate.featureId === hit.bodyFeatureId);
  const partKey = drag.view.resolved.partKeys.get(id);
  const bodies = partKey === undefined ? [] : drag.view.bodies.get(partKey) ?? [];
  const sourceBodies = bodies.filter(candidate => candidate.isValid);
  if (body?.isValid !== true || sourceBodies.length === 0) return notMounted;
  if (profile.kind === 'shaftSleeve'
    && (sourceBodies.length !== 1 || !sourceBodies.every(source => hasFittedSleeveEnds(source, profile)))) return notMounted;
  if (profile.kind === 'flangedHousing'
    && (bodies.length !== 1 || !bodies.every(source => hasReleasedFlangedSeat(source, profile)))) return notMounted;
  const drop = hit.mountDrop;
  if (drop === undefined || drop.sourceDocument !== drag.document || drop.sourceBodies !== drag.view.bodies
    || !drop.current() || !drop.worldPoint.every(Number.isFinite)) return notMounted;
  const contacts = nearbyContacts(drag, hit, body, drop, profile);
  const kind = profile.kind === 'shaft' ? 'shaft' : 'ring';
  if (contacts.length === 0) return notMounted;
  const [first, second] = contacts.filter(({ exterior, radius }) =>
    profile.kind === 'flangedHousing' ? !exterior && mountSeatRadiiMatch(radius, profile.annulus.innerRadius)
      : sourceBodies.some(source => localSeatRadii(source, kind, exterior).some(value => mountSeatRadiiMatch(value, radius))))
    .sort((a, b) => a.distance - b.distance);
  if (first === undefined) return notMounted;
  if (!drop.current() || !Number.isFinite(first.distance)
    || (second !== undefined && belowMagnitude(second.distance - first.distance, TOLERANCE_MM))) return failed;
  const document = remountOnContact(drag.document, drag.view, id, {
    axis: first.axis, seat: first.seat, documentId: drag.documentId,
  }, profile, !first.exterior);
  return document === null ? failed : { kind: 'mounted', document };
}
