import { addVec3 as add, subtractVec3 as subtract, scaleVec3 as scale, lengthVec3 as length } from './floatVec3.js';
/**
 * A C1 tensor-product bicubic B-spline for an explicit/parametric function surface, certified against its certified
 * triangle mesh over the complete control net.
 *
 * Grid: the union of all quadtree leaf boundary lines in each parameter direction. Values at every grid node; first
 * derivatives and the twist from nonuniform three-point differences in physical parameter units, shared by all cells
 * at a node, so value and first derivatives agree across every patch edge (double interior knots: C1, never C2).
 *
 * Certificate (certifySplineAgainstMesh), computed from the transported poles alone, so the reply decoder repeats it
 * independently: for every grid cell, either
 * - the mesh triangles cover the whole cell: no two of their clips to the cell overlap in positive parameter area
 *   (every pair is intersected; the summed pairwise overlap must stay within a relative 1e-9 of the cell), so the sum
 *   of the clip areas is the area of their union, and that sum must equal the cell area within the same relative 1e-9
 *   (an area sum alone would accept a duplicated half plus a missing half); and on each clip T ∩ cell |S - L_T| <= netDiff + meshGap, where netDiff is the
 *   largest distance between the cell's actual Bezier control net and the net of the bilinear patch B through its
 *   corners (Bernstein weights are a partition of unity, so |S - B| <= netDiff on the whole cell), and meshGap bounds
 *   |B - L_T| on the clip: every component of B - L_T is bilinear minus affine, hence harmonic, so its extreme values on
 *   the convex clip lie on the clip's edges, where it is an exact quadratic (maximised in closed form). L_T is only
 *   evaluated inside its own triangle, never extrapolated; or
 * - no triangle meets the cell and its whole control net lies strictly beyond one box face (convex hull), so CAD clips
 *   that patch away.
 * Then |S - f| <= splineToMesh + meshBound on the covered part, up to the tolerance-sized coverage slack above. The
 * spline-to-mesh part is computed here from the poles and the mesh alone. The original-function part is the sampler's
 * mesh bound: in the Worker it is the sampler's own certificate; in a received reply it is a Worker-origin claimed scalar
 * with exactly the trust the existing triangle route already gives it. The decoder checks spline-to-mesh consistency;
 * it does not evaluate the original formula, so jointly altered mesh, bound and poles are outside what it can detect.
 * Matching a few node points proves nothing about the interior and is not used.
 *
 * Work: each triangle/cell clip, each positive-area member retrieved for the proof and each pairwise overlap test counts against one ceiling
 * (FUNCTION_SURFACE_SPLINE_PAIR_LIMIT), with cancellation checked every 1024 units, every 256 triangles and every cell
 * row; exceeding it rejects with 'budget'. The decoder runs this synchronously on the receiving thread without a stop,
 * so that ceiling is also its worst-case work.
 */
import { functionPointError, type FunctionPoint, type FunctionPointRanges } from './functionGeometryBounds.js';
import type { SurfaceParameter, SurfaceLeaf } from './surfaceParameterGrid.js';
import type { FunctionSurfaceSampleLookup } from './adaptiveFunctionSurface.js';

/** Distinct increasing knots per direction; (2 * uKnots.length) x (2 * vKnots.length) poles, row-major in u. */
export interface FunctionSurfaceSpline {
  readonly uKnots: readonly number[];
  readonly vKnots: readonly number[];
  readonly poles: readonly FunctionPoint[];
  /** meshBound + splineToMesh; the decoder recomputes it from the poles, the mesh and its bound and requires equality. */
  readonly errorBound: number;
}
export interface SurfaceMeshEvidence {
  readonly vertices: readonly { readonly parameters: SurfaceParameter; readonly point: FunctionPoint }[];
  readonly triangles: readonly (readonly [number, number, number])[];
  /**
   * The sampler's bound on |mesh - f| over every drawn triangle. In a received reply this is the Worker's claimed
   * scalar, trusted exactly as the triangle route trusts it; nothing here evaluates f.
   */
  readonly bound: number;
}
export type SplineMeshRejection = 'structure' | 'nonfinite' | 'coverage' | 'overlap' | 'budget';
/** `visitedCells`: product cells examined (each once); `work`: triangle/cell tests, member clips and overlap tests charged. */
export type SplineMeshCertificate = (
  | { readonly status: 'certified'; readonly splineToMesh: number; readonly coveredCells: number; readonly outsideCells: number;
      /** False when every cell net is flat bilinear up to rounding (the data are planar). */
      readonly curved: boolean; readonly work: number }
  | { readonly status: 'rejected'; readonly reason: SplineMeshRejection }
  | { readonly status: 'stopped' }) & { readonly visitedCells: number };
export interface SmoothSurfaceUsage { readonly samples: number; readonly cells: number }
export type SmoothSurfaceOutcome = (
  | { readonly status: 'ready'; readonly spline: FunctionSurfaceSpline }
  /** 'affine': every grid cell is planar up to rounding, so the certified planar triangles are already exact. */
  | { readonly status: 'declined'; readonly reason: 'coverage' | 'budget' | 'samples' | 'bound' | 'affine' }
  | { readonly status: 'stopped' }) & { readonly used: SmoothSurfaceUsage };
interface SmoothSurfaceSource {
  readonly point: (parameters: SurfaceParameter) => FunctionPoint | null;
  readonly enclosure: (lower: SurfaceParameter, upper: SurfaceParameter) => FunctionPointRanges;
}
interface SmoothSurfaceOptions {
  readonly minimum: FunctionPoint;
  readonly maximum: FunctionPoint;
  readonly tolerance: number;
  /** Grid-index to parameter map of the sampler (exactly the parameters its vertices used). */
  readonly parameter: (index: number, axis: 0 | 1) => number;
  /** Same completed sampler and parameter map only. Missing grid nodes use ordinary point/interval evaluation. */
  readonly knownSample?: FunctionSurfaceSampleLookup;
  /** What the sampler left of the request's shared sample and cell budgets; never reset. */
  readonly remainingSamples: number;
  readonly remainingCells: number;
  readonly mesh: SurfaceMeshEvidence;
  readonly stop: () => boolean;
}
/** Shared with the triangle route's vertex ceiling. */
export const FUNCTION_SURFACE_SPLINE_POLE_LIMIT = 200_000;
/** Triangle/cell overlaps examined by one certificate. */
const FUNCTION_SURFACE_SPLINE_PAIR_LIMIT = 4_000_000;
// Only the first positive-area clips are retained. Larger proofs keep their original work budget and recompute the rest.
const RETAINED_CLIP_POINT_LIMIT = 100_000;
const ROUNDING = 1e-12;
/** Relative tolerance of the per-cell coverage area sum (exact clips, computed in cell-local coordinates). */
const AREA_TOLERANCE = 1e-9;
/** Native knot margin (kernel functionSurfaceSpline.ts KNOT_GAP). */
const KNOT_GAP = 64 * Number.EPSILON;

type Vector = readonly [number, number, number];
type Planar = readonly [number, number];
const finite = (a: readonly number[]): boolean => a.every(Number.isFinite);

/** Nonuniform three-point derivatives along one grid line. Adjacent nodes share their interval's slope. */
function derivatives(values: readonly Vector[], knots: readonly number[], forwardInverse: number[]): Vector[] {
  const last = values.length - 1;
  const slope = (a: number, b: number) => scale(subtract(values[b], values[a]), 1 / (knots[b] - knots[a]));
  const forward = Array.from({ length: last }, (_, index) => {
    const inverse = forwardInverse[index] ??= 1 / (knots[index + 1] - knots[index]);
    return scale(subtract(values[index + 1], values[index]), inverse);
  });
  return values.map((_, node) => {
    if (last === 1) return forward[0];
    if (node === 0 || node === last) {
      const left = node === 0;
      const near = left ? 1 : last - 1, far = left ? 2 : last - 2;
      const first = knots[near] - knots[node], second = knots[far] - knots[near];
      // Keep the right endpoint's original reverse subtraction and signed division.
      const nearSlope = left ? forward[0] : slope(node, near);
      const farSlope = left ? forward[1] : slope(near, far);
      return scale(subtract(scale(nearSlope, 2 * first + second), scale(farSlope, first)), 1 / (first + second));
    }
    const left = knots[node] - knots[node - 1], right = knots[node + 1] - knots[node];
    return scale(add(scale(forward[node - 1], right), scale(forward[node], left)), 1 / (left + right));
  });
}

/** Pole index along one direction -> (node, signed offset as a fraction of the adjacent span). */
function poleSource(index: number, knots: readonly number[]): { readonly node: number; readonly offset: number } {
  const last = 2 * knots.length - 1;
  if (index === 0) return { node: 0, offset: 0 };
  if (index === last) return { node: knots.length - 1, offset: 0 };
  const span = Math.floor((index - 1) / 2), width = knots[span + 1] - knots[span];
  return index % 2 === 1 ? { node: span, offset: width / 3 } : { node: span + 1, offset: -width / 3 };
}

/**
 * Bezier control r (0..3) of span s along one direction as weighted pole indices, exactly as OCCT evaluates a
 * double-knot cubic: interior junctions are the combination of the two poles beside the knot.
 */
function controls(knots: readonly number[], s: number, r: number): readonly (readonly [number, number])[] {
  const junction = (node: number): readonly (readonly [number, number])[] => {
    if (node === 0) return [[0, 1]];
    if (node === knots.length - 1) return [[2 * knots.length - 1, 1]];
    const share = (knots[node] - knots[node - 1]) / (knots[node + 1] - knots[node - 1]);
    return [[2 * node, 1 - share], [2 * node + 1, share]];
  };
  return r === 0 ? junction(s) : r === 3 ? junction(s + 1) : [[2 * s + r, 1]];
}

/** The 4 x 4 Bezier net of grid cell (i, j), indexed [u control][v control]. */
function cellControls(knots: readonly number[], cell: number): readonly ReturnType<typeof controls>[] {
  return [0, 1, 2, 3].map(index => controls(knots, cell, index));
}

function cellNet(poles: readonly FunctionPoint[], columns: number,
  u: ReturnType<typeof cellControls>, v: ReturnType<typeof cellControls>): Vector[][] {
  return u.map(uc => v.map(vc => {
    // Same pole order and multiply/add grouping, without intermediate scaled vectors.
    let x = 0, y = 0, z = 0;
    for (const [p, a] of uc) for (const [q, b] of vc) {
      const pole = poles[p * columns + q], weight = a * b;
      x += pole[0] * weight; y += pole[1] * weight; z += pole[2] * weight;
    }
    return [x, y, z] as Vector;
  }));
}

/** Largest distance between a cell net and the net of the bilinear patch through its four corners. */
function bilinearGap(net: readonly (readonly Vector[])[]): number {
  const c00 = net[0][0], c10 = net[3][0], c01 = net[0][3], c11 = net[3][3];
  let gap = 0;
  for (let r = 0; r < 4; r++) for (let s = 0; s < 4; s++) {
    const a = r / 3, b = s / 3;
    const w00 = (1 - a) * (1 - b), w10 = a * (1 - b), w01 = (1 - a) * b, w11 = a * b;
    const point = net[r][s];
    const dx = point[0] - ((c00[0] * w00 + c10[0] * w10) + (c01[0] * w01 + c11[0] * w11));
    const dy = point[1] - ((c00[1] * w00 + c10[1] * w10) + (c01[1] * w01 + c11[1] * w11));
    const dz = point[2] - ((c00[2] * w00 + c10[2] * w10) + (c01[2] * w01 + c11[2] * w11));
    gap = Math.max(gap, Math.hypot(dx, dy, dz));
  }
  return gap;
}

/**
 * Per-certificate scratch storage for Sutherland-Hodgman clipping. The millions of area-only clips and
 * intersections must not allocate a polygon/point array at every edge. Only cell members retained for
 * the later error proof are copied out. Each generator owns its workspace; input points never alias it.
 */
class PolygonWorkspace {
  private points: [number, number][] = [];
  private spare: [number, number][] = [];
  private count = 0;

  private put(target: [number, number][], index: number, x: number, y: number): void {
    const point = target[index];
    if (point === undefined) target.push([x, y]);
    else { point[0] = x; point[1] = y; }
  }

  /** Same edge order, signed distances, interpolation and >= 0 boundary rule as the allocating clip. */
  private clip(axis: 0 | 1 | null, limit: number, orientation: number, ax = 0, ay = 0, bx = 0, by = 0): void {
    let count = 0;
    for (let index = 0; index < this.count; index++) {
      const a = this.points[index], b = this.points[(index + 1) % this.count];
      const da = axis === null ? orientation * ((bx - ax) * (a[1] - ay) - (by - ay) * (a[0] - ax))
        : orientation === 1 ? a[axis] : limit - a[axis];
      const db = axis === null ? orientation * ((bx - ax) * (b[1] - ay) - (by - ay) * (b[0] - ax))
        : orientation === 1 ? b[axis] : limit - b[axis];
      if (da >= 0) this.put(this.spare, count++, a[0], a[1]);
      if ((da >= 0) !== (db >= 0)) {
        const t = da / (da - db);
        this.put(this.spare, count++, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
      }
    }
    const previous = this.points; this.points = this.spare; this.spare = previous; this.count = count;
  }

  private area(): number {
    let twice = 0;
    for (let index = 0; index < this.count; index++) {
      const a = this.points[index], b = this.points[(index + 1) % this.count];
      twice += a[0] * b[1] - b[0] * a[1];
    }
    return Math.abs(twice / 2);
  }

  rectangleArea(triangle: readonly Planar[], u0: number, v0: number, u1: number, v1: number): number {
    this.count = triangle.length;
    const width = u1 - u0, height = v1 - v0;
    let inside = true;
    for (let index = 0; index < triangle.length; index++) {
      const point = triangle[index], x = point[0] - u0, y = point[1] - v0;
      this.put(this.points, index, x, y);
      inside &&= x >= 0 && width - x >= 0 && y >= 0 && height - y >= 0;
    }
    // All four original half-plane predicates pass. Each clip would only copy the same points.
    if (inside && this.count >= 3) return this.area();
    for (let edge = 0; edge < 4; edge++) {
      this.clip(edge < 2 ? 0 : 1, edge < 2 ? width : height, edge % 2 === 0 ? 1 : -1);
      if (this.count < 3) { this.count = 0; return 0; }
    }
    return this.area();
  }

  /** Append a count and its cell-local coordinate pairs. Stop retaining when the next whole clip will not fit. */
  retain(target: number[], remainingPoints: number): number {
    if (this.count > remainingPoints) return 0;
    target.push(this.count);
    for (let index = 0; index < this.count; index++) target.push(this.points[index][0], this.points[index][1]);
    return remainingPoints - this.count;
  }

  /** Retained clips own their points, including across subsequent calls and generator resumptions. */
  copy(): Planar[] {
    const polygon: Planar[] = [];
    for (let index = 0; index < this.count; index++) polygon.push([this.points[index][0], this.points[index][1]]);
    return polygon;
  }

  intersectionArea(subject: readonly Planar[], clipper: readonly Planar[]): number {
    const orientation = Math.sign(signedArea(clipper));
    if (orientation === 0) return 0;
    this.count = subject.length;
    for (let index = 0; index < subject.length; index++) this.put(this.points, index, subject[index][0], subject[index][1]);
    for (let index = 0; index < clipper.length && this.count >= 3; index++) {
      const a = clipper[index], b = clipper[(index + 1) % clipper.length];
      this.clip(null, 0, orientation, a[0], a[1], b[0], b[1]);
    }
    return this.count >= 3 ? this.area() : 0;
  }
}
/** Restore one retained polygon in the same vertex order as PolygonWorkspace.copy(). */
function retainedClip(data: readonly number[], offset: number): Planar[] {
  const count = data[offset], clip: Planar[] = [];
  for (let index = 0; index < count; index++) {
    const point = offset + 1 + 2 * index;
    clip.push([data[point], data[point + 1]]);
  }
  return clip;
}
function signedArea(polygon: readonly Planar[]): number {
  let twice = 0;
  for (let index = 0; index < polygon.length; index++) {
    const a = polygon[index], b = polygon[(index + 1) % polygon.length];
    twice += a[0] * b[1] - b[0] * a[1];
  }
  return twice / 2;
}
const polygonArea = (polygon: readonly Planar[]): number => Math.abs(signedArea(polygon));
/** Largest |q(t)| on [0, 1] of the quadratic through q(0), q(1/2), q(1). */
function quadraticMaximum(start: number, middle: number, end: number): number {
  const linear = -3 * start + 4 * middle - end, square = 2 * start - 4 * middle + 2 * end;
  let maximum = Math.max(Math.abs(start), Math.abs(end));
  if (square !== 0) {
    const t = -linear / (2 * square);
    if (t > 0 && t < 1) maximum = Math.max(maximum, Math.abs(start + linear * t + square * t * t));
  }
  return maximum;
}

/** First index i with knots[i + 1] > value (cells are [knots[i], knots[i + 1]]). */
function firstCell(knots: readonly number[], value: number): number {
  let low = 0, high = knots.length - 2;
  while (low < high) { const middle = (low + high) >> 1; if (knots[middle + 1] > value) high = middle; else low = middle + 1; }
  return low;
}

/** Proof work units between two resumption points of the stepped certificate. */
const STEP_UNITS = 256;
/** Like Array.every, including its length snapshot and skipped holes, with bounded preparation steps. */
function* everySteps<T>(values: readonly T[], check: (value: T, index: number) => boolean): Generator<void, boolean, void> {
  const count = values.length;
  for (let index = 0; index < count; index++) {
    if (index % STEP_UNITS === 0) yield;
    if (index in values && !check(values[index], index)) return false;
  }
  return true;
}
function* increasingSteps(knots: readonly number[]): Generator<void, boolean, void> {
  return knots.length >= 2 && (yield* everySteps(knots, Number.isFinite))
    && (yield* everySteps(knots, (knot, index) => index === 0 || knot > knots[index - 1]));
}

/** Run stepped work to its end on the current thread (the Worker and every synchronous caller). */
export function completeSteps<T>(steps: Generator<void, T, void>): T {
  for (;;) { const step = steps.next(); if (step.done === true) return step.value; }
}

/** Independent, complete-net certificate of a spline against the certified mesh (see the module comment). */
export function certifySplineAgainstMesh(spline: Pick<FunctionSurfaceSpline, 'uKnots' | 'vKnots' | 'poles'>, mesh: SurfaceMeshEvidence,
  box: { readonly minimum: FunctionPoint; readonly maximum: FunctionPoint }, stop: () => boolean = () => false): SplineMeshCertificate {
  return completeSteps(certifySplineAgainstMeshSteps(spline, mesh, box, stop));
}

/**
 * The same certificate as resumable steps: preparation also pauses every STEP_UNITS entries. Proof work pauses every STEP_UNITS work units, every 256
 * triangles, every STEP_UNITS member geometry checks and before every cell, so a receiving thread can return to its event loop between slices. Pausing never
 * changes a check, a count or the result; abandoning the steps simply produces no result.
 */
export function* certifySplineAgainstMeshSteps(spline: Pick<FunctionSurfaceSpline, 'uKnots' | 'vKnots' | 'poles'>, mesh: SurfaceMeshEvidence,
  box: { readonly minimum: FunctionPoint; readonly maximum: FunctionPoint }, stop: () => boolean = () => false): Generator<void, SplineMeshCertificate, void> {
  const { uKnots, vKnots, poles } = spline, nu = uKnots.length, nv = vKnots.length;
  let pairs = 0, visitedCells = 0;
  const rejected = (reason: SplineMeshRejection): SplineMeshCertificate => ({ status: 'rejected', reason, visitedCells });
  const stopped = (): SplineMeshCertificate => ({ status: 'stopped', visitedCells });
  /** Triangle/cell tests, member clips (including retained clips) and overlap tests share the ceiling and cancellation cadence. */
  const work = (): SplineMeshCertificate | null => {
    if (++pairs > FUNCTION_SURFACE_SPLINE_PAIR_LIMIT) return rejected('budget');
    return pairs % 1024 === 0 && stop() ? stopped() : null;
  };
  if (!(yield* increasingSteps(uKnots)) || !(yield* increasingSteps(vKnots))
    || poles.length !== 4 * nu * nv || 4 * nu * nv > FUNCTION_SURFACE_SPLINE_POLE_LIMIT) {
    return rejected('structure');
  }
  if (!(yield* everySteps(poles, pole => pole.length === 3 && finite(pole)))) return rejected('nonfinite');
  const cells = (nu - 1) * (nv - 1);
  // Triangles of positive parameter area meeting each cell, with their clipped areas.
  const area = new Float64Array(cells), members: number[][] = [], polygon = new PolygonWorkspace();
  for (let cell = 0; cell < cells; cell++) {
    if (cell % STEP_UNITS === 0) yield;
    members.push([]);
  }
  const retained: (number[] | undefined)[] = [];
  let remainingClipPoints = RETAINED_CLIP_POINT_LIMIT;
  const corners = (t: number): readonly Planar[] => mesh.triangles[t].map(index => mesh.vertices[index].parameters);
  for (let t = 0; t < mesh.triangles.length; t++) {
    if (t % 256 === 0) { if (stop()) return stopped(); yield; }
    if (mesh.triangles[t].some(index => mesh.vertices[index] === undefined || !finite(mesh.vertices[index].parameters))) return rejected('structure');
    const planar = corners(t);
    const uMin = Math.min(...planar.map(p => p[0])), uMax = Math.max(...planar.map(p => p[0]));
    const vMin = Math.min(...planar.map(p => p[1])), vMax = Math.max(...planar.map(p => p[1]));
    let pieces = 0;
    for (let i = firstCell(uKnots, uMin); i < nu - 1 && uKnots[i] < uMax; i++) {
      for (let j = firstCell(vKnots, vMin); j < nv - 1 && vKnots[j] < vMax; j++) {
        const halt = work(); if (halt !== null) return halt;
        if (pairs % STEP_UNITS === 0) yield;
        const piece = polygon.rectangleArea(planar, uKnots[i], vKnots[j], uKnots[i + 1], vKnots[j + 1]);
        if (piece > 0) {
          const cell = i * (nv - 1) + j;
          area[cell] += piece; members[cell].push(t); pieces += piece;
          if (remainingClipPoints > 0) remainingClipPoints = polygon.retain(retained[cell] ??= [], remainingClipPoints);
        }
      }
    }
    // A drawn triangle outside the spline's parameter rectangle would be geometry the spline does not replace.
    if (pieces < polygonArea(planar) * (1 - AREA_TOLERANCE)) return rejected('coverage');
  }
  let splineToMesh = 0, coveredCells = 0, outsideCells = 0, curved = false;
  const vControls: ReturnType<typeof cellControls>[] = [];
  for (let i = 0; i < nu - 1; i++) {
    if (stop()) return stopped();
    const u = cellControls(uKnots, i);
    for (let j = 0; j < nv - 1; j++) {
      yield;
      visitedCells++;
      const v = vControls[j] ??= cellControls(vKnots, j);
      const net = cellNet(poles, 2 * nv, u, v);
      const cell = i * (nv - 1) + j, full = (uKnots[i + 1] - uKnots[i]) * (vKnots[j + 1] - vKnots[j]);
      const c00 = net[0][0], c10 = net[3][0], c01 = net[0][3], c11 = net[3][3];
      const netDiff = bilinearGap(net);
      let magnitude = 0;
      for (const row of net) for (const point of row) {
        magnitude = Math.max(magnitude, Math.abs(point[0]), Math.abs(point[1]), Math.abs(point[2]));
      }
      // Planarity of the same net: its own bilinear net with zero corner twist, up to rounding.
      if (netDiff + length(add(subtract(subtract(c11, c10), c01), c00)) > ROUNDING * (1 + magnitude)) curved = true;
      if (members[cell].length === 0) {
        const outside = [0, 1, 2].some(axis => net.every(row => row.every(point => point[axis] > box.maximum[axis]))
          || net.every(row => row.every(point => point[axis] < box.minimum[axis])));
        if (!outside) return rejected('coverage');
        outsideCells++;
        continue;
      }
      const low: Planar = [uKnots[i], vKnots[j]], high: Planar = [uKnots[i + 1], vKnots[j + 1]];
      // Coverage of the cell: no two clips overlap in positive area (every pair is tested, within the shared work
      // ceiling), so their areas add up to the area of their union; that union must be the whole cell. An area sum
      // alone is not enough: a duplicated half and a missing half also sum to the cell.
      const clips: Planar[][] = [], saved = retained[cell];
      retained[cell] = undefined;
      let offset = 0;
      for (const t of members[cell]) {
        const halt = work(); if (halt !== null) return halt;
        if (pairs % STEP_UNITS === 0) yield;
        // A retained prefix follows member order. Charge and yield for every member, including a cache hit.
        if (saved !== undefined && offset < saved.length) {
          const clip = retainedClip(saved, offset);
          clips.push(clip);
          offset += 1 + 2 * clip.length;
        } else {
          polygon.rectangleArea(corners(t), low[0], low[1], high[0], high[1]);
          clips.push(polygon.copy());
        }
      }
      let overlap = 0;
      for (let x = 0; x < clips.length; x++) {
        for (let y = x + 1; y < clips.length; y++) {
          const halt = work(); if (halt !== null) return halt;
          if (pairs % STEP_UNITS === 0) yield;
          overlap += polygon.intersectionArea(clips[x], clips[y]);
        }
      }
      if (!(overlap <= full * AREA_TOLERANCE) || area[cell] > full * (1 + AREA_TOLERANCE)) return rejected('overlap');
      if (area[cell] < full * (1 - AREA_TOLERANCE)) return rejected('coverage');
      coveredCells++;
      const width = high[0] - low[0], height = high[1] - low[1];
      let meshGap = 0;
      for (const [member, t] of members[cell].entries()) {
        // A single cell can contain thousands of triangles. Its error proof must yield too, after the overlap proof.
        if (member % STEP_UNITS === 0) { if (stop()) return stopped(); yield; }
        const [a, b, c] = mesh.triangles[t].map(index => mesh.vertices[index]);
        const e1: Planar = [b.parameters[0] - a.parameters[0], b.parameters[1] - a.parameters[1]];
        const e2: Planar = [c.parameters[0] - a.parameters[0], c.parameters[1] - a.parameters[1]];
        const determinant = e1[0] * e2[1] - e1[1] * e2[0];
        const d1 = subtract(b.point, a.point), d2 = subtract(c.point, a.point);
        /** B - L_T at a cell-local point of this clip. Keep each coordinate's rounding order. */
        const differenceAt = (x: number, y: number): Vector | null => {
          const u = x / width, v = y / height;
          const w00 = (1 - u) * (1 - v), w10 = u * (1 - v), w01 = (1 - u) * v, w11 = u * v;
          const du = x + low[0] - a.parameters[0], dv = y + low[1] - a.parameters[1];
          const alpha = (du * e2[1] - dv * e2[0]) / determinant, beta = (e1[0] * dv - e1[1] * du) / determinant;
          const difference: [number, number, number] = [0, 0, 0];
          for (let axis = 0; axis < 3; axis++) {
            const mapped = a.point[axis] + (d1[axis] * alpha + d2[axis] * beta);
            const patch = (c00[axis] * w00 + c10[axis] * w10) + (c01[axis] * w01 + c11[axis] * w11);
            if (!Number.isFinite(mapped) || !Number.isFinite(patch)) return null;
            magnitude = Math.max(magnitude, Math.abs(mapped), Math.abs(patch));
            difference[axis] = patch - mapped;
          }
          return difference;
        };
        const clip = clips[member];
        if (clip.length === 0) continue;
        const extreme = [0, 0, 0];
        const first = differenceAt(clip[0][0], clip[0][1]);
        if (first === null) return rejected('nonfinite');
        let start = first;
        for (let index = 0; index < clip.length; index++) {
          const p = clip[index], q = clip[(index + 1) % clip.length];
          const middle = differenceAt((p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
          const end = index + 1 === clip.length ? first : differenceAt(q[0], q[1]);
          if (middle === null || end === null) return rejected('nonfinite');
          // Along the edge each component of B - L_T is exactly quadratic; the clip's extremes lie on its edges.
          for (let axis = 0; axis < 3; axis++) extreme[axis] = Math.max(extreme[axis], quadraticMaximum(start[axis], middle[axis], end[axis]));
          start = end;
        }
        meshGap = Math.max(meshGap, Math.hypot(extreme[0], extreme[1], extreme[2]));
      }
      const raw = netDiff + meshGap, bound = raw + ROUNDING * (raw + magnitude);
      if (!Number.isFinite(bound)) return rejected('nonfinite');
      splineToMesh = Math.max(splineToMesh, bound);
    }
  }
  return { status: 'certified', splineToMesh, coveredCells, outsideCells, curved, visitedCells, work: pairs };
}

interface SmoothingSamples {
  readonly values: Vector[][];
  grid?: readonly [readonly number[], readonly number[]];
  /** Complete finite poles of this exact sampled grid, for this invocation's deadline retry. */
  poles?: readonly FunctionPoint[];
}

interface SmoothingRetrySamples extends SmoothingSamples {
  readonly source: SmoothSurfaceSource;
  readonly leaves: readonly SurfaceLeaf[];
  readonly options: SmoothSurfaceOptions;
  attempts: number;
}

/** A retry buffer is owned by one smoothing input tuple. */
export function createSmoothingRetrySamples(source: SmoothSurfaceSource, leaves: readonly SurfaceLeaf[],
  options: SmoothSurfaceOptions): SmoothingRetrySamples {
  return { source, leaves, options, values: [], attempts: 0 };
}

function smoothingValues(samples: SmoothingSamples, u: readonly number[], v: readonly number[]): Vector[][] {
  const same = (before: readonly number[], after: readonly number[]): boolean =>
    before.length === after.length && before.every((value, index) => Object.is(value, after[index]));
  if (samples.grid === undefined || !(same(samples.grid[0], u) && same(samples.grid[1], v))) {
    samples.values.length = 0;
    samples.poles = undefined;
  }
  samples.grid = [u, v];
  return samples.values;
}

/** Build and certify a spline. A deadline retry can reuse this request's completed samples and finite poles. */
export function smoothFunctionSurface(source: SmoothSurfaceSource, leaves: readonly SurfaceLeaf[],
  options: SmoothSurfaceOptions, retry?: SmoothingRetrySamples): SmoothSurfaceOutcome {
  const owned = retry?.source === source && retry.leaves === leaves && retry.options === options && retry.attempts < 2
    ? retry : undefined;
  if (owned === undefined) return smoothFunctionSurfaceOnce(source, leaves, options, { values: [] });
  owned.attempts++;
  let retain = false;
  try {
    const result = smoothFunctionSurfaceOnce(source, leaves, options, owned);
    retain = owned.attempts === 1 && result.status === 'stopped';
    return result;
  } finally {
    if (!retain) {
      owned.values.length = 0;
      owned.grid = undefined;
      owned.poles = undefined;
    }
  }
}

type PreparedPoles = { readonly status: 'ready'; readonly poles: readonly FunctionPoint[] }
  | { readonly status: 'stopped' | 'nonfinite' };

function prepareSplinePoles(values: readonly (readonly Vector[])[], uKnots: readonly number[], vKnots: readonly number[],
  stop: () => boolean): PreparedPoles {
  const nu = uKnots.length, nv = vKnots.length;
  // Shared derivatives: u along columns of fixed v, v along rows, twist = u-derivative of the v-derivatives.
  const du: Vector[][] = values.map(() => []), dv: Vector[][] = values.map(() => []), duv: Vector[][] = values.map(() => []);
  // A reciprocal belongs to this prepared knot axis only and is filled inside the existing stop-checked passes.
  const inverseU: number[] = [], inverseV: number[] = [];
  for (let j = 0; j < nv; j++) {
    if (stop()) return { status: 'stopped' };
    const column = derivatives(values.map(row => row[j]), uKnots, inverseU);
    for (let i = 0; i < nu; i++) du[i][j] = column[i];
  }
  for (let i = 0; i < nu; i++) {
    if (stop()) return { status: 'stopped' };
    dv[i] = derivatives(values[i], vKnots, inverseV);
  }
  for (let j = 0; j < nv; j++) {
    if (stop()) return { status: 'stopped' };
    const column = derivatives(dv.map(row => row[j]), uKnots, inverseU);
    for (let i = 0; i < nu; i++) duv[i][j] = column[i];
  }
  if ([du, dv, duv].some(field => field.some(row => row.some(vector => !finite(vector))))) return { status: 'nonfinite' };
  const hermite = (i: number, j: number, offsetU: number, offsetV: number): Vector => {
    const point = values[i][j], u = du[i][j], v = dv[i][j], uv = duv[i][j];
    const twist = offsetU * offsetV;
    // Match the three former component-wise adds in order without temporary vectors.
    return [
      ((point[0] + u[0] * offsetU) + v[0] * offsetV) + uv[0] * twist,
      ((point[1] + u[1] * offsetU) + v[1] * offsetV) + uv[1] * twist,
      ((point[2] + u[2] * offsetU) + v[2] * offsetV) + uv[2] * twist,
    ];
  };
  const rows = 2 * nu, columns = 2 * nv, poles: FunctionPoint[] = [];
  const vSources: ReturnType<typeof poleSource>[] = [];
  for (let p = 0; p < rows; p++) {
    if (stop()) return { status: 'stopped' };
    const a = poleSource(p, uKnots);
    for (let q = 0; q < columns; q++) {
      const b = vSources[q] ??= poleSource(q, vKnots);
      const pole = hermite(a.node, b.node, a.offset, b.offset);
      if (!finite(pole)) return { status: 'nonfinite' };
      poles.push(Object.freeze(pole));
    }
  }
  return { status: 'ready', poles: Object.freeze(poles) };
}

function smoothFunctionSurfaceOnce(source: SmoothSurfaceSource, leaves: readonly SurfaceLeaf[],
  options: SmoothSurfaceOptions, retained: SmoothingSamples): SmoothSurfaceOutcome {
  let samples = 0, cells = 0;
  const used = (): SmoothSurfaceUsage => ({ samples, cells });
  const declined = (reason: 'coverage' | 'budget' | 'samples' | 'bound' | 'affine'): SmoothSurfaceOutcome =>
    ({ status: 'declined', reason, used: used() });
  const stopped = (): SmoothSurfaceOutcome => ({ status: 'stopped', used: used() });
  const uIndex = [...new Set(leaves.flatMap(leaf => [leaf.u, leaf.u + leaf.span]))].sort((a, b) => a - b);
  const vIndex = [...new Set(leaves.flatMap(leaf => [leaf.v, leaf.v + leaf.span]))].sort((a, b) => a - b);
  const nu = uIndex.length, nv = vIndex.length;
  if (nu < 2 || nv < 2) return declined('coverage');
  // One shared budget: the sampler's remaining samples and cells, and the common pole ceiling.
  if (4 * nu * nv > FUNCTION_SURFACE_SPLINE_POLE_LIMIT || nu * nv > options.remainingSamples
    || (nu - 1) * (nv - 1) > options.remainingCells) return declined('budget');
  const uKnots = uIndex.map(index => options.parameter(index, 0)), vKnots = vIndex.map(index => options.parameter(index, 1));
  // The same clear knot margin the native builder requires, so a certified spline is never refused later.
  for (const knots of [uKnots, vKnots]) {
    for (let n = 1; n < knots.length; n++) {
      if (!(knots[n] - knots[n - 1] > KNOT_GAP * Math.max(1, Math.abs(knots[n]), Math.abs(knots[n - 1])))) return declined('coverage');
    }
  }
  const values = smoothingValues(retained, uKnots, vKnots);
  for (let i = 0; i < nu; i++) {
    const row = values[i] ??= [];
    for (let j = 0; j < nv; j++) {
      if ((i * nv + j) % 256 === 0 && options.stop()) return stopped();
      // Logical charging and stop cadence include each reused node.
      samples++;
      if (row[j] !== undefined) continue;
      const parameters: SurfaceParameter = [uKnots[i], vKnots[j]];
      const known = options.knownSample?.([uIndex[i], vIndex[j]]);
      if (known !== undefined && (known.vertex.parameters[0] !== parameters[0]
        || known.vertex.parameters[1] !== parameters[1])) return declined('samples');
      const point = known === undefined ? source.point(parameters) : known.vertex.point;
      if (point === null || point.length !== 3 || !finite(point)) return declined('samples');
      const error = known === undefined ? functionPointError(source.enclosure(parameters, parameters), point) : known.error;
      if (!Number.isFinite(error) || error < 0) return declined('samples');
      row.push([point[0], point[1], point[2]]);
    }
  }
  let poles = retained.poles;
  if (poles === undefined) {
    const prepared = prepareSplinePoles(values, uKnots, vKnots, () => options.stop());
    if (prepared.status !== 'ready') return prepared.status === 'stopped' ? stopped() : declined('samples');
    poles = prepared.poles;
    retained.poles = poles;
  } else {
    // Preserve the original per-column, per-row and pole-row stop cadence on the same completed grid.
    for (let index = 0; index < 2 * nv + 3 * nu; index++) {
      if (options.stop()) return stopped();
    }
  }
  // One pass over the product cells proves coverage and the bound and decides planarity; `cells` counts each cell the
  // certificate actually examined (once), including when it stops or rejects part way.
  const certificate = certifySplineAgainstMesh({ uKnots, vKnots, poles }, options.mesh, options, options.stop);
  cells = certificate.visitedCells;
  if (certificate.status === 'stopped') return stopped();
  if (certificate.status === 'rejected') {
    return declined(certificate.reason === 'budget' ? 'budget' : certificate.reason === 'nonfinite' ? 'samples' : 'coverage');
  }
  // Planar data keep the existing exact planar triangles and their exact plane sections.
  if (!certificate.curved) return declined('affine');
  const errorBound = options.mesh.bound + certificate.splineToMesh;
  if (!(errorBound <= options.tolerance)) return declined('bound');
  return { status: 'ready', used: used(), spline: Object.freeze({ uKnots: Object.freeze(uKnots), vKnots: Object.freeze(vKnots),
    poles: Object.freeze(poles), errorBound }) };
}
