/**
 * 輪の基準半径(掛ける物の長さを数える線の上の半径。一般の機械設計の式)。
 *
 * 歯付きのプーリーは、ピッチ円の周がちょうど z·p になるので直径 z·p/π。
 * スプロケットは、ピッチ円の上で隣の歯のローラの中心を結ぶ弦がちょうど p になるので直径 p/sin(π/z)。
 */

import { isFiniteNumber } from '../../valueGuards.js';
import type { DriveWheelSize } from './driveTypes.js';

/** 歯数の下限。2 歯以下ではピッチ円の上の多角形が閉じない。 */
const MINIMUM_TOOTH_COUNT = 3;

function isToothCount(value: number): boolean {
  return Number.isInteger(value) && value >= MINIMUM_TOOTH_COUNT;
}

function isPositiveLength(value: number): boolean {
  return isFiniteNumber(value) && value > 0;
}

/** 基準半径(mm)。歯数・ピッチ・径が正しくない時と、線のずれを足して 0 以下になる時は null。 */
export function wheelReferenceRadius(size: DriveWheelSize): number | null {
  switch (size.type) {
    case 'toothedPulley':
      return isToothCount(size.toothCount) && isPositiveLength(size.pitch)
        ? size.toothCount * size.pitch / (2 * Math.PI) : null;
    case 'sprocket':
      return isToothCount(size.toothCount) && isPositiveLength(size.pitch)
        ? size.pitch / (2 * Math.sin(Math.PI / size.toothCount)) : null;
    case 'referenceDiameter': {
      const lineOffset = size.lineOffset ?? 0;
      if (!isPositiveLength(size.diameter) || !isFiniteNumber(lineOffset)) return null;
      const radius = size.diameter / 2 + lineOffset;
      return radius > 0 ? radius : null;
    }
  }
}
