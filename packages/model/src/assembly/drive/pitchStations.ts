/**
 * ピッチ線の上に等しい間隔で並べた位置と進む向き(歯・コマの置き場。計算だけで、形は作らない)。
 *
 * 位置は経路の始まり(輪 0 の上の接点)から経路に沿って測る。弧の上は円の上、線の上は線の上にある。
 * 歯付きベルトは、決めた歯数 n に合う中心距離で作った経路に n 個並べると、間隔がちょうどピッチになる。
 */

import type { DrivePath, DrivePathSegment, DrivePoint, PitchStation, PitchStations } from './driveTypes.js';

/** 経路の上の長さ `along` の所の点と向き。 */
function pointOnSegment(segment: DrivePathSegment, segmentLength: number, along: number): readonly [DrivePoint, DrivePoint] {
  if (segment.type === 'line') {
    const direction: DrivePoint = [(segment.to[0] - segment.from[0]) / segmentLength, (segment.to[1] - segment.from[1]) / segmentLength];
    return [[segment.from[0] + direction[0] * along, segment.from[1] + direction[1] * along], direction];
  }
  const turn = Math.sign(segment.sweepAngle);
  const angle = segment.startAngle + turn * along / segment.radius;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  return [
    [segment.center[0] + segment.radius * cosine, segment.center[1] + segment.radius * sine],
    [-turn * sine, turn * cosine],
  ];
}

function stationAt(path: DrivePath, index: number, distance: number): PitchStation {
  let start = 0;
  let segmentIndex = path.segments.length - 1;
  for (let candidate = 0; candidate < path.segments.length - 1; candidate += 1) {
    const end = start + path.segmentLengths[candidate];
    if (distance < end) {
      segmentIndex = candidate;
      break;
    }
    start = end;
  }
  const [point, tangent] = pointOnSegment(path.segments[segmentIndex], path.segmentLengths[segmentIndex], distance - start);
  return { index, distance, point, tangent, segmentIndex };
}

/**
 * 経路の上に `count` 個、間隔 = 経路の長さ / count で並べる。最初の位置は始まりから `offset`(mm)の所。
 * `count` が正の整数でない・`offset` が有限でない・経路の長さが正でない時は null。
 */
export function pitchLineStations(path: DrivePath, count: number, offset = 0): PitchStations | null {
  if (!Number.isInteger(count) || count < 1 || !Number.isFinite(offset) || !(path.length > 0)) return null;
  const spacing = path.length / count;
  const stations = Array.from({ length: count }, (_, index) => {
    const distance = ((offset + index * spacing) % path.length + path.length) % path.length;
    return stationAt(path, index, distance);
  });
  return { spacing, stations };
}
