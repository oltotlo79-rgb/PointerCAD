/**
 * V-03 の完了条件（docs/次の版の作業一覧.md の V-03 の行）の「作例のファイル」を見る。
 * 伝動の 3 つの作例の保存した式が、計算の境目で読み直せ（見える式から作り直した木と同じ）、
 * インボリュート・サイクロイド・カムの曲線の性質どおりの点を通り、T の範囲の全体が作例の XYZ の範囲に収まる事。
 * 期待は、各曲線の定義から手で解いた値（基礎円 20・転がる円 10・カムの半径 24 − 4cos T）。計算部は点を出すだけ。
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { createFunctionCurveEvaluator } from '@pointercad/expression/math/geometry';
import { createMathBackend, readFunctionMathSource, type MathExecutionBackend } from '@pointercad/expression/math/worker';

import type { SketchFunctionCurveFeature } from '../sketch/types.js';
import { DRIVE_CURVE_SPECS, driveCurveExamples } from './driveCurveExamples.js';

type DriveCurveId = (typeof DRIVE_CURVE_SPECS)[number]['id'];
type Point = readonly [number, number, number];
type Curve = (parameter: number) => Point;

let backend: MathExecutionBackend;
beforeAll(() => { backend = createMathBackend(); });

function expectPoint([x, y, z]: Point, [expectedX, expectedY]: readonly [number, number]): void {
  expect(x).toBeCloseTo(expectedX, 9);
  expect(y).toBeCloseTo(expectedY, 9);
  expect(z).toBeCloseTo(0, 9);
}

/** Each curve's defining property, solved by hand. The product's evaluator only supplies the points. */
const PROPERTIES: Readonly<Record<DriveCurveId, (curve: Curve) => void>> = {
  // The involute of the base circle r = 20: the unwound string is 20·T long, so |P| = 20·√(1 + T²) at the polar
  // angle T − atan T (at T = 1 radian: 20·√2 at 1 − π/4).
  involuteCurve: (curve) => {
    for (const parameter of [0.5, 1]) {
      const [x, y, z] = curve(parameter);
      expect(Math.hypot(x, y)).toBeCloseTo(20 * Math.sqrt(1 + parameter ** 2), 9);
      expect(Math.atan2(y, x)).toBeCloseTo(parameter - Math.atan(parameter), 9);
      expect(z).toBeCloseTo(0, 9);
    }
  },
  // The cycloid of the rolling circle r = 10: the point stays 10 from the centre (10·T, 10) and is highest at T = π.
  cycloidCurve: (curve) => {
    expectPoint(curve(Math.PI), [10 * Math.PI, 20]);
    expectPoint(curve(Math.PI / 2), [5 * Math.PI - 10, 10]);
    for (const parameter of [1, 3, 5]) {
      const [x, y] = curve(parameter);
      expect(Math.hypot(x - 10 * parameter, y - 10)).toBeCloseTo(10, 9);
    }
  },
  // The cam in degrees: radius 24 − 4·cos T, so 20 at 0°, 22 at 60°, 24 at 90° and 270°, 28 at 180°.
  camCurve: (curve) => {
    expectPoint(curve(0), [20, 0]);
    expectPoint(curve(60), [11, 11 * Math.sqrt(3)]);
    expectPoint(curve(90), [0, 24]);
    expectPoint(curve(180), [-28, 0]);
    expectPoint(curve(270), [0, -24]);
  },
};

function storedCurve(id: DriveCurveId) {
  const example = driveCurveExamples.find((entry) => entry.id === id);
  if (example === undefined) throw new Error(`作例 ${id} がありません`);
  const feature = example.create().sketches[0].features
    .find((item): item is SketchFunctionCurveFeature => item.kind === 'functionCurve');
  const formula = feature?.definition.formula;
  if (feature === undefined || formula?.kind !== 'parametric-curve') throw new Error(`作例 ${id} に媒介変数の曲線がありません`);
  const outputs = [formula.outputs.X, formula.outputs.Y, formula.outputs.Z] as const;
  const evaluator = createFunctionCurveEvaluator(outputs, 'T', [], { backend, shouldStop: () => undefined });
  const curve: Curve = (parameter) => {
    const point = evaluator.point(parameter);
    if (point === null) throw new Error(`${id} の T = ${parameter} の点が求まりません`);
    return point;
  };
  return { bounds: feature.definition.bounds, range: formula.T, outputs, curve };
}

const IDS = DRIVE_CURVE_SPECS.map(({ id }) => id);

describe('V-03 伝動の曲線の作例（インボリュート・サイクロイド・カム）', () => {
  it.each(IDS)('%s の保存した式は、計算の境目で見える式から読み直した木と同じ', (id) => {
    for (const stored of storedCurve(id).outputs) {
      expect(readFunctionMathSource(stored, { axes: [], parameters: ['T'], coefficients: [] }, backend)).toEqual(stored);
    }
  });

  it.each(IDS)('%s は、曲線の定義から手で解いた点と性質のとおりの点を通る', (id) => {
    PROPERTIES[id](storedCurve(id).curve);
  });

  it.each(IDS)('%s は、T の範囲の全体（65 点の見本）が作例の XYZ の範囲の中にあり、切れずに描ける', (id) => {
    const { bounds, range, curve } = storedCurve(id);
    const lower = range.min.value, upper = range.max.value;
    for (let step = 0; step <= 64; step++) {
      const point = curve(lower + ((upper - lower) * step) / 64);
      (['X', 'Y', 'Z'] as const).forEach((axis, index) => {
        expect(point[index]).toBeGreaterThanOrEqual(bounds[axis].min.value);
        expect(point[index]).toBeLessThanOrEqual(bounds[axis].max.value);
      });
    }
  });
});
