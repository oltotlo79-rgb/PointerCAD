/**
 * 形を作るための経路の道具: 経路を外・内へずらす、経路の上の点、経路の全部・一部を線分と円弧の輪にする。
 *
 * 開き掛けの経路(弧はどちらも左回り)だけを扱う。左回りの経路では、進む向きの左が内側(輪の中心の側)、右が外側。
 * 十字掛けは形を作らない(driveShape.ts が先に断る)。
 */

import type { SteelProfileSegment } from '../standard/steelSectionProfiles.js';
import { DRIVE_LENGTH_TOLERANCE_MM, type DrivePath, type DrivePathSegment, type DrivePoint, type PitchStation } from './driveTypes.js';
import { pitchLineStations } from './pitchStations.js';

function polar(center: DrivePoint, radius: number, angle: number): DrivePoint {
  return [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)];
}

/** 経路を外側へ `distance`(負なら内側)ずらした経路。弧の半径が正でなくなる時は null。 */
export function offsetDrivePath(path: DrivePath, distance: number): DrivePath | null {
  const segments: DrivePathSegment[] = [];
  const segmentLengths: number[] = [];
  for (const [index, segment] of path.segments.entries()) {
    if (segment.type === 'arc') {
      const radius = segment.radius + distance;
      if (!(radius > 0)) return null;
      segments.push({
        ...segment, radius,
        from: polar(segment.center, radius, segment.startAngle),
        to: polar(segment.center, radius, segment.startAngle + segment.sweepAngle),
      });
      segmentLengths.push(radius * Math.abs(segment.sweepAngle));
      continue;
    }
    const length = path.segmentLengths[index];
    const outward: DrivePoint = [(segment.to[1] - segment.from[1]) / length, -(segment.to[0] - segment.from[0]) / length];
    segments.push({
      type: 'line',
      from: [segment.from[0] + outward[0] * distance, segment.from[1] + outward[1] * distance],
      to: [segment.to[0] + outward[0] * distance, segment.to[1] + outward[1] * distance],
    });
    segmentLengths.push(length);
  }
  const length = segmentLengths.reduce((sum, value) => sum + value, 0);
  return { segments, segmentLengths, length, wrapAngleRadians: path.wrapAngleRadians };
}

/** 弧の半径の最小(経路のいちばんきつい曲がり)。 */
export function smallestArcRadius(path: DrivePath): number {
  return path.segments.reduce((least, segment) => (segment.type === 'arc' ? Math.min(least, segment.radius) : least),
    Number.POSITIVE_INFINITY);
}

/** 経路の始まりから `distance` の所の点と進む向き(経路の長さで割った余りの所)。 */
export function pathPoint(path: DrivePath, distance: number): PitchStation | null {
  return pitchLineStations(path, 1, distance)?.stations[0] ?? null;
}

/** 各区間の始まりの、経路の始まりからの長さ。 */
export function segmentStarts(path: DrivePath): readonly number[] {
  const starts: number[] = [];
  let start = 0;
  for (const length of path.segmentLengths) {
    starts.push(start);
    start += length;
  }
  return starts;
}

/** 区間の、始まりから `from`〜`to` の所(区間の中の長さ)を輪の 1 区間にする。 */
function piece(segment: DrivePathSegment, length: number, from: number, to: number): SteelProfileSegment {
  if (segment.type === 'line') {
    const direction: DrivePoint = [(segment.to[0] - segment.from[0]) / length, (segment.to[1] - segment.from[1]) / length];
    return {
      kind: 'line',
      from: [segment.from[0] + direction[0] * from, segment.from[1] + direction[1] * from],
      to: [segment.from[0] + direction[0] * to, segment.from[1] + direction[1] * to],
    };
  }
  const turn = Math.sign(segment.sweepAngle);
  const startAngle = segment.startAngle + turn * from / segment.radius;
  const endAngle = segment.startAngle + turn * to / segment.radius;
  return {
    kind: 'arc', center: segment.center, radius: segment.radius, startAngle, endAngle,
    from: polar(segment.center, segment.radius, startAngle), to: polar(segment.center, segment.radius, endAngle),
  };
}

/** 角 `angle` を、`reference` に最も近い同じ向きの角へ直す。 */
function nearestAngle(angle: number, reference: number): number {
  return angle + 2 * Math.PI * Math.round((reference - angle) / (2 * Math.PI));
}

/**
 * 区間の並びの始まりの点を `from`、終わりの点を `to` に合わせる(弧は角を合わせる)。
 * 隣の区間と同じ点で始まり・終わるようにして、輪のつなぎ目に計算の端数のすき間を残さないため。
 */
export function snapEnds(segments: readonly SteelProfileSegment[], from: DrivePoint, to: DrivePoint): SteelProfileSegment[] {
  const last = segments.length - 1;
  return segments.map((segment, index) => {
    const start = index === 0 ? from : segment.from;
    const end = index === last ? to : segment.to;
    if (segment.kind === 'line') return { ...segment, from: start, to: end };
    const startAngle = index === 0
      ? nearestAngle(Math.atan2(start[1] - segment.center[1], start[0] - segment.center[0]), segment.startAngle) : segment.startAngle;
    const endAngle = index === last
      ? nearestAngle(Math.atan2(end[1] - segment.center[1], end[0] - segment.center[0]), segment.endAngle) : segment.endAngle;
    return { ...segment, from: start, to: end, startAngle, endAngle };
  });
}

/** 経路の全部を、区間の順の閉じた輪にする。 */
export function pathLoop(path: DrivePath): SteelProfileSegment[] {
  return path.segments.map((segment, index) => piece(segment, path.segmentLengths[index], 0, path.segmentLengths[index]));
}

/**
 * 経路の始まりから `from`〜`to`(`from` < `to`、差は経路の長さ未満。経路の長さを越えた所は 1 周回って数える)の部分を、
 * 区間の境で分けた輪の区間の並びにする。長さの許容より短い切れ端は出さない。
 */
export function pathPiece(path: DrivePath, from: number, to: number): SteelProfileSegment[] {
  const starts = segmentStarts(path);
  const position = (from % path.length + path.length) % path.length;
  let index = starts.reduce((found, start, candidate) => (start <= position ? candidate : found), 0);
  let along = position - starts[index];
  let remaining = to - from;
  const pieces: SteelProfileSegment[] = [];
  // 1 回ごとに区間を 1 つ進むので、区間の数 + 1 回の内に終わる(残りは 1 周より短い)。
  for (let visited = 0; visited <= path.segments.length && remaining > DRIVE_LENGTH_TOLERANCE_MM; visited += 1) {
    const take = Math.min(remaining, path.segmentLengths[index] - along);
    if (take > DRIVE_LENGTH_TOLERANCE_MM) pieces.push(piece(path.segments[index], path.segmentLengths[index], along, along + take));
    remaining -= Math.max(take, 0);
    index = (index + 1) % path.segments.length;
    along = 0;
  }
  return pieces;
}
