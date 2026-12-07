import { describe, expect, it } from 'vitest';

import { beltPath } from './beltPath.js';
import type { DrivePath, DrivePoint } from './driveTypes.js';

/**
 * 期待値は、閉じた式(asin を使う形)と、接線の点をベクトルで作って弧を atan2 で測る形の 2 通りで、
 * 1e-13 以内に合った値(倍精度の全桁)。長さ・座標は 10 桁(差 5e-11 未満)、角は 12 桁(差 5e-13 未満)で比べる。
 */
const LENGTH_DIGITS = 10;
const ANGLE_DIGITS = 12;

function requirePath(path: DrivePath | null): DrivePath {
  if (path === null) throw new Error('expected a belt path');
  return path;
}

function expectPoint(actual: DrivePoint, expected: DrivePoint): void {
  expect(actual[0]).toBeCloseTo(expected[0], LENGTH_DIGITS);
  expect(actual[1]).toBeCloseTo(expected[1], LENGTH_DIGITS);
}

function expectClosedChain(path: DrivePath): void {
  path.segments.forEach((segment, index) => {
    expect(path.segments[(index + 1) % path.segments.length].from).toEqual(segment.to);
  });
  const total = path.segmentLengths.reduce((sum, length) => sum + length, 0);
  expect(path.length).toBeCloseTo(total, LENGTH_DIGITS);
}

describe('開き掛けの経路', () => {
  it('半径 50 と 25、中心距離 200 の長さ・巻き付け角・接点', () => {
    const path = requirePath(beltPath([50, 25], 200, false));
    // 50√63 + 100π − 50·acos(1/8)
    expect(path.length).toBeCloseTo(638.7485372373263, LENGTH_DIGITS);
    expect(path.wrapAngleRadians[0]).toBeCloseTo(3.392248315925924, ANGLE_DIGITS);
    expect(path.wrapAngleRadians[1]).toBeCloseTo(2.890936991253662, ANGLE_DIGITS);
    const [arc0, lower, arc1, upper] = path.segments;
    expect(arc0.type).toBe('arc');
    expect(arc1.type).toBe('arc');
    expect(lower.type).toBe('line');
    expect(upper.type).toBe('line');
    expectPoint(arc0.from, [6.250000000000005, 49.60783708246107]);
    expectPoint(arc0.to, [6.250000000000005, -49.60783708246107]);
    expectPoint(arc1.from, [203.125, -24.803918541230534]);
    expectPoint(arc1.to, [203.125, 24.803918541230534]);
    // 線の長さは 25√63
    expect(path.segmentLengths[1]).toBeCloseTo(198.4313483298443, LENGTH_DIGITS);
    expect(path.segmentLengths[3]).toBeCloseTo(198.4313483298443, LENGTH_DIGITS);
    if (arc0.type !== 'arc' || arc1.type !== 'arc') throw new Error('expected arcs');
    expect(arc0.startAngle).toBeCloseTo(1.445468495626831, ANGLE_DIGITS);
    expect(arc0.sweepAngle).toBeCloseTo(3.392248315925924, ANGLE_DIGITS);
    expect(arc1.startAngle).toBeCloseTo(-1.445468495626831, ANGLE_DIGITS);
    expect(arc1.sweepAngle).toBeCloseTo(2.890936991253662, ANGLE_DIGITS);
    expect(arc1.center).toEqual([200, 0]);
    expectClosedChain(path);
  });

  it('輪 0 が小さい側でも長さは同じで、巻き付け角が入れ替わる', () => {
    const path = requirePath(beltPath([25, 50], 200, false));
    expect(path.length).toBeCloseTo(638.7485372373264, LENGTH_DIGITS);
    expect(path.wrapAngleRadians[0]).toBeCloseTo(2.890936991253662, ANGLE_DIGITS);
    expect(path.wrapAngleRadians[1]).toBeCloseTo(3.392248315925924, ANGLE_DIGITS);
    expectPoint(path.segments[0].from, [-3.1249999999999996, 24.803918541230537]);
    expectPoint(path.segments[0].to, [-3.1249999999999996, -24.803918541230537]);
    expectPoint(path.segments[2].from, [193.75, -49.607837082461074]);
    expectPoint(path.segments[2].to, [193.75, 49.607837082461074]);
    expectClosedChain(path);
  });

  it('同じ径では長さ 2C + 2πr、巻き付け角は両方 π', () => {
    const path = requirePath(beltPath([30, 30], 100, false));
    expect(path.length).toBeCloseTo(388.4955592153876, LENGTH_DIGITS);
    expect(path.wrapAngleRadians[0]).toBeCloseTo(Math.PI, ANGLE_DIGITS);
    expect(path.wrapAngleRadians[1]).toBeCloseTo(Math.PI, ANGLE_DIGITS);
    expectPoint(path.segments[0].from, [0, 30]);
    expectPoint(path.segments[1].from, [0, -30]);
    expectPoint(path.segments[1].to, [100, -30]);
    expectPoint(path.segments[3].from, [100, 30]);
    expectClosedChain(path);
  });

  it('2 つの円が交わる・外で接する時も経路を作る', () => {
    const touching = requirePath(beltPath([50, 25], 75, false));
    expect(touching.length).toBeCloseTo(394.03265072925007, LENGTH_DIGITS);
    expect(touching.wrapAngleRadians[0]).toBeCloseTo(3.8212664724980367, ANGLE_DIGITS);
    expect(touching.wrapAngleRadians[1]).toBeCloseTo(2.4619188346815495, ANGLE_DIGITS);
    const crossing = requirePath(beltPath([50, 25], 60, false));
    expect(crossing.length).toBeCloseTo(366.19534173081803, LENGTH_DIGITS);
    expect(crossing.wrapAngleRadians[0]).toBeCloseTo(4.001143516198848, ANGLE_DIGITS);
    expect(crossing.wrapAngleRadians[1]).toBeCloseTo(2.282041790980738, ANGLE_DIGITS);
  });

  it('内側で接する直前は大きい方の円の周に近づく', () => {
    const path = requirePath(beltPath([50, 25], 25.000001, false));
    expect(path.length).toBeCloseTo(314.15926535935637, LENGTH_DIGITS);
    expect(path.wrapAngleRadians[0]).toBeCloseTo(6.2826196217638905, ANGLE_DIGITS);
    expect(path.wrapAngleRadians[1]).toBeCloseTo(0.0005656854156953328, ANGLE_DIGITS);
  });

  it('共通接線が無い時(内側で接する・中に入る・同心)は null', () => {
    expect(beltPath([50, 25], 25, false)).toBeNull();
    expect(beltPath([50, 25], 10, false)).toBeNull();
    expect(beltPath([25, 50], 25, false)).toBeNull();
    expect(beltPath([30, 30], 0, false)).toBeNull();
  });
});

describe('十字掛けの経路', () => {
  it('半径 50 と 25、中心距離 200 の長さ・巻き付け角・接点(輪 1 は右回り)', () => {
    const path = requirePath(beltPath([50, 25], 200, true));
    expect(path.length).toBeCloseTo(664.0888895483636, LENGTH_DIGITS);
    expect(path.wrapAngleRadians[0]).toBeCloseTo(3.910386202581071, ANGLE_DIGITS);
    expect(path.wrapAngleRadians[1]).toBeCloseTo(3.910386202581071, ANGLE_DIGITS);
    const [arc0, , arc1] = path.segments;
    expectPoint(arc0.from, [18.749999999999993, 46.351240544347895]);
    expectPoint(arc0.to, [18.749999999999993, -46.351240544347895]);
    expectPoint(arc1.from, [190.625, 23.175620272173948]);
    expectPoint(arc1.to, [190.625, -23.175620272173948]);
    if (arc1.type !== 'arc') throw new Error('expected an arc');
    // π − acos(3/8)
    expect(arc1.startAngle).toBeCloseTo(1.9551931012905355, ANGLE_DIGITS);
    expect(arc1.sweepAngle).toBeCloseTo(-3.910386202581071, ANGLE_DIGITS);
    expectClosedChain(path);
  });

  it('2 つの円が外で接する・交わる時は null', () => {
    expect(beltPath([50, 25], 75, true)).toBeNull();
    expect(beltPath([50, 25], 60, true)).toBeNull();
  });
});
