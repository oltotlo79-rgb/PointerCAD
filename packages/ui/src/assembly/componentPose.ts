/**
 * 置いた部品の位置と向きを右の欄で打つ(R-10。一覧の L-27)。今は表示だけだった「位置」「向き」を、式で打てる欄にする純関数。
 *
 * - 位置: 世界の X・Y・Z(mm)。式と組立のパラメータが使え、打った式をそのまま配置に残す(変えない座標は今の式のまま)。
 * - 向き: 世界の X 軸・Y 軸・Z 軸のまわりの角度(度)。X、Y、Z の順に回した向き(R = Rz · Ry · Rx)。保存するのは今までどおり
 *   四元数で、角度は欄の中だけの表し方(保存の形は変えない)。角度の欄を変えていない時は、今の四元数をそのまま残す。
 * - 動かすのは選んだ部品と、締結で 1 つの組になった部品(rigidGroupId が同じ物。組ごと同じ相対の姿勢のまま。model の moveComponent)。
 *   組のほかの部品の座標は、動かない座標だけ今の式を残し(部品を回す欄と同じ)、動く座標に式があった部品の数を予告に出す。
 * - 断る(何も変えずに理由を返す): 部品が無い・何も変わらない・動く部品が合致・ジョイントなどに指されている(数。部品を回す・寸法で
 *   動かすと同じ数え方)・組の中のほかの部品が固定。固定した部品そのものは断らない(W-02 と同じ。打った数で動かすのは利用者の操作)。
 * - 部分組立の中の部品へ固定した部品は、保存した配置でなく、画面に出ている所を今の位置と向きとして読む(poseDocument)。
 * - 欄の確定は、予告と同じ入力で計画を作り直し、通った時だけ文書を 1 回入れる(元に戻す 1 回で戻る。commitComponentPose)。
 */
import { evaluateExpression, isNumericLiteral, type ExpressionValue } from '@pointercad/expression';
import {
  assemblyExpressionContext, componentReferenceCount, moveComponent, multiplyQuaternion, normalizeQuaternion, quaternionFromAxisAngle,
  rigidGroupMemberIds, rotateVector, settleAttachedPlacements, withinMagnitude, type AssemblyComponent, type AssemblyDocument,
  type Placement, type Quaternion, type Vec3,
} from '@pointercad/model';

import { displayNumber } from '../sketch/numericInputPresentation.js';
import type { AssemblyView } from '../store/assemblySlice.js';
import { useAppStore } from '../store/useAppStore.js';
import { componentRotationBusy } from './componentRotationOpen.js';

type Triple = readonly [string, string, string];

export interface ComponentPoseDraft {
  /** 位置の入力の文字(X・Y・Z。mm)。 */
  readonly position: Triple;
  /** 向きの入力の文字(X・Y・Z 軸のまわりの角度。度)。 */
  readonly angles: Triple;
}

export type ComponentPoseRejection = 'unknownComponent' | 'noChange' | 'referenced' | 'groupFixed' | 'nonFinitePlacement';

type ComponentPosePlan =
  /** formulaCount: 組のほかの部品のうち、動く座標に入れていた式が数に置き換わる部品の数。 */
  | { readonly ok: true; readonly document: AssemblyDocument; readonly movedIds: readonly string[]; readonly formulaCount: number }
  | { readonly ok: false; readonly reason: ComponentPoseRejection; readonly count: number };

/** 予告: 位置か角度の欄を読めない時は理由。ほかは計画(部品が無い時は計画が理由を持つ)。 */
export interface ComponentPosePreview {
  readonly issue: 'position' | 'angle' | null;
  readonly plan: ComponentPosePlan | null;
}

const X_AXIS: Vec3 = [1, 0, 0];
const Y_AXIS: Vec3 = [0, 1, 0];
const Z_AXIS: Vec3 = [0, 0, 1];
/** 真上・真下を向く(Y の角度が ±90°)とみなす量。この時は X の角度を 0 にして Z の角度へまとめる。 */
const GIMBAL_TOLERANCE = 1e-12;
/** Euclidean distance between equivalent quaternion signs, for floating-point noise only. */
const SAME_ROTATION_TOLERANCE = 1e-12;
/** 組のほかの部品の座標が動かないとみなす量(mm。部品を回す欄と同じ)。動かない座標は今の式を残す。 */
const MOVE_TOLERANCE_MM = 1e-6;
const DEG = Math.PI / 180;
const refused = (reason: ComponentPoseRejection, count = 0): ComponentPosePlan => ({ ok: false, reason, count });
type Angles = readonly [number, number, number];
/** 欄に出す角度の文字(有効 6 桁の表示。計算と保存には angleValues の正確な値を使う)。 */
const angleTexts = (angles: Angles): Triple => [displayNumber(angles[0]).text, displayNumber(angles[1]).text, displayNumber(angles[2]).text];

/**
 * 四元数を、X、Y、Z の順に世界の軸のまわりに回した角度(度。丸めない値)へ。回す行列 R = Rz · Ry · Rx の列は、単位の向きを
 * 回して得る(第 1 列 = R·X、第 2 列 = R·Y、第 3 列 = R·Z)。Y の角度 = asin(−R20)、X = atan2(R21, R22)、Z = atan2(R10, R00)。
 */
function angleValues(rotation: Quaternion): Angles {
  const first = rotateVector(rotation, X_AXIS), second = rotateVector(rotation, Y_AXIS), third = rotateVector(rotation, Z_AXIS);
  const r20 = first[2];
  if (withinMagnitude(Math.abs(r20) - 1, GIMBAL_TOLERANCE)) {
    // X の角度を 0 にすると R01 = −sin Z、R11 = cos Z。
    return [0, -Math.sign(r20) * 90, Math.atan2(-second[0], second[1]) / DEG];
  }
  return [Math.atan2(second[2], third[2]) / DEG, Math.asin(Math.max(-1, Math.min(1, -r20))) / DEG,
    Math.atan2(first[1], first[0]) / DEG];
}

/** X、Y、Z の順に世界の軸のまわりに回す四元数(角度は度)。 */
function rotationFromAngles([x, y, z]: readonly [number, number, number]): Quaternion {
  const turn = (axis: Vec3, angle: number): Quaternion => quaternionFromAxisAngle(axis, angle * DEG);
  return normalizeQuaternion(multiplyQuaternion(turn(Z_AXIS, z), multiplyQuaternion(turn(Y_AXIS, y), turn(X_AXIS, x))));
}

/** 欄が読む文書: 固定した部品の配置を、今の文書の表示が在れば画面に出ている所へ直した物。固定が無ければ同じ文書。 */
export function poseDocument(document: AssemblyDocument, view: AssemblyView | null): AssemblyDocument {
  return view === null || view.sourceDocument !== document ? document : settleAttachedPlacements(document, view.resolved.placements);
}

/** 欄の初め: 今の位置の式と、今の向きの角度。 */
export function componentPoseDraft(component: AssemblyComponent): ComponentPoseDraft {
  const [x, y, z] = component.placement.position;
  return { position: [x.source, y.source, z.source], angles: angleTexts(angleValues(component.placement.rotation)) };
}

function sameRotation(a: Quaternion, b: Quaternion): boolean {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const sign = dot < 0 ? -1 : 1;
  return Math.hypot(a[0] - sign * b[0], a[1] - sign * b[1], a[2] - sign * b[2], a[3] - sign * b[3])
    <= SAME_ROTATION_TOLERANCE;
}

interface ReadPose {
  readonly position: readonly [ExpressionValue, ExpressionValue, ExpressionValue];
  readonly rotation: Quaternion;
}

/**
 * 欄を読む。変えていない位置の欄は今の式の値、角度の欄を 1 つも変えていない時は今の四元数をそのまま使う。1 つでも変えた時、
 * 変えていない角度の欄は表示の文字(有効 6 桁)ではなく今の正確な角度を使う(表示の丸めで向きを変えない。位置の欄と同じ扱い)。
 */
function readPose(document: AssemblyDocument, component: AssemblyComponent, draft: ComponentPoseDraft): ReadPose | 'position' | 'angle' {
  const context = assemblyExpressionContext(document);
  const position: ExpressionValue[] = [];
  for (const [index, source] of draft.position.entries()) {
    const saved = component.placement.position[index];
    if (saved !== undefined && saved.source === source) { position.push(saved); continue; }
    const result = evaluateExpression(source, context);
    if (!result.ok || !Number.isFinite(result.value.value)) return 'position';
    position.push(result.value);
  }
  const [px, py, pz] = position;
  if (px === undefined || py === undefined || pz === undefined) return 'position';
  const exact = angleValues(component.placement.rotation);
  const current = angleTexts(exact);
  if (draft.angles.every((source, index) => source === current[index])) return { position: [px, py, pz], rotation: component.placement.rotation };
  const values: number[] = [];
  for (const [index, source] of draft.angles.entries()) {
    const kept = exact[index];
    if (kept !== undefined && source === current[index]) { values.push(kept); continue; }
    const result = evaluateExpression(source, context);
    if (!result.ok || !Number.isFinite(result.value.value)) return 'angle';
    values.push(result.value.value);
  }
  return { position: [px, py, pz], rotation: rotationFromAngles([values[0] ?? 0, values[1] ?? 0, values[2] ?? 0]) };
}

interface KeptFollower {
  readonly placement: Placement;
  /** 動く座標に入れていた式が数に置き換わるか。 */
  readonly formulaLost: boolean;
}

/** 組のほかの部品 1 つの、moveComponent が数で書いた位置のうち、動かない座標を今の式に戻した物。 */
function keptFollower(before: AssemblyComponent, moved: Placement): KeptFollower {
  let formulaLost = false;
  const keep = (axis: 0 | 1 | 2): ExpressionValue => {
    const saved = before.placement.position[axis], next = moved.position[axis];
    if (withinMagnitude(next.value - saved.value, MOVE_TOLERANCE_MM)) return saved;
    if (!isNumericLiteral(saved.source)) formulaLost = true;
    return next;
  };
  return { placement: { ...moved, position: [keep(0), keep(1), keep(2)] }, formulaLost };
}

/** 組のほかの部品の動かない座標に今の式を残した文書と、式が数に置き換わる部品の数。 */
function keepFollowerFormulas(before: AssemblyDocument, next: AssemblyDocument, componentId: string, movedIds: readonly string[]):
{ readonly document: AssemblyDocument; readonly formulaCount: number } {
  let formulaCount = 0;
  const components = next.components.map((candidate) => {
    const old = before.components.find((entry) => entry.id === candidate.id);
    if (candidate.id === componentId || !movedIds.includes(candidate.id) || old === undefined) return candidate;
    const kept = keptFollower(old, candidate.placement);
    if (kept.formulaLost) formulaCount++;
    return { ...candidate, placement: kept.placement };
  });
  return { document: { ...next, components }, formulaCount };
}

/** 欄の予告。確定はこれと同じ入力で作り直した計画が通る時だけ文書を入れる。 */
export function previewComponentPose(document: AssemblyDocument, componentId: string, draft: ComponentPoseDraft): ComponentPosePreview {
  const component = document.components.find((candidate) => candidate.id === componentId);
  if (component === undefined) return { issue: null, plan: refused('unknownComponent') };
  const pose = readPose(document, component, draft);
  if (pose === 'position' || pose === 'angle') return { issue: pose, plan: null };
  const unchanged = pose.position.every((value, index) => value === component.placement.position[index])
    && sameRotation(pose.rotation, component.placement.rotation);
  if (unchanged) return { issue: null, plan: refused('noChange') };
  const movedIds = rigidGroupMemberIds(document, component.id);
  // 組の中の締結の記録は組ごと動くので指し先として数えない(部品を回すと同じ)。
  const referenced = componentReferenceCount({ ...document, boltedJoints: undefined }, movedIds);
  if (referenced > 0) return { issue: null, plan: refused('referenced', referenced) };
  const next = moveComponent(document, component.id, pose);
  // moveComponent は組の中のほかの部品が固定の時だけ、元の文書をそのまま返す。
  if (next === document) return { issue: null, plan: refused('groupFixed') };
  const kept = keepFollowerFormulas(document, next, component.id, movedIds);
  const finite = kept.document.components.every((candidate, index) => candidate === document.components[index]
    || (candidate.placement.position.every(({ value }) => Number.isFinite(value))
      && candidate.placement.rotation.every(Number.isFinite)));
  if (!finite) return { issue: null, plan: refused('nonFinitePlacement') };
  return { issue: null, plan: { ok: true, document: kept.document, movedIds, formulaCount: kept.formulaCount } };
}

/**
 * 欄の確定。描いた時の文書が今の文書で、ほかの操作の途中でない時に、予告と同じ入力で計画を作り直し、通った時だけ文書を
 * 1 回入れて部品を選び直す(元に戻す 1 回で戻る)。入れた時は true。
 */
export function commitComponentPose(document: AssemblyDocument, componentId: string, draft: ComponentPoseDraft): boolean {
  const state = useAppStore.getState();
  if (componentRotationBusy(state) || state.assembly !== document) return false;
  const plan = previewComponentPose(poseDocument(document, state.assemblyView), componentId, draft).plan;
  if (plan === null || !plan.ok) return false;
  state.applyAssembly(plan.document);
  useAppStore.getState().setSelection([componentId]);
  return true;
}
