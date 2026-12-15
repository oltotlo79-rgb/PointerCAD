import { expressionValueFromNumber as num } from '@pointercad/expression';
import { expect } from 'vitest';

import type { SketchElementRef } from '../types.js';
import { buildResiduals } from './residuals.js';
import type { ConstraintTarget, SketchConstraint, SketchConstraintKind } from './types.js';
import type { VariableSet } from './variables.js';

type LegacyGradientCase = readonly [label: string, constraint: SketchConstraint];

function pointTarget(pointId: string): ConstraintTarget {
  return { kind: 'point', pointId };
}

function curveTarget(featureId: string): ConstraintTarget {
  return { kind: 'curve', element: { featureId } };
}

function elementRef(featureId: string): SketchElementRef {
  return { featureId };
}

const legacyCases = [
  [
    '一致',
    {
      id: 'k1',
      name: '一致1',
      kind: 'coincident',
      a: pointTarget('point-1'),
      b: pointTarget('point-2'),
    },
  ],
  ['水平', { id: 'k2', name: '水平1', kind: 'horizontal', target: curveTarget('line-1') }],
  ['垂直', { id: 'k3', name: '垂直1', kind: 'vertical', target: curveTarget('line-1') }],
  [
    '平行',
    { id: 'k4', name: '平行1', kind: 'parallel', a: curveTarget('line-1'), b: curveTarget('line-2') },
  ],
  [
    '直角',
    {
      id: 'k5',
      name: '直角1',
      kind: 'perpendicular',
      a: curveTarget('line-1'),
      b: curveTarget('line-2'),
    },
  ],
  [
    '接線',
    {
      id: 'k6',
      name: '接線1',
      kind: 'tangent',
      line: curveTarget('line-1'),
      circle: curveTarget('circle-1'),
    },
  ],
  [
    '同心',
    {
      id: 'k7',
      name: '同心1',
      kind: 'concentric',
      a: curveTarget('circle-1'),
      b: curveTarget('circle-2'),
    },
  ],
  [
    '等しい(線分)',
    { id: 'k8', name: '等しい1', kind: 'equal', a: curveTarget('line-1'), b: curveTarget('line-2') },
  ],
  [
    '等しい(円)',
    {
      id: 'k9',
      name: '等しい2',
      kind: 'equal',
      a: curveTarget('circle-1'),
      b: curveTarget('circle-2'),
    },
  ],
  [
    '対称',
    {
      id: 'k10',
      name: '対称1',
      kind: 'symmetric',
      a: pointTarget('point-1'),
      b: pointTarget('point-2'),
      axis: elementRef('line-1'),
    },
  ],
  [
    '距離',
    {
      id: 'k11',
      name: '距離1',
      kind: 'distance',
      a: pointTarget('point-1'),
      b: pointTarget('point-2'),
      length: num(10),
    },
  ],
  [
    '角度',
    {
      id: 'k12',
      name: '角度1',
      kind: 'angle',
      a: curveTarget('line-1'),
      b: curveTarget('line-2'),
      angle: num(30),
    },
  ],
  [
    '半径',
    { id: 'k13', name: '半径1', kind: 'radius', target: curveTarget('circle-1'), size: num(8) },
  ],
  [
    '直径',
    { id: 'k14', name: '直径1', kind: 'diameter', target: curveTarget('circle-1'), size: num(20) },
  ],
  [
    '固定(式は出ないが、円弧の暗黙の式は残る)',
    { id: 'k15', name: '固定1', kind: 'fix', target: pointTarget('point-3') },
  ],
] as const satisfies readonly LegacyGradientCase[];

const extendedKinds = ['collinear', 'arcTangent', 'horizontalPoints', 'verticalPoints', 'arcLength', 'curvatureJoin'] as const satisfies readonly SketchConstraintKind[];

type TestedGradientKind = (typeof legacyCases)[number][1]['kind'] | (typeof extendedKinds)[number];
type ResidualOnlyKind = Exclude<SketchConstraintKind, TestedGradientKind>;

interface ConstraintGradientCoverage {
  readonly legacy: readonly LegacyGradientCase[];
  readonly extended: readonly (typeof extendedKinds)[number][];
  readonly residualOnly: Readonly<Partial<Record<SketchConstraintKind, 'existing-residual-checks'>>>;
}

export const constraintGradientCoverage: ConstraintGradientCoverage = {
  legacy: legacyCases,
  extended: extendedKinds,
  residualOnly: {
    midpoint: 'existing-residual-checks',
    pointOnCurve: 'existing-residual-checks',
    horizontalDistance: 'existing-residual-checks',
    verticalDistance: 'existing-residual-checks',
  } satisfies Readonly<Record<ResidualOnlyKind, 'existing-residual-checks'>>,
};

/**
 * 解析式の偏微分を中心差分(h = 1e-6)と突き合わせる。
 * 中心差分の誤差は打ち切りが h² ≒ 1e-12、丸めが eps/h ≒ 1e-10 なので、
 * 相対 1e-6 の許容量は実装の誤り(符号違い・項の抜け)だけを捕まえる大きさになる。
 */
const FINITE_DIFFERENCE_STEP = 1e-6;

export function expectGradientMatchesFiniteDifference(
  constraints: readonly SketchConstraint[],
  variableSet: VariableSet,
  x: readonly number[],
): void {
  const rows = buildResiduals(constraints, variableSet, x);
  expect(rows.length).toBeGreaterThan(0);
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    for (let column = 0; column < x.length; column += 1) {
      const forward = [...x];
      forward[column] += FINITE_DIFFERENCE_STEP;
      const backward = [...x];
      backward[column] -= FINITE_DIFFERENCE_STEP;
      const numeric =
        (buildResiduals(constraints, variableSet, forward)[rowIndex].value -
          buildResiduals(constraints, variableSet, backward)[rowIndex].value) /
        (2 * FINITE_DIFFERENCE_STEP);
      const analytic = rows[rowIndex].gradient.get(column) ?? 0;
      expect(Number.isNaN(analytic)).toBe(false);
      expect(Math.abs(numeric - analytic)).toBeLessThanOrEqual(
        1e-6 * Math.max(1, Math.abs(analytic)),
      );
    }
  }
}
