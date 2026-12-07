/**
 * 2 つの輪(プーリー・スプロケット)に掛けるベルト・チェーンの計画(計算だけ。形と保存は持たない)。
 *
 * 入力の確かめ → 軸の確かめ → 中心距離の下限 → 経路(接線・巻き付け角・長さ)→ 歯数・リンク数・長さの候補
 * (系列の中の短い方・長い方と、それぞれに合う中心距離)→ 選んだ値 → 知らせ、の順。
 * 断る時は最初に当たった理由の符号を返し、例外は投げない。
 */

import { withinMagnitude } from '../../numericTolerance.js';
import { beltPath } from './beltPath.js';
import { measureDriveAxes } from './driveAxes.js';
import { checkDriveInput, rejectDrive, type DriveInputCheck } from './driveInput.js';
import {
  chainLinkCount, seriesContains, seriesNeighbors, solveBeltCenterDistance, solveChainCenterDistance, type SeriesRule,
} from './driveLength.js';
import {
  DRIVE_COUNT_TOLERANCE, DRIVE_LENGTH_TOLERANCE_MM, type DriveLengthChoice, type DriveNotice, type DriveNoticeCode,
  type DrivePath, type DrivePlan, type DrivePlanInput, type DrivePlanResult, type DriveSelectedLength,
} from './driveTypes.js';

/** 種類ごとの長さの数え方。 */
interface LengthModel {
  /** 今の中心距離での歯数・リンク数(長さで数える種類は null)。 */
  readonly rawCount: number | null;
  /** 系列の中で比べる今の値(歯数・リンク数・長さ)。 */
  readonly current: number;
  readonly rule: SeriesRule;
  /** 値(歯数・リンク数・長さ)に合う長さと中心距離。解けない時は null。 */
  readonly solve: (value: number) => { readonly length: number; readonly centerDistance: number } | null;
}

function lengthModel(input: DrivePlanInput, check: DriveInputCheck, path: DrivePath, centerDistance: number): LengthModel {
  const { radii, pitch, toothCounts } = check;
  if (pitch !== null && toothCounts !== null && input.kind === 'rollerChain') {
    const minimum = Math.abs(radii[0] - radii[1]);
    const rawCount = chainLinkCount(toothCounts, pitch, centerDistance);
    return {
      rawCount, current: rawCount, rule: { values: input.series, step: 2, tolerance: DRIVE_COUNT_TOLERANCE },
      solve: (linkCount) => {
        const solved = solveChainCenterDistance(toothCounts, pitch, linkCount);
        return solved !== null && solved - minimum > DRIVE_LENGTH_TOLERANCE_MM
          ? { length: linkCount * pitch, centerDistance: solved } : null;
      },
    };
  }
  if (pitch !== null) {
    const rawCount = path.length / pitch;
    return {
      rawCount, current: rawCount, rule: { values: input.series, step: 1, tolerance: DRIVE_COUNT_TOLERANCE },
      solve: (toothCount) => {
        const solved = solveBeltCenterDistance(radii, input.crossed, toothCount * pitch);
        return solved === null ? null : { length: toothCount * pitch, centerDistance: solved };
      },
    };
  }
  return {
    rawCount: null, current: path.length, rule: { values: input.series, step: 0, tolerance: DRIVE_LENGTH_TOLERANCE_MM },
    solve: (length) => {
      const solved = solveBeltCenterDistance(radii, input.crossed, length);
      return solved === null ? null : { length, centerDistance: solved };
    },
  };
}

function lengthChoice(model: LengthModel, value: number): DriveLengthChoice | null {
  const solved = model.solve(value);
  if (solved === null) return null;
  return {
    count: model.rawCount === null ? null : value,
    length: solved.length,
    centerDistance: solved.centerDistance,
    inSeries: seriesContains(value, model.rule),
  };
}

function notice(code: DriveNoticeCode, detail: Readonly<Record<string, number>>): DriveNotice {
  return { code, detail };
}

function noticesOf(input: DrivePlanInput, plan: Omit<DrivePlan, 'notices'>): DriveNotice[] {
  const notices: DriveNotice[] = [];
  const pitchRadiusSum = plan.radii[0] + plan.radii[1];
  if (!input.crossed && plan.centerDistance - pitchRadiusSum <= DRIVE_LENGTH_TOLERANCE_MM) {
    notices.push(notice('pitchCirclesOverlap', { centerDistance: plan.centerDistance, pitchRadiusSum }));
  }
  const [wrap0, wrap1] = plan.path.wrapAngleRadians;
  const wheel = wrap0 <= wrap1 ? 0 : 1;
  const wrapAngleRadians = Math.min(wrap0, wrap1);
  const limit = input.minimumWrapAngleRadians;
  if (limit !== undefined && wrapAngleRadians < limit) {
    notices.push(notice('wrapTooSmall', { wheel, wrapAngleRadians, minimumWrapAngleRadians: limit }));
  }
  const selection = input.selection;
  if (selection !== undefined && plan.selected !== null && !plan.selected.inSeries) {
    notices.push(notice('lengthNotInSeries', { selection }));
  }
  if (selection !== undefined && input.kind === 'rollerChain' && selection % 2 !== 0) {
    notices.push(notice('offsetLinkRequired', { selection }));
  }
  return notices;
}

/** 2 つの輪に掛けるベルト・チェーンの計画。合わない時は理由の符号を返す。 */
export function planDrive(input: DrivePlanInput): DrivePlanResult {
  const check = checkDriveInput(input);
  if (!check.ok) return check;
  const axes = measureDriveAxes(input.wheels);
  if (!axes.ok) return axes;
  const { radii } = check.value;
  const { centerDistance, frame } = axes.value;
  const minimumCenterDistance = input.crossed ? radii[0] + radii[1] : Math.abs(radii[0] - radii[1]);
  const path = centerDistance - minimumCenterDistance > DRIVE_LENGTH_TOLERANCE_MM
    ? beltPath(radii, centerDistance, input.crossed) : null;
  if (frame === null || path === null) return rejectDrive('centerTooShort', { centerDistance, minimumCenterDistance });
  const model = lengthModel(input, check.value, path, centerDistance);
  const chosen = input.selection === undefined ? null : lengthChoice(model, input.selection);
  if (input.selection !== undefined && chosen === null) {
    return rejectDrive('selectionTooShort', { selection: input.selection });
  }
  const selected: DriveSelectedLength | null = chosen === null ? null
    : { ...chosen, matchesCurrentCenter: withinMagnitude(chosen.centerDistance - centerDistance, DRIVE_LENGTH_TOLERANCE_MM) };
  const neighbors = seriesNeighbors(model.current, model.rule);
  const base: Omit<DrivePlan, 'notices'> = {
    kind: input.kind, crossed: input.crossed, frame, radii, centerDistance, path, rawCount: model.rawCount,
    shorter: neighbors.lower === null ? null : lengthChoice(model, neighbors.lower),
    longer: neighbors.upper === null ? null : lengthChoice(model, neighbors.upper),
    selected,
  };
  return { ok: true, plan: { ...base, notices: noticesOf(input, base) } };
}
