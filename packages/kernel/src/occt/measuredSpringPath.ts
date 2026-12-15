import type { ArcSpec, MeasuredSpringEnd, SegmentSpec, SpringStepSpec, Vec3Tuple } from '../types.js';
import { helixAxisFrame, helixStartFrame, type HelixSpec } from './makeHelix.js';
import { checkSpringSpec, toHelixSpec } from './makeSpring.js';
import { FULL_TURN_EPSILON } from './makeSketchEdges.js';
import { unitDirection } from './normalizeDirection.js';
import { addVec, crossVec, dotVec, lengthVec, scaleVec, subVec } from './sketchCorner.js';
import { GEOMETRIC_CONFUSION_MM } from './tolerances.js';

const FULL_TURN = 2 * Math.PI;
const RADIANS_PER_DEGREE = Math.PI / 180;

interface PathFrame {
  readonly point: Vec3Tuple;
  readonly tangent: Vec3Tuple;
}

type MeasuredSpringEndEdge = SegmentSpec | ArcSpec;

interface MeasuredSpringTerminalPath {
  readonly edges: readonly MeasuredSpringEndEdge[];
  readonly terminal: PathFrame;
}

export interface MeasuredSpringSpine {
  readonly coil: HelixSpec;
  readonly wireDiameter: number;
  /** Both ends are stored from the coil joint towards the free terminal. */
  readonly first: MeasuredSpringTerminalPath;
  readonly second: MeasuredSpringTerminalPath;
}

export type MeasuredSpringPathResult =
  | { readonly ok: true; readonly spine: MeasuredSpringSpine }
  | { readonly ok: false; readonly issue: 'coil' | 'firstEnd' | 'secondEnd' };

function finitePoint(point: Vec3Tuple): boolean {
  return point.every(Number.isFinite);
}

function helixEndFrame(spec: HelixSpec, frame: NonNullable<ReturnType<typeof helixAxisFrame>>): PathFrame | null {
  const sign = spec.handedness === 'left' ? -1 : 1;
  const angle = sign * (spec.turns % 1) * FULL_TURN;
  const radial = addVec(scaleVec(frame.xAxis, Math.cos(angle)), scaleVec(frame.yAxis, Math.sin(angle)));
  const circumferential = crossVec(frame.zAxis, radial);
  const point = addVec(addVec(spec.origin, scaleVec(frame.zAxis, spec.pitch * spec.turns)), scaleVec(radial, spec.radius));
  const tangent = unitDirection(addVec(scaleVec(circumferential, sign * spec.radius), scaleVec(frame.zAxis, spec.pitch / FULL_TURN)));
  return tangent !== null && finitePoint(point) ? { point, tangent } : null;
}

function straightFrom(frame: PathFrame, length: number): SegmentSpec | null {
  if (!Number.isFinite(length) || length <= GEOMETRIC_CONFUSION_MM) return null;
  const end = addVec(frame.point, scaleVec(frame.tangent, length));
  return finitePoint(end) && lengthVec(subVec(end, frame.point)) > GEOMETRIC_CONFUSION_MM
    ? { kind: 'segment', from: frame.point, to: end } : null;
}

function bendDirection(tangent: Vec3Tuple, axis: Vec3Tuple, clockingDegrees: number): Vec3Tuple | null {
  const primary = unitDirection(subVec(axis, scaleVec(tangent, dotVec(axis, tangent))));
  if (primary === null) return null;
  const clocking = (clockingDegrees % 360) * RADIANS_PER_DEGREE;
  return addVec(scaleVec(primary, Math.cos(clocking)), scaleVec(crossVec(tangent, primary), Math.sin(clocking)));
}

function bendPoint(start: Vec3Tuple, tangent: Vec3Tuple, bend: Vec3Tuple, radius: number, sweep: number): Vec3Tuple {
  const transverse = 2 * Math.sin(sweep / 2) ** 2;
  return addVec(start, addVec(scaleVec(tangent, radius * Math.sin(sweep)), scaleVec(bend, radius * transverse)));
}

function bentEnd(end: Extract<MeasuredSpringEnd, { readonly kind: 'bend' }>, frame: PathFrame,
  axis: Vec3Tuple, wireRadius: number): MeasuredSpringTerminalPath | null {
  const { radius, sweepDegrees, clockingDegrees, leadLength, tailLength } = end;
  const sweep = sweepDegrees * RADIANS_PER_DEGREE;
  if (![radius, sweepDegrees, clockingDegrees, leadLength, tailLength].every(Number.isFinite)
    || radius <= wireRadius || sweep <= 0 || sweep >= FULL_TURN - FULL_TURN_EPSILON || leadLength < 0 || tailLength < 0) return null;
  const bend = bendDirection(frame.tangent, axis, clockingDegrees);
  if (bend === null) return null;
  const lead = leadLength === 0 ? null : straightFrom(frame, leadLength);
  if (leadLength > 0 && lead === null) return null;
  const start = lead?.to ?? frame.point;
  const through = bendPoint(start, frame.tangent, bend, radius, sweep / 2);
  const finish = bendPoint(start, frame.tangent, bend, radius, sweep);
  if (!finitePoint(through) || !finitePoint(finish) || lengthVec(subVec(through, start)) <= GEOMETRIC_CONFUSION_MM
    || lengthVec(subVec(finish, through)) <= GEOMETRIC_CONFUSION_MM || lengthVec(subVec(finish, start)) <= GEOMETRIC_CONFUSION_MM) return null;
  const tangent = unitDirection(addVec(scaleVec(frame.tangent, Math.cos(sweep)), scaleVec(bend, Math.sin(sweep))));
  if (tangent === null) return null;
  const tail = tailLength === 0 ? null : straightFrom({ point: finish, tangent }, tailLength);
  if (tailLength > 0 && tail === null) return null;
  const center = addVec(start, scaleVec(bend, radius));
  if (!finitePoint(center)) return null;
  const arc: ArcSpec = { kind: 'arc', center, normal: crossVec(frame.tangent, bend),
    xAxis: scaleVec(bend, -1), radius, startAngle: 0, endAngle: sweep };
  const edges = [...(lead === null ? [] : [lead]), arc, ...(tail === null ? [] : [tail])];
  return { edges, terminal: { point: tail?.to ?? finish, tangent } };
}

function terminalPath(end: MeasuredSpringEnd, frame: PathFrame, axis: Vec3Tuple, wireRadius: number): MeasuredSpringTerminalPath | null {
  if (end.kind === 'bend') return bentEnd(end, frame, axis, wireRadius);
  const line = straightFrom(frame, end.length);
  return line === null ? null : { edges: [line], terminal: { point: line.to, tangent: frame.tangent } };
}

/** Plan explicitly dimensioned coil-tangent ends. Kernel validity and a single solid remain required before placement. */
export function planMeasuredSpringPath(spec: SpringStepSpec,
  firstEnd: MeasuredSpringEnd, secondEnd: MeasuredSpringEnd): MeasuredSpringPathResult {
  try {
    checkSpringSpec(spec);
  } catch {
    return { ok: false, issue: 'coil' };
  }
  const coil = toHelixSpec(spec), { wireDiameter } = spec;
  const axes = helixAxisFrame(coil.direction);
  if (axes === null || !finitePoint(coil.origin)) return { ok: false, issue: 'coil' };
  const finish = helixEndFrame(coil, axes);
  if (finish === null) return { ok: false, issue: 'coil' };
  const start = helixStartFrame(coil);
  if (!finitePoint(start.point)) return { ok: false, issue: 'coil' };
  const first = terminalPath(firstEnd, { point: start.point, tangent: scaleVec(start.tangent, -1) }, axes.zAxis, wireDiameter / 2);
  if (first === null) return { ok: false, issue: 'firstEnd' };
  const second = terminalPath(secondEnd, finish, axes.zAxis, wireDiameter / 2);
  return second === null ? { ok: false, issue: 'secondEnd' } : { ok: true, spine: { coil, wireDiameter, first, second } };
}
