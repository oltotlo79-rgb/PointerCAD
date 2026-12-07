/**
 * 2 つの円(ピッチ円・基準の円)に掛けた閉じた経路: 共通接線 2 本と弧 2 つ(一般の機械設計の式)。
 *
 * 枠は輪 0 の中心が原点、輪 1 の中心が (C, 0)。経路は輪 0 の上(y > 0)の接点から始まり、輪 0 を左回りに回る。
 * - 開き掛け: cos φ = (r0 − r1)/C。接点は輪 0 で r0(cos φ, ±sin φ)、輪 1 で (C, 0) + r1(cos φ, ±sin φ)。
 *   輪 1 も左回り。巻き付け角は輪 0 が 2π − 2φ、輪 1 が 2φ。長さは r0(2π − 2φ) + 2φ·r1 + 2C sin φ。
 * - 十字掛け: cos φ = (r0 + r1)/C。接点は輪 0 で r0(cos φ, ±sin φ)、輪 1 で (C, 0) − r1(cos φ, ∓sin φ)。
 *   輪 1 は右回り。巻き付け角は両方 2π − 2φ。長さは (r0 + r1)(2π − 2φ) + 2C sin φ。
 * どちらも長さは C について単調に増える(dL/dC = 2 sin φ > 0)。
 */

import { magnitudeAtLeast } from '../../numericTolerance.js';
import type { DrivePath, DrivePathSegment, DrivePoint } from './driveTypes.js';

/**
 * 経路。共通接線が無い時(開き掛けで C ≤ |r0 − r1|、十字掛けで C ≤ r0 + r1)は null。
 * 半径は正、中心距離は有限の値を渡す(確かめは呼ぶ側)。
 */
export function beltPath(radii: readonly [number, number], centerDistance: number, crossed: boolean): DrivePath | null {
  const [radius0, radius1] = radii;
  const shift = crossed ? radius0 + radius1 : radius0 - radius1;
  if (magnitudeAtLeast(shift, centerDistance)) return null;
  const cosine = shift / centerDistance;
  const sine = Math.sqrt((centerDistance - shift) * (centerDistance + shift)) / centerDistance;
  const phi = Math.atan2(sine, cosine);
  const span = centerDistance * sine;
  const sweep0 = 2 * Math.PI - 2 * phi;
  const sweep1 = crossed ? -sweep0 : 2 * phi;
  const side = crossed ? -1 : 1;
  const center1: DrivePoint = [centerDistance, 0];
  const upper0: DrivePoint = [radius0 * cosine, radius0 * sine];
  const lower0: DrivePoint = [radius0 * cosine, -radius0 * sine];
  const enter1: DrivePoint = [centerDistance + side * radius1 * cosine, -side * radius1 * sine];
  const leave1: DrivePoint = [centerDistance + side * radius1 * cosine, side * radius1 * sine];
  const segments: DrivePathSegment[] = [
    { type: 'arc', wheel: 0, center: [0, 0], radius: radius0, startAngle: phi, sweepAngle: sweep0, from: upper0, to: lower0 },
    { type: 'line', from: lower0, to: enter1 },
    {
      type: 'arc', wheel: 1, center: center1, radius: radius1, startAngle: crossed ? Math.PI - phi : -phi,
      sweepAngle: sweep1, from: enter1, to: leave1,
    },
    { type: 'line', from: leave1, to: upper0 },
  ];
  const segmentLengths = [radius0 * sweep0, span, radius1 * Math.abs(sweep1), span];
  return {
    segments,
    segmentLengths,
    length: segmentLengths[0] + segmentLengths[1] + segmentLengths[2] + segmentLengths[3],
    wrapAngleRadians: [sweep0, Math.abs(sweep1)],
  };
}
