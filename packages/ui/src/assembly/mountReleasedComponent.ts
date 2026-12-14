import { addVec3, belowMagnitude, lengthVec3, rigidGroupMemberIds, scaleVec3, subVec3, withinMagnitude } from '@pointercad/model';
import type { AssemblyDocument, MateTarget, SolidBody } from '@pointercad/model';

import { subShapeElementId, subShapeRefOf } from '../solid/subShapeSelection.js';
import type { AssemblyMateFaceHit, AssemblyMountDrop } from '../viewport/createAssemblyLayer.js';
import type { AssemblyDragState } from './dragComponentActions.js';
import { mechanicalContactFor, remountOnContact, supportsFlatSeatDrag } from './mechanicalMount.js';

const TOLERANCE_MM = 1e-6;
const SHAFTS = new Set(['linear-shaft-specified']);
type Face = SolidBody['faces'][number];
/**
 * notMounted: no fitting hole, or not a mount target. The release stays the ordinary move, as without a drop mount.
 * failed: a hole of the seat size was found but the mount cannot be decided or placed. The drag is cancelled.
 */
export type MountResult = { readonly kind: 'notMounted' } | { readonly kind: 'failed' }
  | { readonly kind: 'mounted'; readonly document: AssemblyDocument };
const notMounted: MountResult = { kind: 'notMounted' };
const failed: MountResult = { kind: 'failed' };

function shareCircularBoundary(body: SolidBody, cylinder: Face, plane: Face): boolean {
  return body.edges.some(edge => edge.curveKind === 'circle'
    && cylinder.boundaryEdgeIndices?.includes(edge.index) === true
    && plane.boundaryEdgeIndices?.includes(edge.index) === true);
}

function localSeatRadii(body: SolidBody, kind: 'ring' | 'shaft', targetExterior: boolean): number[] {
  const seats = body.faces.filter(face => face.surfaceKind === 'plane' && face.axis !== null
    && withinMagnitude(face.centroid[2], TOLERANCE_MM) && withinMagnitude(Math.abs(face.axis[2]) - 1, TOLERANCE_MM));
  return body.faces.flatMap(face => face.surfaceKind === 'cylinder' && face.cylinderSpan != null
    && face.axisOrigin != null && face.axis !== null && face.radius !== null
    && withinMagnitude(face.axisOrigin[0], TOLERANCE_MM) && withinMagnitude(face.axisOrigin[1], TOLERANCE_MM)
    && withinMagnitude(Math.abs(face.axis[2]) - 1, TOLERANCE_MM)
    && (kind === 'ring' ? face.cylinderExterior === !targetExterior : face.cylinderExterior === true && !targetExterior)
    && seats.some(seat => shareCircularBoundary(body, face, seat)) ? [face.radius] : []);
}

function targetAt(body: SolidBody, componentId: string, face: Face): MateTarget | null {
  const ref = subShapeRefOf([body], subShapeElementId(body.featureId, 'face', face.index));
  return ref === null ? null : { kind: 'subShape', componentId, ref };
}

function nearbyContacts(drag: AssemblyDragState, hit: AssemblyMateFaceHit, body: SolidBody, drop: AssemblyMountDrop) {
  return body.faces.flatMap(cylinder => {
    const radius = cylinder.radius, exterior = cylinder.cylinderExterior;
    if (cylinder.surfaceKind !== 'cylinder' || cylinder.cylinderSpan == null || radius === null || exterior === undefined) return [];
    const axis = targetAt(body, hit.componentId, cylinder);
    if (axis === null) return [];
    return body.faces.flatMap(plane => {
      if (plane.surfaceKind !== 'plane' || (hit.faceIndex !== cylinder.index && hit.faceIndex !== plane.index)
        || !shareCircularBoundary(body, cylinder, plane)) return [];
      const seat = targetAt(body, hit.componentId, plane);
      const contact = seat === null ? null : mechanicalContactFor(drag.document, drag.view, axis, seat);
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
  const source = component?.source;
  // A rigid group has one ownership/solve path. Use the ordinary drag for the whole group.
  if (source?.kind !== 'standardPart' || rigidGroupMemberIds(drag.document, id).length !== 1) return notMounted;
  const family = source.options.family ?? '';
  const ring = source.catalog === 'deepGrooveBallBearing' || (source.catalog === 'catalogItem'
    && supportsFlatSeatDrag(family, source.options.item ?? ''));
  const kind = ring ? 'ring' : source.catalog === 'catalogItem' && SHAFTS.has(family) ? 'shaft' : null;
  if (kind === null || drag.document.mates.some(mate => !mate.suppressed && [mate.a.componentId, mate.b.componentId].includes(id))
    || drag.document.joints.some(joint => !joint.suppressed && [joint.a.componentId, joint.b.componentId].includes(id))) return notMounted;
  // A face of a part inside a sub-assembly (its partKey is not the top-level component's) is not a mount target.
  const host = drag.document.components.find(component => component.id === hit.componentId && component.visible && !component.suppressed);
  if (host === undefined || host.id === id || drag.view.resolved.partKeys.get(host.id) !== hit.partKey) return notMounted;
  const body = drag.view.bodies.get(hit.partKey)?.find(candidate => candidate.featureId === hit.bodyFeatureId);
  const partKey = drag.view.resolved.partKeys.get(id);
  const sourceBodies = partKey === undefined ? [] : drag.view.bodies.get(partKey)?.filter(candidate => candidate.isValid) ?? [];
  if (body?.isValid !== true || sourceBodies.length === 0) return notMounted;
  const drop = hit.mountDrop;
  if (drop === undefined || drop.sourceDocument !== drag.document || drop.sourceBodies !== drag.view.bodies
    || !drop.current() || !drop.worldPoint.every(Number.isFinite)) return notMounted;
  const contacts = nearbyContacts(drag, hit, body, drop);
  if (contacts.length === 0) return notMounted;
  const [first, second] = contacts.filter(({ exterior, radius }) =>
    sourceBodies.some(source => localSeatRadii(source, kind, exterior).some(value => withinMagnitude(value - radius, TOLERANCE_MM))))
    .sort((a, b) => a.distance - b.distance);
  if (first === undefined) return notMounted;
  if (!Number.isFinite(first.distance)
    || (second !== undefined && belowMagnitude(second.distance - first.distance, TOLERANCE_MM))) return failed;
  const document = remountOnContact(drag.document, drag.view, id, {
    axis: first.axis, seat: first.seat, documentId: drag.documentId,
  }, !first.exterior);
  return document === null ? failed : { kind: 'mounted', document };
}
