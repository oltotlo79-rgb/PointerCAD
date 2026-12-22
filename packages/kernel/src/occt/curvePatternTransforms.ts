import type { BRepAdaptor_Curve, OpenCascadeInstance } from 'opencascade.js/dist/opencascade.full.js';
import type { CurvePatternPath, CurveSpec, HoleStepSpec, RigidTransformSpec, ThreadStepSpec, Vec3Tuple } from '../types.js';
import type { HolePlacementRole } from '../subShapeOrigin.js';
import { createAllocations } from './allocations.js';
import { FULL_TURN_EPSILON, makeCurveEdge } from './makeSketchEdges.js';
import { addVec, crossVec, distanceVec, dotVec, lengthVec, scaleVec, subVec, unitVec } from './sketchCorner.js';
import { SolidGeometryFailure } from './solidGeometryFailure.js';
import { magnitudeAtLeast, withinMagnitude } from './tolerances.js';

/** Same native abscissa tolerance as the existing sweep guide and sweep law. */
const LENGTH_TOLERANCE = 1e-7;
const PLANE_TOLERANCE = 1e-6;
const DIRECTION_TOLERANCE = 1e-9;
const FULL_TURN = 2 * Math.PI;
const MAX_PATTERN_COUNT = 100;

type CurvePatternDistribution = CurvePatternPath['distribution'];

interface CurvePatternStations {
  readonly length: number;
  readonly closed: boolean;
  readonly start: Vec3Tuple;
  /** Offsets and transforms omit the original at distance zero. */
  readonly distances: readonly number[];
  readonly transforms: readonly RigidTransformSpec[];
}

type CurvePatternFailure = 'plane' | 'curve' | 'spacing' | 'count' | 'tangent' | 'anchor' | 'duplicate';

class CurvePatternInputError extends SolidGeometryFailure<`geometry-curve-pattern-${CurvePatternFailure}`> {
  constructor(reason: CurvePatternFailure) {
    const code = `geometry-curve-pattern-${reason}` as const;
    super(code, code);
  }
}

function finitePoint(value: Vec3Tuple): boolean {
  return value.every(Number.isFinite);
}

function liesInPlane(path: CurvePatternPath, normal: Vec3Tuple): boolean {
  const onPlane = (point: Vec3Tuple) => finitePoint(point)
    && withinMagnitude(dotVec(subVec(point, path.plane.origin), normal), PLANE_TOLERANCE);
  const { curve } = path;
  switch (curve.kind) {
    case 'segment': return onPlane(curve.from) && onPlane(curve.to);
    case 'arc':
    case 'ellipse':
      return onPlane(curve.center) && finitePoint(curve.normal)
        && withinMagnitude(Math.abs(dotVec(curve.normal, normal)) - 1, DIRECTION_TOLERANCE);
    case 'spline': return curve.points.every(onPlane);
  }
}

function isClosedCurve(curve: CurveSpec): boolean {
  switch (curve.kind) {
    case 'segment': return false;
    case 'arc': return magnitudeAtLeast(curve.endAngle - curve.startAngle, FULL_TURN - FULL_TURN_EPSILON);
    case 'ellipse':
      return curve.startAngle === undefined || curve.endAngle === undefined
        || magnitudeAtLeast(curve.endAngle - curve.startAngle, FULL_TURN - FULL_TURN_EPSILON);
    case 'spline': return curve.closed;
  }
}

/** A native edge is closed when its two ends are the same point, as in the sketch-plane projection. */
function curveEndsMeet(curve: BRepAdaptor_Curve, owner: ReturnType<typeof createAllocations>): boolean {
  const first = owner.keep(curve.Value(curve.FirstParameter()));
  const last = owner.keep(curve.Value(curve.LastParameter()));
  const gap = distanceVec([first.X(), first.Y(), first.Z()], [last.X(), last.Y(), last.Z()]);
  return withinMagnitude(gap, LENGTH_TOLERANCE);
}

/** The native whole-circle builder starts at its X axis. Keep the authored seam. */
function anchoredCurve(curve: CurveSpec): CurveSpec {
  if (curve.kind !== 'arc' || !isClosedCurve(curve) || curve.startAngle === 0) return curve;
  const yAxis = crossVec(curve.normal, curve.xAxis);
  const xAxis = addVec(scaleVec(curve.xAxis, Math.cos(curve.startAngle)), scaleVec(yAxis, Math.sin(curve.startAngle)));
  return { ...curve, xAxis, startAngle: 0, endAngle: curve.endAngle < curve.startAngle ? -FULL_TURN : FULL_TURN };
}

function countSpacing(count: number, length: number, closed: boolean) {
  if (!Number.isSafeInteger(count) || count < 2 || count > MAX_PATTERN_COUNT) throw new CurvePatternInputError('count');
  const spacing = length / (closed ? count : count - 1);
  if (spacing <= LENGTH_TOLERANCE) throw new CurvePatternInputError('spacing');
  return { spacing, copies: count - 1 };
}

function pitchSpacing(spacing: number, length: number, closed: boolean) {
  if (!Number.isFinite(spacing) || spacing <= LENGTH_TOLERANCE) throw new CurvePatternInputError('spacing');
  const fit = (offset: number) => closed ? offset * spacing < length - LENGTH_TOLERANCE
    : offset * spacing <= length + LENGTH_TOLERANCE;
  // The original is offset zero. Reject a pitch that would exceed the existing total-count limit.
  if (fit(MAX_PATTERN_COUNT)) throw new CurvePatternInputError('count');
  let copies = Math.floor(length / spacing);
  if (fit(copies + 1)) copies += 1;
  else if (!fit(copies)) copies -= 1;
  if (copies < 1) throw new CurvePatternInputError('spacing');
  return { spacing, copies };
}

/** The same native length and offsets feed the ghost and the committed operation. */
function distancesAlong(distribution: CurvePatternDistribution, length: number, closed: boolean): number[] {
  const { spacing, copies } = distribution.kind === 'count' ? countSpacing(distribution.count, length, closed)
    : pitchSpacing(distribution.pitch, length, closed);
  return Array.from({ length: copies }, (_, index) => {
    if (distribution.kind === 'count' && !closed && index + 1 === copies) return length;
    return Math.min(length, spacing * (index + 1));
  });
}

function tangentBreaks(oc: OpenCascadeInstance, curve: BRepAdaptor_Curve, owner: ReturnType<typeof createAllocations>) {
  if (curve.GetType() !== oc.GeomAbs_CurveType.GeomAbs_BSplineCurve) return [];
  const spline = owner.keep(curve.BSpline()).get();
  const degree = Number(spline.Degree()), first = curve.FirstParameter(), last = curve.LastParameter();
  const result: number[] = [];
  for (let index = 2; index < Number(spline.NbKnots()); index += 1) {
    const knot = spline.Knot(index);
    if (knot > first && knot < last && Number(spline.Multiplicity(index)) >= degree) result.push(knot);
  }
  return result;
}

function atTangentBreak(parameter: number, breaks: readonly number[], tolerance: number): boolean {
  let lower = 0, upper = breaks.length;
  while (lower < upper) {
    const middle = lower + Math.floor((upper - lower) / 2);
    if (breaks[middle] < parameter - tolerance) lower = middle + 1;
    else upper = middle;
  }
  return lower < breaks.length && breaks[lower] <= parameter + tolerance;
}

function curveStationReader(oc: OpenCascadeInstance, curve: BRepAdaptor_Curve,
  spec: { readonly length: number; readonly decreasing: boolean; readonly follow: boolean }) {
  const { length, decreasing, follow } = spec;
  const owner = createAllocations();
  const first = curve.FirstParameter(), last = curve.LastParameter();
  const span = last - first;
  if (!Number.isFinite(span) || span <= 0) throw new CurvePatternInputError('curve');
  try {
    const point = owner.keep(new oc.gp_Pnt_1()), derivative = follow ? owner.keep(new oc.gp_Vec_1()) : null;
    const breaks = follow ? tangentBreaks(oc, curve, owner) : [];
    const knotResolution = breaks.length > 0 ? curve.Resolution(LENGTH_TOLERANCE) : 0;
    const tolerance = Math.max(knotResolution, Number.EPSILON * Math.max(1, Math.abs(first), Math.abs(last)) * 16);
    if (!Number.isFinite(tolerance) || knotResolution < 0) throw new CurvePatternInputError('tangent');
    const minimumTangent = (length / span) * (16 * Number.EPSILON);
    const parameterAt = (distance: number): number => {
      const forward = decreasing ? length - distance : distance;
      if (forward <= 0) return first;
      if (forward >= length) return last;
      const measure = new oc.GCPnts_AbscissaPoint_3(LENGTH_TOLERANCE, curve, forward, first);
      try {
        if (!measure.IsDone()) throw new CurvePatternInputError('curve');
        const parameter = measure.Parameter();
        if (!Number.isFinite(parameter) || parameter < first || parameter > last) throw new CurvePatternInputError('curve');
        return parameter;
      } finally { measure.delete(); }
    };
    const read = (distance: number) => {
      const parameter = parameterAt(distance);
      if (derivative === null) {
        curve.D0(parameter, point);
        return { point: [point.X(), point.Y(), point.Z()] as Vec3Tuple, tangent: null };
      }
      if (atTangentBreak(parameter, breaks, tolerance)) throw new CurvePatternInputError('tangent');
      curve.D1(parameter, point, derivative);
      const direction = scaleVec([derivative.X(), derivative.Y(), derivative.Z()], decreasing ? -1 : 1);
      const size = lengthVec(direction);
      if (!Number.isFinite(size) || size <= minimumTangent) throw new CurvePatternInputError('tangent');
      return { point: [point.X(), point.Y(), point.Z()] as Vec3Tuple,
        tangent: [direction[0] / size, direction[1] / size, direction[2] / size] as Vec3Tuple };
    };
    return { read, delete: owner.release };
  } catch (error) {
    owner.release();
    throw error;
  }
}

/** Use the same OCCT curve and abscissa solver as the sweep tools, with no display tessellation. */
export function curvePatternStations(oc: OpenCascadeInstance, path: CurvePatternPath): CurvePatternStations {
  const normal = finitePoint(path.plane.normal) ? unitVec(path.plane.normal) : null;
  if (normal === null || !finitePoint(path.plane.origin) || !liesInPlane(path, normal)) {
    throw new CurvePatternInputError('plane');
  }
  const owner = createAllocations();
  try {
    const edge = owner.keep(makeCurveEdge(oc, anchoredCurve(path.curve))).edge;
    const curve = owner.keep(new oc.BRepAdaptor_Curve_2(edge));
    const length = oc.GCPnts_AbscissaPoint.Length_7(curve, curve.FirstParameter(), curve.LastParameter(), LENGTH_TOLERANCE);
    if (!Number.isFinite(length) || length <= LENGTH_TOLERANCE) throw new CurvePatternInputError('curve');
    const nativeDecreasing = edge.Orientation_1() === oc.TopAbs_Orientation.TopAbs_REVERSED;
    const closed = curveEndsMeet(curve, owner);
    if (isClosedCurve(path.curve) && !closed) throw new CurvePatternInputError('curve');
    const distances = distancesAlong(path.distribution, length, closed);
    const follow = path.orientation === 'tangent';
    const station = owner.keep(curveStationReader(oc, curve, { length, decreasing: nativeDecreasing !== path.reverse, follow }));
    const start = station.read(0);
    if (!finitePoint(start.point)) throw new CurvePatternInputError('curve');
    const occupied = [start.point];
    if (closed && start.tangent !== null) {
      const end = station.read(length);
      if (end.tangent === null || dotVec(start.tangent, end.tangent) < 1 - DIRECTION_TOLERANCE) {
        throw new CurvePatternInputError('tangent');
      }
    }
    const transforms = distances.map(distance => {
      const target = station.read(distance);
      const rotationAngle = start.tangent === null || target.tangent === null ? 0
        : Math.atan2(dotVec(normal, crossVec(start.tangent, target.tangent)), dotVec(start.tangent, target.tangent));
      if (!finitePoint(target.point) || !Number.isFinite(rotationAngle)) throw new CurvePatternInputError('curve');
      // A self-crossing can return to an occupied point at a different arc length.
      if (occupied.some(point => lengthVec(subVec(target.point, point)) <= LENGTH_TOLERANCE)) {
        throw new CurvePatternInputError('duplicate');
      }
      occupied.push(target.point);
      return { translation: subVec(target.point, start.point), rotationOrigin: start.point, rotationAxis: normal, rotationAngle };
    });
    return { length, closed, start: start.point, distances, transforms };
  } finally {
    owner.release();
  }
}

/** Validate the existing resolved seed independently of the geometric placement calculation. */
function stationRole(path: CurvePatternPath, closed: boolean, step: number): HolePlacementRole {
  const station = path.distribution.kind === 'pitch' ? { kind: 'pitch' as const, step }
    : countStation(step, path.distribution.count - (closed ? 0 : 1), closed);
  const { sketchId, curveId, attachmentId, reverse } = path;
  return { kind: 'curve-station', sketchId, curveId, reverse, station,
    ...(attachmentId === undefined ? {} : { attachmentId }) };
}

function countStation(step: number, denominator: number, closed: boolean) {
  let a = step, b = denominator;
  while (b !== 0) [a, b] = [b, a % b];
  return { kind: 'count' as const, numerator: step / a, denominator: denominator / a, closed };
}

interface HolePatternFrame {
  readonly origins: readonly Vec3Tuple[];
  readonly curvePatternNormal?: Vec3Tuple;
}

export function withCurveHolePattern<T extends HoleStepSpec | ThreadStepSpec>(
  oc: OpenCascadeInstance, spec: T, frame: HolePatternFrame,
): T {
  const path = spec.curvePattern;
  if (path === undefined) return spec;
  const seedCenter = frame.origins[0];
  if (frame.origins.length !== 1 || seedCenter === undefined || !finitePoint(seedCenter)) {
    throw new CurvePatternInputError('anchor');
  }
  const normal = unitVec(path.plane.normal);
  if (normal === null || frame.curvePatternNormal === undefined
    || lengthVec(crossVec(normal, frame.curvePatternNormal)) > DIRECTION_TOLERANCE) {
    throw new CurvePatternInputError('plane');
  }
  const stations = curvePatternStations(oc, path);
  // A work plane parallel to the drill entry face gives the same station projected onto that face.
  if (lengthVec(crossVec(subVec(seedCenter, stations.start), normal)) > PLANE_TOLERANCE) {
    throw new CurvePatternInputError('anchor');
  }
  return { ...spec, transforms: stations.transforms,
    ...(spec.centerAnchors === undefined ? {} : {
      placementRoles: stations.transforms.map((_transform, index) => stationRole(path, stations.closed, index + 1)),
    }) };
}
