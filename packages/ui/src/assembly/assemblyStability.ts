/**
 * 組立の外形・床に触れる点・転倒の角度(N-30。統括の決定 2026-12-01: 5 つとも案 A)。画面を持たない純関数で、表示のボディを読む。
 * アルミフレーム・鋼材・機械要素・部品のファイルを分けない(部品の種類を見ない)。
 * - 外形: 部品の向きに沿った範囲(partExtentAlong.ts。寸法で動かすと同じ測り方)を世界の X・Y・Z で足し合わせる。
 *   抑制した部品は入れない(見えない部品は入れる。組立の質量の足し算 massProperties.ts と同じ)。
 * - 重力は世界の −Z(製品の上は +Z。要件 FR-108 の注)。床は外形の Z の最小。
 * - 床に触れる点: 網の頂点・円の辺の最下点・全体の球と円環の最下点のうち、床の高さとの差が許容差の中の点(正本の withinMagnitude)。
 *   許容差は組立の中の網の座標の丸めの幅の最大から決める(床の高さを決めた部品と比べる部品の網の丸めが違っても取りこぼさない)。
 * - 転倒の角度: 床に触れる点の XY の凸包の各辺について、重心を床へ落とした点から辺までの距離 d と、重心の床からの高さ h で atan2(d, h)。
 *   重心が凸包の外なら 'outside'、凸包が点か線なら 'support'(理由の符号だけ。文は画面の側の一覧)。
 */
import {
  addVec3, applyPlacementToDirection, applyPlacementToPoint, lengthVec3, scaleVec3, SKETCH_TOLERANCE_MM, subVec3, withinMagnitude,
  type AssemblyDocument, type DimensionMoveExtent, type RigidPlacement, type SolidBody, type SolidFaceEntry, type Vec3,
} from '@pointercad/model';

import type { AssemblyView } from '../store/assemblySlice.js';
import { partExtentSteps, wholeArea } from './partExtentAlong.js';

/** 止まりながら求める手順(止まる所で undefined を出し、終わりに値を返す。partExtentAlong.ts の partExtentSteps と同じ形)。 */
export type StabilitySteps<T> = Generator<undefined, T, undefined>;

/** 測るのに使う表示の欄(部品の形の鍵と配置、形ごとのボディ)。 */
export type StabilityView = Pick<AssemblyView, 'bodies'> & { readonly resolved: Pick<AssemblyView['resolved'], 'partKeys' | 'placements'> };

/** 平面の点(世界の X・Y)。 */
export type FloorPoint = readonly [number, number];

/** 部品 1 つの世界の X・Y・Z の範囲。approximateFloor は床の側(Z の最小)が網の値で近い値の時 true。 */
export interface ComponentReach {
  readonly min: Vec3;
  readonly max: Vec3;
  readonly approximate: boolean;
  readonly approximateFloor: boolean;
}

/** 組立の外形。approximate は式で測れない形(自由な曲面など)が網の弦のずれだけ外へ出得る時 true。 */
export interface AssemblyOutline {
  readonly min: Vec3;
  readonly max: Vec3;
  /** W・D・H(世界の X・Y・Z の幅)。 */
  readonly size: Vec3;
  readonly approximate: boolean;
  readonly approximateFloor: boolean;
}

/** 床の高さ(世界の Z)と、床に触れるとみなす高さの差の許容差(mm)。 */
interface FloorLevel {
  readonly z: number;
  readonly tolerance: number;
}

/** 支えの辺 1 本: 凸包の辺の両端(反時計回り)、倒れる向き(辺の外向きの長さ 1 の向き)、角度(度)。 */
interface TippingEdge {
  readonly start: FloorPoint;
  readonly end: FloorPoint;
  readonly toward: FloorPoint;
  readonly angleDegrees: number;
}

export type TippingResult =
  | { readonly ok: true; readonly height: number; readonly edges: readonly TippingEdge[]; readonly minimumIndex: number }
  | { readonly ok: false; readonly reason: 'support' | 'outside' };

const AXES: readonly Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const DOWN: Vec3 = [0, 0, -1];
/** 円・円環の軸が縦(円の面が床と平行)とみなす、向きの成分の許容差。 */
const DIRECTION_TOLERANCE = 1e-9;
/** 円の辺の最下点の角が、角の範囲の中かを見る余裕(ラジアン。partExtentAlong.ts と同じ値)。 */
const ANGLE_TOLERANCE = 1e-12;
/** 床に平らに載る全体の円環の、床に触れる円を内側に接する多角形で表す点の数(近い値の印を付ける)。 */
const TORUS_CONTACT_POINTS = 64;
/** 床の点を集める時、網の頂点をこれだけ読むごとに凸包の頂点へ減らして止まる(partExtentAlong.ts の網の点の数と同じ。1 回の塊が数 ms の数)。 */
const FLOOR_STEP_POINTS = 8192;

/** 抑制していない部品 1 つの、表示のボディと配置(形の無い部品・抑制した部品は null)。 */
function placedBodies(document: AssemblyDocument, view: StabilityView, id: string):
{ readonly bodies: readonly SolidBody[]; readonly placement: RigidPlacement } | null {
  const component = document.components.find((candidate) => candidate.id === id);
  const key = view.resolved.partKeys.get(id), placement = view.resolved.placements.get(id);
  if (component === undefined || component.suppressed || key === undefined || placement === undefined) return null;
  return { bodies: view.bodies.get(key) ?? [], placement };
}

/**
 * 部品 1 つの世界の X・Y・Z の範囲(形の無い部品・抑制した部品は null)。網の点を一定の数読むごとに止まる手順
 * (partExtentAlong.ts の partExtentSteps。呼ぶ側が止まる所で時間を見て主スレッドを譲る)。
 */
export function* componentReachSteps(document: AssemblyDocument, view: StabilityView, id: string): StabilitySteps<ComponentReach | null> {
  const extents: DimensionMoveExtent[] = [];
  for (const axis of AXES) {
    const extent = yield* partExtentSteps(document, view, axis, id);
    if (extent === null) return null;
    extents.push(extent);
  }
  const [x, y, z] = extents;
  if (x === undefined || y === undefined || z === undefined) return null;
  const errors = extents.flatMap((extent) => [extent.lowErrorMm ?? 0, extent.highErrorMm ?? 0]);
  return { min: [x.low, y.low, z.low], max: [x.high, y.high, z.high],
    approximate: errors.some((error) => error > 0), approximateFloor: (z.lowErrorMm ?? 0) > 0 };
}

/** 部品の範囲を足し合わせた外形(部品が無ければ null)。 */
export function mergeOutline(reaches: readonly ComponentReach[]): AssemblyOutline | null {
  const [first, ...rest] = reaches;
  if (first === undefined) return null;
  let min = first.min, max = first.max, approximate = first.approximate, floorZ = first.min[2];
  for (const reach of rest) {
    min = [Math.min(min[0], reach.min[0]), Math.min(min[1], reach.min[1]), Math.min(min[2], reach.min[2])];
    max = [Math.max(max[0], reach.max[0]), Math.max(max[1], reach.max[1]), Math.max(max[2], reach.max[2])];
    approximate ||= reach.approximate;
    floorZ = Math.min(floorZ, reach.min[2]);
  }
  // 床の側が近い値なのは、床の高さを決めた部品の Z の最小が網の値の時だけ。
  const approximateFloor = reaches.some((reach) => reach.approximateFloor && reach.min[2] === floorZ);
  return { min, max, size: subVec3(max, min), approximate, approximateFloor };
}

/** ボディの網の座標の丸めの幅(mm)。局所の網は記録の値、古い世界の網は座標の大きさから float32 の刻み。 */
function bodySlack(body: SolidBody): number {
  const recorded = body.coordinateFrame?.maximumFloat32ErrorMm;
  if (recorded !== undefined) return recorded;
  let largest = 0;
  for (const value of body.mesh.positions) largest = Math.max(largest, value, -value);
  return largest * 2 ** -23;
}

/** 部品 1 つのボディの網の座標の丸めの幅の最大(mm。形の無い部品・抑制した部品は 0)。 */
export function componentSlack(document: AssemblyDocument, view: StabilityView, id: string): number {
  const placed = placedBodies(document, view, id);
  return placed === null ? 0 : placed.bodies.reduce((largest, body) => Math.max(largest, bodySlack(body)), 0);
}

/**
 * 床に触れるとみなす高さの差の許容差(mm): 組立の網の座標の丸めの幅の最大 slack の 2 倍(床の高さを決めた網と、比べる網の両方の丸め)と、
 * 製品の長さの許容差。
 */
export function floorTolerance(slack: number): number {
  return 2 * slack + SKETCH_TOLERANCE_MM;
}

/** 床に触れる点を集める途中の値。 */
interface FloorCollector {
  readonly floor: FloorLevel;
  points: FloorPoint[];
  approximate: boolean;
}

/** 集めた床の点が長くなったら、凸包の頂点だけに減らす(凸包は変わらない。1 回の凸包の塊を小さく保つ)。 */
function reduceFloorPoints(collector: FloorCollector): void {
  if (collector.points.length > FLOOR_STEP_POINTS) collector.points = [...floorHull(collector.points, collector.floor.tolerance)];
}

function addIfOnFloor(collector: FloorCollector, point: Vec3): void {
  if (withinMagnitude(point[2] - collector.floor.z, collector.floor.tolerance)) collector.points.push([point[0], point[1]]);
}

/** 円の辺の最下点(と両端)を足す。円の面が水平なら、円は網の頂点(円の上の点)で足り、内側に接する多角形なので近い値の印を付ける。 */
function addCircleBottom(collector: FloorCollector, edge: SolidBody['edges'][number], placement: RigidPlacement): void {
  const basis = edge.circleBasis, radius = edge.radius;
  if (basis === undefined || radius === null) return;
  const center = applyPlacementToPoint(placement, basis.origin);
  const a = applyPlacementToDirection(placement, basis.xAxis), b = applyPlacementToDirection(placement, basis.yAxis);
  const at = (angle: number): Vec3 => addVec3(center, addVec3(scaleVec3(a, radius * Math.cos(angle)), scaleVec3(b, radius * Math.sin(angle))));
  const [start, end] = basis.parameterRange;
  if (withinMagnitude(a[2], DIRECTION_TOLERANCE) && withinMagnitude(b[2], DIRECTION_TOLERANCE)) {
    if (withinMagnitude(center[2] - collector.floor.z, collector.floor.tolerance)) collector.approximate = true;
    return;
  }
  addIfOnFloor(collector, at(start));
  addIfOnFloor(collector, at(end));
  const lowest = Math.atan2(-b[2], -a[2]);
  const turned = lowest + 2 * Math.PI * Math.ceil((start - lowest) / (2 * Math.PI) - ANGLE_TOLERANCE);
  if (turned <= end + ANGLE_TOLERANCE) addIfOnFloor(collector, at(turned));
}

/**
 * 全体の円環(面積が全体の面積と合う時だけ。partExtentAlong.ts と同じ判定)の最下点を足す。下向きを円環の面へ写した向き u で、
 * 最下点は 中心 + 大きい半径 × u − 小さい半径 × Z。軸が縦(u の長さが 0)なら床に触れるのは円なので、内側に接する多角形の点を足して近い値の印を付ける。
 */
function addTorusBottom(collector: FloorCollector, face: SolidFaceEntry, placement: RigidPlacement): void {
  const torus = face.analyticSurface?.kind === 'torus' ? face.analyticSurface : null;
  if (face.surfaceKind !== 'torus' || torus === null
    || !wholeArea(face.area, 4 * Math.PI ** 2 * torus.majorRadius * torus.minorRadius)) return;
  const center = applyPlacementToPoint(placement, torus.origin), axis = applyPlacementToDirection(placement, torus.axis);
  const down = addVec3(DOWN, scaleVec3(axis, axis[2])), span = lengthVec3(down);
  if (!withinMagnitude(span, DIRECTION_TOLERANCE)) {
    addIfOnFloor(collector, addVec3(addVec3(center, scaleVec3(down, torus.majorRadius / span)), scaleVec3(DOWN, torus.minorRadius)));
    return;
  }
  if (!withinMagnitude(center[2] - torus.minorRadius - collector.floor.z, collector.floor.tolerance)) return;
  collector.approximate = true;
  for (let index = 0; index < TORUS_CONTACT_POINTS; index += 1) {
    const angle = 2 * Math.PI * index / TORUS_CONTACT_POINTS;
    collector.points.push([center[0] + torus.majorRadius * Math.cos(angle), center[1] + torus.majorRadius * Math.sin(angle)]);
  }
}

/** 面 1 枚が全体の球か円環なら最下点を足す(一部だけの球・円環、自由な曲面は網の頂点だけ。床の側の近い値の印は外形の範囲が付ける)。 */
function addRoundBottom(collector: FloorCollector, face: SolidFaceEntry, placement: RigidPlacement): void {
  addTorusBottom(collector, face, placement);
  if (face.surfaceKind !== 'sphere' || face.radius === null || face.axisOrigin === undefined || face.axisOrigin === null
    || !wholeArea(face.area, 4 * Math.PI * face.radius ** 2)) return;
  addIfOnFloor(collector, addVec3(applyPlacementToPoint(placement, face.axisOrigin), scaleVec3(DOWN, face.radius)));
}

/**
 * 部品 1 つの、床(高さ floor.z。許容差 floor.tolerance)に触れる点の XY の凸包の頂点(floorHull と同じ。組立の凸包は部品ごとの凸包の
 * 頂点の凸包)。approximate は円の面・円環が床に平らに載る(円で触れる)時 true。網の頂点・辺・面を通しで FLOOR_STEP_POINTS 個
 * 読むごとに、集めた点を凸包の頂点へ減らして止まる手順(呼ぶ側が止まる所で時間を見て主スレッドを譲る)。
 */
export function* componentFloorSteps(document: AssemblyDocument, view: StabilityView, id: string, floor: FloorLevel):
StabilitySteps<{ readonly hull: readonly FloorPoint[]; readonly approximate: boolean }> {
  const collector: FloorCollector = { floor, points: [], approximate: false };
  const placed = placedBodies(document, view, id);
  if (placed === null) return { hull: [], approximate: false };
  const { placement } = placed;
  let read = 0;
  /** 1 つ読んだと数え、FLOOR_STEP_POINTS に届いたら点を減らして true(呼ぶ側が止まる)。 */
  const counted = (): boolean => {
    read += 1;
    if (read < FLOOR_STEP_POINTS) return false;
    read = 0;
    reduceFloorPoints(collector);
    return true;
  };
  for (const body of placed.bodies) {
    const origin = body.coordinateFrame?.origin ?? [0, 0, 0];
    const positions = body.mesh.positions;
    for (let index = 0; index + 2 < positions.length; index += 3) {
      addIfOnFloor(collector, applyPlacementToPoint(placement, [(positions[index] ?? 0) + origin[0],
        (positions[index + 1] ?? 0) + origin[1], (positions[index + 2] ?? 0) + origin[2]]));
      if (counted()) yield undefined;
    }
    if (body.bodyKind === 'mesh') continue;
    for (const edge of body.edges) {
      if (edge.curveKind === 'circle') addCircleBottom(collector, edge, placement);
      if (counted()) yield undefined;
    }
    for (const face of body.faces) {
      addRoundBottom(collector, face, placement);
      if (counted()) yield undefined;
    }
  }
  return { hull: floorHull(collector.points, floor.tolerance), approximate: collector.approximate };
}

const cross = (o: FloorPoint, a: FloorPoint, b: FloorPoint): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
const length = (a: FloorPoint, b: FloorPoint): number => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** b が o→a の線の左に、許容差より外へ出ているか(出ていなければ凸包から外す)。 */
function turnsLeft(o: FloorPoint, a: FloorPoint, b: FloorPoint, tolerance: number): boolean {
  const span = length(o, a);
  if (withinMagnitude(span, tolerance)) return false;
  const offset = cross(o, a, b) / span;
  return offset > 0 && !withinMagnitude(offset, tolerance);
}

/**
 * 床の点の XY の凸包(反時計回り。同じ線の上の点と重なる点は外す)。tolerance は点の位置の許容差(mm)。
 * 全部の点が許容差の中で重なる時は 1 点、1 本の線の上に並ぶ時は両端の 2 点を返す。
 */
export function floorHull(points: readonly FloorPoint[], tolerance: number): readonly FloorPoint[] {
  const sorted = [...points].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const chain = (ordered: readonly FloorPoint[]): FloorPoint[] => {
    const result: FloorPoint[] = [];
    for (const point of ordered) {
      while (result.length >= 2 && !turnsLeft(result[result.length - 2] ?? point, result[result.length - 1] ?? point, point, tolerance)) {
        result.pop();
      }
      if (result.length === 1 && withinMagnitude(length(result[0] ?? point, point), tolerance)) continue;
      result.push(point);
    }
    return result;
  };
  const lower = chain(sorted);
  if (lower.length < 2) return lower;
  const upper = chain([...sorted].reverse());
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/**
 * 凸包の各辺の転倒の角度。centroid は組立の重心(世界)、floorZ は床の高さ。tolerance は点の位置の許容差(mm)。
 * 辺の上に重心を落とした点がある時は 0°。
 */
export function tippingAngles(hull: readonly FloorPoint[], centroid: Vec3, floorZ: number, tolerance: number): TippingResult {
  if (hull.length < 3) return { ok: false, reason: 'support' };
  const height = Math.max(0, centroid[2] - floorZ);
  const edges: TippingEdge[] = [];
  for (const [index, start] of hull.entries()) {
    const end = hull[(index + 1) % hull.length] ?? start;
    const span = length(start, end);
    const inward = cross(start, end, [centroid[0], centroid[1]]) / span;
    if (inward < 0 && !withinMagnitude(inward, tolerance)) return { ok: false, reason: 'outside' };
    const distance = withinMagnitude(inward, tolerance) ? 0 : inward;
    const toward: FloorPoint = [(end[1] - start[1]) / span, (start[0] - end[0]) / span];
    edges.push({ start, end, toward, angleDegrees: Math.atan2(distance, height) * 180 / Math.PI });
  }
  const minimumIndex = edges.reduce((best, edge, index) => edge.angleDegrees < (edges[best]?.angleDegrees ?? Infinity) ? index : best, 0);
  return { ok: true, height, edges, minimumIndex };
}
