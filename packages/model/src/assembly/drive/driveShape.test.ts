/**
 * ベルト・チェーンの形(Q-03)の単体。寸法はどれも仮の値で、規格の表から取った値ではない(V ベルト・V リブドベルトの断面は、
 * 知られた断面の呼びと重ならない値にした。規格の値は伝動の部品の規格の読みが揃うまで検査にも入れない)。
 * 期待値は製品の作り方から独立に出した値: ピッチ円の半径 z·p/(2π)、台形の歯先の幅と重心、
 * 凸の閉じた線を e だけ外へずらした長さ L + 2πe、チェーンの継ぎ目のずれ(担当の道具で別に解いた 1.505731250e-4 mm)、
 * 形を作らない時の半径と広がり(担当の道具 tools/l1_check.py で別に出した値)、隣の歯が内で重なる深さの閾値
 * (担当の道具 tools/inner_overlap.py で、式と経路全体の位相をずらした置き方の 2 通りで出した値)。
 */
import { describe, expect, it } from 'vitest';

import type { PartDocument } from '../../part/types.js';
import type { CoordinateInput, SketchArcFeature, SketchDocument, SketchFeature, SketchLineFeature } from '../../sketch/types.js';
import { buildDriveShape } from './driveShape.js';
import type { DriveKind, DrivePlan, DriveWheelSize } from './driveTypes.js';
import { planDrive } from './planDrive.js';

type Spec = Parameters<typeof buildDriveShape>[1];
type Point = readonly [number, number];
type Sizes = readonly [DriveWheelSize, DriveWheelSize];
type ToothedSpec = Extract<Spec, { readonly kind: 'timingBelt' }>;
type ChainSpec = Extract<Spec, { readonly kind: 'rollerChain' }>;
type RibbedSpec = Extract<Spec, { readonly kind: 'vRibbedBelt' }>;

const PULLEYS: Sizes = [{ type: 'toothedPulley', toothCount: 20, pitch: 5 }, { type: 'toothedPulley', toothCount: 40, pitch: 5 }];
const PULLEY_RADII = [50 / Math.PI, 100 / Math.PI] as const;
const TOOTHED: ToothedSpec = {
  kind: 'timingBelt', width: 10, backOffset: 1.5, landOffset: 0,
  tooth: { type: 'trapezoid', baseWidth: 2, height: 1, includedAngleDegrees: 40 },
};
const SHEAVES: Sizes = [{ type: 'referenceDiameter', diameter: 100 }, { type: 'referenceDiameter', diameter: 200 }];
const V_TOP = 11;
const V_HEIGHT = 7;
const V_ANGLE = 30;
const V_LINE = 2.5;
const V_BELT: Spec = { kind: 'vBelt', topWidth: V_TOP, height: V_HEIGHT, includedAngleDegrees: V_ANGLE, lineDepth: V_LINE };
const RIBBED: RibbedSpec = { kind: 'vRibbedBelt', ribCount: 4, ribPitch: 4, ribHeight: 2, backThickness: 2, includedAngleDegrees: 36, lineDepth: 1 };
/** 小さい方の基準径 12(半径 6)。V ベルトの断面の広がり(重心から最も遠い角まで 6.394)が曲がりに収まらない。 */
const SMALL_SHEAVES: Sizes = [{ type: 'referenceDiameter', diameter: 12 }, { type: 'referenceDiameter', diameter: 200 }];
const SPROCKETS: Sizes = [{ type: 'sprocket', toothCount: 15, pitch: 10 }, { type: 'sprocket', toothCount: 30, pitch: 10 }];
const CHAIN: ChainSpec = {
  kind: 'rollerChain', rollerDiameter: 6, innerWidth: 6, pinDiameter: 3.5, bushingBore: 3.6, plateHeight: 9,
  innerPlateThickness: 1.2, outerPlateThickness: 1.2, pinLength: 12,
};

function plannedAt(kind: DriveKind, sizes: Sizes, centerDistance: number, selection?: number): DrivePlan {
  const result = planDrive({
    kind, crossed: false, ...(selection === undefined ? {} : { selection }),
    wheels: [{ center: [0, 0, 0], axis: [0, 0, 1], size: sizes[0] }, { center: [centerDistance, 0, 0], axis: [0, 0, 1], size: sizes[1] }],
  });
  if (!result.ok) throw new Error(`plan rejected: ${result.failure.code}`);
  return result.plan;
}

/** 選んだ長さに合う中心距離へ輪 1 を動かした計画。 */
function matchedPlan(kind: DriveKind, sizes: Sizes, selection: number, roughCenter: number): DrivePlan {
  const rough = plannedAt(kind, sizes, roughCenter, selection);
  if (rough.selected === null) throw new Error('missing selection');
  return plannedAt(kind, sizes, rough.selected.centerDistance, selection);
}

function beltOf(plan: DrivePlan, spec: Spec): { readonly part: PartDocument; readonly origin: readonly number[] } {
  const result = buildDriveShape(plan, spec);
  if (!result.ok || result.shape.kind !== 'belt') throw new Error('expected a belt');
  return { part: result.shape.part, origin: result.shape.frame.origin };
}

function sketchOf(part: PartDocument, id = part.activeSketchId): SketchDocument {
  const sketch = part.sketches.find((candidate) => candidate.id === id);
  if (sketch === undefined) throw new Error(`missing sketch ${id}`);
  return sketch;
}

function xyz(coordinate: CoordinateInput): readonly [number, number, number] {
  if (coordinate.mode !== 'absolute') throw new Error('expected an absolute coordinate');
  return [coordinate.x.value, coordinate.y.value, coordinate.z.value];
}

function xy(coordinate: CoordinateInput): Point {
  const [x, y] = xyz(coordinate);
  return [x, y];
}

/** 面ごとの境界の線(面の順)。 */
function faceLoops(sketch: SketchDocument): SketchFeature[][] {
  const byId = new Map(sketch.features.map((feature) => [feature.id, feature]));
  return sketch.features.flatMap((feature) => (feature.kind === 'face' ? [feature.boundary.map((reference) => {
    const found = byId.get(reference.featureId);
    if (found === undefined) throw new Error(`missing boundary ${reference.featureId}`);
    return found;
  })] : []));
}

const isArc = (feature: SketchFeature): feature is SketchArcFeature => feature.kind === 'arc';
const isLine = (feature: SketchFeature): feature is SketchLineFeature => feature.kind === 'line';

function lineLength(line: SketchLineFeature): number {
  const [from, to] = [xy(line.from), xy(line.to)];
  return Math.hypot(to[0] - from[0], to[1] - from[1]);
}

/** 点から、線を伸ばした直線までの距離。 */
function distanceToLine(point: Point, line: SketchLineFeature): number {
  const [from, to] = [xy(line.from), xy(line.to)];
  return Math.abs((to[0] - from[0]) * (point[1] - from[1]) - (to[1] - from[1]) * (point[0] - from[0])) / lineLength(line);
}

function midpoint(line: SketchLineFeature): Point {
  const [from, to] = [xy(line.from), xy(line.to)];
  return [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
}

function near(value: number, expected: number, tolerance = 1e-7): boolean {
  return Math.abs(value - expected) < tolerance;
}

function wheelOf(arc: SketchArcFeature, plan: DrivePlan): 0 | 1 {
  const [x, y] = xy(arc.center);
  if (near(x, 0) && near(y, 0)) return 0;
  if (near(x, plan.centerDistance) && near(y, 0)) return 1;
  throw new Error('arc centre is not on a wheel');
}

describe('歯付きベルト', () => {
  const plan = matchedPlan('timingBelt', PULLEYS, 70, 100);
  const centers: readonly Point[] = [[0, 0], [plan.centerDistance, 0]];

  it('歯底の弧はピッチ円と同じ中心・同じ半径(帯の内側がピッチ円に接する)、背の弧は半径 + 背の距離、歯底の線は 2 つのピッチ円に接する', () => {
    const [outer, hole] = faceLoops(sketchOf(beltOf(plan, TOOTHED).part));
    const outerArcs = outer.filter(isArc);
    expect(outerArcs).toHaveLength(2);
    for (const arc of outerArcs) expect(arc.radius.value).toBeCloseTo(PULLEY_RADII[wheelOf(arc, plan)] + 1.5, 7);
    const landArcs = hole.filter(isArc);
    expect(new Set(landArcs.map((arc) => wheelOf(arc, plan)))).toEqual(new Set([0, 1]));
    for (const arc of landArcs) expect(arc.radius.value).toBeCloseTo(PULLEY_RADII[wheelOf(arc, plan)], 7);
    const landLines = hole.filter(isLine).filter((line) =>
      near(distanceToLine(centers[0], line), PULLEY_RADII[0]) && near(distanceToLine(centers[1], line), PULLEY_RADII[1]));
    expect(landLines.some((line) => midpoint(line)[1] > 0)).toBe(true);
    expect(landLines.some((line) => midpoint(line)[1] < 0)).toBe(true);
  });

  it('歯は選んだ歯数だけあり、直線の上ではピッチの間隔、輪の上では付け根の両端が歯底の円に乗る深さにある', () => {
    const hole = faceLoops(sketchOf(beltOf(plan, TOOTHED).part))[1];
    const tipWidth = 2 - 2 * Math.tan(20 * Math.PI / 180);
    const tips = hole.filter(isLine).filter((line) => near(lineLength(line), tipWidth));
    expect(tips).toHaveLength(70);
    const lowerSpan = tips.filter((tip) => midpoint(tip)[1] < 0
      && near(distanceToLine(centers[0], tip), PULLEY_RADII[0] - 1) && near(distanceToLine(centers[1], tip), PULLEY_RADII[1] - 1))
      .map((tip) => midpoint(tip)).sort((a, b) => a[0] - b[0]);
    expect(lowerSpan.length).toBeGreaterThan(1);
    lowerSpan.slice(1).forEach((point, index) => {
      expect(Math.hypot(point[0] - lowerSpan[index][0], point[1] - lowerSpan[index][1])).toBeCloseTo(5, 7);
    });
    const onLargeWheel = tips.filter((tip) => {
      const point = midpoint(tip);
      return near(Math.hypot(point[0] - centers[1][0], point[1]), Math.sqrt(PULLEY_RADII[1] ** 2 - 1) - 1);
    });
    expect(onLargeWheel.length).toBeGreaterThan(0);
  });

  it('歯底をピッチ線から内へずらすと歯底の弧の半径が同じだけ小さくなり、部品の原点は幅の半分だけ軸の逆へずれる', () => {
    const belt = beltOf(plan, { ...TOOTHED, landOffset: 0.5 });
    const landArcs = faceLoops(sketchOf(belt.part))[1].filter(isArc);
    for (const arc of landArcs) expect(arc.radius.value).toBeCloseTo(PULLEY_RADII[wheelOf(arc, plan)] - 0.5, 7);
    expect(belt.origin[0]).toBeCloseTo(0, 12);
    expect(belt.origin[1]).toBeCloseTo(0, 12);
    expect(belt.origin[2]).toBeCloseTo(-5, 12);
  });

  it('歯の形を線の並びで渡しても、台形で渡した時と同じ部品になる', () => {
    const tipHalf = 1 - Math.tan(20 * Math.PI / 180);
    const outline: Spec = { ...TOOTHED, tooth: { type: 'outline', segments: [
      { kind: 'line', from: [-1, 0], to: [-tipHalf, 1] }, { kind: 'line', from: [-tipHalf, 1], to: [tipHalf, 1] },
      { kind: 'line', from: [tipHalf, 1], to: [1, 0] },
    ] } };
    expect(buildDriveShape(plan, outline)).toEqual(buildDriveShape(plan, TOOTHED));
  });
});

describe('V ベルト・V リブドベルト', () => {
  const plan = matchedPlan('vBelt', SHEAVES, 1300, 400);

  it('台形の断面を、長さを数える線を重心までずらした閉じた経路に沿って掃く(始点は大きい輪の真下)', () => {
    const { part, origin } = beltOf(plan, V_BELT);
    expect(origin).toEqual(plan.frame.origin);
    const sweep = part.solids.find((solid) => solid.kind === 'sweep');
    if (sweep?.kind !== 'sweep') throw new Error('missing sweep');
    expect(sweep.frenet).toBe(false);
    const bottomWidth = V_TOP - 2 * V_HEIGHT * Math.tan(V_ANGLE / 2 * Math.PI / 180);
    const centroidDepth = V_HEIGHT * (V_TOP + 2 * bottomWidth) / (3 * (V_TOP + bottomWidth));
    const shift = V_LINE - centroidDepth;
    const section = sketchOf(part, sweep.profile.sketchId).features.filter(isLine);
    const corners = section.map((line) => xyz(line.from));
    expect(corners).toHaveLength(4);
    for (const [x, y, z] of corners) {
      expect(x).toBe(0);
      expect(near(y, -V_LINE) ? near(Math.abs(z), V_TOP / 2) : near(y, V_HEIGHT - V_LINE) && near(Math.abs(z), bottomWidth / 2)).toBe(true);
    }
    const route = sketchOf(part, sweep.path.sketchId).features;
    const arcs = route.filter(isArc);
    for (const arc of arcs) expect(arc.radius.value).toBeCloseTo([50, 100][wheelOf(arc, plan)] + shift, 7);
    const first = route.at(0);
    if (first === undefined || !isArc(first)) throw new Error('the route must start on an arc');
    expect(wheelOf(first, plan)).toBe(1);
    expect(((first.startAngle.value % 360) + 360) % 360).toBeCloseTo(270, 7);
    const length = route.reduce((sum, feature) => sum + (isArc(feature)
      ? feature.radius.value * Math.abs(feature.endAngle.value - feature.startAngle.value) * Math.PI / 180
      : isLine(feature) ? lineLength(feature) : 0), 0);
    expect(length).toBeCloseTo(plan.path.length + 2 * Math.PI * shift, 6);
  });

  it('V リブドベルトの断面は、背とリブの数だけのとがったリブを持つ', () => {
    const ribbedPlan = matchedPlan('vRibbedBelt', SHEAVES, 1300, 400);
    const { part } = beltOf(ribbedPlan, RIBBED);
    const sweep = part.solids.find((solid) => solid.kind === 'sweep');
    if (sweep?.kind !== 'sweep') throw new Error('missing sweep');
    const corners = sketchOf(part, sweep.profile.sketchId).features.filter(isLine).map((line) => xyz(line.from));
    expect(corners).toHaveLength(16);
    expect(corners.filter(([, y]) => near(y, 3))).toHaveLength(4);
  });
});

describe('ローラチェーン', () => {
  it('内リンクと外リンクを交互に置き、継ぎ目のずれは等しい弦とピッチの差だけになる', () => {
    const plan = matchedPlan('rollerChain', SPROCKETS, 70, 236);
    const result = buildDriveShape(plan, CHAIN);
    if (!result.ok || result.shape.kind !== 'chain') throw new Error('expected a chain');
    const { links, innerLink, outerLink } = result.shape;
    expect(links).toHaveLength(70);
    expect(links.every((link, index) => link.link === (index % 2 === 0 ? 'inner' : 'outer'))).toBe(true);
    const mismatch = links.reduce((worst, link, index) => {
      const next = links[(index + 1) % links.length].frame.origin;
      const end = link.frame.origin.map((value, axis) => value + 10 * link.frame.xAxis[axis]);
      return Math.max(worst, Math.hypot(end[0] - next[0], end[1] - next[1], end[2] - next[2]));
    }, 0);
    expect(mismatch).toBeCloseTo(0.000150573125, 9);
    expect(innerLink.solids).toHaveLength(19);
    expect(outerLink.solids).toHaveLength(15);
    expect(innerLink.solids.filter((solid) => solid.kind === 'boolean' && solid.operation === 'subtract')).toHaveLength(2);
  });
});

describe('形を作らない時の理由', () => {
  const plan = matchedPlan('timingBelt', PULLEYS, 70, 100);
  /** 歯底の最も小さい弧の半径を 10 にし、付け根の幅 16 の長方形の歯を置く(弦の中点は中心から √(100 − 64) = 6)。 */
  const nearCenter = (height: number): ToothedSpec => ({
    ...TOOTHED, landOffset: PULLEY_RADII[0] - 10, tooth: { type: 'trapezoid', baseWidth: 16, height, includedAngleDegrees: 0 },
  });
  const smallSheavePlan = matchedPlan('vBelt', SMALL_SHEAVES, 1000, 400);
  const ribbedPlan = matchedPlan('vRibbedBelt', SHEAVES, 1300, 400);

  it.each([
    // 前の比べ(半径 10 > 深さ 7・半幅 8)は通したが、歯先は中心を 1 越える(6 − 7 = −1)。
    ['歯先が弧の上で輪の中心へ届く(弦の分だけ深く入る)', plan, nearCenter(7), 'sectionTooLarge'],
    // 深さ 5.9 なら歯先は中心から 0.1 の所で止まるので深さの比べは通し、次の確かめ(付け根 16 > 歯の間隔 5)で断る。
    ['歯先が中心へ届かなければ深さの比べを通る', plan, nearCenter(5.9), 'toothTooWide'],
    ['V ベルトの断面が小さい輪の曲がりに収まらない', smallSheavePlan, V_BELT, 'sectionTooLarge'],
    // リブの付け根の半幅 2·tan18° = 0.650 が、リブのピッチの半分 0.5 を越える。
    ['V リブドベルトのリブの付け根が隣のリブと重なる', ribbedPlan, { ...RIBBED, ribPitch: 1 }, 'invalidSpec'],
    ['種類が計画と違う', matchedPlan('vBelt', SHEAVES, 1300, 400), TOOTHED, 'specKindMismatch'],
    ['長さを選んでいない', plannedAt('timingBelt', PULLEYS, 100), TOOTHED, 'noSelection'],
    ['今の中心距離が選んだ長さに合わない', plannedAt('timingBelt', PULLEYS, 100, 70), TOOTHED, 'centerNotAtSelection'],
    ['歯の付け根がピッチより広い', plan, { ...TOOTHED, tooth: { type: 'trapezoid', baseWidth: 5.5, height: 1, includedAngleDegrees: 40 } },
      'toothTooWide'],
    ['歯底が輪の中心を越える', plan, { ...TOOTHED, landOffset: 20 }, 'sectionTooLarge'],
    ['幅が負', plan, { ...TOOTHED, width: -1 }, 'invalidSpec'],
    ['歯先の幅が 0 以下', plan, { ...TOOTHED, tooth: { type: 'trapezoid', baseWidth: 2, height: 3, includedAngleDegrees: 40 } }, 'invalidSpec'],
    ['歯の線が歯底の線で終わらない', plan, { ...TOOTHED, tooth: { type: 'outline', segments: [{ kind: 'line', from: [-1, 0], to: [1, 1] }] } },
      'invalidSpec'],
    ['リンク数が奇数', matchedPlan('rollerChain', SPROCKETS, 71, 236), CHAIN, 'oddLinkCount'],
    ['ピンがブシュの穴より太い', matchedPlan('rollerChain', SPROCKETS, 70, 236), { ...CHAIN, pinDiameter: 3.7 }, 'invalidSpec'],
  ] as const)('%s', (_label, given, spec, code) => {
    const result = buildDriveShape(given, spec);
    expect(result.ok ? null : result.failure.code).toBe(code);
  });

  it('付け根が離れていても、弧の上で内へ入った所で隣の歯と重なる歯は断る(式で出した閾値の両側を見る)', () => {
    // 歯底の最も小さい弧の半径を 10 にし、付け根の幅 2 の歯を置く。弦の中点は中心から √99、隣の歯との中心の角は 5/(50/π) = π/10、
    // 付け根の隙間は弧の上で 10·(π/10 − 2·asin(0.1)) = 1.138 なので、付け根の比べは通る(tools/inner_overlap.py)。
    const onSmallLand = (tooth: ToothedSpec['tooth']): ToothedSpec => ({ ...TOOTHED, landOffset: PULLEY_RADII[0] - 10, tooth });
    // 長方形: 内側の角が 2 つの歯の間の半径の線へ届くのは、深さ ≥ √99 − cot(π/20) = 3.636122856。
    const rectangle = (height: number): ToothedSpec => onSmallLand({ type: 'trapezoid', baseWidth: 2, height, includedAngleDegrees: 0 });
    // 先を半径 1 の半円で丸めた歯: 半円の上の点が届くのは、真っ直ぐな側 ≥ √99 − 1/sin(π/20) = 3.557421150(弧の両端だけを
    // 見ると長方形と同じ 3.636 になり、3.6 を通してしまう)。
    const roundTip = (side: number): ToothedSpec => onSmallLand({ type: 'outline', segments: [
      { kind: 'line', from: [-1, 0], to: [-1, side] },
      { kind: 'arc', from: [-1, side], to: [1, side], center: [0, side], radius: 1, startAngle: Math.PI, endAngle: 0 },
      { kind: 'line', from: [1, side], to: [1, 0] },
    ] });
    const results = [rectangle(3), rectangle(4), roundTip(3.5), roundTip(3.6)].map((spec) => buildDriveShape(plan, spec));
    expect(results.map((result) => (result.ok ? null : result.failure.code))).toEqual([null, 'toothTooWide', null, 'toothTooWide']);
    const refused = results[1];
    expect(refused.ok ? null : refused.failure.detail.baseWidth).toBe(2);
    expect(refused.ok ? null : refused.failure.detail.spacing).toBeCloseTo(5, 9);
  });

  it('平ベルト・十字掛けは形を作らない', () => {
    const crossed = planDrive({
      kind: 'flatBelt', crossed: true,
      wheels: [{ center: [0, 0, 0], axis: [0, 0, 1], size: SHEAVES[0] }, { center: [300, 0, 0], axis: [0, 0, 1], size: SHEAVES[1] }],
    });
    if (!crossed.ok) throw new Error('expected a crossed flat-belt plan');
    const result = buildDriveShape(crossed.plan, V_BELT);
    expect(result.ok ? null : result.failure.code).toBe('kindNotSupported');
  });

  it('歯が広すぎる時は付け根の幅と歯の間隔を返し、中心距離が合わない時は 2 つの中心距離を返す', () => {
    const wide = buildDriveShape(plan, { ...TOOTHED, tooth: { type: 'trapezoid', baseWidth: 5.5, height: 1, includedAngleDegrees: 40 } });
    expect(wide.ok ? null : wide.failure.detail.baseWidth).toBe(5.5);
    expect(wide.ok ? null : wide.failure.detail.spacing).toBeCloseTo(5, 9);
    const rough = plannedAt('timingBelt', PULLEYS, 100, 70);
    const moved = buildDriveShape(rough, TOOTHED);
    expect(moved.ok ? null : moved.failure.detail.centerDistance).toBe(100);
    expect(moved.ok ? null : moved.failure.detail.selectedCenterDistance).toBeCloseTo(plan.centerDistance, 9);
  });

  it('はみ出す時は、歯付きは歯底の半径・深さ・半幅を、掃き出しはずらした経路の半径と断面の広がりを返す', () => {
    const toothed = buildDriveShape(plan, nearCenter(7));
    const toothedDetail = toothed.ok ? null : toothed.failure.detail;
    expect(Object.keys(toothedDetail ?? {}).sort()).toEqual(['depth', 'halfWidth', 'radius']);
    expect([toothedDetail?.radius, toothedDetail?.depth, toothedDetail?.halfWidth]).toEqual([expect.closeTo(10, 9), 7, 8]);
    // 半径 6 + 重心の位置(−0.760174655)と、重心から背の角までの距離 6.393648316(tools/l1_check.py)。
    const swept = buildDriveShape(smallSheavePlan, V_BELT);
    expect(swept.ok ? null : swept.failure.detail.radius).toBeCloseTo(5.23982534454061, 9);
    expect(swept.ok ? null : swept.failure.detail.extent).toBeCloseTo(6.393648315641059, 9);
  });
});
