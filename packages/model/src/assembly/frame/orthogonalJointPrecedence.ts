import { withinMagnitude } from '../../numericTolerance.js';
import {
  addVec3, crossVec3, distanceVec3, dotVec3, isFiniteVec3, lengthVec3, scaleVec3, subVec3, type Vec3,
} from '../../sketch/vec3.js';

const AXIS_TOLERANCE = 1e-6;
const END_TOLERANCE_MM = 0.01;

interface JointSeatPlane {
  readonly point: Vec3;
  readonly normal: Vec3;
}

/** World-space seat planes resolved from one compatible connector datum. */
interface ResolvedJointCut {
  readonly componentId: string;
  readonly start: Vec3;
  readonly end: Vec3;
  readonly jointEnd: 'start' | 'end';
  readonly throughSeat: JointSeatPlane;
  readonly insertedSeat: JointSeatPlane;
  readonly minimumLength: number;
  readonly maximumLength: number;
}

export interface JointCutChange {
  readonly componentId: string;
  readonly jointEnd: 'start' | 'end';
  readonly fixedEnd: Vec3;
  readonly nextJointEnd: Vec3;
  readonly nextOrigin: Vec3;
  readonly previousLength: number;
  readonly length: number;
}

interface CutLine {
  readonly cut: ResolvedJointCut;
  readonly fixed: Vec3;
  readonly moving: Vec3;
  readonly axis: Vec3;
  readonly length: number;
}

function unitVector(vector: Vec3): Vec3 | null {
  const norm = lengthVec3(vector);
  if (!Number.isFinite(norm) || norm === 0) return null;
  const direction: Vec3 = [vector[0] / norm, vector[1] / norm, vector[2] / norm];
  return isFiniteVec3(direction) ? direction : null;
}

function cutLine(cut: ResolvedJointCut): CutLine | null {
  const fixed = cut.jointEnd === 'start' ? cut.end : cut.start;
  const moving = cut.jointEnd === 'start' ? cut.start : cut.end;
  const delta = subVec3(moving, fixed);
  const axis = unitVector(delta);
  if (axis === null || !Number.isFinite(cut.minimumLength) || !Number.isFinite(cut.maximumLength)
    || cut.minimumLength < 0 || cut.minimumLength > cut.maximumLength) return null;
  return { cut, fixed, moving, axis, length: lengthVec3(delta) };
}

function lengthAtSeat(line: CutLine, seat: JointSeatPlane): number | null {
  const normal = unitVector(seat.normal);
  if (normal === null || !isFiniteVec3(seat.point)
    || !withinMagnitude(lengthVec3(crossVec3(normal, line.axis)), AXIS_TOLERANCE)) return null;
  const length = dotVec3(subVec3(seat.point, line.fixed), normal) / dotVec3(line.axis, normal);
  if (!Number.isFinite(length) || length <= 0 || length < line.cut.minimumLength || length > line.cut.maximumLength) return null;
  return length;
}

function changeCut(line: CutLine, wasThrough: boolean): JointCutChange | null {
  const { cut } = line;
  const oldLength = lengthAtSeat(line, wasThrough ? cut.throughSeat : cut.insertedSeat);
  const newLength = lengthAtSeat(line, wasThrough ? cut.insertedSeat : cut.throughSeat);
  if (oldLength === null || newLength === null || !withinMagnitude(line.length - oldLength, END_TOLERANCE_MM)
    || withinMagnitude(newLength - line.length, END_TOLERANCE_MM)) return null;
  if (wasThrough ? newLength >= line.length : newLength <= line.length) return null;
  const nextJointEnd = addVec3(line.fixed, scaleVec3(line.axis, newLength));
  if (!isFiniteVec3(nextJointEnd)) return null;
  return {
    componentId: cut.componentId,
    jointEnd: cut.jointEnd,
    fixedEnd: line.fixed,
    nextJointEnd,
    nextOrigin: cut.jointEnd === 'start' ? nextJointEnd : line.fixed,
    previousLength: line.length,
    length: newLength,
  };
}

/**
 * Plan both cuts from the geometry already resolved for a saved connector. The caller
 * must qualify the connector and its ownership, check endpoint references and expressions,
 * and validate the actual builders before using a plan to update an assembly.
 */
export function planOrthogonalJointPrecedence(
  corner: Vec3,
  currentThrough: ResolvedJointCut,
  currentInserted: ResolvedJointCut,
): readonly [JointCutChange, JointCutChange] | null {
  if (!isFiniteVec3(corner) || currentThrough.componentId === currentInserted.componentId) return null;
  const through = cutLine(currentThrough);
  const inserted = cutLine(currentInserted);
  if (through === null || inserted === null
    || !withinMagnitude(dotVec3(through.axis, inserted.axis), AXIS_TOLERANCE)) return null;
  for (const line of [through, inserted]) {
    const along = dotVec3(subVec3(corner, line.fixed), line.axis);
    if (!Number.isFinite(along) || along <= 0
      || !withinMagnitude(distanceVec3(addVec3(line.fixed, scaleVec3(line.axis, along)), corner), END_TOLERANCE_MM)) return null;
  }
  const shortened = changeCut(through, true);
  const lengthened = changeCut(inserted, false);
  return shortened === null || lengthened === null ? null : [shortened, lengthened];
}
