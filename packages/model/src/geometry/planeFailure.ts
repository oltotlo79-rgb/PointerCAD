import type { FailureText } from '../failureText.js';
import type { PlaneErrorKey } from './planeSpec.js';

const PLANE_ERROR_KEYS = {
  firstPointMissing: 'missingPoint',
  secondPointMissing: 'missingPoint',
  thirdPointMissing: 'missingPoint',
  pointMissing: 'missingPoint',
  edgeMissing: 'missingSubShape',
  faceMissing: 'missingSubShape',
  axisMissing: 'missingAxis',
  axisDegenerate: 'degenerate',
  workPlaneMissing: 'missingPlane',
  tiltNotFinite: 'invalidValue',
  azimuthNotFinite: 'invalidValue',
  distanceNotFinite: 'invalidValue',
  angleNotFinite: 'invalidValue',
  faceNotFlat: 'notFlatFace',
  edgeNotStraight: 'notStraightEdge',
  pointsCollinear: 'collinear',
  normalDegenerate: 'degenerate',
  edgeDegenerate: 'degenerate',
  pointCollinearWithEdge: 'degenerate',
  tiltOutOfRange: 'invalidValue',
  faceNormalDegenerate: 'degenerate',
} as const satisfies Readonly<Record<string, PlaneErrorKey>>;

type StaticReason = Exclude<keyof typeof PLANE_ERROR_KEYS, 'workPlaneMissing' | 'tiltOutOfRange'>;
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

/** 断った理由の鍵の名。文は画面の側の表が持つ。 */
export function planeFailureKey({ detail }: Pick<DetailedPlaneFailure, 'detail'>) {
  return `partError.plane.${detail.key}` as const;
}

export function planeFailure(detail: PlaneFailureDetail): DetailedPlaneFailure {
  return { ok: false, reason: PLANE_ERROR_KEYS[detail.key], detail,
    text: { key: planeFailureKey({ detail }), parameters: 'values' in detail ? detail.values : {} } };
}
