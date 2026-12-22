/**
 * ベルト・チェーンを掛ける(Q-04)の窓の文。命令・計算・形が返す理由と知らせの符号ごとに文の鍵を 1 つ持ち(数え漏れは型で落ちる)、
 * 差し込みの数を文に入れる。輪の番号は 1 から数えて見せ、角はラジアンを度にして見せる。数は有効 6 桁で見せる(displayNumber)。
 * 掛けた後の追従(Q-05)の理由と知らせ(接合チェックの窓)も、同じ表と追従だけの 2 つの鍵で作る。
 */
import type { DriveCheck, DriveCommandFailureCode, DriveCommandResult, DriveNoticeCode, DriveSyncIssueCode } from '@pointercad/model';

import { t, type MessageKey } from '../i18n/t.js';
import { displayNumber } from '../sketch/numericInputPresentation.js';
import type { DriveBeltIssue, DriveBeltPreview } from './driveBeltDraft.js';

/** 断る理由の符号 → 文の鍵(命令・計算・形の順)。 */
const FAILURE_KEYS: Readonly<Record<DriveCommandFailureCode, MessageKey>> = {
  unknownProfile: 'assembly.drive.failure.unknownProfile', invalidProfile: 'assembly.drive.failure.invalidProfile',
  invalidWidth: 'assembly.drive.failure.invalidWidth', invalidRibCount: 'assembly.drive.failure.invalidRibCount',
  sameComponent: 'assembly.drive.failure.sameComponent', unknownComponent: 'assembly.drive.failure.unknownComponent',
  suppressedComponent: 'assembly.drive.failure.suppressedComponent', noPlacement: 'assembly.drive.failure.noPlacement',
  notCatalogWheel: 'assembly.drive.failure.notCatalogWheel', noWheelSize: 'assembly.drive.failure.noWheelSize',
  axisNotSupported: 'assembly.drive.failure.axisNotSupported', profilePitchMismatch: 'assembly.drive.failure.profilePitchMismatch',
  beltSectionMismatch: 'assembly.drive.failure.beltSectionMismatch',
  timingWheelProfileMismatch: 'assembly.drive.failure.timingWheelProfileMismatch',
  timingBeltLengthNotListed: 'assembly.drive.failure.timingBeltLengthNotListed',
  beltWiderThanPulley: 'assembly.drive.failure.beltWiderThanPulley',
  sameGroup: 'assembly.drive.failure.sameGroup', fixed: 'assembly.drive.failure.fixed', referenced: 'assembly.drive.failure.referenced',
  drivenElsewhere: 'assembly.drive.failure.drivenElsewhere', placementFailed: 'assembly.drive.failure.placementFailed',
  wheelKindMismatch: 'assembly.drive.failure.wheelKindMismatch', invalidWheelSize: 'assembly.drive.failure.invalidWheelSize',
  pitchMismatch: 'assembly.drive.failure.pitchMismatch', crossedNotAllowed: 'assembly.drive.failure.crossedNotAllowed',
  invalidSeries: 'assembly.drive.failure.invalidSeries', invalidSelection: 'assembly.drive.failure.invalidSelection',
  invalidWrapLimit: 'assembly.drive.failure.invalidWrapLimit', invalidAxis: 'assembly.drive.failure.invalidAxis',
  axesNotParallel: 'assembly.drive.failure.axesNotParallel', notCoplanar: 'assembly.drive.failure.notCoplanar',
  centerTooShort: 'assembly.drive.failure.centerTooShort', selectionTooShort: 'assembly.drive.failure.selectionTooShort',
  kindNotSupported: 'assembly.drive.failure.kindNotSupported', specKindMismatch: 'assembly.drive.failure.specKindMismatch',
  noSelection: 'assembly.drive.failure.noSelection', centerNotAtSelection: 'assembly.drive.failure.centerNotAtSelection',
  invalidSpec: 'assembly.drive.failure.invalidSpec', sectionTooLarge: 'assembly.drive.failure.sectionTooLarge',
  toothTooWide: 'assembly.drive.failure.toothTooWide', oddLinkCount: 'assembly.drive.failure.oddLinkCount',
};

/** 知らせの符号 → 文の鍵。 */
const NOTICE_KEYS: Readonly<Record<DriveNoticeCode, MessageKey>> = {
  pitchCirclesOverlap: 'assembly.drive.notice.pitchCirclesOverlap', wrapTooSmall: 'assembly.drive.notice.wrapTooSmall',
  lengthNotInSeries: 'assembly.drive.notice.lengthNotInSeries', offsetLinkRequired: 'assembly.drive.notice.offsetLinkRequired',
};

/** 追従の理由 → 文の鍵(命令・計算・形の理由の表に、追従だけの 2 つを足す)。 */
const CHECK_KEYS: Readonly<Record<DriveSyncIssueCode, MessageKey>> = {
  ...FAILURE_KEYS,
  membersNotSupported: 'assembly.drive.check.membersNotSupported', partsMismatch: 'assembly.drive.check.partsMismatch',
};

/** 画面が断る理由 → 文の鍵。 */
const ISSUE_KEYS: Readonly<Record<DriveBeltIssue, MessageKey>> = {
  stale: 'assembly.drive.issue.stale', noProfile: 'assembly.drive.issue.noProfile', ribCount: 'assembly.drive.issue.ribCount',
  wheelSize: 'assembly.drive.issue.wheelSize', selection: 'assembly.drive.issue.selection',
};

/** 角の差し込みの名前の終わり(値はラジアン。度にして見せる)。 */
const RADIANS_SUFFIX = 'Radians';
const DEGREES_PER_RADIAN = 180 / Math.PI;

/** 数 1 つ(有効 6 桁)。 */
export function driveBeltNumber(value: number): string {
  return displayNumber(value).text;
}

/** 差し込みの数 1 つの見せ方(輪の番号は 1 から、角は度)。 */
function detailText(name: string, value: number): string {
  if (name === 'wheel') return String(value + 1);
  return driveBeltNumber(name.endsWith(RADIANS_SUFFIX) ? value * DEGREES_PER_RADIAN : value);
}

/** 文の `{名前}` に差し込みの数を入れる。 */
function fill(key: MessageKey, detail: Readonly<Record<string, number>>): string {
  return Object.entries(detail).reduce((text, [name, value]) => text.split(`{${name}}`).join(detailText(name, value)), t(key));
}

/** 断る理由の文。 */
function driveBeltFailureText(code: DriveCommandFailureCode, detail: Readonly<Record<string, number>>): string {
  return fill(FAILURE_KEYS[code], detail);
}

type Planned = Extract<DriveCommandResult, { readonly ok: true }>;

/** 今の中心距離と、今の中心距離での歯数・リンク数(歯で数える種類)か長さ。 */
function currentText(result: Planned): string {
  const { plan } = result;
  return plan.rawCount === null
    ? fill('assembly.drive.preview.currentLength', { center: plan.centerDistance, length: plan.path.length })
    : fill('assembly.drive.preview.currentCount', { center: plan.centerDistance, count: plan.rawCount });
}

/** 選んだ長さの文と、次にする事(長さを選ぶ・動かす輪を選ぶ・確定できる)。 */
function selectedText(result: Planned): string {
  const { selected } = result.plan;
  if (selected === null) return t('assembly.drive.preview.pickLength');
  const fit = selected.matchesCurrentCenter || result.centerShift === null ? t('assembly.drive.preview.fits')
    : fill('assembly.drive.preview.shift', { center: selected.centerDistance, shift: result.centerShift });
  const next = result.document === null ? t('assembly.drive.preview.pickMove')
    : fill('assembly.drive.preview.ready', { count: result.componentIds.length });
  return `${fit} ${next}`;
}

/** 予告の文(入力が読めない・断る時は理由。通る時は今の中心距離・選んだ長さ・次にする事・知らせ)。部分の間は空白 1 つ。 */
export function driveBeltPreviewText(preview: DriveBeltPreview | null): string {
  if (preview === null) return '';
  if (preview.kind === 'issue') return fill(ISSUE_KEYS[preview.issue], preview.wheel === undefined ? {} : { wheel: preview.wheel });
  const { result } = preview;
  if (!result.ok) return driveBeltFailureText(result.failure.code, result.failure.detail);
  const notices = result.plan.notices.map((notice) => fill(NOTICE_KEYS[notice.code], notice.detail));
  return [currentText(result), selectedText(result), ...notices].join(' ');
}

/** 接合チェックの窓の 1 行の文(作り直せない理由か、作り直した記録の計画の知らせ)。 */
export function driveCheckText(check: DriveCheck): string {
  return fill(check.kind === 'notice' ? NOTICE_KEYS[check.code] : CHECK_KEYS[check.code], check.detail);
}

/** 断る予告か(入力が読めない・命令が断る)。 */
export function driveBeltRefused(preview: DriveBeltPreview | null): boolean {
  return preview !== null && (preview.kind === 'issue' || !preview.result.ok);
}
