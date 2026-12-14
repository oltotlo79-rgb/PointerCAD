/**
 * V-03 の完了条件（docs/次の版の作業一覧.md の V-03 の行）の「式の雛形」を見る。関数の作図の窓に伝動の 3 つの雛形を
 * 入れると、窓の欄に入る見える式と角度の単位のままで、手で解いた点を通り、その点が雛形の T の範囲の中にある事。
 * 期待は、各曲線の定義から手で解いた値（基礎円 20・転がる円 10・カムの半径 24 − 4cos T を度で）。
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { createFunctionCurveEvaluator } from '@pointercad/expression/math/geometry';
import { createFunctionMathSource, createMathBackend, type MathExecutionBackend } from '@pointercad/expression/math/worker';

import { FUNCTION_PRESETS, applyFunctionPreset } from './functionPresets.js';
import { FUNCTION_AXES, functionPlotDraft } from './functionPlotDraft.js';

let backend: MathExecutionBackend;
beforeAll(() => { backend = createMathBackend(); });

/** One point per template, solved by hand from the curve's definition. */
const POINTS = [
  // Involute of the base circle 20: |P| = 20·√(1 + T²) at the polar angle T − atan T; at T = 1 radian, 20·√2 at 1 − π/4.
  ['involuteCurve', 1, 20 * Math.SQRT2 * Math.cos(1 - Math.PI / 4), 20 * Math.SQRT2 * Math.sin(1 - Math.PI / 4)],
  // Cycloid of the rolling circle 10: the highest point (10·π, 20) at T = π radians.
  ['cycloidCurve', Math.PI, 10 * Math.PI, 20],
  // Cam radius 24 − 4·cos T in degrees: 28 at T = 180 degrees, on the negative X axis.
  ['camCurve', 180, -28, 0],
] as const;

describe('V-03 伝動の曲線の式の雛形', () => {
  it.each(POINTS)('%s の雛形を入れると、T = %s で手で解いた点を通り、その T は雛形の範囲の中', (id, parameter, x, y) => {
    const preset = FUNCTION_PRESETS.find((value) => value.id === id);
    if (preset === undefined) throw new Error(`雛形 ${id} がありません`);
    const draft = applyFunctionPreset(functionPlotDraft(undefined, 'curve'), preset);
    expect(Number(draft.scalars['T.min'].source)).toBeLessThanOrEqual(parameter);
    expect(Number(draft.scalars['T.max'].source)).toBeGreaterThanOrEqual(parameter);
    const definitions = FUNCTION_AXES.map((axis) => createFunctionMathSource(draft.outputs[axis].source, 'text',
      draft.outputs[axis].angleUnit, { axes: [], parameters: ['T'], coefficients: [] }, backend));
    const outputs = [definitions[0], definitions[1], definitions[2]] as const;
    const point = createFunctionCurveEvaluator(outputs, 'T', [], { backend, shouldStop: () => undefined }).point(parameter);
    if (point === null) throw new Error(`${id} の T = ${parameter} の点が求まりません`);
    expect(point[0]).toBeCloseTo(x, 9);
    expect(point[1]).toBeCloseTo(y, 9);
    expect(point[2]).toBeCloseTo(0, 9);
  });
});
