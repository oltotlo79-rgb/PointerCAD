import { plainText, withFailureDisplayText, type FailureText } from '../failureText.js';
import type { PlaneErrorKey } from './planeSpec.js';

// The public resolvePlaneSpec result still exposes the previous message.
const COMPATIBILITY = {
  firstPointMissing: ["missingPoint", "1 点目が見つかりません。点を選び直してください。"],
  secondPointMissing: ["missingPoint", "2 点目が見つかりません。点を選び直してください。"],
  thirdPointMissing: ["missingPoint", "3 点目が見つかりません。点を選び直してください。"],
  pointMissing: ["missingPoint", "基準の点が見つかりません。点を選び直してください。"],
  edgeMissing: ["missingSubShape", "基準の辺が見つかりません。形が大きく変わったため、選び直してください。"],
  faceMissing: ["missingSubShape", "基準の面が見つかりません。形が大きく変わったため、選び直してください。"],
  axisMissing: ["missingAxis", "基準にする軸が見つかりません。軸を選び直してください。"],
  axisDegenerate: ["degenerate", "軸の向きが定まりません。長さのある軸を選んでください。"],
  workPlaneMissing: ["missingPlane", "基準にする平面が見つかりません: {id}"],
  tiltNotFinite: ["invalidValue", "傾き角の値が数になっていません。"],
  azimuthNotFinite: ["invalidValue", "方位角の値が数になっていません。"],
  distanceNotFinite: ["invalidValue", "距離の値が数になっていません。"],
  angleNotFinite: ["invalidValue", "角度の値が数になっていません。"],
  faceNotFlat: ["notFlatFace", "平らな面を選んでください。曲がった面では平面が決まりません。"],
  edgeNotStraight: ["notStraightEdge", "まっすぐな辺を選んでください。円や曲がった辺では平面が決まりません。"],
  pointsCollinear: ["collinear", "3 点が一直線に並んでいるため、平面が決まりません。3 点目を線から外してください。"],
  normalDegenerate: ["degenerate", "平面の向きが定まりません。"],
  edgeDegenerate: ["degenerate", "辺の向きが定まりません。"],
  pointCollinearWithEdge: ["degenerate", "点が辺の延長線の上にあるため、平面が決まりません。線から外れた点を選んでください。"],
  tiltOutOfRange: ["invalidValue", "傾き角は 0 度以上 {max} 度未満にしてください。"],
  faceNormalDegenerate: ["degenerate", "面の法線が定まりません。"],
} as const satisfies Readonly<Record<string, readonly [PlaneErrorKey, string]>>;

type StaticReason = Exclude<keyof typeof COMPATIBILITY, 'workPlaneMissing' | 'tiltOutOfRange'>;
type PlaneFailureDetail =
  | { readonly key: StaticReason }
  | { readonly key: 'workPlaneMissing'; readonly values: { readonly id: string } }
  | { readonly key: 'tiltOutOfRange'; readonly values: { readonly max: string } };

export interface DetailedPlaneFailure {
  readonly ok: false;
  readonly reason: PlaneErrorKey;
  readonly detail: PlaneFailureDetail;
  readonly text: FailureText;
}

export function planeFailure(detail: PlaneFailureDetail): DetailedPlaneFailure {
  return { ok: false, reason: COMPATIBILITY[detail.key][0], detail,
    text: { key: `partError.plane.${detail.key}`, parameters: 'values' in detail ? detail.values : {} } };
}

export function legacyPlaneFailureMessage(failure: DetailedPlaneFailure): string {
  const { detail } = failure;
  const template = COMPATIBILITY[detail.key][1];
  switch (detail.key) {
    case 'workPlaneMissing': return template.replace('{id}', () => detail.values.id);
    case 'tiltOutOfRange': return template.replace('{max}', () => detail.values.max);
    default: return template;
  }
}

/** Retain old FailureText for existing data consumers and attach the UI reason to the same text. */
export function legacyPlaneFailureText(failure: DetailedPlaneFailure): FailureText {
  return withFailureDisplayText(plainText(legacyPlaneFailureMessage(failure)), failure.text);
}
