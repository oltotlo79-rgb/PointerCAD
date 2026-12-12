/**
 * 置く前の回し(R-01)。置く点を選ぶ間に、部品を世界の X・Y・Z の軸のまわりに回しておき、押した時にその向きで置く。その状態を変える純関数。
 * - 回しは回した順の並びで持つ(1 つ戻す・表示に使う)。数で打っている途中の回しは別に持ち、予告(仮の姿)と置く向きには入るが、
 *   決めるまで並びには入らない。
 * - 合成の順は置いた後に回す(componentRotation.ts の turnedComponent)と同じ: 後の回しを左から掛ける(q = tₙ · … · t₁)。中心は部品の原点
 *   (置く点)なので、位置は変わらない。1 つの回しの四元数と、360° の倍の判定も、置いた後に回すと同じ関数を使う。
 * - 断る(何も変えずに理由を返す): 角度が有限でない・決める回しが 360° の倍(0 を含む。向きが変わらない)・戻す物や消す物が無い。
 * - 店(componentPickActions.ts)は、点で置く頼みの中にこの値を持つ。頼みが閉じれば(Esc・置いた・道具を閉じた)値も消え、
 *   文書と履歴には入らない。部品のファイルの置く窓は、押した時に移した値を窓の状態に持つ(R-05。settledPlacementRotation)。
 */
import { IDENTITY_QUATERNION, multiplyQuaternion, type Quaternion } from '@pointercad/model';

import { axisTurn, isWholeTurn, type ComponentRotationAxis } from './componentRotation.js';

export interface PlacementTurn {
  /** 回す軸(世界の X・Y・Z)。 */
  readonly axis: ComponentRotationAxis;
  /** 回す角度(度。軸の + の向きから見て反時計回りが +)。 */
  readonly angleDeg: number;
}

export interface PlacementRotation {
  /** 決めた回し(回した順)。 */
  readonly turns: readonly PlacementTurn[];
  /** 数で打っている途中の回し(予告と置く向きに入る。決めるまで並びには無い)。無ければ null。 */
  readonly pending: PlacementTurn | null;
}

export type PlacementRotationUpdate =
  | { readonly ok: true; readonly rotation: PlacementRotation }
  | { readonly ok: false; readonly reason: 'nonFinite' | 'noChange' };

/** 回していない状態(頼みを開いた時・向きを戻した時)。 */
export const NO_PLACEMENT_ROTATION: PlacementRotation = { turns: [], pending: null };

const NOT_FINITE: PlacementRotationUpdate = { ok: false, reason: 'nonFinite' };
const NO_CHANGE: PlacementRotationUpdate = { ok: false, reason: 'noChange' };

/** 回しを 1 つ並びの後ろへ足す(キーの 90°・右クリックの輪)。数で打っている途中の回しはそのまま残す。 */
export function addPlacementTurn(rotation: PlacementRotation, turn: PlacementTurn): PlacementRotationUpdate {
  if (!Number.isFinite(turn.angleDeg)) return NOT_FINITE;
  if (isWholeTurn(turn.angleDeg)) return NO_CHANGE;
  return { ok: true, rotation: { turns: [...rotation.turns, turn], pending: rotation.pending } };
}

/**
 * 数で打っている途中の回しを置き換える(角度を設定する。打つたびに呼ぶ)。打ち始めの 0° も予告としては受ける(決める時に断る)。
 * null で消す(既に無い時は何も変えない)。
 */
export function setPendingPlacementTurn(rotation: PlacementRotation, turn: PlacementTurn | null): PlacementRotationUpdate {
  if (turn === null) return rotation.pending === null ? NO_CHANGE : { ok: true, rotation: { turns: rotation.turns, pending: null } };
  if (!Number.isFinite(turn.angleDeg)) return NOT_FINITE;
  return { ok: true, rotation: { turns: rotation.turns, pending: turn } };
}

/** 数で打っている途中の回しを決めて並びの後ろへ足す(数の欄の Enter)。途中の回しが無い時・360° の倍の時は断る(途中の回しは残る)。 */
export function commitPendingPlacementTurn(rotation: PlacementRotation): PlacementRotationUpdate {
  return rotation.pending === null ? NO_CHANGE : addPlacementTurn({ turns: rotation.turns, pending: null }, rotation.pending);
}

/**
 * 頼みの外へ移す回し(R-05。部品のファイルの置く窓へ移す時): 数で打っている途中の回しは決めて並びへ足す。決められない時(360° の倍。
 * 向きは変わらない)は捨てる。途中の回しが無ければ同じ物。置く向き(placementRotationQuaternion)は変わらない。
 */
export function settledPlacementRotation(rotation: PlacementRotation): PlacementRotation {
  if (rotation.pending === null) return rotation;
  const committed = commitPendingPlacementTurn(rotation);
  return committed.ok ? committed.rotation : { turns: rotation.turns, pending: null };
}

/** 1 つ戻す: 数で打っている途中の回しがあればそれを消し、無ければ最後に決めた回しを外す。どちらも無い時は断る。 */
export function withoutLastPlacementTurn(rotation: PlacementRotation): PlacementRotationUpdate {
  if (rotation.pending !== null) return { ok: true, rotation: { turns: rotation.turns, pending: null } };
  return rotation.turns.length === 0 ? NO_CHANGE : { ok: true, rotation: { turns: rotation.turns.slice(0, -1), pending: null } };
}

/** 向きを戻す: 回しを全部外す。既に回していない時は断る。 */
export function clearedPlacementRotation(rotation: PlacementRotation): PlacementRotationUpdate {
  return rotation.turns.length === 0 && rotation.pending === null ? NO_CHANGE : { ok: true, rotation: NO_PLACEMENT_ROTATION };
}

/** 置く向き(四元数)。決めた回しを回した順に、最後に数で打っている途中の回しを掛ける。回していなければ単位の四元数。 */
export function placementRotationQuaternion(rotation: PlacementRotation): Quaternion {
  const turns = rotation.pending === null ? rotation.turns : [...rotation.turns, rotation.pending];
  return turns.reduce<Quaternion>((current, turn) => multiplyQuaternion(axisTurn(turn.axis, turn.angleDeg), current), IDENTITY_QUATERNION);
}

/** 世界軸 X、Y、Z の順の数値指定を、既存の回しの後に適用する。 */
export function placementRotationWithAngles(rotation: PlacementRotation, angles: readonly [number, number, number]): Quaternion {
  const [x, y, z] = angles;
  const turned = placementRotationQuaternion(rotation);
  if (x === 0 && y === 0 && z === 0) return turned;
  return multiplyQuaternion(axisTurn(2, z % 360), multiplyQuaternion(axisTurn(1, y % 360), multiplyQuaternion(axisTurn(0, x % 360), turned)));
}
