/**
 * 外形のサイズ変更(N-30 の F17。統括の決定 2026-12-01): 伸縮の窓の「外形を目標の値に」の欄の純関数と、外形の測り。
 * - 今の外形は、組立の外形(N-30 の F10。assemblyStability.ts の componentReachSteps と mergeOutline)と同じ測り方: 抑制していない
 *   部品を表示と同じ展開(assemblyStabilityRun.ts の stabilityScene)で葉の部品にし、部品の向きに沿った範囲を世界の X・Y・Z で足し合わせる。
 *   配置は解いた配置(伸縮の計画が部品を分ける外接箱 assemblyPartBoxes と同じ配置)。
 * - 量 = 目標 − 今の外形の向きの軸の幅(X は W・Y は D・Z は H)を mm の 1e-6 に丸めた値。面の位置と向きは伸縮の今の欄のまま。
 * - 伸ばした後の外形は、今の部品ごとの範囲に計画を当てた見込みで確かめる(形を作り直さない): 計画の動く部品(根の部品。入れ子の組は
 *   中の部品を合わせた範囲)は向きの軸の範囲を d·量 だけずらし、伸び縮みする部材は向こうの端だけを動かす(部材は向きと平行なので、
 *   ほかの軸の範囲は変わらない)。見込みの幅が目標と許容差(SKETCH_TOLERANCE_MM。正本の withinMagnitude)の内で合う時だけ確定できる。
 * - 理由の符号: 'target'(目標が読めない・正でない)・'noOutline'(形のある部品が無い・測れなかった)・'partial'(外形に入っていない
 *   部品が在る。目標の値が組立の全体の外形と言えない)・'noMember'(計画は通るが伸び縮みする部材が 0 本)・'mismatch'(見込みが目標と
 *   合わない。面のすぐ向こうの部品が量だけ戻って外形の端を越える時や、入れ子の組が原点の側で分けられる時に起きる)。伸縮が断る時は
 *   model の計画の理由のまま。文は画面の側の一覧。
 * - 範囲の測りは重いので、表示(view)ごとに 1 回だけ、主スレッドを譲りながら測る(組立の外形の流れと同じ 16 ms の目安)。結果は保存しない。
 *   待つのはこのファイルだけ(requestStretchOutline が測り終えた時に店の口を呼ぶ。店は待たずに、呼ばれた時に同期で予告を作り直す)。
 */
import {
  addVec3, scaleVec3, SKETCH_TOLERANCE_MM, withinMagnitude, type AssemblyDocument, type MemberStretchDirection, type MemberStretchPlan,
  type RigidPlacement, type Vec3,
} from '@pointercad/model';

import type { AssemblyView } from '../store/assemblySlice.js';
import { flattenAssemblyGeometry } from '../viewport/createAssemblyLayer.js';
import { componentReachSteps, mergeOutline, type AssemblyOutline, type ComponentReach, type StabilitySteps } from './assemblyStability.js';
import { stabilityScene } from './assemblyStabilityRun.js';

/** 1 回で続けて回す時間の目安(ms。組立の外形の流れ assemblyStabilityRun.ts の SLICE_BUDGET_MS と同じ値。50 ms を超える塊を作らない)。 */
const SLICE_BUDGET_MS = 16;
/** 量を丸める桁(mm の 1e-6。伸縮の計画 memberStretch.ts の丸めと同じ)。 */
const ROUNDING = 1e6;
const UNIT: readonly [Vec3, Vec3, Vec3] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
/** 向きの軸(0 = X・1 = Y・2 = Z)と符号。 */
const AXIS_OF: Readonly<Record<MemberStretchDirection, { readonly index: 0 | 1 | 2; readonly sign: 1 | -1 }>> = {
  '+x': { index: 0, sign: 1 }, '-x': { index: 0, sign: -1 }, '+y': { index: 1, sign: 1 },
  '-y': { index: 1, sign: -1 }, '+z': { index: 2, sign: 1 }, '-z': { index: 2, sign: -1 },
};

/** 今の組立の部品ごとの範囲と外形(表示ごとに 1 回だけ測る)。 */
export interface StretchOutlineMeasure {
  /** 根の部品の id → 世界の X・Y・Z の範囲(入れ子の組は中の部品を合わせた範囲)。形の無い部品は入らない。 */
  readonly reaches: ReadonlyMap<string, ComponentReach>;
  readonly outline: AssemblyOutline | null;
  /** 外形に入っていない部品の数(展開できない部品・形の無い部品)。0 でなければ外形はそれを含まない値。 */
  readonly excluded: number;
}

export type StretchOutlineReason = 'target' | 'noOutline' | 'partial' | 'noMember' | 'mismatch';

/** 外形を目標の値にする時の、向きの軸・今の幅・目標・量・見込みと理由(理由が null の時だけ確定できる)。 */
export interface StretchOutlineCheck {
  readonly axis: 0 | 1 | 2;
  readonly current: number | null;
  readonly target: number | null;
  readonly amount: number | null;
  /** 計画を当てた見込みの幅(計画が通らない・部材が無い時は null)。 */
  readonly predicted: number | null;
  /** 式で測れない形(自由な曲面など)を網で測った近い値か。 */
  readonly approximate: boolean;
  readonly excluded: number;
  readonly reason: StretchOutlineReason | null;
}

/** 目標から量を出せた時の値(出せない時は理由つきの照らし)。 */
export type StretchOutlineStart =
  | { readonly ok: true; readonly axis: 0 | 1 | 2; readonly current: number; readonly target: number; readonly amount: number }
  | { readonly ok: false; readonly check: StretchOutlineCheck };

/** 測りの結果を受ける店の口。isCurrent が偽になったら止める(窓を閉じた・表示が替わった)。 */
interface StretchOutlineListener {
  readonly isCurrent: () => boolean;
  /** 測り終えた(measuredStretchOutline(view) で読める)。 */
  readonly measured: () => void;
  /** isCurrent が偽になって止めた(途中の結果は残さない)。 */
  readonly stopped: () => void;
  /** 測りが例外で終わった。 */
  readonly failed: () => void;
}

/**
 * 今の組立の部品ごとの範囲と外形を、止まりながら測る手順。葉の部品ごとに範囲を測り(大きな網の部品は途中でも止まる)、
 * 根の部品ごとに合わせる(伸縮の計画が動かすのは根の部品)。
 */
function* stretchOutlineSteps(document: AssemblyDocument, view: Pick<AssemblyView, 'bodies' | 'resolved'>): StabilitySteps<StretchOutlineMeasure> {
  const scene = stabilityScene(document, view.resolved, view.resolved.placements, new Map<string, ReadonlyMap<string, RigidPlacement>>());
  const roots = flattenAssemblyGeometry(document, view.resolved).occurrencePaths;
  const leaves = { bodies: view.bodies, resolved: { partKeys: scene.partKeys, placements: scene.placements } };
  const byRoot = new Map<string, ComponentReach[]>();
  let shapeless = 0;
  for (const leaf of scene.document.components) {
    const reach = yield* componentReachSteps(scene.document, leaves, leaf.id);
    if (reach === null) shapeless += 1;
    else {
      const root = roots?.get(leaf.id)?.[0] ?? leaf.id;
      const list = byRoot.get(root) ?? [];
      list.push(reach);
      byRoot.set(root, list);
    }
    yield undefined;
  }
  const reaches = new Map<string, ComponentReach>();
  for (const [id, list] of byRoot) {
    const merged = mergeOutline(list);
    if (merged !== null) reaches.set(id, merged);
  }
  return { reaches, outline: mergeOutline([...reaches.values()]), excluded: scene.unresolved + shapeless };
}

/** 測れなかった時に予告へ渡す、部品も外形も無い結果(理由 'noOutline' になる)。 */
export const UNMEASURED_STRETCH_OUTLINE: StretchOutlineMeasure = { reaches: new Map<string, ComponentReach>(), outline: null, excluded: 0 };

/** 測り終えた表示の結果と、測っている途中の表示(同じ表示を 2 回測らない)。表示が替われば古い結果は使わない。 */
const measured = new WeakMap<AssemblyView, StretchOutlineMeasure>();
const pending = new WeakMap<AssemblyView, Promise<StretchOutlineMeasure | null>>();

/** その表示で測り終えた外形(まだなら undefined)。 */
export function measuredStretchOutline(view: AssemblyView): StretchOutlineMeasure | undefined {
  return measured.get(view);
}

/** 手順を、時間の目安を超えるたびに次の時刻の仕事へ譲りながら最後まで進める。isCurrent が偽になったら null(途中の結果は残さない)。 */
async function measureOnce(document: AssemblyDocument, view: AssemblyView, isCurrent: () => boolean): Promise<StretchOutlineMeasure | null> {
  const steps = stretchOutlineSteps(document, view);
  let started = performance.now();
  for (;;) {
    if (!isCurrent()) return null;
    const next = steps.next();
    if (next.done === true) {
      measured.set(view, next.value);
      return next.value;
    }
    if (performance.now() - started > SLICE_BUDGET_MS) {
      await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
      started = performance.now();
    }
  }
}

/**
 * 表示 view(文書 document から作った物)の部品ごとの範囲と外形を譲りながら測り、終わったら listener の口を呼ぶ(呼ぶ側は待たない)。
 * 測り終えていれば、すぐに measured を呼ぶ。同じ表示を測っている途中なら、その測りの終わりを受ける(2 回測らない)。
 */
export function requestStretchOutline(document: AssemblyDocument, view: AssemblyView, listener: StretchOutlineListener): void {
  if (measured.has(view)) {
    listener.measured();
    return;
  }
  let task = pending.get(view);
  if (task === undefined) {
    task = measureOnce(document, view, listener.isCurrent).finally(() => { pending.delete(view); });
    pending.set(view, task);
  }
  void task.then((result) => { if (result === null) listener.stopped(); else listener.measured(); }, () => { listener.failed(); });
}

/**
 * 目標(読めない時は null)から量を出す。外形が無い → 'noOutline'、外形に入っていない部品が在る → 'partial'(目標の値が全体の外形と
 * 言えない。量の欄からの伸縮は今のまま)、目標が正でない → 'target'。
 */
export function outlineAmount(measure: StretchOutlineMeasure, direction: MemberStretchDirection, target: number | null): StretchOutlineStart {
  const axis = AXIS_OF[direction].index;
  const current = measure.outline === null ? null : measure.outline.size[axis];
  const refused = (reason: StretchOutlineReason): StretchOutlineStart => ({ ok: false, check: { axis, current, target, amount: null,
    predicted: null, approximate: measure.outline?.approximate ?? false, excluded: measure.excluded, reason } });
  if (current === null) return refused('noOutline');
  if (measure.excluded > 0) return refused('partial');
  if (target === null || !(target > 0)) return refused('target');
  return { ok: true, axis, current, target, amount: Math.round((target - current) * ROUNDING) / ROUNDING };
}

/** 部品の範囲の向きの軸の端を low・high だけずらした範囲。 */
function shiftedReach(reach: ComponentReach, axis: 0 | 1 | 2, low: number, high: number): ComponentReach {
  return { ...reach, min: addVec3(reach.min, scaleVec3(UNIT[axis], low)), max: addVec3(reach.max, scaleVec3(UNIT[axis], high)) };
}

/**
 * 計画 plan を今の部品ごとの範囲に当てた見込みの外形の幅と、目標との照らし。計画が断る時は外形の理由を付けない(計画の理由を出す)。
 */
export function outlineCheck(measure: StretchOutlineMeasure, direction: MemberStretchDirection,
  start: Extract<StretchOutlineStart, { readonly ok: true }>, plan: MemberStretchPlan): StretchOutlineCheck {
  const { index, sign } = AXIS_OF[direction];
  const base = { axis: index, current: start.current, target: start.target, amount: start.amount,
    approximate: measure.outline?.approximate ?? false, excluded: measure.excluded };
  if (!plan.ok) return { ...base, predicted: null, reason: null };
  if (plan.stretched.length === 0) return { ...base, predicted: null, reason: 'noMember' };
  const delta = sign * start.amount;
  const moved = new Set(plan.moved), stretched = new Set(plan.stretched.map((member) => member.componentId));
  // 伸び縮みする部材は向こうの端だけが動く(+ の向きは範囲の大きい側、− の向きは小さい側)。
  const reaches = [...measure.reaches].map(([id, reach]) => (moved.has(id) ? shiftedReach(reach, index, delta, delta)
    : stretched.has(id) ? shiftedReach(reach, index, sign < 0 ? delta : 0, sign > 0 ? delta : 0) : reach));
  const outline = mergeOutline(reaches);
  const predicted = outline === null ? null : outline.size[index];
  const fits = predicted !== null && withinMagnitude(predicted - start.target, SKETCH_TOLERANCE_MM);
  return { ...base, predicted, reason: fits ? null : 'mismatch' };
}
