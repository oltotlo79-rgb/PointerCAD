import { expressionValueFromNumber as num } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import { absoluteCoordinate } from '../createSketchDocument.js';
import { WORK_PLANES } from '../planeMath.js';
import { resolveSketch } from '../resolveSketch.js';
import type { SketchDocument, SketchFeature } from '../types.js';
import { buildResidualReport, buildResiduals } from './residuals.js';
import { resolveConstrainedSketch, type ConstrainedSketch } from './solveSketch.js';
import {
  CONSTRAINT_EQUATION_COUNTS,
  SKETCH_CONSTRAINT_KINDS,
  usesExtendedSketchConstraint,
  type ConstraintTarget,
  type SketchConstraint,
  type SketchConstraintKind,
} from './types.js';
import { collectVariables, type VariableSet } from './variables.js';

function documentOf(features: SketchFeature[], constraints: SketchConstraint[] = []): SketchDocument {
  return { id: 'sketch-1', name: 'スケッチ1', features, constraints };
}

function pointOf(id: string, u: number, v: number): SketchFeature {
  return { id, kind: 'point', name: id, planeId: 'xy', at: absoluteCoordinate(u, v, 0) };
}

function segmentOf(id: string, fromU: number, fromV: number, toU: number, toV: number): SketchFeature {
  return { id, kind: 'line', name: id, planeId: 'xy', from: absoluteCoordinate(fromU, fromV, 0),
    to: absoluteCoordinate(toU, toV, 0), construction: false };
}

/** 既定（0°→360°）は全周の円。角度を渡すと端点を持つ円弧になる。 */
function arcOf(id: string, centerU: number, centerV: number, radius: number, startAngle = 0, endAngle = 360): SketchFeature {
  return { id, kind: 'arc', name: id, planeId: 'xy', center: absoluteCoordinate(centerU, centerV, 0), radius: num(radius),
    startAngle: num(startAngle), endAngle: num(endAngle), construction: false };
}

function variablesOf(document: SketchDocument): VariableSet {
  return collectVariables(document, resolveSketch(document), WORK_PLANES.xy);
}

function columnOf(set: VariableSet, key: string): number {
  const column = set.index.get(key);
  if (column === undefined) throw new Error(`変数がありません: ${key}`);
  return column;
}

const point = (pointId: string): ConstraintTarget => ({ kind: 'point', pointId });
const curve = (featureId: string): ConstraintTarget => ({ kind: 'curve', element: { featureId } });
const vertex = (featureId: string, end: 'start' | 'end'): ConstraintTarget => ({ kind: 'vertex', featureId, vertex: end });

describe('2 点の水平・垂直（FR-1175、T-01）の残差と解き', () => {
  // 残差は一致と同じ「a − b」の 1 成分。p=(3,4)、q=(7,1) なら v の差 4 − 1 = 3、u の差 3 − 7 = −4。
  const set = variablesOf(documentOf([pointOf('p', 3, 4), pointOf('q', 7, 1)]));

  it('水平は v の差 1 本で、偏微分は p.v に +1・q.v に −1', () => {
    const [row, ...rest] = buildResiduals([{ id: 'h', name: '水平', kind: 'horizontalPoints', a: point('p'), b: point('q') }],
      set, set.initial);
    expect(rest).toEqual([]);
    expect(row.value).toBeCloseTo(3, 12);
    expect(row.gradient.get(columnOf(set, 'p.v'))).toBe(1);
    expect(row.gradient.get(columnOf(set, 'q.v'))).toBe(-1);
    expect(row.gradient.get(columnOf(set, 'p.u')) ?? 0).toBe(0);
    expect(row.gradient.get(columnOf(set, 'q.u')) ?? 0).toBe(0);
  });

  it('垂直は u の差 1 本で、偏微分は p.u に +1・q.u に −1', () => {
    const [row, ...rest] = buildResiduals([{ id: 'v', name: '垂直', kind: 'verticalPoints', a: point('p'), b: point('q') }],
      set, set.initial);
    expect(rest).toEqual([]);
    expect(row.value).toBeCloseTo(-4, 12);
    expect(row.gradient.get(columnOf(set, 'p.u'))).toBe(1);
    expect(row.gradient.get(columnOf(set, 'q.u'))).toBe(-1);
    expect(row.gradient.get(columnOf(set, 'p.v')) ?? 0).toBe(0);
    expect(row.gradient.get(columnOf(set, 'q.v')) ?? 0).toBe(0);
  });

  it('固定した p に対して、水平と横の距離 5 の q は (8,4)、垂直と縦の距離 5 の r は (3,9) へ一意に解ける', () => {
    // 書き方は Z の axisDistances.test.ts:38-53（固定した点と、符号つきの軸の距離で一意に決まる点）と同じ形。
    // 横の距離は b.u − a.u、縦の距離は b.v − a.v（符号つき）。どれも 1 次の式なので、解は 1 つしかない。
    // p=(3,4) を固定: q は v=4 かつ u=3+5 → (8,4)。r は u=3 かつ v=4+5 → (3,9)。出発は解の近く (7,3)・(2,8)。
    // 式は 1+1+1+1 本、変数は q と r の 4 つで自由度 0。
    const document = documentOf(
      [pointOf('p', 3, 4), pointOf('q', 7, 3), pointOf('r', 2, 8)],
      [
        { id: 'f', name: '固定', kind: 'fix', target: point('p') },
        { id: 'h', name: '水平', kind: 'horizontalPoints', a: point('p'), b: point('q') },
        { id: 'dq', name: '横の距離', kind: 'horizontalDistance', a: point('p'), b: point('q'), length: num(5) },
        { id: 'v', name: '垂直', kind: 'verticalPoints', a: point('p'), b: point('r') },
        { id: 'dr', name: '縦の距離', kind: 'verticalDistance', a: point('p'), b: point('r'), length: num(5) },
      ],
    );
    const constrained = resolveConstrainedSketch(document);
    expect(constrained.errors).toEqual([]);
    expect(constrained.outcome?.converged).toBe(true);
    if (constrained.diagnosis === null) throw new Error('missing diagnosis');
    expect(constrained.diagnosis.degreesOfFreedom).toBe(0);
    const expected: readonly (readonly [string, number, number])[] = [['p', 3, 4], ['q', 8, 4], ['r', 3, 9]];
    for (const [id, u, v] of expected) {
      const found = constrained.resolved.points.find(entry => entry.id === id);
      if (found === undefined) throw new Error(`点がありません: ${id}`);
      expect(Math.abs(found.position[0] - u)).toBeLessThan(1e-8);
      expect(Math.abs(found.position[1] - v)).toBeLessThan(1e-8);
    }
  });
});

// 種類ごとに 1 つ。Record なので、網羅表に種類が増えると見本の書き漏れが型検査で落ちる。
const SAMPLE: Readonly<Record<SketchConstraintKind, SketchConstraint>> = {
  coincident: { id: 'coincident', name: '一致', kind: 'coincident', a: point('p'), b: point('q') },
  midpoint: { id: 'midpoint', name: '中点', kind: 'midpoint', a: point('p'), b: curve('l1') },
  pointOnCurve: { id: 'pointOnCurve', name: '線上', kind: 'pointOnCurve', a: point('p'), b: curve('c1') },
  horizontal: { id: 'horizontal', name: '水平', kind: 'horizontal', target: curve('l1') },
  vertical: { id: 'vertical', name: '垂直', kind: 'vertical', target: curve('l1') },
  parallel: { id: 'parallel', name: '平行', kind: 'parallel', a: curve('l1'), b: curve('l2') },
  perpendicular: { id: 'perpendicular', name: '直角', kind: 'perpendicular', a: curve('l1'), b: curve('l2') },
  tangent: { id: 'tangent', name: '接線', kind: 'tangent', line: curve('l1'), circle: curve('c1') },
  concentric: { id: 'concentric', name: '同心', kind: 'concentric', a: curve('c1'), b: curve('c2') },
  equal: { id: 'equal', name: '等しい', kind: 'equal', a: curve('l1'), b: curve('l2') },
  symmetric: { id: 'symmetric', name: '対称', kind: 'symmetric', a: point('p'), b: point('q'), axis: { featureId: 'l1' } },
  fix: { id: 'fix', name: '固定', kind: 'fix', target: point('r') },
  horizontalDistance: { id: 'horizontalDistance', name: '横の距離', kind: 'horizontalDistance', a: point('p'), b: point('q'),
    length: num(4) },
  verticalDistance: { id: 'verticalDistance', name: '縦の距離', kind: 'verticalDistance', a: point('p'), b: point('q'),
    length: num(3) },
  distance: { id: 'distance', name: '距離', kind: 'distance', a: point('p'), b: point('q'), length: num(10) },
  angle: { id: 'angle', name: '角度', kind: 'angle', a: curve('l1'), b: curve('l2'), angle: num(30) },
  radius: { id: 'radius', name: '半径', kind: 'radius', target: curve('c1'), size: num(8) },
  diameter: { id: 'diameter', name: '直径', kind: 'diameter', target: curve('c1'), size: num(20) },
  collinear: { id: 'collinear', name: '同一直線上', kind: 'collinear', a: curve('l1'), b: curve('l2') },
  arcTangent: { id: 'arcTangent', name: '弧の接線', kind: 'arcTangent', a: vertex('a1', 'end'), b: vertex('a2', 'start') },
  horizontalPoints: { id: 'horizontalPoints', name: '2 点の水平', kind: 'horizontalPoints', a: point('p'), b: point('q') },
  verticalPoints: { id: 'verticalPoints', name: '2 点の垂直', kind: 'verticalPoints', a: point('p'), b: point('q') },
  arcLength: { id: 'arcLength', name: '弧の長さ', kind: 'arcLength', target: curve('a1'), size: num(2 * Math.PI) },
  curvatureJoin: { id: 'curvatureJoin', name: 'G2', kind: 'curvatureJoin', a: vertex('g', 'start'), b: vertex('s', 'start') },
};

// 見本が指す形（どれも長さ 0・半径 0 ではない）。g と s は、円弧の始点 (0,−20) で制御点のスプラインの始点とつながる。
const TABLE_SKETCH = documentOf([
  pointOf('p', 3, 4), pointOf('q', 7, 1), pointOf('r', -5, -5),
  segmentOf('l1', 0, 0, 6, 8), segmentOf('l2', 1, 2, 9, 4),
  arcOf('c1', 2, 3, 5), arcOf('c2', 11, -4, 7),
  arcOf('a1', 20, 0, 4, 0, 90), arcOf('a2', 28, 0, 4, 90, 180),
  arcOf('g', 0, -19, 1, -90, 0),
  { id: 's', kind: 'spline', name: 'S', mode: 'control', planeId: 'xy', points: [absoluteCoordinate(0, -20, 0),
    absoluteCoordinate(-0.5, -20, 0), absoluteCoordinate(-1, -19.5, 0)], closed: false, construction: false },
]);

describe('拘束の網羅表（types.ts の SKETCH_CONSTRAINT_KINDS）から回す', () => {
  const set = variablesOf(TABLE_SKETCH);

  it('見本の表は網羅表と同じ 24 種で、見本の種類は鍵と同じ', () => {
    expect(Object.keys(SAMPLE).sort()).toEqual([...SKETCH_CONSTRAINT_KINDS].sort());
    for (const kind of SKETCH_CONSTRAINT_KINDS) expect(SAMPLE[kind].kind).toBe(kind);
  });

  it.each([...SKETCH_CONSTRAINT_KINDS])(
    '%s は解きで断られず、式の数の表と同じ本数の残差を出す',
    (kind) => {
      const constraint = SAMPLE[kind];
      const report = buildResidualReport([constraint], set, set.initial);
      expect(report.skipped).toEqual([]);
      const rows = report.rows.filter(row => row.constraintId === constraint.id);
      expect(rows).toHaveLength(CONSTRAINT_EQUATION_COUNTS[kind]);
      for (const row of rows) expect(Number.isFinite(row.value)).toBe(true);
    },
  );

  it('新しい保存の版を名乗るのは FR-1175 の 6 種だけ（網羅表の並びで）', () => {
    expect(SKETCH_CONSTRAINT_KINDS.filter(kind => usesExtendedSketchConstraint(SAMPLE[kind])))
      .toEqual(['collinear', 'arcTangent', 'horizontalPoints', 'verticalPoints', 'arcLength', 'curvatureJoin']);
  });
});

// --- FR-1175 の 4 種を解き手に通す（T-01 v3。T-02 の「曲率を一致させる解き」を兼ねる） ---
// どれも自由度 0 で、解が 1 つしかない配置（残りの自由を、1 次の軸の距離か弧の長さで決める）。期待は手で解いた値。
// 比べは T-01 v2 の解きの単体と同じ（差の絶対値 < 1e-8）。

const centerOf = (featureId: string): ConstraintTarget => ({ kind: 'vertex', featureId, vertex: 'center' });

function controlSplineOf(id: string, poles: readonly (readonly [number, number])[]): SketchFeature {
  return { id, kind: 'spline', name: id, mode: 'control', planeId: 'xy',
    points: poles.map(([u, v]) => absoluteCoordinate(u, v, 0)), closed: false, construction: false };
}

/** 解いて、失敗が無く・収束し・自由度 0 である事を確かめてから返す（T-01 v2 の解きの単体と同じ確かめ）。 */
function solvedOf(document: SketchDocument): ConstrainedSketch {
  const constrained = resolveConstrainedSketch(document);
  expect(constrained.errors).toEqual([]);
  expect(constrained.outcome?.converged).toBe(true);
  if (constrained.diagnosis === null) throw new Error('missing diagnosis');
  expect(constrained.diagnosis.degreesOfFreedom).toBe(0);
  return constrained;
}

/** 動かせる点の解。solution は変数になった点だけを持つ（Z の solveSketch.ts:243-273、鍵は点の id か featureId:端）。 */
function expectSolvedPoint(constrained: ConstrainedSketch, key: string, u: number, v: number): void {
  const found = constrained.solution.get(key);
  if (found === undefined) throw new Error(`解けた点がありません: ${key}`);
  expect(Math.abs(found[0] - u)).toBeLessThan(1e-8);
  expect(Math.abs(found[1] - v)).toBeLessThan(1e-8);
}

/** 円弧の半径の解（鍵は featureId.r。Z の solveSketch.ts:245）。 */
function expectSolvedRadius(constrained: ConstrainedSketch, featureId: string, radius: number): void {
  const found = constrained.radiusSolution.get(`${featureId}.r`);
  if (found === undefined) throw new Error(`解けた半径がありません: ${featureId}`);
  expect(Math.abs(found - radius)).toBeLessThan(1e-8);
}

/** 半径 4 の円の、45° ずつの斜めの点の座標の大きさ（4 ÷ √2 = 2√2）。 */
const HALF_DIAGONAL = 2 * Math.SQRT2;

describe('FR-1175 の 4 種を解き手に通す（T-01 v3）', () => {
  it('同一直線上: 固定した a=(1,3)→(9,3) の延長で、b は (20,3)→(29,3) に一意に解ける', () => {
    // 式は 同一直線上 2 本（無向の向きの差・a の直線からの離れ）と、横の距離 2 本（a の終点→b の始点 11、b の始点→終点 9）。
    // 変数は b の端点 4 つで自由度 0。横の距離は 1 次なので、b の始点の u = 9 + 11 = 20、終点の u = 20 + 9 = 29。
    // a の直線は v = 3 なので、離れ 0 で b の始点の v = 3。向きの差 0 で b は水平（終点の u ≠ 始点の u なので向きは 1 つ）。
    const constrained = solvedOf(documentOf(
      [segmentOf('a', 1, 3, 9, 3), segmentOf('b', 19, 4, 28, 5)],
      [
        { id: 'f', name: '固定', kind: 'fix', target: curve('a') },
        { id: 'c', name: '同一直線上', kind: 'collinear', a: curve('a'), b: curve('b') },
        { id: 'd1', name: '横の距離1', kind: 'horizontalDistance', a: vertex('a', 'end'), b: vertex('b', 'start'), length: num(11) },
        { id: 'd2', name: '横の距離2', kind: 'horizontalDistance', a: vertex('b', 'start'), b: vertex('b', 'end'), length: num(9) },
      ],
    ));
    expectSolvedPoint(constrained, 'b:start', 20, 3);
    expectSolvedPoint(constrained, 'b:end', 29, 3);
  });

  it('弧の接線: 固定した a1 の終点 (20,4) で接する a2 は、中心 (20,7)・半径 3・終点 (23,7) に一意に解ける', () => {
    // a1 は中心 (20,0)・半径 4・0°→90° で、終点 (20,4)、中心→終点の向き (0,1)。
    // 弧の接線は「端点が重なる」2 本と「中心→端点の向きが平行（無向）」1 本。縦の距離（a1 の終点→a2 の中心）3 は 1 次で、中心の v = 7。
    // 始点が (20,4) に重なり、中心→始点の向きが (0,±1) なので中心の u = 20。円周の式で半径 = |(20,4) − (20,7)| = 3。
    // 弧の長さ 3π/2 = 半径 3 × 回った角 なので回った角は π/2。左回りに −90° から 0° まで回って、終点は (23,7)。
    // 変数は a2 の 7 つ（中心 2・半径 1・端点 4）、式は円周 2・接線 3・縦の距離 1・弧の長さ 1 の 7 本で自由度 0。
    const constrained = solvedOf(documentOf(
      [arcOf('a1', 20, 0, 4, 0, 90), arcOf('a2', 20.5, 7.5, 3, -90, 0)],
      [
        { id: 'f', name: '固定', kind: 'fix', target: curve('a1') },
        { id: 't', name: '弧の接線', kind: 'arcTangent', a: vertex('a1', 'end'), b: vertex('a2', 'start') },
        { id: 'd', name: '縦の距離', kind: 'verticalDistance', a: vertex('a1', 'end'), b: centerOf('a2'), length: num(3) },
        { id: 'l', name: '弧の長さ', kind: 'arcLength', target: curve('a2'), size: num(1.5 * Math.PI) },
      ],
    ));
    expectSolvedPoint(constrained, 'a2:center', 20, 7);
    expectSolvedRadius(constrained, 'a2', 3);
    expectSolvedPoint(constrained, 'a2:start', 20, 4);
    expectSolvedPoint(constrained, 'a2:end', 23, 7);
  });

  // 中心 (0,0) と始点 (4,0) を固定すると、円周の式で半径は 4。左回りに回った角 = 長さ ÷ 4。
  // 2π → π/2 で (0,4)、3π → 3π/4 で (−2√2, 2√2)、5π → 5π/4 で (−2√2, −2√2)（π を越え、角の差を 0〜2π へ直す枝を通る）。
  // 変数は半径と終点の 3 つ、式は円周 2・弧の長さ 1 の 3 本で自由度 0。出発の終点は、解から 10°〜15° 手前に置く。
  it.each([
    { label: '2π', length: 2 * Math.PI, initialEnd: 80, u: 0, v: 4 },
    { label: '3π', length: 3 * Math.PI, initialEnd: 120, u: -HALF_DIAGONAL, v: HALF_DIAGONAL },
    { label: '5π', length: 5 * Math.PI, initialEnd: 210, u: -HALF_DIAGONAL, v: -HALF_DIAGONAL },
  ])('弧の長さ $label: 中心と始点を固定した半径 4 の弧の終点は、手で出した位置へ一意に解ける', ({ length, initialEnd, u, v }) => {
    const constrained = solvedOf(documentOf(
      [arcOf('a', 0, 0, 4, 0, initialEnd)],
      [
        { id: 'fc', name: '固定1', kind: 'fix', target: centerOf('a') },
        { id: 'fs', name: '固定2', kind: 'fix', target: vertex('a', 'start') },
        { id: 'l', name: '弧の長さ', kind: 'arcLength', target: curve('a'), size: num(length) },
      ],
    ));
    expectSolvedRadius(constrained, 'a', 4);
    expectSolvedPoint(constrained, 'a:end', u, v);
  });

  it.each([
    { label: '左回り 90°', endAngle: 90, sweep: Math.PI / 2 },
    { label: '左回り 225°（π を越える）', endAngle: 225, sweep: 1.25 * Math.PI },
    { label: '右回り 90°', endAngle: -90, sweep: Math.PI / 2 },
  ])('弧の長さの残差は 半径 × 回った角 − 長さ で、0 でない値になる（$label、半径 4・長さ π）', ({ endAngle, sweep }) => {
    // 半径 4 の弧の長さは 4 × 回った角。長さ π を求めると、残差は 4 × 回った角 − π（順に π・4π・π）。
    // 半径についての偏微分は、回った角そのもの（d(r × 角)/dr）。
    const set = variablesOf(documentOf([arcOf('a', 0, 0, 4, 0, endAngle)]));
    const rows = buildResiduals([{ id: 'l', name: '弧の長さ', kind: 'arcLength', target: curve('a'), size: num(Math.PI) }],
      set, set.initial).filter(row => row.constraintId === 'l');
    expect(rows).toHaveLength(1);
    expect(rows[0].value).toBeCloseTo(4 * sweep - Math.PI, 12);
    expect(rows[0].gradient.get(columnOf(set, 'a.r'))).toBeCloseTo(sweep, 12);
  });

  it('G2（制御点）: 固定した 2 次のスプライン (0,0)・(−0.5,0)・(−1,0.5) の始点へ、弧は中心 (0,1)・半径 1・終点 (1,1) に一意に解ける', () => {
    // 制御点 3 つの開いたスプラインは 2 次のベジェ。始点の 1 階微分 2(P1 − P0) = (−1,0)、2 階微分 2(P2 − 2P1 + P0) = (0,1)。
    // 符号つきの曲率 (x'y'' − y'x'') ÷ |B'|³ = (−1 × 1 − 0 × 0) ÷ 1 = −1。
    // G2 の 4 本: 弧の始点 = P0 で始点は (0,0)。左回りの弧の始点で続く向き（中心→始点の向きを右回りに 90° 回した向き）が
    // 接線の向き (−1,0) に合うので、中心→始点の向きは (0,−1)、中心は (0, 半径)。曲率の式 −1 + 1 ÷ 半径 = 0 で半径 1、中心 (0,1)。
    // 弧の長さ π/2 = 1 × 回った角 なので、−90° から左回りに 90° 回って、終点は 0° の (1,1)。
    // 変数は弧の 7 つ、式は円周 2・G2 4・弧の長さ 1 の 7 本で自由度 0（スプラインは固定）。
    const constrained = solvedOf(documentOf(
      [arcOf('g', 0.2, 1.3, 1.2, -80, 10), controlSplineOf('s', [[0, 0], [-0.5, 0], [-1, 0.5]])],
      [
        { id: 'f', name: '固定', kind: 'fix', target: curve('s') },
        { id: 'j', name: 'G2', kind: 'curvatureJoin', a: vertex('g', 'start'), b: vertex('s', 'start') },
        { id: 'l', name: '弧の長さ', kind: 'arcLength', target: curve('g'), size: num(Math.PI / 2) },
      ],
    ));
    expectSolvedPoint(constrained, 'g:center', 0, 1);
    expectSolvedRadius(constrained, 'g', 1);
    expectSolvedPoint(constrained, 'g:start', 0, 0);
    expectSolvedPoint(constrained, 'g:end', 1, 1);
  });
});

// --- 偏微分の網（FR-1175 の 6 種）。作者の網（residuals.test.ts の GRADIENT_CASES、古い 14 種）と同じ幅・同じ許し ---

/** 中心差分の幅（作者の網と同じ 1e-6）。 */
const FINITE_DIFFERENCE_STEP = 1e-6;

/** 全部の行・全部の列で、解析の偏微分と中心差分が 相対 1e-6 以下で合う（作者の網の確かめと同じ式）。 */
function expectGradientMatchesFiniteDifference(constraints: readonly SketchConstraint[], set: VariableSet,
  x: readonly number[]): void {
  const rows = buildResiduals(constraints, set, x);
  expect(rows.length).toBeGreaterThan(0);
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    for (let column = 0; column < x.length; column += 1) {
      const forward = [...x];
      forward[column] += FINITE_DIFFERENCE_STEP;
      const backward = [...x];
      backward[column] -= FINITE_DIFFERENCE_STEP;
      const numeric = (buildResiduals(constraints, set, forward)[rowIndex].value
        - buildResiduals(constraints, set, backward)[rowIndex].value) / (2 * FINITE_DIFFERENCE_STEP);
      const analytic = rows[rowIndex].gradient.get(column) ?? 0;
      expect(Number.isNaN(analytic)).toBe(false);
      expect(Math.abs(numeric - analytic)).toBeLessThanOrEqual(1e-6 * Math.max(1, Math.abs(analytic)));
    }
  }
}

// 解けていない形（反復の途中を模す）。見本の 6 種がどれも 0 でない残差を持ち、長さ 0・半径 0 や、角の枝の切れ目
// （無向の ±90°・有向の ±180°・回った角の 0°／360°）から十分に離れている。値は手で選んだ物で、比べるのは偏微分どうし。
// 無向の差: l1 と l2 は約 −49°、a1 の終点と a2 の始点の向きは約 −20°。G2 の向きの差は約 −26°。a1 の回った角は 90°。
const OFF_SKETCH = documentOf([
  pointOf('p', 3.4, 4.7), pointOf('q', 6.1, 1.3),
  segmentOf('l1', 0.3, -0.2, 6.4, 7.9), segmentOf('l2', 1.5, 2.6, 9.3, 3.1),
  arcOf('a1', 20.4, -0.3, 4.2, 10, 100), arcOf('a2', 27.6, 0.5, 3.7, 80, 170),
  arcOf('g', 0.3, -18.8, 1.2, -80, 10),
  controlSplineOf('s', [[0.1, -20.1], [-0.6, -19.9], [-1.2, -19.3]]),
]);

/** FR-1175 の 6 種（要件と一覧の T-01 の行の文から。網羅表の検査が、製品の版の判定と同じ 6 種である事を別に確かめる）。 */
const FR_1175_KINDS = ['collinear', 'arcTangent', 'horizontalPoints', 'verticalPoints', 'arcLength', 'curvatureJoin'] as const;

describe('偏微分の網（FR-1175 の 6 種、h = 1e-6・相対 1e-6 以下）', () => {
  it.each(FR_1175_KINDS)('%s: 見本の形（満たした所を含む）と、解けていない形の 2 か所で中心差分と一致する', (kind) => {
    for (const sketch of [TABLE_SKETCH, OFF_SKETCH]) {
      const set = variablesOf(sketch);
      expect(buildResidualReport([SAMPLE[kind]], set, set.initial).skipped).toEqual([]);
      expectGradientMatchesFiniteDifference([SAMPLE[kind]], set, set.initial);
    }
  });
});
