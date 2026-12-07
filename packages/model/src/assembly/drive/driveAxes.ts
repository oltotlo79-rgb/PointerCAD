/**
 * 2 つの輪の軸の確かめと、掛ける物の平面の枠。
 *
 * 軸は平行(逆向きも可)で、輪 1 の中心が輪 0 の中央の面(輪 0 の中心を通り、軸に垂直な面)の上にある事。
 * 中心距離は、輪 0 の中心から、輪 1 の中心をその面へ落とした点までの長さ。
 */

import { exceedsMagnitude, withinMagnitude } from '../../numericTolerance.js';
import {
  addScaled, crossVec3, dotVec3, isFiniteVec3, lengthVec3, normalizeVec3, scaleVec3, subVec3,
} from '../../sketch/vec3.js';
import type { Vec3 } from '../../sketch/vec3.js';
import { rejectDrive } from './driveInput.js';
import {
  DRIVE_DIRECTION_TOLERANCE, DRIVE_LENGTH_TOLERANCE_MM, type DriveFrame, type DriveRejection, type DriveWheel,
} from './driveTypes.js';

/** 軸の確かめが通った時の値。 */
interface DriveAxesMeasurement {
  readonly centerDistance: number;
  /** 掛ける物の平面の枠。中心距離が長さの許容以下(同じ軸の上)の時は x 軸が決まらないので null。 */
  readonly frame: DriveFrame | null;
}

type DriveAxesResult = { readonly ok: true; readonly value: DriveAxesMeasurement } | DriveRejection;

/** 長さ 1 にした軸。有限でない・長さ 0 の時は null。 */
function unitAxis(axis: Vec3): Vec3 | null {
  if (!isFiniteVec3(axis)) return null;
  const unit = normalizeVec3(axis);
  return isFiniteVec3(unit) && withinMagnitude(lengthVec3(unit) - 1, DRIVE_DIRECTION_TOLERANCE) ? unit : null;
}

function frameOf(origin: Vec3, normal: Vec3, centerVector: Vec3, centerDistance: number): DriveFrame | null {
  if (!(centerDistance > DRIVE_LENGTH_TOLERANCE_MM)) return null;
  const xAxis = scaleVec3(centerVector, 1 / centerDistance);
  return { origin, xAxis, yAxis: crossVec3(normal, xAxis), normal };
}

/** 軸の有限・平行・同じ平面を確かめ、中心距離と枠を返す。 */
export function measureDriveAxes(wheels: readonly [DriveWheel, DriveWheel]): DriveAxesResult {
  const normal = isFiniteVec3(wheels[0].center) ? unitAxis(wheels[0].axis) : null;
  if (normal === null) return rejectDrive('invalidAxis', { wheel: 0 });
  const other = isFiniteVec3(wheels[1].center) ? unitAxis(wheels[1].axis) : null;
  if (other === null) return rejectDrive('invalidAxis', { wheel: 1 });
  const alignment = dotVec3(normal, other);
  if (!withinMagnitude(Math.abs(alignment) - 1, DRIVE_DIRECTION_TOLERANCE)) {
    const angleRadians = Math.atan2(lengthVec3(crossVec3(normal, other)), Math.abs(alignment));
    return rejectDrive('axesNotParallel', { angleRadians });
  }
  const delta = subVec3(wheels[1].center, wheels[0].center);
  const offset = dotVec3(delta, normal);
  if (exceedsMagnitude(offset, DRIVE_LENGTH_TOLERANCE_MM)) return rejectDrive('notCoplanar', { offset });
  const centerVector = addScaled(delta, normal, -offset);
  const centerDistance = lengthVec3(centerVector);
  return { ok: true, value: { centerDistance, frame: frameOf(wheels[0].center, normal, centerVector, centerDistance) } };
}
