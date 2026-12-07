import { describe, expect, it } from 'vitest';

import type { Vec3 } from '../../sketch/vec3.js';
import { measureDriveAxes } from './driveAxes.js';
import type { DriveWheel } from './driveTypes.js';

/** 期待値は cos30°・sin30° と中心の座標を倍精度で計算した全桁。10 桁(差 5e-11 未満)で比べる。 */
const DIGITS = 10;

const SIZE = { type: 'referenceDiameter', diameter: 100 } as const;
const CENTER0: Vec3 = [10, 20, 5];
/** 輪 0 から xy 平面の 30° の向きに 200。 */
const CENTER1: Vec3 = [10 + 200 * Math.cos(Math.PI / 6), 20 + 200 * Math.sin(Math.PI / 6), 5];

function wheels(center1: Vec3, axis0: Vec3, axis1: Vec3): readonly [DriveWheel, DriveWheel] {
  return [{ center: CENTER0, axis: axis0, size: SIZE }, { center: center1, axis: axis1, size: SIZE }];
}

function expectVec(actual: Vec3 | undefined, expected: Vec3): void {
  expect(actual).toBeDefined();
  expected.forEach((component, index) => expect(actual?.[index]).toBeCloseTo(component, DIGITS));
}

describe('軸の確かめと掛ける物の平面の枠', () => {
  it('平行な軸で、中心距離と枠(x 軸は輪 1 へ、y 軸は法線 × x 軸)を返す', () => {
    const result = measureDriveAxes(wheels(CENTER1, [0, 0, 1], [0, 0, 1]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.centerDistance).toBeCloseTo(200, DIGITS);
    expectVec(result.value.frame?.origin, [10, 20, 5]);
    expectVec(result.value.frame?.xAxis, [0.8660254037844387, 0.49999999999999994, 0]);
    expectVec(result.value.frame?.yAxis, [-0.49999999999999994, 0.8660254037844387, 0]);
    expectVec(result.value.frame?.normal, [0, 0, 1]);
  });

  it('逆向きの軸・長さ 1 でない軸も平行として通す(法線は輪 0 の軸の向き)', () => {
    const result = measureDriveAxes(wheels(CENTER1, [0, 0, 5], [0, 0, -2]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expectVec(result.value.frame?.normal, [0, 0, 1]);
    expect(result.value.centerDistance).toBeCloseTo(200, DIGITS);
  });

  it('軸の傾きは内積の 1 からのずれで比べる(1e-5 rad は通し、1e-4 rad は断る)', () => {
    const tilted = (angle: number): Vec3 => [0, Math.sin(angle), Math.cos(angle)];
    expect(measureDriveAxes(wheels(CENTER1, [0, 0, 1], tilted(1e-5))).ok).toBe(true);
    const result = measureDriveAxes(wheels(CENTER1, [0, 0, 1], tilted(1e-4)));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.code).toBe('axesNotParallel');
    expect(result.failure.detail.angleRadians).toBeCloseTo(1e-4, 15);
  });

  it('輪 1 の中心が輪 0 の中央の面から長さの許容を超えて離れると断る', () => {
    const away: Vec3 = [CENTER1[0], CENTER1[1], 5.01];
    const result = measureDriveAxes(wheels(away, [0, 0, 1], [0, 0, 1]));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.code).toBe('notCoplanar');
    expect(result.failure.detail.offset).toBeCloseTo(0.01, DIGITS);
    const near: Vec3 = [CENTER1[0], CENTER1[1], 5 + 5e-7];
    const accepted = measureDriveAxes(wheels(near, [0, 0, 1], [0, 0, 1]));
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    expect(accepted.value.centerDistance).toBeCloseTo(200, DIGITS);
  });

  it('有限でない中心・長さ 0 の軸は、輪の番号つきで断る', () => {
    const zeroAxis = measureDriveAxes(wheels(CENTER1, [0, 0, 0], [0, 0, 1]));
    expect(zeroAxis).toEqual({ ok: false, failure: { code: 'invalidAxis', detail: { wheel: 0 } } });
    const badCenter = measureDriveAxes(wheels([Number.NaN, 0, 5], [0, 0, 1], [0, 0, 1]));
    expect(badCenter).toEqual({ ok: false, failure: { code: 'invalidAxis', detail: { wheel: 1 } } });
    const badAxis = measureDriveAxes(wheels(CENTER1, [0, 0, 1], [0, Number.POSITIVE_INFINITY, 1]));
    expect(badAxis).toEqual({ ok: false, failure: { code: 'invalidAxis', detail: { wheel: 1 } } });
  });

  it('同じ軸の上(中心距離 0)は枠を作らない', () => {
    const result = measureDriveAxes(wheels(CENTER0, [0, 0, 1], [0, 0, 1]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.centerDistance).toBe(0);
    expect(result.value.frame).toBeNull();
  });
});
