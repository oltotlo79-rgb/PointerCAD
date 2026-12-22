/**
 * ローラチェーンの形(Q-03): 内リンクと外リンクの部品を 1 つずつ作り、コマごとの置き場を返す(同じ部品を何度も置く)。
 *
 * - ピンの中心はピッチ線の上に置き、隣のピンとの弦の長さを全部同じ c にする。c は、n 本目で 1 周して始点へ戻るように
 *   二分法で解く(弧の上の弦の角は輪の歯の間隔の角 2π/z にほぼ等しく、差は |c − ピッチ| に比例する。例: 15 歯で
 *   c − ピッチ = 1.5e-4 mm の時 6.4e-6 rad)。中心距離が選んだリンク数に合っていれば c はピッチにごく近く、
 *   コマの部品(ピンの間隔はちょうどピッチ)の端は、隣のコマのピンと |c − ピッチ| だけずれる。
 * - コマは掛ける順に内・外・内・外…。リンク数が奇数の時はオフセットリンクが要るので、形を作らない。
 * - 内リンク: 内プレート 2 枚とローラ 2 つ(ブシュと合わせて 1 つの筒。穴はブシュの内径)。外リンク: 外プレート 2 枚とピン 2 本。
 *   プレートの外形は、両端がプレートの高さを径とする半円で、間を直線でつないだ形(くびれは持たない)。
 * 部品の座標: 1 つ目のピンの中心が原点、2 つ目のピンが x = ピッチ、z は軸の向き(幅の向きに左右同じ)。
 */

import { expressionValueFromNumber } from '@pointercad/expression';

import { appendSolid, createEmptyPartDocument, createPrimitiveFeature } from '../../part/createPartDocument.js';
import type { PartDocument, PrimitiveFeature } from '../../part/types.js';
import { addScaled, addVec3, scaleVec3 } from '../../sketch/vec3.js';
import { appendBoolean, origin } from '../standard/partPrimitives.js';
import { allPositive, chainPlateLayout, rejectShape, type DriveChainLink, type DriveShapeResult, type RollerChainShapeInput } from './driveShapeTypes.js';
import type { DriveFrame, DrivePath, DrivePlan, DrivePoint } from './driveTypes.js';
import { pathPoint, segmentStarts } from './shapePath.js';

/** 二分法の回数。 */
const SOLVE_STEPS = 60;

interface Built {
  readonly document: PartDocument;
  readonly id: string;
}

/** z の向きの円柱(底面の中心が (x, 0, z))。 */
function cylinder(document: PartDocument, at: readonly [number, number], radius: number, height: number): Built {
  const feature: PrimitiveFeature = {
    ...createPrimitiveFeature(document, 'cylinder', origin(at[0], 0, at[1])),
    shape: { kind: 'cylinder', radius: expressionValueFromNumber(radius), height: expressionValueFromNumber(height) },
  };
  return { document: appendSolid(document, feature), id: feature.id };
}

function union(built: Built, other: Built): Built {
  const joined = appendBoolean(other.document, 'union', built.id, other.id);
  return { document: joined.document, id: joined.feature.id };
}

/** プレート 1 枚(箱と両端の円柱の和)。`bottom` は z の下の面。 */
function plate(document: PartDocument, size: { readonly pitch: number; readonly height: number; readonly thickness: number }, bottom: number): Built {
  const { pitch, height, thickness } = size;
  const box: PrimitiveFeature = {
    ...createPrimitiveFeature(document, 'box', origin(pitch / 2, 0, bottom + thickness / 2)),
    shape: { kind: 'box', sizeX: expressionValueFromNumber(pitch), sizeY: expressionValueFromNumber(height),
      sizeZ: expressionValueFromNumber(thickness) },
  };
  const body: Built = { document: appendSolid(document, box), id: box.id };
  const withFirst = union(body, cylinder(body.document, [0, bottom], height / 2, thickness));
  return union(withFirst, cylinder(withFirst.document, [pitch, bottom], height / 2, thickness));
}

/** 2 つのピンの位置に同じ円柱を足す(和を取る)。 */
function pairOfCylinders(built: Built, pitch: number, radius: number, span: { readonly bottom: number; readonly height: number }): Built {
  const first = union(built, cylinder(built.document, [0, span.bottom], radius, span.height));
  return union(first, cylinder(first.document, [pitch, span.bottom], radius, span.height));
}

function innerLinkPart(spec: RollerChainShapeInput, pitch: number, height: number): PartDocument {
  const half = spec.innerWidth / 2;
  const size = { pitch, height, thickness: spec.innerPlateThickness };
  const lower = plate(createEmptyPartDocument(), size, -half - spec.innerPlateThickness);
  const withRollers = pairOfCylinders(lower, pitch, spec.rollerDiameter / 2, { bottom: -half, height: spec.innerWidth });
  const upperPlate = plate(withRollers.document, size, half);
  let body = union(withRollers, upperPlate);
  const bore = { bottom: -half - spec.innerPlateThickness, height: spec.innerWidth + 2 * spec.innerPlateThickness };
  for (const x of [0, pitch]) {
    const hole = cylinder(body.document, [x, bore.bottom], spec.bushingBore / 2, bore.height);
    const cut = appendBoolean(hole.document, 'subtract', body.id, hole.id);
    body = { document: cut.document, id: cut.feature.id };
  }
  return body.document;
}

function outerLinkPart(spec: RollerChainShapeInput, pitch: number, height: number): PartDocument {
  const inside = spec.innerWidth / 2 + spec.innerPlateThickness;
  const size = { pitch, height, thickness: spec.outerPlateThickness };
  const lower = plate(createEmptyPartDocument(), size, -inside - spec.outerPlateThickness);
  const withPins = pairOfCylinders(lower, pitch, spec.pinDiameter / 2, { bottom: -spec.pinLength / 2, height: spec.pinLength });
  return union(withPins, plate(withPins.document, size, inside)).document;
}

/** 経路の上の `distance` から、弦の長さが `chord` になる次の点までの経路の長さ。 */
function nextDistance(path: DrivePath, starts: readonly number[], distance: number, chord: number): number | null {
  const here = pathPoint(path, distance);
  if (here === null) return null;
  const segment = path.segments[here.segmentIndex];
  const along = here.distance - starts[here.segmentIndex];
  const within = segment.type === 'arc' ? 2 * segment.radius * Math.asin(Math.min(1, chord / (2 * segment.radius))) : chord;
  if (along + within <= path.segmentLengths[here.segmentIndex]) return distance + within;
  let low = distance;
  let high = distance + chord * Math.PI / 2;
  for (let step = 0; step < SOLVE_STEPS; step += 1) {
    const middle = (low + high) / 2;
    const there = pathPoint(path, middle);
    if (there === null) return null;
    if (Math.hypot(there.point[0] - here.point[0], there.point[1] - here.point[1]) < chord) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/** 弦 `chord` で `count` 回進んだ所までの経路の長さ(経路の長さとの差を見る)。 */
function walk(path: DrivePath, starts: readonly number[], count: number, chord: number): number[] | null {
  const distances = [0];
  for (let index = 1; index <= count; index += 1) {
    const next = nextDistance(path, starts, distances[index - 1], chord);
    if (next === null) return null;
    distances.push(next);
  }
  return distances;
}

/** 全部同じ弦で 1 周するピンの中心(`count` 個。最初は経路の始まり)。 */
function pinCenters(path: DrivePath, count: number): DrivePoint[] | null {
  const starts = segmentStarts(path);
  let low = 2 * path.length / (Math.PI * count);
  let high = path.length / count;
  for (let step = 0; step < SOLVE_STEPS; step += 1) {
    const middle = (low + high) / 2;
    const distances = walk(path, starts, count, middle);
    if (distances === null) return null;
    if (distances[count] < path.length) low = middle;
    else high = middle;
  }
  const distances = walk(path, starts, count, (low + high) / 2);
  if (distances === null) return null;
  const pins: DrivePoint[] = [];
  for (const distance of distances.slice(0, count)) {
    const pin = pathPoint(path, distance);
    if (pin === null) return null;
    pins.push(pin.point);
  }
  return pins;
}

/** 平面の点・向きを、掛ける物の枠で 3 次元へ移した、コマの部品の枠。 */
function linkFrame(frame: DriveFrame, from: DrivePoint, to: DrivePoint, pitch: number): DriveFrame {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const direction: DrivePoint = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
  const start: DrivePoint = [(from[0] + to[0] - pitch * direction[0]) / 2, (from[1] + to[1] - pitch * direction[1]) / 2];
  return {
    origin: addScaled(addScaled(frame.origin, frame.xAxis, start[0]), frame.yAxis, start[1]),
    xAxis: addVec3(scaleVec3(frame.xAxis, direction[0]), scaleVec3(frame.yAxis, direction[1])),
    yAxis: addVec3(scaleVec3(frame.xAxis, -direction[1]), scaleVec3(frame.yAxis, direction[0])),
    normal: frame.normal,
  };
}

interface ChainPlateHeights {
  readonly inner: number;
  readonly outer: number;
}

function plateHeights(spec: RollerChainShapeInput): ChainPlateHeights | null {
  const layout = chainPlateLayout(spec);
  if (layout === null) return null;
  return layout.plateHeight === undefined
    ? { inner: layout.innerPlateHeight, outer: layout.outerPlateHeight }
    : { inner: layout.plateHeight, outer: layout.plateHeight };
}

function validSpec(spec: RollerChainShapeInput, heights: ChainPlateHeights): boolean {
  const values = [spec.rollerDiameter, spec.innerWidth, spec.pinDiameter, spec.bushingBore, heights.inner, heights.outer,
    spec.innerPlateThickness, spec.outerPlateThickness, spec.pinLength];
  return allPositive(values) && spec.pinDiameter <= spec.bushingBore && spec.bushingBore < spec.rollerDiameter
    && spec.bushingBore < heights.inner && spec.pinDiameter < heights.outer
    && spec.pinLength >= spec.innerWidth + 2 * (spec.innerPlateThickness + spec.outerPlateThickness);
}

/** ローラチェーンの部品と置き場。`linkCount` は選んだリンク数、`pitch` はチェーンのピッチ。 */
export function rollerChainShape(plan: DrivePlan, spec: RollerChainShapeInput, linkCount: number, pitch: number): DriveShapeResult {
  const heights = plateHeights(spec);
  if (heights === null || !validSpec(spec, heights) || !allPositive([pitch])) return rejectShape('invalidSpec');
  if (linkCount % 2 !== 0) return rejectShape('oddLinkCount', { linkCount });
  const pins = pinCenters(plan.path, linkCount);
  if (pins === null) return rejectShape('invalidSpec');
  const links = pins.map((pin, index): DriveChainLink => ({
    link: index % 2 === 0 ? 'inner' : 'outer',
    frame: linkFrame(plan.frame, pin, pins[(index + 1) % pins.length], pitch),
  }));
  return { ok: true, shape: { kind: 'chain', innerLink: innerLinkPart(spec, pitch, heights.inner),
    outerLink: outerLinkPart(spec, pitch, heights.outer), links } };
}
