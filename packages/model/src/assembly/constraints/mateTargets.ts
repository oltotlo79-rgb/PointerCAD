/**
 * 合致の対象の解決(
 * FR-603 / FR-609 / FR-329)。
 *
 * 合致(`Mate`)とジョイント(`Joint`)が指しているのは「どのインスタンスの、どの部分形状か」
 * (`MateTarget`)だけである。残差とヤコビアンが要る**世界座標の代表点 `p`、
 * 解析軸上点、代表の向き `n`**と円筒の半径へ直すのがこのファイルの役目。
 *
 * **部品の中の座標を、配置を掛けて世界座標へ直す**。掛けるのは `placementMath.ts` の純関数
 * (`applyPlacementToPoint` / `applyPlacementToDirection`)で、回転行列の式をここへ書き写さない。
 *
 * **例外を投げない**(FR-504、NFR-RE-1「止めずに警告する」)。曲面(球面など)・軸の取れない形・
 * 見つからない部品は、**対象を消さずに理由(日本語の文言)を返す**——過去の失敗(部分形状の
 * 指紋の誤選択)の教訓で、選び直せなかった対象を黙って捨てると利用者が合致を作り直す羽目になる。
 * 文言は断りの表から 1 字も変えずに使う。
 *
 * **カーネルを呼ばない純関数。** 合致を解く呼び出し側は `ResolveMateTargetOptions.subShape`
 * に、`createSubShapeReferenceResolver` の一意一致した `match.geometry` だけを返す関数を渡す。
 * 解析軸上点は保存指紋に無いので、この経路で取り直す。旧指紋だけでも従来の
 * 代表点は返すが、円筒・円錐の重心から解析軸上点を捏造しない。解析軸が無い合致は
 * 残差準備側で missingAxis になる。
 *
 * **指紋から何が取れるか(2026-09-06 実測。`geometry/subShapeRef.ts:47`、
 * `packages/kernel/src/occt/subShapes.ts:97-153, 165-217`):**
 *   - 面: 種類(`surfaceKind`)・面積・**重心**(`position`)・**軸**(`axis`。平らな面は法線、
 *     円柱・円錐・トーラスは軸。球と自由曲面は null)・半径(円柱・円錐・球のみ)。
 *     **向きは指紋にある**が解析軸上点は無いため、再計算済みの幾何から補う。
 *   - 辺: 種類(`curveKind`)・長さ・**重心**(`position`。直線なら中点、**全周の円ならその中心**)・
 *     軸(直線は向き、円・楕円は軸)・半径(円のみ)。
 *   - 頂点: 位置だけ。
 *
 * **頂点の限界(記録):** 頂点の指紋は位置しか持たない。カーネルの選び直し
 * (`matchSubShape.ts` の `scoreVertex`)も**通し番号と位置の 2 つだけ**で採点するため、
 * 上流を変えて番号が動き、かつ頂点そのものも動いた場合は、面・辺(軸・大きさ・種類でも
 * 照合できる)より届きにくい。**頂点どうしの一致(FR-609)を使う合致は、部品の形を大きく
 * 変えると外れやすい**——外れたときは対象を消さずに理由を返す(この関数の約束)。
 */

import { belowMagnitude, withinMagnitude } from '../../numericTolerance.js';
import type { FailureText } from '../../failureText.js';
import type { SubShapeRef } from '../../geometry/subShapeRef.js';
import type { MateSubShapeGeometry } from '../../kernelBridge.js';
import { WORK_PLANES, WORLD_AXIS_DIRECTIONS } from '../../sketch/planeMath.js';
import { addVec3, dotVec3, lengthVec3, normalizeVec3, ORIGIN, scaleVec3, subVec3, type Vec3 } from '../../sketch/vec3.js';
import { sameMateTargetOccurrence } from '../nestedMateTargets.js';
import {
  applyPlacementToDirection,
  applyPlacementToPoint,
  composePlacement,
  type RigidPlacement,
} from '../placementMath.js';
import type { ResolvedAssembly } from '../resolveAssembly.js';
import { relativePlacement } from '../rigidGroups.js';
import type { Mate, MateTarget, OriginElement } from '../types.js';

/**
 * 合致の対象を、残差の側から見た 4 種類へ畳んだもの(`p` と `n`)。
 *
 * `cylinder` を `axis` と分けているのは、**接線合致(tangent)が半径を要る**ため。
 * 半径を持たない軸(直線の辺・部品の 3 軸・円錐の軸)と同じ種類にすると、残差の側で
 * 「半径があるか」を毎回見ることになる。
 */
export type MateTargetKind = 'plane' | 'axis' | 'point' | 'cylinder';

/**
 * 解決した合致の対象(**世界座標**)。長さは mm、向きは長さ 1。
 *
 * `point` は代表点(面・円弧なら重心、直線なら中点、頂点ならその点)、`direction` は代表の向き
 * (面なら法線、軸なら軸の向き)で、`point` に向きが無い(`kind === 'point'`)ときだけ null。
 * `radius` は円筒面と円の辺だけが持つ。
 */
export interface ResolvedMateTarget {
  readonly kind: MateTargetKind;
  readonly point: Vec3;
  /** 解析軸上点(世界座標)。円筒・円錐・円辺では再計算済みの幾何から取得する。 */
  readonly axisOrigin?: Vec3;
  readonly direction: Vec3 | null;
  readonly radius: number | null;
}

/** 対象を解決できなかった理由の区別(FR-504)。画面の文は ui の文言の表が理由ごとに持つ。 */
export type MateTargetErrorCode =
  /** 指しているインスタンスが無い(消された・抑制された・部品の中身が引けない)。 */
  | 'missingComponent'
  /** 部分形状が選び直せない(ボディが消えた、指紋が壊れている)。 */
  | 'missingSubShape'
  /** 合致に使えない面(球面などの曲面)。 */
  | 'unusableFace'
  /** 軸の取れない形(楕円・自由曲線の辺、欠けた円弧)。 */
  | 'missingAxis';

/** 解決の結果。**投げずに戻り値で断る**(FR-504)。 */
export type MateTargetOutcome =
  | { readonly ok: true; readonly target: ResolvedMateTarget }
  | {
    readonly ok: false;
    readonly code: MateTargetErrorCode;
    /** 理由の名(画面に出さない)。 */
    readonly message: string;
    /** 画面の側が理由の表と違う文を出したい時だけ付ける鍵と値。解決の側は付けない。 */
    readonly text?: FailureText;
  };

const FAILURE_TEXTS = {
  missingComponent: { key: 'assembly.error.missingPart', parameters: {} },
  missingSubShape: { key: 'assembly.failure.missingMateTarget', parameters: {} },
  unusableFace: { key: 'assemblyError.curvedFace', parameters: {} },
  missingAxis: { key: 'assemblyError.noAxis', parameters: {} },
} as const satisfies Record<MateTargetErrorCode, FailureText>;

/** 対象を解決できなかった理由の、画面の文の鍵と値。 */
export function mateTargetFailureText(code: MateTargetErrorCode): FailureText {
  return FAILURE_TEXTS[code];
}

/** 解決に添える設定。 */
export interface ResolveMateTargetOptions {
  /**
   * 部分形状の選び直し(スケッチの参照と同じ流儀)。**部品の鍵**(`ResolvedAssembly.partKeys` の値)と
   * 保存された参照を受け取り、**いまの形での指紋と解析軸上点**を返す。選び直せなければ null。
   *
   * 鍵で渡すのはインスタンスの id ではない——同じ部品を 5 個置いても形は 1 つで、
   * 選び直しの答えも 1 つだからである(インスタンスごとに呼ぶと同じ照合を 5 回することになる)。
   *
   * `createSubShapeReferenceResolver` の一意一致だけを使う。ResolvedSubShape は半径・面積・
   * 長さを落とすので使わない。旧callbackの普通の指紋も受け付けるが、解析軸上点の無い
   * 円筒・円錐・円辺は残差の準備で断られる。解析点を文書や指紋の鍵へ保存しない。
   */
  readonly subShape?: (partKey: string, reference: SubShapeRef) => MateSubShapeGeometry | null;
}

/**
 * 向きが定まったとみなす最小の長さ(mm)。`geometry/planeSpec.ts` の `DIRECTION_EPSILON` と
 * 同じ値で、外積・正規化の退化を見る線引きをそろえてある。
 */
const DIRECTION_EPSILON = 1e-9;

/**
 * 円の辺が「全周」かどうかを見るときの、長さの相対誤差。
 *
 * 円の辺の指紋の位置は**重心**(`subShapes.ts` の `buildEdgeInfo`)なので、
 * **全周のときだけ円の中心と一致する**(半円なら中心から `2r/π` ずれる)。ずれた点を軸の上の
 * 点として返すと、同心合致が黙って違う場所へ収束してしまうため、全周でない円弧は断る。
 * OCCT の長さは厳密な曲線の積分(`BRepGProp.LinearProperties`)で相対誤差は 1e-9 の桁、
 * 一方で欠けた円弧は 4 分の 1 でも `0.25` ずれるので、1e-6 は両者をはっきり分ける。
 */
const CIRCLE_LENGTH_TOLERANCE_RATIO = 1e-6;

function refuse(code: MateTargetErrorCode): MateTargetOutcome {
  return { ok: false, code, message: code };
}

function accept(
  kind: MateTargetKind,
  point: Vec3,
  direction: Vec3 | null,
  radius: number | null,
  axisOrigin?: Vec3,
): MateTargetOutcome {
  return {
    ok: true,
    target: { kind, point, direction, radius, ...(axisOrigin === undefined ? {} : { axisOrigin }) },
  };
}

/** 長さ 1 へ揃えた向き。null・長さ 0・NaN は「向きが取れない」として null。 */
function usableDirection(axis: Vec3 | null): Vec3 | null {
  if (axis === null || !axis.every((value) => Number.isFinite(value))) {
    return null;
  }
  return lengthVec3(axis) <= DIRECTION_EPSILON ? null : normalizeVec3(axis);
}

/** 半径として使える数か(0 と負の数は形にならない)。 */
function usableRadius(radius: number | null): radius is number {
  return radius !== null && Number.isFinite(radius) && radius > 0;
}

function isFinitePoint(point: Vec3): boolean {
  return point.every((value) => Number.isFinite(value));
}

/** 円の辺が全周か(重心が中心と一致するのは全周のときだけ)。 */
function isFullCircle(length: number, radius: number): boolean {
  const full = 2 * Math.PI * radius;
  return withinMagnitude(length - full, CIRCLE_LENGTH_TOLERANCE_RATIO * full);
}

/**
 * 面 1 枚を対象へ直す(部品の中の座標のまま)。
 *
 * 取れるのは**平らな面・円筒面・円錐面の軸**(「対象に取れるもの」)で、
 * **球面・トーラス・自由曲面は断る**(「曲面は取れない」)。円錐は半径が場所で
 * 変わる(指紋の `radius` は基準位置の半径)ので、**半径を持たない `axis`** として返す。
 */
function faceTarget(fingerprint: Extract<MateSubShapeGeometry, { kind: 'face' }>): MateTargetOutcome {
  const direction = usableDirection(fingerprint.axis);
  switch (fingerprint.surfaceKind) {
    case 'plane':
      return direction === null
        ? refuse('unusableFace')
        : accept('plane', fingerprint.position, direction, null);
    case 'cylinder':
      return direction === null || !usableRadius(fingerprint.radius)
        ? refuse('unusableFace')
        : accept('cylinder', fingerprint.position, direction, fingerprint.radius, fingerprint.axisOrigin);
    case 'cone':
      return direction === null
        ? refuse('unusableFace')
        : accept('axis', fingerprint.position, direction, null, fingerprint.axisOrigin);
    case 'sphere':
    case 'torus':
    case 'other':
      return refuse('unusableFace');
  }
}

/**
 * 辺 1 本を対象へ直す(部品の中の座標のまま)。
 *
 * まっすぐな辺は中点が軸上。円弧は解析中心が取得できたときだけ全周制限を外す。
 * 旧指紋だけの欠けた円弧・楕円・自由曲線は従来どおり断る。
 */
function edgeTarget(fingerprint: Extract<MateSubShapeGeometry, { kind: 'edge' }>): MateTargetOutcome {
  const direction = usableDirection(fingerprint.axis);
  switch (fingerprint.curveKind) {
    case 'line':
      return direction === null
        ? refuse('missingAxis')
        : accept('axis', fingerprint.position, direction, null, fingerprint.position);
    case 'circle':
      if (direction === null || !usableRadius(fingerprint.radius)) {
        return refuse('missingAxis');
      }
      return fingerprint.axisOrigin !== undefined || isFullCircle(fingerprint.length, fingerprint.radius)
        ? accept('axis', fingerprint.position, direction, fingerprint.radius, fingerprint.axisOrigin)
        : refuse('missingAxis');
    case 'ellipse':
    case 'other':
      return refuse('missingAxis');
  }
}

/** 部分形状 1 つを対象へ直す(部品の中の座標のまま)。 */
function subShapeTarget(fingerprint: MateSubShapeGeometry): MateTargetOutcome {
  if (!isFinitePoint(fingerprint.position)) {
    // 壊れた指紋(NaN・∞)。ここで断らないと NaN がそのままソルバの残差へ流れる。
    return refuse('missingSubShape');
  }
  if (fingerprint.axisOrigin !== undefined && !isFinitePoint(fingerprint.axisOrigin)) {
    return refuse('missingAxis');
  }
  switch (fingerprint.kind) {
    case 'face':
      return faceTarget(fingerprint);
    case 'edge':
      return edgeTarget(fingerprint);
    case 'vertex':
      return accept('point', fingerprint.position, null, null);
  }
}

/**
 * 部品の原点・3 軸・3 平面(基準ジオメトリ、FR-329)を対象へ直す(部品の中の座標のまま)。
 *
 * どれも**部品の原点を通る**ので点は原点。軸の向きと面の法線は既存の固定表
 * (`sketch/planeMath.ts` の `WORLD_AXIS_DIRECTIONS` / `WORK_PLANES`)から引く——
 * 基準の 3 面の法線(`xz` は `(0, −1, 0)`)を 2 か所に書かないため。
 */
function originTarget(element: OriginElement): MateTargetOutcome {
  switch (element) {
    case 'origin':
      return accept('point', ORIGIN, null, null);
    case 'x':
    case 'y':
    case 'z':
      return accept('axis', ORIGIN, WORLD_AXIS_DIRECTIONS[element], null, ORIGIN);
    case 'xy':
    case 'xz':
    case 'yz':
      return accept('plane', ORIGIN, WORK_PLANES[element].normal, null);
  }
}

/** 部品の中の座標を、配置を掛けて世界座標へ直す。 */
function inWorld(placement: RigidPlacement, local: ResolvedMateTarget): ResolvedMateTarget {
  return {
    kind: local.kind,
    point: applyPlacementToPoint(placement, local.point),
    ...(local.axisOrigin === undefined ? {} : {
      axisOrigin: applyPlacementToPoint(placement, local.axisOrigin),
    }),
    // 平行移動は向きを変えない(`placementMath.ts` の約束)。長さ 1 は回転で保たれる。
    direction:
      local.direction === null ? null : applyPlacementToDirection(placement, local.direction),
    radius: local.radius,
  };
}

/** 平行な 2 面の中間の面(1 面目の向きのまま、点を 2 面の点の中点へ)。平行でない・離れていない時は使えない面。 */
function centeredTarget(first: MateTargetOutcome, opposite: MateTargetOutcome): MateTargetOutcome {
  if (!first.ok) return first;
  if (!opposite.ok) return opposite;
  const a = first.target, b = opposite.target;
  if (a.kind !== 'plane' || b.kind !== 'plane' || a.direction === null || b.direction === null
    || !belowMagnitude(1 - Math.abs(dotVec3(a.direction, b.direction)), 1e-8)
    || belowMagnitude(dotVec3(subVec3(a.point, b.point), a.direction), 1e-8)) {
    return refuse('unusableFace');
  }
  return { ok: true, target: { ...a, point: scaleVec3(addVec3(a.point, b.point), 0.5) } };
}

/** 合致の 2 つの対象を解く。対称は B の 2 面の中間、幅は A・B それぞれの 2 面の中間を使い、A の幅が B の溝より広ければ断る。 */
export function resolveMatePair(mate: Mate, resolve: (target: MateTarget) => MateTargetOutcome):
  { readonly a: MateTargetOutcome; readonly b: MateTargetOutcome } {
  const a = resolve(mate.a), b = resolve(mate.b);
  if (mate.kind !== 'width' && mate.kind !== 'symmetric') return { a, b };
  const invalid: MateTargetOutcome = refuse('unusableFace');
  if (mate.oppositeB === undefined || !sameMateTargetOccurrence(mate.oppositeB, mate.b)) return { a, b: invalid };
  const midB = centeredTarget(b, resolve(mate.oppositeB));
  if (mate.kind === 'symmetric') return { a, b: midB };
  if (mate.oppositeA === undefined || !sameMateTargetOccurrence(mate.oppositeA, mate.a)) return { a: invalid, b: midB };
  const midA = centeredTarget(a, resolve(mate.oppositeA));
  if (midA.ok && midB.ok && a.ok && b.ok && a.target.direction !== null && b.target.direction !== null) {
    const tab = Math.abs(dotVec3(subVec3(midA.target.point, a.target.point), a.target.direction));
    const slot = Math.abs(dotVec3(subVec3(midB.target.point, b.target.point), b.target.direction));
    if (tab - slot > 1e-8) return { a: invalid, b: midB };
  }
  return { a: midA, b: midB };
}

/** 相手の部品と、それを直接持つ組立の解決結果。 */
interface PlacedTargetComponent {
  readonly owner: ResolvedAssembly;
  readonly componentId: string;
  readonly placement: RigidPlacement;
}

/**
 * 相手の部品と世界座標での配置。部分組立の中の部品は、解いた木を `path` で下へたどる。どこかの階に無い・抑制された時は null。
 *
 * 呼び出し側が根の配置だけを差し替えた解決結果を渡す事がある(保存の配置での照らしなど)。その時、下の木の配置は前の親で
 * 合成されたままなので、親から見た姿勢を取り出して、今の親へ合成し直す。親が同じなら、合成済みの配置をそのまま使う。
 */
function placedTargetComponent(target: MateTarget, resolved: ResolvedAssembly): PlacedTargetComponent | null {
  let owner = resolved;
  let componentId = target.componentId;
  let placement = resolved.placements.get(componentId);
  if (placement === undefined) return null;
  for (const id of (target.kind === 'subShape' ? target.path : undefined) ?? []) {
    const nested = owner.subAssemblies?.get(componentId);
    const child = nested?.resolved.placements.get(id);
    if (nested === undefined || child === undefined) return null;
    placement = nested.placement === placement ? child : composePlacement(placement, relativePlacement(nested.placement, child));
    owner = nested.resolved;
    componentId = id;
  }
  return { owner, componentId, placement };
}

/**
 * 合致の対象 1 つを世界座標の「点と向き」へ解決する(FR-603、FR-609、FR-329)。
 *
 * 第 2 引数はアセンブリの解決結果まるごと。当初の案は
 * `resolveMateTarget(target, resolvedParts, placements)` の 3 つ組で書いているが、
 * **対象の `componentId` から形へ届くには `partKeys`(インスタンス → 部品の鍵)が要る。**
 * 3 つに割ると呼び出し側が組を作り直すことになり、
 * 別々の解決結果を取り違えて渡せてしまうので、1 つの `ResolvedAssembly` を受け取る形にした。
 *
 * **抑制された部品・消された部品は `placements` に入らない**ので、そのまま「部品が
 * 見つかりません。」になる(投げない。FR-504)。部分組立の中の部品(`path`)も同じ。
 */
export function resolveMateTarget(
  target: MateTarget,
  resolved: ResolvedAssembly,
  options: ResolveMateTargetOptions = {},
): MateTargetOutcome {
  const placed = placedTargetComponent(target, resolved);
  if (placed === null) {
    return refuse('missingComponent');
  }
  const { owner, componentId, placement } = placed;
  if (target.kind === 'origin') {
    // 基準ジオメトリは部品の中身を見ない(原点と 3 軸は文書が無くても決まる)。
    // 部品文書が引けなかったインスタンスでも、置いた場所は分かっているので合致を付けられる。
    const local = originTarget(target.element);
    return local.ok ? { ok: true, target: inWorld(placement, local.target) } : local;
  }

  const partKey = owner.partKeys.get(componentId);
  const part = partKey === undefined ? undefined : owner.parts.get(partKey);
  if (partKey === undefined || part === undefined) {
    // 置いてはあるが中身が引けない(`partKeys` に入らないのはこの場合だけ)。
    return refuse('missingComponent');
  }
  if (!part.liveBodyIds.includes(target.ref.bodyFeatureId)) {
    // 指しているボディが画面に無い(消された・ブーリアンに食われた・上流が失敗した)。
    // ここで断らないと、古い指紋の位置がそのまま世界座標として残差へ流れる。
    return refuse('missingSubShape');
  }
  const fingerprint =
    options.subShape === undefined
      ? target.ref.fingerprint
      : options.subShape(partKey, target.ref);
  if (fingerprint === null) {
    return refuse('missingSubShape');
  }
  const local = subShapeTarget(fingerprint);
  return local.ok ? { ok: true, target: inWorld(placement, local.target) } : local;
}
