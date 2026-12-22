import { beforeAll, describe, expect, it } from 'vitest';

import type { CurvePatternPath, Vec3Tuple } from '../types.js';
import { curvePatternStations } from './curvePatternTransforms.js';
import { loadOcctForNode } from './loadOcct.node.js';
import { expectPointClose } from './pointAssertions.testSupport.js';
import { applyTransformToDirection, applyTransformToPoint } from './transformShape.js';

let oc: Awaited<ReturnType<typeof loadOcctForNode>>;

beforeAll(async () => {
  oc = await loadOcctForNode();
});

/** 中心が原点、XY 面、半径 20 mm、+X から左回り。元を含めて 5 個を、接線にそろえて等分する。 */
function fiveAlongArc(endAngle: number): CurvePatternPath {
  return {
    curve: { kind: 'arc', center: [0, 0, 0], normal: [0, 0, 1], xAxis: [1, 0, 0], radius: 20, startAngle: 0, endAngle },
    sketchId: 'sketch-1', curveId: 'arc-1', plane: { origin: [0, 0, 0], normal: [0, 0, 1] },
    distribution: { kind: 'count', count: 5 }, reverse: false, orientation: 'tangent',
  };
}

/** 元（始点）を除いた 4 個の、始点からの道のり・位置・接線の向き。角度 a の位置は (20 cos a, 20 sin a)、接線は (-sin a, cos a)。 */
interface Station { readonly distance: number; readonly point: Vec3Tuple; readonly tangent: Vec3Tuple }

const HALF_CIRCLE: readonly Station[] = [
  { distance: 15.707963, point: [14.142136, 14.142136, 0], tangent: [-0.707107, 0.707107, 0] },
  { distance: 31.415927, point: [0, 20, 0], tangent: [-1, 0, 0] },
  { distance: 47.123890, point: [-14.142136, 14.142136, 0], tangent: [-0.707107, -0.707107, 0] },
  { distance: 62.831853, point: [-20, 0, 0], tangent: [0, -1, 0] },
];

const FULL_CIRCLE: readonly Station[] = [
  { distance: 25.132741, point: [6.180340, 19.021130, 0], tangent: [-0.951057, 0.309017, 0] },
  { distance: 50.265482, point: [-16.180340, 11.755705, 0], tangent: [-0.587785, -0.809017, 0] },
  { distance: 75.398224, point: [-16.180340, -11.755705, 0], tangent: [0.587785, -0.809017, 0] },
  { distance: 100.530965, point: [6.180340, -19.021130, 0], tangent: [0.951057, 0.309017, 0] },
];

describe('曲線に沿って並べる位置と向き(T-07)', () => {
  it.each([
    { name: '半円は終点にも置く', endAngle: Math.PI, length: 62.831853, closed: false, expected: HALF_CIRCLE },
    { name: '全周は始点に 2 個置かない', endAngle: 2 * Math.PI, length: 125.663706, closed: true, expected: FULL_CIRCLE },
  ])('半径 20 mm に 5 個: $name', ({ endAngle, length, closed, expected }) => {
    const stations = curvePatternStations(oc, fiveAlongArc(endAngle));
    expect(stations.closed).toBe(closed);
    expect(stations.length).toBeCloseTo(length, 5);
    expectPointClose(stations.start, [20, 0, 0], 5);
    expect(stations.distances).toHaveLength(expected.length);
    expect(stations.transforms).toHaveLength(expected.length);
    expected.forEach(({ distance, point, tangent }, index) => {
      const transform = stations.transforms[index];
      expect(stations.distances[index]).toBeCloseTo(distance, 5);
      // 始点に置いた元と、始点の接線 (+Y) を、写しの変換で動かした結果で照らす。
      expectPointClose(applyTransformToPoint(transform, stations.start), point, 5);
      expectPointClose(applyTransformToDirection(transform, [0, 1, 0]), tangent, 5);
    });
  });
});

/** 閉じた曲線を 4 等分する。元は始点に残り、写しは 3 個。 */
function quartersOf(curve: CurvePatternPath['curve']): CurvePatternPath {
  return {
    curve, sketchId: 'sketch-1', curveId: 'curve-1', plane: { origin: [0, 0, 0], normal: [0, 0, 1] },
    distribution: { kind: 'count', count: 4 }, reverse: false, orientation: 'tangent',
  };
}

interface ClosedCase {
  readonly name: string;
  readonly curve: CurvePatternPath['curve'];
  readonly length: number;
  readonly start: Vec3Tuple;
  readonly startTangent: Vec3Tuple;
  readonly expected: readonly Station[];
}

const CLOSED_CASES: readonly ClosedCase[] = [
  {
    // 径数 u の位置は (20 cos u, 10 sin u)。u = π/2 から一周する。軸の端どうしの間は対称で長さが等しいので、4 等分の点は軸の端になる。
    // 一周の長さは √(400 sin² u + 100 cos² u) を π/2 から 5π/2 まで積んだ値。
    name: '長半径 20・短半径 10 の楕円を短軸の端から一周',
    curve: {
      kind: 'ellipse', center: [0, 0, 0], normal: [0, 0, 1], majorAxis: [1, 0, 0], majorRadius: 20, minorRadius: 10,
      startAngle: Math.PI / 2, endAngle: 5 * Math.PI / 2,
    },
    length: 96.884482, start: [0, 10, 0], startTangent: [-1, 0, 0],
    expected: [
      { distance: 24.221121, point: [-20, 0, 0], tangent: [0, -1, 0] },
      { distance: 48.442241, point: [0, -10, 0], tangent: [1, 0, 0] },
      { distance: 72.663362, point: [20, 0, 0], tangent: [0, 1, 0] },
    ],
  },
  {
    // 半径 20 の円の上の 8 点を通る閉じた 3 次の曲線。45 度の回転で自分に重なるので、4 等分の点は 1 つおきの通過点になる。
    // 長さは円の 125.663706 より少し短い(8 点の間は円の内側を通る)。
    name: '円の上の 8 点を通る閉じたスプライン',
    curve: {
      kind: 'spline', mode: 'interpolate', closed: true,
      points: Array.from({ length: 8 }, (_, index): Vec3Tuple =>
        [20 * Math.cos(index * Math.PI / 4), 20 * Math.sin(index * Math.PI / 4), 0]),
    },
    length: 125.587628, start: [20, 0, 0], startTangent: [0, 1, 0],
    expected: [
      { distance: 31.396907, point: [0, 20, 0], tangent: [-1, 0, 0] },
      { distance: 62.793814, point: [-20, 0, 0], tangent: [0, -1, 0] },
      { distance: 94.190721, point: [0, -20, 0], tangent: [1, 0, 0] },
    ],
  },
];

describe('円でない閉じた曲線の 4 等分(T-07)', () => {
  it.each(CLOSED_CASES)('$name', ({ curve, length, start, startTangent, expected }) => {
    const stations = curvePatternStations(oc, quartersOf(curve));
    expect(stations.closed).toBe(true);
    expect(stations.length).toBeCloseTo(length, 5);
    expectPointClose(stations.start, start, 5);
    expect(stations.distances).toHaveLength(3);
    expect(stations.transforms).toHaveLength(3);
    expected.forEach(({ distance, point, tangent }, index) => {
      const transform = stations.transforms[index];
      expect(stations.distances[index]).toBeCloseTo(distance, 5);
      expectPointClose(applyTransformToPoint(transform, stations.start), point, 5);
      expectPointClose(applyTransformToDirection(transform, startTangent), tangent, 5);
    });
  });
});
