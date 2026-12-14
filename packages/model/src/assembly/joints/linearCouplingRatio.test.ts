import { expressionValueFromNumber as num } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import { createAssemblyDocument } from '../createAssemblyDocument.js';
import type { AssemblyDocument, LinearMechanismCoupling } from '../types.js';
import { evaluateMechanismCouplings } from './mechanismCoupling.js';

function linear(kind: LinearMechanismCoupling['kind'], dimension: number, direction: 1 | -1,
  offset = 0): LinearMechanismCoupling {
  return { id: `${kind}-1`, kind, jointAId: 'ja', jointBId: 'jb', pitchOrRadiusMm: num(dimension),
    offsetMm: num(offset), direction, referenceAngleA: 0, suppressed: false };
}

function withCoupling(coupling: LinearMechanismCoupling): AssemblyDocument {
  return { ...createAssemblyDocument('組立1'), mechanismCouplings: [coupling] };
}

/** 1 回転（360°）で直動の側が進む長さ（mm）。比は 1° 当たりの mm。 */
function travelPerTurn(coupling: LinearMechanismCoupling): number {
  const result = evaluateMechanismCouplings(withCoupling(coupling));
  if (!result.ok) throw new Error(result.reason);
  const [evaluated, ...rest] = result.couplings;
  expect(rest).toEqual([]);
  return evaluated.ratio * 360;
}

describe('回転と直動の比（FR-1174、T-04）', () => {
  // ラックとピニオン: 1 回転でピッチ円の周 2π·r。送りねじ: 1 回転でリード。向きは符号で逆になる。
  type Case = [LinearMechanismCoupling['kind'], number, 1 | -1, number];
  const cases: Case[] = [
    ['rackPinion', 20, 1, 40 * Math.PI],
    ['rackPinion', 12.5, -1, -25 * Math.PI],
    ['leadScrew', 8, 1, 8],
    ['leadScrew', 5, -1, -5],
  ];
  it.each(cases)('%s（寸法 %s mm・向き %s）は 1 回転で %s mm 進む', (kind, dimension, direction, expected) => {
    expect(travelPerTurn(linear(kind, dimension, direction))).toBeCloseTo(expected, 12);
  });

  it('ずれ（オフセット）は評価した数のまま持つ', () => {
    const result = evaluateMechanismCouplings(withCoupling(linear('leadScrew', 8, 1, 1.5)));
    if (!result.ok) throw new Error(result.reason);
    expect(result.couplings).toHaveLength(1);
    expect(result.couplings[0]).toMatchObject({ offsetMm: 1.5 });
  });

  type Refusal = [LinearMechanismCoupling['kind'], number];
  const refusals: Refusal[] = [['rackPinion', 0], ['rackPinion', -20], ['leadScrew', 0], ['leadScrew', -8]];
  it.each(refusals)('%s の寸法 %s mm は、比を作らずに断る', (kind, dimension) => {
    expect(evaluateMechanismCouplings(withCoupling(linear(kind, dimension, 1))))
      .toEqual({ ok: false, couplingId: `${kind}-1`, reason: 'invalidRatio' });
  });
});
