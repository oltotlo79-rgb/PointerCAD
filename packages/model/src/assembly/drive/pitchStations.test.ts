import { describe, expect, it } from 'vitest';

import { beltPath } from './beltPath.js';
import { solveBeltCenterDistance } from './driveLength.js';
import type { DrivePath, DrivePoint } from './driveTypes.js';
import { pitchLineStations } from './pitchStations.js';

/** 期待値は、同じ径の経路(弧 30π・線 100・弧 30π・線 100)の上の長さから手で位置を出した全桁。10 桁で比べる。 */
const DIGITS = 10;

function requirePath(path: DrivePath | null): DrivePath {
  if (path === null) throw new Error('expected a belt path');
  return path;
}

function expectPoint(actual: DrivePoint | undefined, expected: DrivePoint): void {
  expect(actual).toBeDefined();
  expect(actual?.[0]).toBeCloseTo(expected[0], DIGITS);
  expect(actual?.[1]).toBeCloseTo(expected[1], DIGITS);
}

/** 半径 30 の同じ径、中心距離 100。長さ 200 + 60π。 */
const EQUAL_PATH = requirePath(beltPath([30, 30], 100, false));

describe('ピッチ線の上の位置', () => {
  it('同じ径の経路を 4 等分した位置と進む向き', () => {
    const result = pitchLineStations(EQUAL_PATH, 4);
    expect(result?.spacing).toBeCloseTo(97.1238898038469, DIGITS);
    const stations = result?.stations ?? [];
    expect(stations.map(station => station.index)).toEqual([0, 1, 2, 3]);
    expectPoint(stations[0]?.point, [0, 30]);
    expectPoint(stations[0]?.tangent, [-1, 0]);
    expectPoint(stations[1]?.point, [2.876110196153107, -30]);
    expectPoint(stations[1]?.tangent, [1, 0]);
    expect(stations[1]?.segmentIndex).toBe(1);
    expectPoint(stations[2]?.point, [100, -30]);
    expectPoint(stations[2]?.tangent, [1, 0]);
    expectPoint(stations[3]?.point, [97.12388980384691, 30]);
    expectPoint(stations[3]?.tangent, [-1, 0]);
    expect(stations[3]?.segmentIndex).toBe(3);
  });

  it('始まりをずらす(正のずれは弧の上、負のずれは経路の終わりから戻る)', () => {
    const quarter = pitchLineStations(EQUAL_PATH, 1, 15 * Math.PI)?.stations[0];
    expectPoint(quarter?.point, [-30, 0]);
    expectPoint(quarter?.tangent, [0, -1]);
    expect(quarter?.segmentIndex).toBe(0);
    const back = pitchLineStations(EQUAL_PATH, 1, -10)?.stations[0];
    expect(back?.distance).toBeCloseTo(EQUAL_PATH.length - 10, DIGITS);
    expectPoint(back?.point, [10, 30]);
    expectPoint(back?.tangent, [-1, 0]);
  });

  it('歯付きベルトは決めた歯数に合う中心距離の経路で、間隔がちょうどピッチ', () => {
    const radii: readonly [number, number] = [20 * 5.08 / (2 * Math.PI), 40 * 5.08 / (2 * Math.PI)];
    const center = solveBeltCenterDistance(radii, false, 90 * 5.08);
    const path = requirePath(beltPath(radii, center ?? 0, false));
    const result = pitchLineStations(path, 90);
    expect(result?.spacing).toBeCloseTo(5.08, DIGITS);
    expect(result?.stations).toHaveLength(90);
  });

  it('どの位置も自分の区間の上にあり、向きは長さ 1(十字掛けの右回りの弧を含む)', () => {
    const path = requirePath(beltPath([50, 25], 200, true));
    const stations = pitchLineStations(path, 37)?.stations ?? [];
    expect(stations).toHaveLength(37);
    for (const station of stations) {
      expect(Math.hypot(station.tangent[0], station.tangent[1])).toBeCloseTo(1, 12);
      const segment = path.segments[station.segmentIndex];
      if (segment.type === 'arc') {
        const radial: DrivePoint = [station.point[0] - segment.center[0], station.point[1] - segment.center[1]];
        expect(Math.hypot(radial[0], radial[1])).toBeCloseTo(segment.radius, DIGITS);
        // 向きは半径に垂直で、回る向き(右回りは負)に合う。
        const turn = (radial[0] * station.tangent[1] - radial[1] * station.tangent[0]) / segment.radius;
        expect(turn).toBeCloseTo(Math.sign(segment.sweepAngle), 12);
      } else {
        const along: DrivePoint = [segment.to[0] - segment.from[0], segment.to[1] - segment.from[1]];
        const offset: DrivePoint = [station.point[0] - segment.from[0], station.point[1] - segment.from[1]];
        expect((along[0] * offset[1] - along[1] * offset[0]) / Math.hypot(along[0], along[1])).toBeCloseTo(0, DIGITS);
      }
    }
  });

  it('個数が正の整数でない・ずれが有限でない時は null', () => {
    expect(pitchLineStations(EQUAL_PATH, 0)).toBeNull();
    expect(pitchLineStations(EQUAL_PATH, 2.5)).toBeNull();
    expect(pitchLineStations(EQUAL_PATH, -1)).toBeNull();
    expect(pitchLineStations(EQUAL_PATH, 4, Number.NaN)).toBeNull();
  });
});
