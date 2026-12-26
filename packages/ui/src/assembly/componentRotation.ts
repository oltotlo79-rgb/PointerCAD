/**
 * 部品を回す(N-30 の F22。参考の組立 CAD の「回転」は考え方だけを借りる)。選んだ部品 1 つ(アルミフレーム・鋼材・機械要素・
 * 部品のファイル・部分組立のどれでも同じ)を、回す中心を通る世界の X・Y・Z の軸の 1 つのまわりに、打った角度(度。軸の + の向きから
 * 見て反時計回りが +)だけ回す。次の文書を作るだけの純関数と、欄の予告(寸法で動かす dimensionMoveDraft.ts と同じ形)。
 *
 * - 回す中心: 部品の中心(世界の X・Y・Z の向きに沿って測った範囲の中央。寸法で動かすと同じ partExtentAlong.ts の測り方で、式で測れない
 *   形は表示の網の値と誤差)か、部品の原点(部品の座標の原点 = 配置の位置)。
 * - 動かすのは選んだ部品と、締結で 1 つの組になった部品(rigidGroupId が同じ物。組ごと同じ中心・軸・角度で回る)。
 *   向きは q' = q回す · q、位置は p' = c + R回す (p − c)(c は回す中心)。位置は値が変わる座標だけを数に置き換える(変わらない座標の
 *   式はそのまま。式が消える座標は予告に出す)。
 * - 断る(何も変えずに理由を返す): 部品が無い・角度か中心が有限でない・角度が 360° の倍(向きが変わらない)・動く部品が
 *   合致・ジョイントなどに指されている(数。組の中の締結の記録は組ごと回るので数えない。寸法で動かすと同じ数え方)。
 *   固定した部品は断らずに回し、固定はそのまま残す(固定はドラッグと拘束の解で動かさない印。打った数で回すのは利用者の操作)。
 * - 付属(端のキャップ・座金とナットなど)は、店が文書を入れる時に本体の今の端へ付け直す(assemblyDocumentActions.ts の withSyncedAccessories)。
 * - 1 回だけ回し、拘束は残さない(残す時は角度の合致)。保存の形は変えない(配置の向きは前から四元数で持つ)。
 */
import { evaluateExpression, expressionValueFromNumber, isNumericLiteral, type ExpressionValue } from '@pointercad/expression';
import {
  addVec3, assemblyExpressionContext, componentReferenceCount, multiplyQuaternion, quaternionFromAxisAngle, rigidGroupMemberIds, rotateVector,
  settleAttachedPlacements, subVec3, withinMagnitude, type AssemblyComponent, type AssemblyDocument, type Quaternion, type Vec3,
} from '@pointercad/model';

import type { AssemblyView } from '../store/assemblySlice.js';
import { partExtentsAlong } from './partExtentAlong.js';

export type ComponentRotationAxis = 0 | 1 | 2;
export type ComponentRotationPivot = 'center' | 'origin';
export const COMPONENT_ROTATION_AXES: readonly ComponentRotationAxis[] = [0, 1, 2];
export const COMPONENT_ROTATION_PIVOTS: readonly ComponentRotationPivot[] = ['center', 'origin'];

export type ComponentRotationRejection = 'unknownComponent' | 'nonFinite' | 'noChange' | 'referenced';

export type ComponentRotationPlan =
  | { readonly ok: true; readonly document: AssemblyDocument; readonly movedIds: readonly string[];
    /** 数で書き換える座標(動く部品のどれかで値が変わる座標。X・Y・Z の順)。 */
    readonly rewrittenAxes: readonly ComponentRotationAxis[];
    /** そのうち、動く部品のどれかに式を入れていた座標(式が消えて数になる)。 */
    readonly formulaAxes: readonly ComponentRotationAxis[] }
  | { readonly ok: false; readonly reason: ComponentRotationRejection; readonly count: number };

interface ComponentRotationRequest {
  readonly componentId: string;
  readonly axis: ComponentRotationAxis;
  /** 回す角度(度)。 */
  readonly angleDeg: number;
  /** 回す中心(世界の座標、mm)。 */
  readonly pivot: Vec3;
}

/** 座標の値が変わらないとみなす量(mm)。寸法で動かすと同じ桁。 */
const MOVE_TOLERANCE_MM = 1e-6;
/** 360° の倍とみなす、余りの大きさ(度)。 */
const WHOLE_TURN_TOLERANCE_DEG = 1e-9;
const ROUNDING = 1e6;
const FULL_TURN_DEG = 360;
const refused = (reason: ComponentRotationRejection, count = 0): ComponentRotationPlan => ({ ok: false, reason, count });
const unitOf = (axis: ComponentRotationAxis): Vec3 => [axis === 0 ? 1 : 0, axis === 1 ? 1 : 0, axis === 2 ? 1 : 0];

/** mm の 1e-6 の桁へ丸める(−0 は 0)。 */
function rounded(value: number): number {
  const result = Math.round(value * ROUNDING) / ROUNDING;
  return result === 0 ? 0 : result;
}

/** 角度が 360° の倍か(余りを [0, 360) へ寄せて、0 か 360 と許容差の中で一致するか)。置く前の回し(placementRotation.ts)も使う。 */
export function isWholeTurn(angleDeg: number): boolean {
  const remainder = ((angleDeg % FULL_TURN_DEG) + FULL_TURN_DEG) % FULL_TURN_DEG;
  return withinMagnitude(remainder, WHOLE_TURN_TOLERANCE_DEG) || withinMagnitude(remainder - FULL_TURN_DEG, WHOLE_TURN_TOLERANCE_DEG);
}

/** 世界の軸 1 つのまわりに角度(度)だけ回す四元数(置いた後に回す・置く前の回しの両方)。 */
export function axisTurn(axis: ComponentRotationAxis, angleDeg: number): Quaternion {
  return quaternionFromAxisAngle(unitOf(axis), (angleDeg * Math.PI) / 180);
}

interface Turned {
  readonly component: AssemblyComponent;
  readonly rewritten: readonly ComponentRotationAxis[];
  readonly formula: readonly ComponentRotationAxis[];
}

/** 部品 1 つを、中心 pivot を通る軸のまわりに turn だけ回す。値が変わる座標だけを数に置き換える。 */
function turnedComponent(component: AssemblyComponent, turn: Quaternion, pivot: Vec3): Turned {
  const position = component.placement.position;
  const before: Vec3 = [position[0].value, position[1].value, position[2].value];
  const after = addVec3(pivot, rotateVector(turn, subVec3(before, pivot)));
  const rewritten = COMPONENT_ROTATION_AXES.filter((axis) => !withinMagnitude(after[axis] - before[axis], MOVE_TOLERANCE_MM));
  const write = (axis: ComponentRotationAxis): ExpressionValue =>
    (rewritten.includes(axis) ? expressionValueFromNumber(rounded(after[axis])) : position[axis]);
  return {
    component: { ...component, placement: { position: [write(0), write(1), write(2)],
      rotation: multiplyQuaternion(turn, component.placement.rotation) } },
    rewritten, formula: rewritten.filter((axis) => !isNumericLiteral(position[axis].source)),
  };
}

/** 部品を回す計画。作れない時は何も変えずに理由を返す。 */
function planComponentRotation(document: AssemblyDocument, request: ComponentRotationRequest): ComponentRotationPlan {
  const component = document.components.find((candidate) => candidate.id === request.componentId);
  if (component === undefined) return refused('unknownComponent');
  if (!Number.isFinite(request.angleDeg) || !request.pivot.every((value) => Number.isFinite(value))) return refused('nonFinite');
  if (isWholeTurn(request.angleDeg)) return refused('noChange');
  const movedIds = rigidGroupMemberIds(document, component.id);
  const moved = document.components.filter((candidate) => movedIds.includes(candidate.id));
  // 組の中の締結の記録は組ごと回るので指し先として数えない(組の外の合致・ジョイントなどは数える)。
  const referenced = componentReferenceCount({ ...document, boltedJoints: undefined }, movedIds);
  if (referenced > 0) return refused('referenced', referenced);
  const turn = axisTurn(request.axis, request.angleDeg);
  const turned = new Map(moved.map((candidate) => [candidate.id, turnedComponent(candidate, turn, request.pivot)] as const));
  const union = (pick: (entry: Turned) => readonly ComponentRotationAxis[]): readonly ComponentRotationAxis[] =>
    COMPONENT_ROTATION_AXES.filter((axis) => [...turned.values()].some((entry) => pick(entry).includes(axis)));
  return { ok: true, movedIds, rewrittenAxes: union((entry) => entry.rewritten), formulaAxes: union((entry) => entry.formula),
    document: { ...document, components: document.components.map((candidate) => turned.get(candidate.id)?.component ?? candidate) } };
}

/** 中心を測るのに使う表示の欄(寸法で動かすと同じ: 部品の形の鍵と配置、形ごとのボディ。古い表示かを見る元の文書)。 */
type RotationView = Pick<AssemblyView, 'bodies' | 'sourceDocument'>
  & { readonly resolved: Pick<AssemblyView['resolved'], 'partKeys' | 'placements'> };

interface RotationCenter {
  readonly point: Vec3;
  /** 中心の誤差の上限(mm。式で測れない形を表示の網で測った端を使った時だけ 0 より大きい)。 */
  readonly errorMm: number;
}

/** 回す中心。部品の中心は世界の X・Y・Z の向きに沿った範囲の中央(測れない時は null)、部品の原点は配置の位置。 */
function rotationCenter(document: AssemblyDocument, view: RotationView, component: AssemblyComponent,
  pivot: ComponentRotationPivot): RotationCenter | null {
  if (pivot === 'origin') {
    const [x, y, z] = component.placement.position;
    return { point: [x.value, y.value, z.value], errorMm: 0 };
  }
  const centers: number[] = [];
  let errorMm = 0;
  for (const axis of COMPONENT_ROTATION_AXES) {
    const extent = partExtentsAlong(document, view, unitOf(axis), [component.id]).get(component.id);
    if (extent === undefined) return null;
    centers.push((extent.low + extent.high) / 2);
    errorMm = Math.max(errorMm, ((extent.lowErrorMm ?? 0) + (extent.highErrorMm ?? 0)) / 2);
  }
  return { point: [centers[0] ?? NaN, centers[1] ?? NaN, centers[2] ?? NaN], errorMm };
}

export interface ComponentRotationDraft {
  readonly axis: ComponentRotationAxis;
  readonly pivot: ComponentRotationPivot;
  /** 角度の入力の文字(度。式と組立のパラメータが使える)。 */
  readonly angle: string;
}

/** 欄の初め: Z 軸のまわりに、部品の中心で 90°。 */
export const INITIAL_COMPONENT_ROTATION_DRAFT: ComponentRotationDraft = { axis: 2, pivot: 'center', angle: '90' };

/**
 * 予告: 表示が古い・部品の中心を測れない(形の無い部品)・角度を読めない時は理由。ほかは中心と計画
 * (部品が文書に無い時は中心なしで、計画が理由を持つ)。
 */
export interface ComponentRotationPreview {
  readonly issue: 'stale' | 'noCenter' | 'angle' | null;
  readonly center: RotationCenter | null;
  readonly plan: ComponentRotationPlan | null;
}

/**
 * 欄の予告。確定はこれと同じ入力で作り直した計画が通る時だけ文書を入れる。部分組立の中の部品へ固定した部品は、保存した配置で
 * なく画面に出ている所から回す。
 */
export function previewComponentRotation(saved: AssemblyDocument, view: RotationView, componentId: string,
  draft: ComponentRotationDraft): ComponentRotationPreview {
  if (view.sourceDocument !== saved) return { issue: 'stale', center: null, plan: null };
  const document = settleAttachedPlacements(saved, view.resolved.placements);
  const component = document.components.find((candidate) => candidate.id === componentId);
  if (component === undefined) return { issue: null, center: null, plan: refused('unknownComponent') };
  const center = rotationCenter(document, view, component, draft.pivot);
  if (center === null) return { issue: 'noCenter', center: null, plan: null };
  const result = evaluateExpression(draft.angle, assemblyExpressionContext(document));
  if (!result.ok || !Number.isFinite(result.value.value)) return { issue: 'angle', center, plan: null };
  return { issue: null, center,
    plan: planComponentRotation(document, { componentId, axis: draft.axis, angleDeg: result.value.value, pivot: center.point }) };
}
