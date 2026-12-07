import { buildStandardPartFromSource, resolvePart } from '@pointercad/model';
import { describe, expect, it, vi } from 'vitest';

import { estimatedPartBox } from './placementEstimate.js';
import { commitStandardPartChoice, DEFAULT_STANDARD_PART_PICKER, standardPartChoices } from './standardPartPicker.js';
import type { PartBox, ResolvedCurve, SolidStepPlan, StandardPartSource, Vec3 } from '@pointercad/model';
import type * as ImportedModelTypes from '@pointercad/model';

/**
 * 初めて置く部品の仮の姿の、見積もりの外形の箱(R-06)。実物の規格部品は手計算の箱と照らし、段の種類ごとの箱は、
 * 解決(resolvePart)の段だけを差し替えて確かめる(部品の組み立ては実物のまま。形の計算 kernel は呼ばない)。
 */
vi.mock('@pointercad/model', async (importOriginal) => {
  const actual = await importOriginal<typeof ImportedModelTypes>();
  return { ...actual, resolvePart: vi.fn(actual.resolvePart) };
});

type Resolved = ReturnType<typeof resolvePart>;
type Step = Resolved['steps'][number];
type PlanOf<K extends SolidStepPlan['kind']> = Extract<SolidStepPlan, { readonly kind: K }>;

/** 六角の頂点までの距離(対辺 13 の正六角形の外接半径 13/√3。頂点は作図面の第 1 軸の上)。 */
const HEX_CORNER = 13 / Math.sqrt(3);
const { choiceKey, dimensionSeries, threadSeries } = DEFAULT_STANDARD_PART_PICKER;

/** 置く時と同じ選び方の部品の元。 */
function sourceOf(category: 'hexBolt' | 'hexNut', key: string, lengthSource: string): StandardPartSource {
  const selected = commitStandardPartChoice(category, key, lengthSource, dimensionSeries, threadSeries);
  if (!selected.ok) throw new Error('部品を選べない');
  return selected.value.source;
}

const boltSource = sourceOf('hexBolt', choiceKey, '30');

function expectBox(box: PartBox | null, min: Vec3, max: Vec3): void {
  if (box === null) throw new Error('箱が無い');
  const actual = [...box.min, ...box.max];
  [...min, ...max].forEach((value, index) => { expect(actual[index]).toBeCloseTo(value, 9); });
}

function step(key: string, plan: SolidStepPlan, visible = true): Step {
  return { featureId: key, name: key, key, plan, visible };
}

/** 実物のボルトの解決の、段(と失敗)だけを差し替えた物を 1 回だけ返させて見積もる。 */
function estimateWith(steps: readonly Step[], errors: Resolved['errors'] = []): PartBox | null {
  const document = buildStandardPartFromSource(boltSource);
  if (document === null) throw new Error('ボルトを組めない');
  vi.mocked(resolvePart).mockReturnValueOnce({ ...resolvePart(document), steps, errors });
  return estimatedPartBox(boltSource);
}

function segment(from: Vec3, to: Vec3): ResolvedCurve {
  return { kind: 'segment', featureId: 'line', from, to };
}

/** 円弧(角 0 の向きは X。角は法線のまわりに正)。 */
function arcCurve(center: Vec3, normal: Vec3, radius: number, startAngle: number, endAngle: number): ResolvedCurve {
  return { kind: 'arc', featureId: 'arc', center, normal, xAxis: [1, 0, 0], radius, startAngle, endAngle };
}

/** スプライン(点の並びは、通る点か制御点)。 */
function splineCurve(mode: 'interpolate' | 'control', points: readonly Vec3[], closed = false): ResolvedCurve {
  return { kind: 'spline', featureId: 'spline', mode, points, closed };
}

/** 原点の中心、半径 2、法線 +Z の円弧の断面を +Z へ 3 押し出す段。 */
function arcExtrude(startAngle: number, endAngle: number): SolidStepPlan {
  return { kind: 'extrude', direction: [0, 0, 1], distance: 3, profile: [arcCurve([0, 0, 0], [0, 0, 1], 2, startAngle, endAngle)] };
}

/** XY の面の 2×1 の四角を +Z へ 5 押し出す段(欄を足して使う)。 */
const SQUARE: PlanOf<'extrude'> = { kind: 'extrude', direction: [0, 0, 1], distance: 5, profile: [
  segment([0, 0, 0], [2, 0, 0]), segment([2, 0, 0], [2, 1, 0]), segment([2, 1, 0], [0, 1, 0]), segment([0, 1, 0], [0, 0, 0])] };
const FULL_TURN = 2 * Math.PI;

describe('初めて置く部品の見積もりの外形の箱(R-06)', () => {
  it('六角ボルト M8×30(附属書 JA): 頭の六角を −Z へ k 5.5、軸 φ8 を 0〜30 → X ±13/√3・Y ±6.5・Z −5.5〜30', () => {
    expectBox(estimatedPartBox(boltSource), [-HEX_CORNER, -6.5, -5.5], [HEX_CORNER, 6.5, 30]);
  });

  it('六角ナット M8(附属書 JA): 六角柱を +Z へ m 6.5、ねじ穴は材料を足さない → X ±13/√3・Y ±6.5・Z 0〜6.5', () => {
    const nutKey = standardPartChoices('hexNut', dimensionSeries).find((choice) => choice.size === 'M8')?.key;
    if (nutKey === undefined) throw new Error('M8 のナットが無い');
    expectBox(estimatedPartBox(sourceOf('hexNut', nutKey, '')), [-HEX_CORNER, -6.5, 0], [HEX_CORNER, 6.5, 6.5]);
  });

  it('組めない部品の元(表に無い呼び。生成は例外でなく null を返す)は null で、解決もしない', () => {
    vi.mocked(resolvePart).mockClear();
    expect(estimatedPartBox({ ...boltSource, size: '表に無い呼び' })).toBeNull();
    expect(resolvePart).not.toHaveBeenCalled();
  });

  it('基本形状: 軸が Z の箱はそのまま、球、円柱・円錐・トーラスは軸のまわりの円柱、軸が Z でない箱は対角の円柱で囲む', () => {
    expectBox(estimateWith([step('box', { kind: 'primitive', origin: [1, 2, 3], axis: [0, 0, 1], originQuery: null, targetKey: null,
      shape: { kind: 'box', sizeX: 4, sizeY: 6, sizeZ: 8 } })]), [-1, -1, -1], [3, 5, 7]);
    expectBox(estimateWith([step('sphere', { kind: 'primitive', origin: [5, 5, 5], axis: [0, 0, 1], originQuery: null, targetKey: null,
      shape: { kind: 'sphere', radius: 1 } })]), [4, 4, 4], [6, 6, 6]);
    expectBox(estimateWith([step('cylinder', { kind: 'primitive', origin: [0, 0, 0], axis: [1, 0, 0], originQuery: null, targetKey: null,
      shape: { kind: 'cylinder', radius: 2, height: 10 } })]), [0, -2, -2], [10, 2, 2]);
    expectBox(estimateWith([step('cone', { kind: 'primitive', origin: [0, 0, 0], axis: [0, 1, 0], originQuery: null, targetKey: null,
      shape: { kind: 'cone', bottomRadius: 3, topRadius: 1, height: 4 } })]), [-3, 0, -3], [3, 4, 3]);
    expectBox(estimateWith([step('torus', { kind: 'primitive', origin: [0, 0, 0], axis: [0, 0, 1], originQuery: null, targetKey: null,
      shape: { kind: 'torus', majorRadius: 5, minorRadius: 1 } })]), [-6, -6, -1], [6, 6, 1]);
    expectBox(estimateWith([step('tilted', { kind: 'primitive', origin: [0, 0, 0], axis: [1, 0, 0], originQuery: null, targetKey: null,
      shape: { kind: 'box', sizeX: 2, sizeY: 2, sizeZ: 10 } })]), [-5, -Math.SQRT2, -Math.SQRT2], [5, Math.SQRT2, Math.SQRT2]);
  });

  it('押し出し: 断面と、向き × 長さで動かした断面の範囲。内へ絞る傾きはこの中に入り、外側の薄板の壁だけ広げる。次の面まで・対象を貫くは null', () => {
    expectBox(estimateWith([step('square', SQUARE)]), [0, 0, 0], [2, 1, 5]);
    expectBox(estimateWith([step('inward', { ...SQUARE, taperAngle: Math.PI / 4 })]), [0, 0, 0], [2, 1, 5]);
    expectBox(estimateWith([step('outer', { ...SQUARE, thin: { thickness: 1, side: 'outer' } })]), [-1, -1, -1], [3, 2, 6]);
    expectBox(estimateWith([step('inner', { ...SQUARE, thin: { thickness: 1, side: 'inner' } })]), [0, 0, 0], [2, 1, 5]);
    expect(estimateWith([step('next', { ...SQUARE, end: { kind: 'toNext' }, targetKey: 'other' })])).toBeNull();
    expect(estimateWith([step('through', { ...SQUARE, end: { kind: 'throughTarget' }, targetKey: 'other' })])).toBeNull();
  });

  it('外へ広がる傾きの押し出しは見積もらない(平らな面を倒すので、直角でない角は長さ × tan より遠くへ動く)。傾きの角が 0 なら外向きの印があっても角柱の箱', () => {
    // 形の計算は、傾きの角が 0 より大きい時だけ面を倒し、外向きはその角を負にして倒す(kernel の makeSolidSweep.ts:456・:502-515)。
    expect(estimateWith([step('outward', { ...SQUARE, taperAngle: Math.PI / 4, taperOutward: true })])).toBeNull();
    expectBox(estimateWith([step('flat', { ...SQUARE, taperAngle: 0, taperOutward: true })]), [0, 0, 0], [2, 1, 5]);
  });

  it('スプラインは極(制御点)の箱で囲む(曲線は極の凸包に入る)。解けないスプラインと、閉じた制御点のスプラインで始まる経路のスイープは null', () => {
    // 極は本物の曲線と同じ(model の splineMath.ts:114-131 の splineCurveData。kernel の makeSplineEdge.ts:134-157 も同じ数の処理で極を作り、
    // :191 で重みの無い B スプラインにする)。
    const closing = segment([8, 0, 0], [0, 0, 0]);
    const extrudeOf = (curve: ResolvedCurve): SolidStepPlan => ({ kind: 'extrude', direction: [0, 0, 1], distance: 2, profile: [curve, closing] });
    // 制御点 (0,0)・(4,6)・(8,0) の 2 次の曲線は山の高さ 3(表示用の折れ線ならそこまで)。極の箱は Y 0〜6。
    expectBox(estimateWith([step('control', extrudeOf(splineCurve('control', [[0, 0, 0], [4, 6, 0], [8, 0, 0]])))]), [0, 0, 0], [8, 6, 2]);
    // 通る点 (0,0)・(4,3)・(8,0) の 2 次の補間は、弦の長さで t = 0・½・1。P(½) = (P0 + 2·P1 + P2)/4 = (4, 3) から極 P1 = (4, 6)。
    expectBox(estimateWith([step('through', extrudeOf(splineCurve('interpolate', [[0, 0, 0], [4, 3, 0], [8, 0, 0]])))]), [0, 0, 0], [8, 6, 2]);
    // 通る点が続けて重なると解けない(splineMath.ts:127-129。本物の曲線も作れない)。
    expect(estimateWith([step('repeated', extrudeOf(splineCurve('interpolate', [[0, 0, 0], [0, 0, 0], [8, 0, 0]])))])).toBeNull();
    // 開いた制御点の曲線は、両端の節点を次数 + 1 重ねるので最初の極から始まる。経路の極の箱 0〜10 を、始点からの断面の遠さ 1 だけ広げる。
    const corners: Vec3[] = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]];
    const ring = arcCurve([0, 0, 0], [0, 1, 0], 1, 0, FULL_TURN);
    expectBox(estimateWith([step('open', { kind: 'sweep', frenet: false, path: [splineCurve('control', corners)], profile: [ring] })]),
      [-1, -1, -1], [11, 11, 1]);
    // 閉じた制御点の曲線は周期の曲線で、最初の点を通るとは限らず、経路の始点が決まらない。
    expect(estimateWith([step('loop', { kind: 'sweep', frenet: false, path: [splineCurve('control', corners, true)], profile: [ring] })]))
      .toBeNull();
  });

  it('円弧の断面は、両端と、弧の中に入る各軸の極みの点で囲む(一回り・4 分の 1・角 0 をまたぐ弧)', () => {
    expectBox(estimateWith([step('circle', arcExtrude(0, FULL_TURN))]), [-2, -2, 0], [2, 2, 3]);
    expectBox(estimateWith([step('quarter', arcExtrude(0, Math.PI / 2))]), [0, 0, 0], [2, 2, 3]);
    expectBox(estimateWith([step('wrap', arcExtrude(3 * Math.PI / 2, Math.PI / 2))]), [0, -2, 0], [2, 2, 3]);
  });

  it('回転は、断面の軸の上の位置の範囲と軸から最も遠い距離の円柱。円弧は中心と半径で囲む', () => {
    expectBox(estimateWith([step('revolve', { kind: 'revolve', axisOrigin: [0, 0, 0], axisDirection: [0, 0, 1], angle: Math.PI,
      profile: [segment([3, 0, 0], [5, 0, 10])] })]), [-5, -5, 0], [5, 5, 10]);
    expectBox(estimateWith([step('ring', { kind: 'revolve', axisOrigin: [0, 0, 0], axisDirection: [0, 0, 1], angle: FULL_TURN,
      profile: [arcCurve([10, 0, 0], [0, 1, 0], 2, 0, FULL_TURN)] })]), [-12, -12, -2], [12, 12, 2]);
  });

  it('ばねは、軸のまわりの (中心径 + 線径)/2 の円柱で、両端は線径の半分だけ外まで(進み 4 × 3 巻き → Z −1〜13)', () => {
    expectBox(estimateWith([step('spring', { kind: 'spring', origin: [0, 0, 0], direction: [0, 0, 1], coilDiameter: 10, wireDiameter: 2,
      pitch: 4, turns: 3, handedness: 'right' })]), [-6, -6, -1], [6, 6, 13]);
  });

  it('スイープは、経路の範囲を断面の経路の始点からの遠さだけ広げる(終わりの倍率 2 なら 2 倍)。案内の線つきは null', () => {
    const sweep: PlanOf<'sweep'> = { kind: 'sweep', frenet: false, path: [segment([0, 0, 0], [0, 0, 20])],
      profile: [arcCurve([0, 0, 0], [0, 0, 1], 3, 0, FULL_TURN)] };
    expectBox(estimateWith([step('sweep', sweep)]), [-3, -3, -3], [3, 3, 23]);
    expectBox(estimateWith([step('scaled', { ...sweep, endScale: 2 })]), [-6, -6, -6], [6, 6, 26]);
    expect(estimateWith([step('guided', { ...sweep, guide: [segment([1, 0, 0], [1, 0, 20])] })])).toBeNull();
  });

  it('和は対象と相手の箱を囲み、差は対象の箱のまま。和に使われて見えない段も材料に数える。並べた工具の和・無い段の和は null', () => {
    const cube = step('cube', { kind: 'primitive', origin: [0, 0, 0], axis: [0, 0, 1], originQuery: null, targetKey: null,
      shape: { kind: 'box', sizeX: 2, sizeY: 2, sizeZ: 2 } }, false);
    const ball = step('ball', { kind: 'primitive', origin: [10, 0, 0], axis: [0, 0, 1], originQuery: null, targetKey: null,
      shape: { kind: 'sphere', radius: 1 } }, false);
    expectBox(estimateWith([cube, ball, step('union', { kind: 'boolean', operation: 'union', targetKey: 'cube', toolKey: 'ball' })]),
      [-1, -1, -1], [11, 1, 1]);
    expectBox(estimateWith([cube, ball, step('cut', { kind: 'boolean', operation: 'subtract', targetKey: 'cube', toolKey: 'ball' })]),
      [-1, -1, -1], [1, 1, 1]);
    expect(estimateWith([cube, ball, step('rib', { kind: 'boolean', operation: 'union', targetKey: 'cube', toolKey: 'ball',
      patternTool: 'rib' })])).toBeNull();
    expect(estimateWith([cube, step('lost', { kind: 'boolean', operation: 'union', targetKey: 'cube', toolKey: '無い段' })])).toBeNull();
  });

  it('見積もれない種類の段が画面に出る時・解決に失敗が在る時は null。見えない段が見積もれなくても、見える段が頼らなければ箱を出す', () => {
    const ball = step('ball', { kind: 'primitive', origin: [0, 0, 0], axis: [0, 0, 1], originQuery: null, targetKey: null,
      shape: { kind: 'sphere', radius: 1 } });
    const plane = step('plane', { kind: 'cut', targetKey: 'ball', origin: [0, 0, 0], normal: [0, 0, 1], keepPositive: true });
    expect(estimateWith([ball, plane])).toBeNull();
    expectBox(estimateWith([{ ...plane, visible: false }, ball]), [-1, -1, -1], [1, 1, 1]);
    expect(estimateWith([ball], [{ featureId: 'ball', code: 'invalidValue', text: { key: 'partError.plainText', parameters: {} } }])).toBeNull();
  });
});
