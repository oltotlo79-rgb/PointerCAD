/**
 * 掛ける物の入力の確かめ(軸と位置より前の、輪の種類と大きさ・掛け方・系列・選んだ値・巻き付け角の下限)。
 *
 * 決めた順に確かめ、最初に当たった理由の符号を返す。例外は投げない。
 */

import { exceedsMagnitude } from '../../numericTolerance.js';
import { isFiniteNumber } from '../../valueGuards.js';
import {
  DRIVE_LENGTH_TOLERANCE_MM, type DriveFailureCode, type DriveKind, type DrivePlanInput, type DriveRejection,
  type DriveWheelSize,
} from './driveTypes.js';
import { wheelReferenceRadius } from './wheelGeometry.js';

/** 種類ごとに受ける輪。 */
const WHEEL_TYPE_BY_KIND: Readonly<Record<DriveKind, DriveWheelSize['type']>> = {
  timingBelt: 'toothedPulley',
  rollerChain: 'sprocket',
  vBelt: 'referenceDiameter',
  vRibbedBelt: 'referenceDiameter',
  flatBelt: 'referenceDiameter',
};

/** 確かめが通った入力から読んだ値。 */
export interface DriveInputCheck {
  /** 輪 0・輪 1 の基準半径(mm)。 */
  readonly radii: readonly [number, number];
  /** 歯付き・チェーンのピッチ(mm)。長さで数える種類では null。 */
  readonly pitch: number | null;
  /** 歯付き・チェーンの輪 0・輪 1 の歯数。長さで数える種類では null。 */
  readonly toothCounts: readonly [number, number] | null;
}

type DriveInputResult = { readonly ok: true; readonly value: DriveInputCheck } | DriveRejection;

/** 断った結果を作る。`detail` は画面の文へ差し込む数。 */
export function rejectDrive(code: DriveFailureCode, detail: Readonly<Record<string, number>> = {}): DriveRejection {
  return { ok: false, failure: { code, detail } };
}

/** 歯数で数える種類(歯付きベルト・ローラチェーン)。 */
function countsTeeth(kind: DriveKind): boolean {
  return kind === 'timingBelt' || kind === 'rollerChain';
}

function isPositiveValue(value: number, counted: boolean): boolean {
  return isFiniteNumber(value) && value > 0 && (!counted || Number.isInteger(value));
}

function toothData(size: DriveWheelSize): { readonly toothCount: number; readonly pitch: number } | null {
  return size.type === 'referenceDiameter' ? null : size;
}

function checkWheels(input: DrivePlanInput): DriveInputResult {
  const wheelType = WHEEL_TYPE_BY_KIND[input.kind];
  const mismatch = input.wheels.findIndex(wheel => wheel.size.type !== wheelType);
  if (mismatch >= 0) return rejectDrive('wheelKindMismatch', { wheel: mismatch });
  const radius0 = wheelReferenceRadius(input.wheels[0].size);
  if (radius0 === null) return rejectDrive('invalidWheelSize', { wheel: 0 });
  const radius1 = wheelReferenceRadius(input.wheels[1].size);
  if (radius1 === null) return rejectDrive('invalidWheelSize', { wheel: 1 });
  const teeth0 = toothData(input.wheels[0].size);
  const teeth1 = toothData(input.wheels[1].size);
  if (teeth0 === null || teeth1 === null) {
    return { ok: true, value: { radii: [radius0, radius1], pitch: null, toothCounts: null } };
  }
  if (exceedsMagnitude(teeth0.pitch - teeth1.pitch, DRIVE_LENGTH_TOLERANCE_MM)) {
    return rejectDrive('pitchMismatch', { pitch0: teeth0.pitch, pitch1: teeth1.pitch });
  }
  return {
    ok: true,
    value: { radii: [radius0, radius1], pitch: teeth0.pitch, toothCounts: [teeth0.toothCount, teeth1.toothCount] },
  };
}

/** 掛け方・系列・選んだ値・巻き付け角の下限。当たった理由が無ければ null。 */
function checkChoices(input: DrivePlanInput): DriveRejection | null {
  if (input.crossed && input.kind !== 'flatBelt') return rejectDrive('crossedNotAllowed');
  const counted = countsTeeth(input.kind);
  if (input.series !== undefined) {
    if (input.series.length === 0) return rejectDrive('invalidSeries', { valueCount: 0 });
    const invalid = input.series.findIndex(value => !isPositiveValue(value, counted));
    if (invalid >= 0) return rejectDrive('invalidSeries', { index: invalid });
  }
  if (input.selection !== undefined && !isPositiveValue(input.selection, counted)) {
    return rejectDrive('invalidSelection', { selection: input.selection });
  }
  const limit = input.minimumWrapAngleRadians;
  if (limit !== undefined && !(isFiniteNumber(limit) && limit > 0 && limit < 2 * Math.PI)) {
    return rejectDrive('invalidWrapLimit', { minimumWrapAngleRadians: limit });
  }
  return null;
}

/** 入力を確かめ、基準半径・ピッチ・歯数を返す(軸と位置は `measureDriveAxes` が確かめる)。 */
export function checkDriveInput(input: DrivePlanInput): DriveInputResult {
  const wheels = checkWheels(input);
  if (!wheels.ok) return wheels;
  return checkChoices(input) ?? wheels;
}
