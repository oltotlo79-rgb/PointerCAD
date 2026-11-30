/** Turn certified samples (piecewise-linear, or their certified C1 cubic) into CAD edges, then clip the actual geometry. */
import type { OpenCascadeInstance, TopoDS_Shape } from 'opencascade.js/dist/opencascade.full.js';
import type { Vec3Tuple } from '../types.js';
import { createAllocations } from './allocations.js';
import { makeCompound } from './transformShape.js';
import { makeSplineEdge } from './makeSplineEdge.js';
import { clipFunctionShape, validateFunctionClipBox, type FunctionClipBox, type FunctionClipResult } from './clipFunctionShape.js';
import { checkedFunctionCurveSpline, makeFunctionCurveSplineEdge, separatedKnots, type FunctionCurveSplineSpec } from './functionCurveSpline.js';

export interface FunctionCurveGeometrySpec {
  readonly components: readonly (readonly Vec3Tuple[])[];
  /** An exact polynomial whose whole control hull lies inside the XYZ box. */
  readonly bezier?: readonly [Vec3Tuple, Vec3Tuple, Vec3Tuple, Vec3Tuple];
  /** Certified C1 cubic for each component, in the same order; the components stay the certified samples. */
  readonly splines?: readonly FunctionCurveSplineSpec[];
  readonly bounds: FunctionClipBox;
}
/** Shared with the linear route: smooth poles count against the same point budget. */
const SPLINE_POLE_LIMIT = 200_000;
export type FunctionCurveGeometryResult = FunctionClipResult | { readonly status: 'cancelled' };
function array(value: unknown): value is readonly unknown[] { return Array.isArray(value); }

const BEZIER_BOUNDS_MESSAGE = '関数曲線の制御点がXYZ範囲に収まりません。';

function checkedBezier(spec: FunctionCurveGeometrySpec): readonly Vec3Tuple[] | undefined {
  if (spec.bezier === undefined) return undefined;
  if (!array(spec.bezier) || spec.bezier.length !== 4 || spec.components.length !== 0) throw new Error('関数曲線の制御点の指定が不正です。');
  for (const point of spec.bezier) {
    if (!array(point) || point.length !== 3) throw new Error('関数曲線の制御点にXYZを指定してください。');
    for (let axis = 0; axis < 3; axis++) {
      const coordinate: unknown = point[axis];
      if (typeof coordinate !== 'number' || !Number.isFinite(coordinate)) throw new Error(BEZIER_BOUNDS_MESSAGE);
      if (coordinate < spec.bounds.minimum[axis] || coordinate > spec.bounds.maximum[axis]) {
        throw new FunctionCurveInputFailure('bounds', BEZIER_BOUNDS_MESSAGE);
      }
    }
  }
  if (spec.bezier[0].every((coordinate, axis) => coordinate === spec.bezier?.[3][axis])) throw new FunctionCurveInputFailure('coincidentEnds', '関数曲線の始点と終点が一致しています。');
  return spec.bezier;
}

/** Before allocating any WASM object. A large sample buffer cannot bypass the Worker's point budget. */
function checkedComponents(spec: FunctionCurveGeometrySpec): { readonly components: readonly (readonly Vec3Tuple[])[]; readonly sources: readonly number[] } {
  validateFunctionClipBox(spec.bounds);
  if (!array(spec.components)) throw new Error('関数曲線の成分数が上限を超えています。');
  if (spec.components.length > 4096) throw new FunctionCurveInputFailure('componentLimit', '関数曲線の成分数が上限を超えています。');
  let count = 0;
  const components: Vec3Tuple[][] = [], sources: number[] = [];
  for (const [source, input] of spec.components.entries()) {
    if (!array(input) || input.length < 2) throw new Error('関数曲線の点数を確認してください。');
    if ((count += input.length) > 200_000) throw new FunctionCurveInputFailure('sampleLimit', '関数曲線の点数を確認してください。');
    const points: Vec3Tuple[] = [];
    for (const entry of input) {
      if (!array(entry) || entry.length !== 3) throw new Error('関数曲線の各点にXYZを指定してください。');
      const x: unknown = entry[0], y: unknown = entry[1], z: unknown = entry[2];
      if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number'
        || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) throw new Error('関数曲線の座標は有限の実数にしてください。');
      const previous = points.at(-1);
      // Only exact duplicate positions are removed. A geometric tolerance must not swallow a short feature.
      if (previous === undefined || previous[0] !== x || previous[1] !== y || previous[2] !== z) points.push([x, y, z]);
    }
    if (points.length >= 2) { components.push(points); sources.push(source); }
  }
  return { components, sources };
}

/**
 * Smooth components arrive with their certified samples. Each spline must match its own component, so a
 * smooth reply cannot add, merge or bridge components. Returns one entry per kept component: the spline, or
 * null where knots are too close for OCCT and the certified polyline is used instead.
 */
function checkedSplines(spec: FunctionCurveGeometrySpec): (FunctionCurveSplineSpec | null)[] | undefined {
  if (spec.splines === undefined) return undefined;
  if (spec.bezier !== undefined || !array(spec.splines) || spec.splines.length !== spec.components.length) {
    throw new Error('関数曲線の滑らかな成分数が標本と一致しません。');
  }
  let poles = 0;
  return spec.splines.map((value, index) => {
    const component: unknown = spec.components[index];
    if (!array(component)) throw new Error('関数曲線の点数を確認してください。');
    const spline = checkedFunctionCurveSpline(value, component);
    if ((poles += spline.poles.length) > SPLINE_POLE_LIMIT) throw new FunctionCurveInputFailure('poleLimit', '関数曲線の制御点数が上限を超えています。');
    return separatedKnots(spline.knots) ? spline : null;
  });
}

/**
 * Certified smooth components become native C1 cubic B-splines; otherwise degree-one B-splines preserve the
 * certified chords. Both are O(n), without an O(n³) global interpolator.
 */
export type FunctionCurveInputDiagnostic = 'bounds' | 'coincidentEnds' | 'componentLimit' | 'poleLimit' | 'sampleLimit';

export class FunctionCurveInputFailure extends Error {
  constructor(readonly code: FunctionCurveInputDiagnostic, message: string) {
    super(message);
  }
}

export function makeFunctionCurve(oc: OpenCascadeInstance, spec: FunctionCurveGeometrySpec,
  isCancelled: () => boolean = () => false): FunctionCurveGeometryResult {
  if (isCancelled()) return { status: 'cancelled' };
  const { components, sources } = checkedComponents(spec), bezier = checkedBezier(spec), splines = checkedSplines(spec);
  if (components.length === 0 && bezier === undefined) return { status: 'empty' };
  const { keep, release } = createAllocations();
  try {
    const edges: TopoDS_Shape[] = [];
    if (bezier !== undefined) edges.push(keep(makeSplineEdge(oc, { mode: 'control', points: bezier, closed: false })).edge);
    for (const [component, points] of components.entries()) {
      if (isCancelled()) { release(); return { status: 'cancelled' }; }
      // A component whose samples were all one position was dropped above, together with its spline.
      const spline = splines?.[sources[component]] ?? null;
      if (spline !== null) {
        const edge = makeFunctionCurveSplineEdge(oc, spline, keep, isCancelled);
        if (edge === null) { release(); return { status: 'cancelled' }; }
        edges.push(edge);
        continue;
      }
      const poles = keep(new oc.TColgp_Array1OfPnt_2(1, points.length));
      const knots = keep(new oc.TColStd_Array1OfReal_2(1, points.length));
      const multiplicities = keep(new oc.TColStd_Array1OfInteger_2(1, points.length));
      for (let index = 0; index < points.length; index++) {
        if (index % 128 === 0 && isCancelled()) { release(); return { status: 'cancelled' }; }
        const point = new oc.gp_Pnt_3(...points[index]);
        try { poles.SetValue(index + 1, point); } finally { point.delete(); }
        knots.SetValue(index + 1, index);
        multiplicities.SetValue(index + 1, index === 0 || index === points.length - 1 ? 2 : 1);
      }
      const curve = keep(new oc.Geom_BSplineCurve_1(poles, knots, multiplicities, 1, false));
      const handle = keep(new oc.Handle_Geom_Curve_2(curve));
      const maker = keep(new oc.BRepBuilderAPI_MakeEdge_24(handle));
      if (!maker.IsDone()) throw new Error('関数の曲線をCADの辺へ変換できませんでした。');
      edges.push(keep(maker.Edge()));
    }
    const source = keep(makeCompound(oc, edges));
    const result = clipFunctionShape(oc, source.shape, spec.bounds, 'edge');
    if (result.status === 'shape') keep(result);
    if (isCancelled()) {
      release();
      return { status: 'cancelled' };
    }
    if (result.status === 'empty') { release(); return result; }
    // The trimmed edge can share a Geom_Curve with its source. Retain the makers and
    // raw curve wrappers until the result is released, then dispose in reverse order.
    return { status: 'shape', shape: result.shape, count: result.count, delete: release };
  } catch (error) { release(); throw error; }
}
