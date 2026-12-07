/**
 * ベルト・チェーンの形(Q-03)を実際の形(OCCT)で確かめる。寸法はどれも仮の値で、規格の表から取った値ではない
 * (V ベルトの断面は、知られた断面の呼びと重ならない値にした)。
 * - 歯付きベルト: 体積 = (外の輪の面積 − 内の輪〔歯を含む〕の面積) × 幅。面積は作図の線と弧から閉じた式で出す
 *   (弧は始まりの角から終わりの角へ、符号つきで回る。カーネルの決まり makeSketchEdges.ts と同じ読み)。
 * - V ベルト: 体積 = 断面積 × 重心の通る線の長さ(パップスの定理。重心の線 = 長さを数える線 + 2π × ずらした量)。
 *   体積は断面の向きで変わらないので、向きは形の頂点で見る: 掃き出しの始点(大きい輪の真下)の背の角 2 つが最も低い頂点で、
 *   y = −(大きい輪の半径 + 背から長さの線まで)、|z| = 上幅 ÷ 2(背を内へ向けると |z| は底の幅 ÷ 2、横へ倒すと高さの側になる)。
 * - ローラチェーン: 内リンク・外リンクの体積を、プレート(長方形 + 両端の半円)・ローラ・穴・ピンの式で出す。
 * 時間の上限は置かず、作る時間を記録として出す。
 */
import { createKernelApi } from '@pointercad/kernel';
import { loadOcctForNode } from '@pointercad/kernel/testing/occt-node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDirectKernelBridge, type SolidBody } from '../../kernelBridge.js';
import { recomputePart } from '../../part/recomputePart.js';
import type { PartDocument } from '../../part/types.js';
import type { CoordinateInput, SketchFeature } from '../../sketch/types.js';
import { buildDriveShape } from './driveShape.js';
import type { DriveKind, DrivePlan, DriveWheelSize } from './driveTypes.js';
import { planDrive } from './planDrive.js';

const bridge = createDirectKernelBridge(createKernelApi(loadOcctForNode));
beforeAll(async () => { await loadOcctForNode(); }, 180_000);
afterAll(() => { bridge.dispose(); });

type Spec = Parameters<typeof buildDriveShape>[1];
type Point = readonly [number, number];
type Sizes = readonly [DriveWheelSize, DriveWheelSize];

const PULLEYS: Sizes = [{ type: 'toothedPulley', toothCount: 20, pitch: 5 }, { type: 'toothedPulley', toothCount: 40, pitch: 5 }];
const SHEAVES: Sizes = [{ type: 'referenceDiameter', diameter: 100 }, { type: 'referenceDiameter', diameter: 200 }];
const SPROCKETS: Sizes = [{ type: 'sprocket', toothCount: 15, pitch: 10 }, { type: 'sprocket', toothCount: 30, pitch: 10 }];
const TOOTH_WIDTH = 10;
const TOOTHED: Spec = {
  kind: 'timingBelt', width: TOOTH_WIDTH, backOffset: 1.5, landOffset: 0,
  tooth: { type: 'trapezoid', baseWidth: 2, height: 1, includedAngleDegrees: 40 },
};
const V_TOP = 11;
const V_HEIGHT = 7;
const V_ANGLE = 30;
const V_LINE = 2.5;
const V_BELT: Spec = { kind: 'vBelt', topWidth: V_TOP, height: V_HEIGHT, includedAngleDegrees: V_ANGLE, lineDepth: V_LINE };
/** 大きい方の V プーリーの基準の半径(SHEAVES の 200 の半分)。 */
const LARGE_SHEAVE_RADIUS = 100;
const CHAIN = {
  kind: 'rollerChain', rollerDiameter: 6, innerWidth: 6, pinDiameter: 3.5, bushingBore: 3.6, plateHeight: 9,
  innerPlateThickness: 1.2, outerPlateThickness: 1.2, pinLength: 12,
} as const;

function plannedAt(kind: DriveKind, sizes: Sizes, centerDistance: number, selection: number): DrivePlan {
  const result = planDrive({
    kind, crossed: false, selection,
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

async function bodyOf(part: PartDocument): Promise<{ readonly body: SolidBody; readonly milliseconds: number }> {
  const started = performance.now();
  try {
    const result = await recomputePart(part, bridge);
    expect(result.errors).toEqual([]);
    const body = result.bodies.at(-1);
    if (body === undefined) throw new Error('Missing native body');
    expect(body.isValid).toBe(true);
    return { body, milliseconds: performance.now() - started };
  } finally {
    await bridge.releasePart(part.id);
  }
}

function xy(coordinate: CoordinateInput): Point {
  if (coordinate.mode !== 'absolute') throw new Error('expected an absolute coordinate');
  return [coordinate.x.value, coordinate.y.value];
}

/** 線か弧 1 本の始まり・終わりと、½∫(x dy − y dx)(書いた向きのまま)。 */
function pieceOf(feature: SketchFeature): { readonly start: Point; readonly end: Point; readonly area: number } {
  if (feature.kind === 'line') {
    const [start, end] = [xy(feature.from), xy(feature.to)];
    return { start, end, area: (start[0] * end[1] - end[0] * start[1]) / 2 };
  }
  if (feature.kind !== 'arc') throw new Error(`unexpected boundary ${feature.kind}`);
  const [cx, cy] = xy(feature.center);
  const radius = feature.radius.value;
  const [from, to] = [feature.startAngle.value * Math.PI / 180, feature.endAngle.value * Math.PI / 180];
  return {
    start: [cx + radius * Math.cos(from), cy + radius * Math.sin(from)],
    end: [cx + radius * Math.cos(to), cy + radius * Math.sin(to)],
    area: (radius * radius * (to - from) + radius * cx * (Math.sin(to) - Math.sin(from)) - radius * cy * (Math.cos(to) - Math.cos(from))) / 2,
  };
}

/** 作図の面ごとの、囲む面積(境界の線が書いた順につながっている事も確かめる)。 */
function faceAreas(part: PartDocument): number[] {
  const sketch = part.sketches.find((candidate) => candidate.id === part.activeSketchId);
  if (sketch === undefined) throw new Error('missing sketch');
  const byId = new Map(sketch.features.map((feature) => [feature.id, feature]));
  return sketch.features.flatMap((feature) => {
    if (feature.kind !== 'face') return [];
    const pieces = feature.boundary.map((reference) => {
      const found = byId.get(reference.featureId);
      if (found === undefined) throw new Error(`missing boundary ${reference.featureId}`);
      return pieceOf(found);
    });
    pieces.forEach((piece, index) => {
      const next = pieces[(index + 1) % pieces.length];
      expect(Math.hypot(next.start[0] - piece.end[0], next.start[1] - piece.end[1])).toBeLessThan(1e-6);
    });
    return [Math.abs(pieces.reduce((sum, piece) => sum + piece.area, 0))];
  });
}

describe('ベルト・チェーンの形(OCCT)', () => {
  it('歯付きベルト: 体積は (外の輪の面積 − 内の輪の面積) × 幅', async () => {
    const plan = matchedPlan('timingBelt', PULLEYS, 70, 100);
    const started = performance.now();
    const result = buildDriveShape(plan, TOOTHED);
    const buildMilliseconds = performance.now() - started;
    if (!result.ok || result.shape.kind !== 'belt') throw new Error('expected a belt');
    const [outer, hole] = faceAreas(result.shape.part);
    const { body, milliseconds } = await bodyOf(result.shape.part);
    expect(body.volume / ((outer - hole) * TOOTH_WIDTH)).toBeCloseTo(1, 6);
    console.log(JSON.stringify({ shape: 'timingBelt', teeth: 70, buildMilliseconds, recomputeMilliseconds: milliseconds }));
  }, 120_000);

  it('V ベルト: 体積は 断面積 × (長さを数える線の長さ + 2π × 重心までずらした量)', async () => {
    const plan = matchedPlan('vBelt', SHEAVES, 1300, 400);
    const started = performance.now();
    const result = buildDriveShape(plan, V_BELT);
    const buildMilliseconds = performance.now() - started;
    if (!result.ok || result.shape.kind !== 'belt') throw new Error('expected a belt');
    const bottomWidth = V_TOP - 2 * V_HEIGHT * Math.tan(V_ANGLE / 2 * Math.PI / 180);
    const area = (V_TOP + bottomWidth) / 2 * V_HEIGHT;
    const shift = V_LINE - V_HEIGHT * (V_TOP + 2 * bottomWidth) / (3 * (V_TOP + bottomWidth));
    const { body, milliseconds } = await bodyOf(result.shape.part);
    expect(body.volume / (area * (plan.path.length + 2 * Math.PI * shift))).toBeCloseTo(1, 4);
    const lowest = Math.min(...body.vertices.map((vertex) => vertex.position[1]));
    expect(lowest).toBeCloseTo(-(LARGE_SHEAVE_RADIUS + V_LINE), 6);
    const backCorners = body.vertices.filter((vertex) => vertex.position[1] - lowest < 1e-6);
    expect(new Set(backCorners.map((vertex) => Math.sign(vertex.position[2])))).toEqual(new Set([-1, 1]));
    for (const vertex of backCorners) expect(Math.abs(vertex.position[2])).toBeCloseTo(V_TOP / 2, 6);
    console.log(JSON.stringify({ shape: 'vBelt', buildMilliseconds, recomputeMilliseconds: milliseconds }));
  }, 120_000);

  it('ローラチェーン: 内リンク・外リンクの体積はプレート・ローラ・穴・ピンの式どおり', async () => {
    const plan = matchedPlan('rollerChain', SPROCKETS, 70, 236);
    const started = performance.now();
    const result = buildDriveShape(plan, CHAIN);
    const buildMilliseconds = performance.now() - started;
    if (!result.ok || result.shape.kind !== 'chain' || plan.selected === null) throw new Error('expected a chain');
    const pitch = plan.selected.length / 70;
    const plate = pitch * CHAIN.plateHeight + Math.PI * CHAIN.plateHeight ** 2 / 4;
    const disc = (diameter: number): number => Math.PI * diameter ** 2 / 4;
    const inner = 2 * (plate - 2 * disc(CHAIN.bushingBore)) * CHAIN.innerPlateThickness
      + 2 * (disc(CHAIN.rollerDiameter) - disc(CHAIN.bushingBore)) * CHAIN.innerWidth;
    const outer = 2 * plate * CHAIN.outerPlateThickness + 2 * disc(CHAIN.pinDiameter) * (CHAIN.pinLength - 2 * CHAIN.outerPlateThickness);
    const innerBody = await bodyOf(result.shape.innerLink);
    const outerBody = await bodyOf(result.shape.outerLink);
    expect(innerBody.body.volume / inner).toBeCloseTo(1, 6);
    expect(outerBody.body.volume / outer).toBeCloseTo(1, 6);
    console.log(JSON.stringify({
      shape: 'rollerChain', links: result.shape.links.length, buildMilliseconds,
      innerRecomputeMilliseconds: innerBody.milliseconds, outerRecomputeMilliseconds: outerBody.milliseconds,
    }));
  }, 120_000);
});
