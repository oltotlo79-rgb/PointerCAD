/**
 * 選択から加工フィーチャー(穴・ねじ穴・R 面取り・C 面取り・直線/円形パターン)を
 * 作る純関数。
 *
 * `packages/ui/src/solid/solidCommands.ts`と同じ流儀に揃える。ストアにも DOM にも
 * 触れない純関数だけを置き、操作の判断を Node の単体検査で固定できるようにする。
 * 文書は不変で、確定できないときは元の文書を
 * そのまま返す(FR-504、NFR-UX-5)。
 *
 * **ばね(`commitSpring`)はここに置かない。** ばねは対象を消費しない「作る」フィーチャーで
 * 加工ではない。`solidCommands.ts` が持つ。
 *
 * **要素の種類の判定は id の接頭辞ではなく文書・一覧への所属で行う**。
 * 部分形状も同じで、`bodies`(カーネルが返した
 * 立体の一覧)に載っているかで判定する。`solidCommands.ts` の `faceRefById` と同じ書き方を使う。
 */

import { planarBasisForReference } from './planarHoleInput.js';
import { faceOfEdgePair } from './edgeDistanceHoleInput.js';
import { exactExpressionValueFromNumber, expressionValueFromNumber, type ExpressionValue } from '@pointercad/expression';
import {
  appendSolid,
  DEFAULT_CHAMFER_ANGLE_DEGREES,
  DEFAULT_CHAMFER_DISTANCE_MM,
  DEFAULT_CIRCULAR_PATTERN_COUNT,
  DEFAULT_COUNTERBORE_DEPTH_MM,
  DEFAULT_COUNTERBORE_DIAMETER_MM,
  DEFAULT_COUNTERSINK_ANGLE_DEGREES,
  DEFAULT_COUNTERSINK_DIAMETER_MM,
  DEFAULT_FILLET_RADIUS_END_MM,
  DEFAULT_FILLET_RADIUS_MM,
  DEFAULT_HOLE_DEPTH_MM,
  DEFAULT_HOLE_DIAMETER_MM,
  DEFAULT_PATTERN_COUNT,
  DEFAULT_PATTERN_SPACING_MM,
  DEFAULT_THREAD_DESIGNATION,
  dedupeSubShapeRefs,
  findMetricThread,
  findSolid,
  isPatternSource,
  isSamePoint,
  liveBodyIds,
  MAX_PATTERN_COUNT,
  metricThreadPitch,
  nextSolidId,
  nextSolidName,
  threadMinorDiameter,
  type ChamferFeature,
  type ChamferSize,
  type FilletFeature,
  type HoleDepth,
  type HoleEntry,
  type HoleFeature,
  type PartDocument,
  type PatternDirection,
  type PatternFeature,
  type PatternPlacement,
  type SketchFeature,
  type SketchPointRef,
  type SubShapeRef,
  type ThreadHoleFeature,
  type ThreadRepresentation,
  type ThreadSeries,
} from '@pointercad/model';

import type { MessageKey } from '../i18n/t.js';
import { featureIdOf } from '../sketch/featureSummary.js';
import type { SolidInputCommit } from '../sketch/numericInput.js';

import { findSketchFeatureAt } from './sketchRefs.js';
import type { SolidCommandOutcome, SolidToolReadiness } from './solidCommands.js';
import {
  commonBodyIdOf,
  parseSubShapeId,
  selectedBodyIds,
  selectedSubShapeRefs,
  subShapeElementId,
  subShapeRefOf,
  type SubShapeBody,
} from './subShapeSelection.js';

/**
 * 加工の道具(ツールバー「加工」区画の 6 個)。
 * `SolidToolId`(numericInput.ts)から「対象のボディを 1 つ加工する・パターンで並べる」
 * 6 種類だけに絞った型。押し出し・回転・縫合・ばねは対象を消費しない別枠なので
 * `machiningToolReadiness` の対象にしない。
 *
 * 当初の宣言は `machiningToolReadiness(context, tool: SolidToolId)` だが、
 * `SolidToolId` は加工でない道具(押し出し・回転・縫合・ばね)も含むため、switch を
 * 網羅すると「押せない」以外に書きようのない枝が残る。ここでは実装を正とし、専用の
 * 絞り込んだ型を使う。
 */
export type MachiningToolId =
  | 'hole'
  | 'threadHole'
  | 'fillet'
  | 'chamfer'
  | 'linearPattern'
  | 'circularPattern'
  | 'curvePattern';

/** 加工のコマンドが必要とする文脈。 */
export interface MachiningContext {
  readonly document: PartDocument;
  /**
   * カーネルが返した立体の一覧。指紋を作るのに要る。
   *
   * 当初の宣言は `readonly SolidBody[]`(`@pointercad/model` の型)だが、`SolidBody` に
   * 面・辺・頂点の一覧が無い時期に書いたので、
   * `subShapeSelection.ts` の同じ注記のとおり、
   * `SubShapeBody`(部分形状を選ぶのに要るものだけを持つボディ)を使う。
   * `SolidBody` が同じ形の欄を持てば、この欄の型をそちらへ差し替えるだけでよい。
   */
  readonly bodies: readonly SubShapeBody[];
  /** 選択(順序つき)。部分形状の id も入る。 */
  readonly selection: readonly string[];
}

/** 押せる。 */
const READY: SolidToolReadiness = { ready: true, reasonKey: null };

/** 穴の直径の既定値。model の DEFAULT_HOLE_DIAMETER_MM を式へ直したもの。 */
export const DEFAULT_HOLE_DIAMETER: ExpressionValue = expressionValueFromNumber(
  DEFAULT_HOLE_DIAMETER_MM,
);
/** 止まり穴の深さ・ねじ部の長さの既定値(どちらも 10mm)。 */
export const DEFAULT_HOLE_DEPTH: ExpressionValue = expressionValueFromNumber(DEFAULT_HOLE_DEPTH_MM);
export const DEFAULT_THREAD_LENGTH: ExpressionValue = expressionValueFromNumber(
  DEFAULT_HOLE_DEPTH_MM,
);
/** R 面取りの半径の既定値。 */
export const DEFAULT_FILLET_RADIUS: ExpressionValue = expressionValueFromNumber(
  DEFAULT_FILLET_RADIUS_MM,
);
/** C 面取りの距離・角度の既定値(距離2 も等距離の既定と同じ値を使う)。 */
export const DEFAULT_CHAMFER_DISTANCE: ExpressionValue = expressionValueFromNumber(
  DEFAULT_CHAMFER_DISTANCE_MM,
);
export const DEFAULT_CHAMFER_ANGLE: ExpressionValue = expressionValueFromNumber(
  DEFAULT_CHAMFER_ANGLE_DEGREES,
);
/** 直線パターンの間隔・個数の既定値。向きの既定は X。 */
export const DEFAULT_PATTERN_SPACING: ExpressionValue = expressionValueFromNumber(
  DEFAULT_PATTERN_SPACING_MM,
);
export const DEFAULT_PATTERN_COUNT_VALUE: ExpressionValue = expressionValueFromNumber(
  DEFAULT_PATTERN_COUNT,
);
export const DEFAULT_LINEAR_PATTERN_DIRECTION: PatternDirection = { kind: 'world', axis: 'x' };
/** 円形パターンの角度・個数の既定値。軸の既定は Z。 */
export const DEFAULT_CIRCULAR_PATTERN_ANGLE: ExpressionValue = expressionValueFromNumber(360);
export const DEFAULT_CIRCULAR_PATTERN_COUNT_VALUE: ExpressionValue = expressionValueFromNumber(
  DEFAULT_CIRCULAR_PATTERN_COUNT,
);
export const DEFAULT_CIRCULAR_PATTERN_AXIS: PatternDirection = { kind: 'world', axis: 'z' };
/**
 * 穴・ねじ穴の傾き角・方位角の既定値(0 = 面に垂直)。決まりにより、その場入力には
 * 出てこない(プロパティでだけ編集する)ので、その場入力からの確定(`commitMachiningInput`)では
 * 常にこの既定値を使う。プロパティからの再編集は別のファイルが受け持つ。
 */
export const DEFAULT_TILT_ANGLE: ExpressionValue = expressionValueFromNumber(0);
export const DEFAULT_TILT_AZIMUTH: ExpressionValue = expressionValueFromNumber(0);
/**
 * 円筒の側面の穴の高さ・角度の既定値。高さは止まり穴の深さの既定と同じ 10mm、
 * 角度は 0 度(円筒の面の基準の向き)。面の外になれば kernel が理由を出して断る。
 */
export const DEFAULT_CYLINDER_HOLE_HEIGHT: ExpressionValue = expressionValueFromNumber(DEFAULT_HOLE_DEPTH_MM);
export const DEFAULT_CYLINDER_HOLE_ANGLE: ExpressionValue = expressionValueFromNumber(0);
/**
 * 可変半径の R 面取り(FR-426)の終わり側の半径の既定値(R 面取りの段で聞く)。
 */
export const DEFAULT_FILLET_RADIUS_END: ExpressionValue = expressionValueFromNumber(
  DEFAULT_FILLET_RADIUS_END_MM,
);
/** ざぐりの径・深さ、皿もみの頭径・開き角の既定値(FR-422。穴の段で聞く)。 */
export const DEFAULT_COUNTERBORE_DIAMETER: ExpressionValue = expressionValueFromNumber(
  DEFAULT_COUNTERBORE_DIAMETER_MM,
);
export const DEFAULT_COUNTERBORE_DEPTH: ExpressionValue = expressionValueFromNumber(
  DEFAULT_COUNTERBORE_DEPTH_MM,
);
export const DEFAULT_COUNTERSINK_DIAMETER: ExpressionValue = expressionValueFromNumber(
  DEFAULT_COUNTERSINK_DIAMETER_MM,
);
export const DEFAULT_COUNTERSINK_ANGLE: ExpressionValue = expressionValueFromNumber(
  DEFAULT_COUNTERSINK_ANGLE_DEGREES,
);

/**
 * 加工の対象になる立体の id を決める。
 *
 * 選択中の部分形状(面・辺・頂点)が**すべて同じ立体に属していれば**その立体、
 * 部分形状の選択が無ければ**直に選ばれている立体が 1 つだけのときに限り**その立体。
 * どちらも決まらなければ null(NFR-UX-5 の理由は呼び出し側が具体的な鍵で出す)。
 */
export function machiningTargetOf(context: MachiningContext): string | null {
  const subShapeBody = commonBodyIdOf(context.selection);
  if (subShapeBody !== null) {
    return subShapeBody;
  }
  const bodyIds = selectedBodyIds(context.selection, liveBodyIds(context.document));
  return bodyIds.length === 1 ? bodyIds[0] : null;
}

/** 選択から面フィーチャーの参照を拾った結果。 */
type MachiningFaceOutcome =
  | { readonly ok: true; readonly ref: SubShapeRef; readonly targetFeatureId: string }
  | { readonly ok: false; readonly reasonKey: MessageKey };

/**
 * 穴・ねじ穴の対象の面を選択から決める。
 *
 * 面が 1 つも選ばれていなければ `noFace`。面はあるが `machiningTargetOf` が単一の立体を
 * 決められない(複数の立体の面が混ざっている)ときは `faceNotOnTarget`
 * (「面が加工する立体のものでない」の具体的な言い方として、この場合に使う)。
 * 面を選ばずに辺 2 本だけを選んでいる時は、2 本が縁に入る平らな面を対象の面にする(M-10 ③、`faceOfEdgePair`)。
 */
function resolveMachiningFace(context: MachiningContext): MachiningFaceOutcome {
  const selected = selectedSubShapeRefs(context.bodies, context.selection, 'face');
  const fromEdges = selected.length === 0 ? faceOfEdgePair(context.bodies, context.selection) : null;
  const faces = fromEdges === null ? selected : selectedSubShapeRefs(context.bodies, [fromEdges], 'face');
  if (faces.length === 0) {
    return { ok: false, reasonKey: 'machiningError.noFace' };
  }
  const target = machiningTargetOf(context);
  if (target === null) {
    return { ok: false, reasonKey: 'machiningError.faceNotOnTarget' };
  }
  // target が非 null のときは machiningTargetOf の作りにより選択中の部分形状が
  // すべて同じ立体に属することが保証されているので、必ず見つかる。
  const ref = faces.find((face) => face.bodyFeatureId === target) ?? faces[0];
  return { ok: true, ref, targetFeatureId: target };
}

/** 選んだ面が円筒の面か。保存される指紋の曲面の種類で決める。 */
function isCylinderFace(ref: SubShapeRef): boolean {
  return ref.fingerprint.kind === 'face' && ref.fingerprint.surfaceKind === 'cylinder';
}

function isPlaneFace(ref: SubShapeRef): boolean {
  return ref.fingerprint.kind === 'face' && ref.fingerprint.surfaceKind === 'plane';
}

/** 数式の原文を保ったまま、確定に渡された評価値と対応する加工だけを検査する。 */
function holeInputError(parameters: {
  readonly depth: HoleDepth;
  readonly tiltAngle: ExpressionValue;
  readonly tiltAzimuth: ExpressionValue;
  readonly entry?: HoleEntry;
  readonly cylindrical?: { readonly height: ExpressionValue; readonly angle: ExpressionValue };
  /** 明示した選択平面の面内座標。元の長さの式を保持する。 */
  readonly planar?: { readonly x: ExpressionValue; readonly y: ExpressionValue };
  readonly edgeDistance?: EdgeDistanceInput;
}, size: ExpressionValue): MessageKey | null {
  if (parameters.cylindrical !== undefined && (parameters.tiltAngle.value !== 0 || parameters.tiltAzimuth.value !== 0)) {
    return 'numericInput.error.cylinderHoleTilt';
  }
  if (parameters.planar !== undefined && (parameters.cylindrical !== undefined
    || [parameters.planar.x, parameters.planar.y].some(value => value.source.trim() === ''))) {
    return 'numericInput.error.planarHoleInput';
  }
  if (parameters.edgeDistance !== undefined
    && [parameters.edgeDistance.distance1, parameters.edgeDistance.distance2].some(value => value.source.trim() === '')) {
    return 'numericInput.error.edgeDistanceInput';
  }
  const values = [size, parameters.tiltAngle, parameters.tiltAzimuth,
    ...(parameters.planar === undefined ? [] : [parameters.planar.x, parameters.planar.y]),
    ...(parameters.edgeDistance === undefined ? [] : [parameters.edgeDistance.distance1, parameters.edgeDistance.distance2]),
    ...(parameters.depth.kind === 'blind' ? [parameters.depth.depth] : []),
    ...(parameters.cylindrical === undefined ? [] : [parameters.cylindrical.height, parameters.cylindrical.angle]),
    ...(parameters.entry?.kind === 'counterbore' ? [parameters.entry.diameter, parameters.entry.depth] : []),
    ...(parameters.entry?.kind === 'countersink' ? [parameters.entry.diameter, parameters.entry.angle] : []),
  ];
  return values.every(value => Number.isFinite(value.value)) ? null : 'numericInput.error.holeNonfiniteValue';
}

/** 辺からの距離(M-02)の入力。選んだ辺 1・辺 2 から面の材料のある側への長さ(mm)の元式。 */
interface EdgeDistanceInput {
  readonly distance1: ExpressionValue;
  readonly distance2: ExpressionValue;
}

type EdgeDistancePlacementOutcome =
  | { readonly ok: true; readonly planar: NonNullable<HoleFeature['planar']> }
  | { readonly ok: false; readonly reasonKey: MessageKey };

/**
 * 辺からの距離の穴(M-02)の置き方を選択から作る。面は選んだ 1 つか、辺 2 本から決めた面(M-10 ③。選んだ面は 0)で、
 * 直線の辺はちょうど 2 本、選んだ順が辺 1・辺 2
 * (`edgeDistanceHoleInput.ts` の `withHoleEdge` が順を保つ)。中心点・面内 X・Y・円筒とは同時に使えない。
 * 辺が今の形の面の縁か・平行か・中心が面の中かは、計算部が今の形で確かめて理由つきで断る。
 */
function edgeDistancePlacement(context: MachiningContext, face: SubShapeRef, input: EdgeDistanceInput,
  exclusive: boolean): EdgeDistancePlacementOutcome {
  if (exclusive || selectedSubShapeRefs(context.bodies, context.selection, 'face').length > 1) {
    return { ok: false, reasonKey: 'numericInput.error.edgeDistanceConflict' };
  }
  if (!isPlaneFace(face)) return { ok: false, reasonKey: 'numericInput.error.holeUnsupportedSurface' };
  const edges = selectedSubShapeRefs(context.bodies, context.selection, 'edge');
  if (edges.length !== 2 || edges.some(edge => edge.fingerprint.kind !== 'edge' || edge.fingerprint.curveKind !== 'line')
    || (edges[0].bodyFeatureId === edges[1].bodyFeatureId && edges[0].index === edges[1].index)) {
    return { ok: false, reasonKey: 'numericInput.error.edgeDistanceEdges' };
  }
  return { ok: true, planar: { kind: 'edge-distance', edge1: edges[0], edge2: edges[1],
    locations: [{ distance1: input.distance1, distance2: input.distance2 }] } };
}

/**
 * 選択からスケッチの点・点列フィーチャーを中心点として拾う。選んだ順を保ち、
 * 同じフィーチャーを 2 度選んでも 1 回だけ数える。点列は featureIdOf が 1 点の選択
 * (`point-1#3`)からもフィーチャー id(`point-1`)を返すので、1 点だけ選んでも点列全体を
 * 指したことになる(展開は resolvePart が行う)。
 */
const CENTER_POINT_KINDS: ReadonlySet<SketchFeature['kind']> = new Set(['point', 'pointArray']);

function selectedCenterPoints(
  document: PartDocument,
  selection: readonly string[],
): readonly SketchPointRef[] {
  const refs: SketchPointRef[] = [];
  const seen = new Set<string>();
  for (const elementId of selection) {
    const featureId = featureIdOf(elementId);
    if (seen.has(featureId)) {
      continue;
    }
    // 押し出しの面と同じく、**編集中のスケッチを先に**見る(`sketchRefs.ts`)。
    // 文書の並び順に前から探すと、スケッチ 2 の `point-1` を選んだつもりでスケッチ 1 の
    // `point-1` が穴の中心になる。
    const found = findSketchFeatureAt(document, elementId, CENTER_POINT_KINDS);
    if (found !== undefined) {
      refs.push({ sketchId: found.sketchId, pointFeatureId: found.featureId });
      seen.add(featureId);
    }
  }
  return refs;
}

/**
 * 選択中の頂点を「その頂点に集まる辺」へ展開する(確定時=ここで行う)。
 *
 * 展開は `SubShapeBody.edges` の `start` / `end`(端点の座標)と `SubShapeBody.vertices` の
 * `position` を `isSamePoint`(model のスケッチ許容誤差)で突き合わせて行う。ボディが
 * 見つからない・頂点の番号が範囲外・その位置に触れる辺が 1 本もない場合、その頂点は
 * 静かに読み飛ばす(`selectedSubShapeRefs` と同じ方針: 展開できない頂点を理由に全体を
 * 断るより、他の選択で加工できるほうが利用者の意図に近い)。**その結果として targets が
 * 空になったときは `commitFillet` / `commitChamfer` が `noEdge` で断るので、
 * 「展開に要る情報が無ければ理由を出して断る」という決定は満たされる。**
 */
function expandVertexTargets(context: MachiningContext): readonly SubShapeRef[] {
  const expanded: SubShapeRef[] = [];
  for (const elementId of context.selection) {
    const parsed = parseSubShapeId(elementId);
    if (parsed === null || parsed.kind !== 'vertex') {
      continue;
    }
    const body = context.bodies.find((candidate) => candidate.featureId === parsed.bodyFeatureId);
    const vertex = body?.vertices.find((entry) => entry.index === parsed.index);
    if (body === undefined || vertex === undefined) {
      continue;
    }
    for (const edge of body.edges) {
      if (isSamePoint(edge.start, vertex.position) || isSamePoint(edge.end, vertex.position)) {
        const ref = subShapeRefOf(context.bodies, subShapeElementId(body.featureId, 'edge', edge.index));
        if (ref !== null) {
          expanded.push(ref);
        }
      }
    }
  }
  return expanded;
}

/** 番号の昇順に並べる。まずボディ、次に通し番号(cacheKey.ts の決定性の要求に揃える)。 */
function sortSubShapeRefs(refs: readonly SubShapeRef[]): readonly SubShapeRef[] {
  return [...refs].sort((a, b) => {
    if (a.bodyFeatureId !== b.bodyFeatureId) {
      return a.bodyFeatureId < b.bodyFeatureId ? -1 : 1;
    }
    return a.index - b.index;
  });
}

/**
 * R/C 面取りの対象(辺)を選択から集める。直に選んだ辺と、選んだ頂点を展開した辺を合わせ、
 * 重複を除いて(`dedupeSubShapeRefs`、先に出たほうを残す)番号の昇順に並べる
 * (targets の並びが選ぶ順で変わると鍵が余計に変わってしまうため、cacheKey.ts の決定性の
 * 要求をここでも先取りして満たす)。
 */
function gatherFilletTargets(context: MachiningContext): readonly SubShapeRef[] {
  const direct = selectedSubShapeRefs(context.bodies, context.selection, 'edge');
  const expanded = expandVertexTargets(context);
  return sortSubShapeRefs(dedupeSubShapeRefs([...direct, ...expanded]));
}

/** パターンの元を選択から決めた結果。 */
type PatternSourceOutcome =
  | { readonly ok: true; readonly sourceFeatureId: string }
  | { readonly ok: false; readonly reasonKey: MessageKey };

/**
 * パターンで繰り返す立体や加工を選択から決める。パターンの道具は
 * `selectionKind` が `'body'` のままなので(`SELECTION_KIND_FOR_TOOL`)、
 * 立体そのもの、または立体を作った履歴の行を選ぶ。
 */
function selectedPatternSource(
  document: PartDocument,
  selection: readonly string[],
): PatternSourceOutcome {
  const bodyIds = selectedBodyIds(selection, liveBodyIds(document));
  if (bodyIds.length === 0) {
    return { ok: false, reasonKey: 'machiningError.noPatternSource' };
  }
  const sourceFeatureId = bodyIds[0];
  const feature = findSolid(document, sourceFeatureId);
  if (feature === undefined || !isPatternSource(feature, document.solids)) {
    return { ok: false, reasonKey: 'machiningError.invalidPatternSource' };
  }
  return { ok: true, sourceFeatureId };
}

/**
 * 穴を 1 つ作る(FR-405)。面が選ばれていなければ `noFace`、面は複数の立体にまたがっていれば
 * `faceNotOnTarget`、中心にする点が無ければ `noCenterPoint`。
 *
 * 傾き角・方位角はその場入力に出てこない。ここでは呼び出し側が渡した値を
 * そのまま使う。プロパティからの再編集もこの欄をそのまま更新すればよい。
 */
export function commitHole(
  context: MachiningContext,
  parameters: {
    readonly diameter: ExpressionValue;
    readonly depth: HoleDepth;
    readonly tiltAngle: ExpressionValue;
    readonly tiltAzimuth: ExpressionValue;
    /**
     * 入口の形(ざぐり・皿もみ。FR-422、穴の段で聞く)。
     * **省略すると欄そのものを作らない**ので、入口の無い穴と 1 ドットも違わない文書になる。
     */
    readonly entry?: HoleEntry;
    /**
     * 円筒の側面の穴の位置(高さ mm・角度 度)。**省略すると今までどおりの平面の穴**で、
     * 文書も 1 ドットも違わない。入れたときは中心の点を使わない。
     */
    readonly cylindrical?: { readonly height: ExpressionValue; readonly angle: ExpressionValue };
    /** 点選択/円筒とは排他の、選択平面内の符号付き長さ。 */
    readonly planar?: { readonly x: ExpressionValue; readonly y: ExpressionValue };
    /** 点選択・面内 X・Y・円筒とは排他の、選んだ 2 本の辺からの距離(M-02)。 */
    readonly edgeDistance?: EdgeDistanceInput;
  },
): SolidCommandOutcome {
  const face = resolveMachiningFace(context);
  if (!face.ok) {
    return { ok: false, reasonKey: face.reasonKey };
  }
  const centers = selectedCenterPoints(context.document, context.selection);
  const byEdges = parameters.edgeDistance === undefined ? undefined : edgeDistancePlacement(context, face.ref, parameters.edgeDistance,
    centers.length !== 0 || parameters.planar !== undefined || parameters.cylindrical !== undefined);
  if (byEdges !== undefined) {
    if (!byEdges.ok) return { ok: false, reasonKey: byEdges.reasonKey };
  } else if (parameters.planar !== undefined) {
    if (parameters.cylindrical !== undefined || centers.length !== 0
      || selectedSubShapeRefs(context.bodies, context.selection, 'face').length !== 1) {
      return { ok: false, reasonKey: 'numericInput.error.planarHoleConflict' };
    }
    if (!isPlaneFace(face.ref) || planarBasisForReference(context.bodies, face.ref) === null) {
      return { ok: false, reasonKey: 'numericInput.error.planarHoleBasis' };
    }
  } else if (parameters.cylindrical !== undefined) {
    // 黙って平面の穴にしない。円筒の面でない・点も選んでいる・皿もみとの組み合わせは断る。
    if (!isCylinderFace(face.ref)) {
      return { ok: false, reasonKey: 'machiningError.cylinderHoleNotCylinder' };
    }
    if (centers.length !== 0) {
      return { ok: false, reasonKey: 'machiningError.cylinderHoleWithPoints' };
    }
    if (parameters.entry?.kind === 'countersink') {
      return { ok: false, reasonKey: 'machiningError.cylinderHoleEntry' };
    }
  } else if (centers.length === 0) {
    return { ok: false, reasonKey: 'machiningError.noCenterPoint' };
  } else if (!isPlaneFace(face.ref)) {
    return { ok: false, reasonKey: 'numericInput.error.holeUnsupportedSurface' };
  }
  const inputError = holeInputError(parameters, parameters.diameter);
  if (inputError !== null) {
    return { ok: false, reasonKey: inputError };
  }
  const cylindrical: HoleFeature['cylindrical'] =
    parameters.cylindrical === undefined
      ? undefined
      : {
          kind: 'cylinder-face',
          locations: [{ height: parameters.cylindrical.height, angle: parameters.cylindrical.angle }],
        };
  const id = nextSolidId(context.document, 'hole');
  const feature: HoleFeature = {
    id,
    name: nextSolidName(context.document, 'hole'),
    suppressed: false,
    kind: 'hole',
    targetFeatureId: face.targetFeatureId,
    face: face.ref,
    centers,
    diameter: parameters.diameter,
    depth: parameters.depth,
    ...(parameters.entry === undefined ? {} : { entry: parameters.entry }),
    tiltAngle: parameters.tiltAngle,
    tiltAzimuth: parameters.tiltAzimuth,
    ...(cylindrical === undefined ? {} : { cylindrical }),
    ...(byEdges?.ok === true ? { planar: byEdges.planar }
      : parameters.planar === undefined ? {} : { planar: { kind: 'plane-face', locations: [parameters.planar] } }),
  };
  return { ok: true, document: appendSolid(context.document, feature), featureId: id };
}

/**
 * 穴の入口の広げ方を段の選択肢から組み立てる(FR-422)。
 *
 * **「広げない」と省略では欄そのものを作らない**(model の `holeEntryOf` が `plain` を
 * 補うので、同じ形に 2 通りの書き方ができないようにする)。知らない値は断る(NFR-UX-5)。
 */
function holeEntryFromCommit(
  commit: SolidInputCommit,
): { readonly ok: true; readonly entry?: HoleEntry } | { readonly ok: false; readonly reasonKey: MessageKey } {
  switch (commit.shapeChoices?.holeEntry) {
    case undefined:
    case 'plain':
      return { ok: true };
    case 'counterbore':
      return {
        ok: true,
        entry: {
          kind: 'counterbore',
          diameter: commit.values.counterboreDiameter ?? DEFAULT_COUNTERBORE_DIAMETER,
          depth: commit.values.counterboreDepth ?? DEFAULT_COUNTERBORE_DEPTH,
        },
      };
    case 'countersink':
      return {
        ok: true,
        entry: {
          kind: 'countersink',
          diameter: commit.values.countersinkDiameter ?? DEFAULT_COUNTERSINK_DIAMETER,
          angle: commit.values.countersinkAngle ?? DEFAULT_COUNTERSINK_ANGLE,
        },
      };
    default:
      return { ok: false, reasonKey: 'shapeError.unknownChoice' };
  }
}

/**
 * ねじ穴を 1 つ作る(FR-406)。断り方は穴と同じ(`noFace` / `faceNotOnTarget` / `noCenterPoint`)。
 * ピッチと下穴径は規格表(`findMetricThread` + `threadMinorDiameter`)から作り、
 * `expressionValueFromNumber` で式にする。利用者はプロパティで上書きできる(FR-202)。
 */
export function commitThreadHole(
  context: MachiningContext,
  parameters: {
    readonly designation: string;
    readonly series: ThreadSeries;
    readonly depth: HoleDepth;
    readonly threadLength: ExpressionValue;
    readonly representation: ThreadRepresentation;
    readonly tiltAngle: ExpressionValue;
    readonly tiltAzimuth: ExpressionValue;
    /** 円筒の側面のねじ穴の位置(高さ mm・角度 度)。**省略すると今までどおりの平面のねじ穴**。 */
    readonly cylindrical?: { readonly height: ExpressionValue; readonly angle: ExpressionValue };
    /** 点選択/円筒とは排他の、選択平面内の符号付き長さ。 */
    readonly planar?: { readonly x: ExpressionValue; readonly y: ExpressionValue };
    /** 点選択・面内 X・Y・円筒とは排他の、選んだ 2 本の辺からの距離(M-02。穴と同じ)。 */
    readonly edgeDistance?: EdgeDistanceInput;
    readonly entry?: HoleEntry;
  },
): SolidCommandOutcome {
  const face = resolveMachiningFace(context);
  if (!face.ok) {
    return { ok: false, reasonKey: face.reasonKey };
  }
  const centers = selectedCenterPoints(context.document, context.selection);
  const byEdges = parameters.edgeDistance === undefined ? undefined : edgeDistancePlacement(context, face.ref, parameters.edgeDistance,
    centers.length !== 0 || parameters.planar !== undefined || parameters.cylindrical !== undefined);
  if (byEdges !== undefined) {
    if (!byEdges.ok) return { ok: false, reasonKey: byEdges.reasonKey };
  } else if (parameters.planar !== undefined) {
    if (parameters.cylindrical !== undefined || centers.length !== 0
      || selectedSubShapeRefs(context.bodies, context.selection, 'face').length !== 1) {
      return { ok: false, reasonKey: 'numericInput.error.planarHoleConflict' };
    }
    if (!isPlaneFace(face.ref) || planarBasisForReference(context.bodies, face.ref) === null) {
      return { ok: false, reasonKey: 'numericInput.error.planarHoleBasis' };
    }
  } else if (parameters.cylindrical !== undefined) {
    // 穴と同じ断り。円筒の面でない・点も選んでいるときは、黙って平面のねじ穴にしない。
    if (!isCylinderFace(face.ref)) {
      return { ok: false, reasonKey: 'machiningError.cylinderHoleNotCylinder' };
    }
    if (centers.length !== 0) {
      return { ok: false, reasonKey: 'machiningError.cylinderHoleWithPoints' };
    }
    if (parameters.entry?.kind === 'countersink') {
      return { ok: false, reasonKey: 'machiningError.cylinderHoleEntry' };
    }
  } else if (centers.length === 0) {
    return { ok: false, reasonKey: 'machiningError.noCenterPoint' };
  } else if (!isPlaneFace(face.ref)) {
    return { ok: false, reasonKey: 'numericInput.error.holeUnsupportedSurface' };
  }
  const inputError = holeInputError(parameters, parameters.threadLength);
  if (inputError !== null) {
    return { ok: false, reasonKey: inputError };
  }
  // 呼びが規格表に無い(想定外の値が渡された)ときは既定の呼びへ後退する。
  // DEFAULT_THREAD_DESIGNATION('M6')は表に必ずあるので fallback は必ず見つかる
  // (`as` / 非 null 断定を使わず、実行時のガードで TypeScript の型を絞る)。
  const fallback = findMetricThread(DEFAULT_THREAD_DESIGNATION);
  if (fallback === undefined) {
    throw new Error('DEFAULT_THREAD_DESIGNATION が METRIC_THREADS の表にありません。');
  }
  const size = findMetricThread(parameters.designation) ?? fallback;
  const pitch = metricThreadPitch(size, parameters.series);
  const drillDiameter = threadMinorDiameter(size.diameter, pitch);
  const cylindrical: ThreadHoleFeature['cylindrical'] =
    parameters.cylindrical === undefined
      ? undefined
      : {
          kind: 'cylinder-face',
          locations: [{ height: parameters.cylindrical.height, angle: parameters.cylindrical.angle }],
        };
  const id = nextSolidId(context.document, 'threadHole');
  const feature: ThreadHoleFeature = {
    id,
    name: nextSolidName(context.document, 'threadHole'),
    suppressed: false,
    kind: 'threadHole',
    targetFeatureId: face.targetFeatureId,
    face: face.ref,
    centers,
    designation: size.designation,
    series: parameters.series,
    pitch: expressionValueFromNumber(pitch),
    drillDiameter: exactExpressionValueFromNumber(drillDiameter),
    depth: parameters.depth,
    threadLength: parameters.threadLength,
    representation: parameters.representation,
    ...(parameters.entry === undefined ? {} : { entry: parameters.entry }),
    tiltAngle: parameters.tiltAngle,
    tiltAzimuth: parameters.tiltAzimuth,
    ...(cylindrical === undefined ? {} : { cylindrical }),
    ...(byEdges?.ok === true ? { planar: byEdges.planar }
      : parameters.planar === undefined ? {} : { planar: { kind: 'plane-face', locations: [parameters.planar] } }),
  };
  return { ok: true, document: appendSolid(context.document, feature), featureId: id };
}

/**
 * R 面取りを 1 つ作る(FR-407)。辺・頂点が 1 つも選ばれていなければ `noEdge`。
 * 頂点は集まる辺へ展開して保存する。展開した辺が複数の立体にまたがるとき
 * (辺の選択どうしが違う立体に属するとき)は `noTargetBody` で断る。
 */
export function commitFillet(
  context: MachiningContext,
  parameters: {
    readonly radius: ExpressionValue;
    /**
     * 可変半径(FR-426、R 面取りの段で聞く)の終わり側の半径。
     * **省略すると欄そのものを作らない**ので、一定半径の R 面取りと同じ文書になる。
     */
    readonly radiusEnd?: ExpressionValue;
  },
): SolidCommandOutcome {
  const targets = gatherFilletTargets(context);
  if (targets.length === 0) {
    return { ok: false, reasonKey: 'machiningError.noEdge' };
  }
  const target = machiningTargetOf(context);
  if (target === null) {
    return { ok: false, reasonKey: 'machiningError.noTargetBody' };
  }
  const id = nextSolidId(context.document, 'fillet');
  const feature: FilletFeature = {
    id,
    name: nextSolidName(context.document, 'fillet'),
    suppressed: false,
    kind: 'fillet',
    targetFeatureId: target,
    targets,
    radius: parameters.radius,
    ...(parameters.radiusEnd === undefined ? {} : { radiusEnd: parameters.radiusEnd }),
  };
  return { ok: true, document: appendSolid(context.document, feature), featureId: id };
}

/**
 * C 面取りを 1 つ作る(FR-408)。断り方は R 面取りと同じ(`noEdge` / `noTargetBody`)。
 * 基準面の入替え(`swapReferenceFace`)は作成時には聞かず、既定 false で作り
 * プロパティで編集する。
 */
export function commitChamfer(
  context: MachiningContext,
  parameters: { readonly size: ChamferSize },
): SolidCommandOutcome {
  const targets = gatherFilletTargets(context);
  if (targets.length === 0) {
    return { ok: false, reasonKey: 'machiningError.noEdge' };
  }
  const target = machiningTargetOf(context);
  if (target === null) {
    return { ok: false, reasonKey: 'machiningError.noTargetBody' };
  }
  const id = nextSolidId(context.document, 'chamfer');
  const feature: ChamferFeature = {
    id,
    name: nextSolidName(context.document, 'chamfer'),
    suppressed: false,
    kind: 'chamfer',
    targetFeatureId: target,
    targets,
    size: parameters.size,
    swapReferenceFace: false,
  };
  return { ok: true, document: appendSolid(context.document, feature), featureId: id };
}

/**
 * パターンの個数と「両側へ」の組み合わせを、確定前に断れるかだけ検査する
 * (NFR-UX-5「実行してから失敗させない」、過去の失敗
 * 「両側へ+偶数個は成立しない」)。範囲・文言は `resolvePart.ts` の `resolvePatternCount` /
 * `resolvePatternTransforms` と揃える(model 側の判断を書き写すだけで、新しい規則は作らない。
 * `resolvePart` は解決のたびに同じ検査をもう一度行うので、ここでの事前検査を通っても
 * 二重の安全網になるだけで壊れない)。
 */
function invalidPatternPlacementReasonKey(placement: PatternPlacement): MessageKey | null {
  if (placement.kind === 'curve') {
    const { distribution } = placement;
    if (distribution.kind === 'pitch') return distribution.pitch.value > 0 && Number.isFinite(distribution.pitch.value)
      ? null : 'machiningError.curvePattern.spacing';
    const count = distribution.count.value;
    return Number.isSafeInteger(count) && count >= 2 && count <= MAX_PATTERN_COUNT
      ? null : 'machiningError.curvePattern.count';
  }
  if (placement.kind === 'points') {
    // 点集合(FR-425)は個数の欄を持たず、置き場所は点の数そのもの。
    // 事前に断る規則はまだ無い。
    return null;
  }
  const count = placement.count.value;
  if (!Number.isFinite(count) || !Number.isInteger(count) || count < 2 || count > MAX_PATTERN_COUNT) {
    return 'machiningError.invalidPatternCount';
  }
  if (placement.kind === 'linear' && placement.symmetric && count % 2 === 0) {
    return 'machiningError.patternSymmetricNeedsOdd';
  }
  return null;
}

/**
 * パターンを 1 つ作る(FR-411、FR-412)。繰り返す穴・ねじ穴が選ばれていなければ
 * 元を選んでいない場合は noPatternSource、対応しない元を選んだ場合は invalidPatternSource。
 *
 * 個数(`placement.count`)が 2〜`MAX_PATTERN_COUNT` の整数か、「両側へ」+偶数個でないかを
 * ここで先に検査して断る(NFR-UX-5)。`resolvePart`も解決のたびに
 * 同じ検査を行うが、それは保存済みの文書(手入力やファイル読み込み)に対する事後の安全網で、
 * ここでの事前検査とは目的が異なるため両方に置く(重複ではない)。
 */
export function commitPattern(
  context: MachiningContext,
  parameters: { readonly placement: PatternPlacement },
): SolidCommandOutcome {
  const source = selectedPatternSource(context.document, context.selection);
  if (!source.ok) {
    return { ok: false, reasonKey: source.reasonKey };
  }
  const invalidPlacementReasonKey = invalidPatternPlacementReasonKey(parameters.placement);
  if (invalidPlacementReasonKey !== null) {
    return { ok: false, reasonKey: invalidPlacementReasonKey };
  }
  const kind = parameters.placement.kind;
  const labelKey = kind === 'curve' ? 'curvePattern' : kind === 'linear' ? 'linearPattern' : 'circularPattern';
  const id = nextSolidId(context.document, labelKey);
  const feature: PatternFeature = {
    id,
    name: nextSolidName(context.document, labelKey),
    suppressed: false,
    kind: 'pattern',
    sourceFeatureId: source.sourceFeatureId,
    placement: parameters.placement,
  };
  return { ok: true, document: appendSolid(context.document, feature), featureId: id };
}

/** 明示した配置方法だけを運ぶ。欄不足や円筒との競合は既定値で埋めない。 */
function planarInputFromCommit(commit: SolidInputCommit):
  { readonly ok: true; readonly value: { readonly planar?: { readonly x: ExpressionValue; readonly y: ExpressionValue };
    readonly edgeDistance?: EdgeDistanceInput } }
  | { readonly ok: false; readonly reasonKey: MessageKey } {
  const mode = commit.shapeChoices?.holePlacement;
  if (mode === undefined || mode === 'points') return { ok: true, value: {} };
  if (mode !== 'plane-face' && mode !== 'edge-distance') return { ok: false, reasonKey: 'shapeError.unknownChoice' };
  if (commit.flags.cylinderFace === true) {
    return { ok: false, reasonKey: mode === 'edge-distance' ? 'numericInput.error.edgeDistanceConflict' : 'numericInput.error.planarHoleConflict' };
  }
  if (mode === 'edge-distance') {
    const distance1 = commit.values.holeEdgeDistance1, distance2 = commit.values.holeEdgeDistance2;
    return distance1 === undefined || distance2 === undefined ? { ok: false, reasonKey: 'numericInput.error.edgeDistanceInput' }
      : { ok: true, value: { edgeDistance: { distance1, distance2 } } };
  }
  const x = commit.values.holePlanarX, y = commit.values.holePlanarY;
  return x === undefined || y === undefined ? { ok: false, reasonKey: 'numericInput.error.planarHoleInput' }
    : { ok: true, value: { planar: { x, y } } };
}

/**
 * その場入力の確定結果(`SolidInputCommit`)から加工を 1 つ作る。
 * 押し出し・回転・縫合・ばねはここでは扱わない(それぞれ `solidCommands.ts` /
 * commitSpring の担当)。`SolidInputCommit.tool` は `SolidToolId`(加工でない道具も含む)を
 * 使っているため、switch を網羅させるために「まだ使えない」を返す枝を残す
 * (`solidCommands.ts` の既存の枝と同じ文言 `solidError.notYetAvailable`)。
 */
export function commitMachiningInput(
  context: MachiningContext,
  commit: SolidInputCommit,
): SolidCommandOutcome {
  switch (commit.tool) {
    case 'hole': {
      const depth: HoleDepth =
        commit.flags.through === true
          ? { kind: 'through' }
          : { kind: 'blind', depth: commit.values.depth ?? DEFAULT_HOLE_DEPTH };
      const planar = planarInputFromCommit(commit);
      if (!planar.ok) return { ok: false, reasonKey: planar.reasonKey };
      const entry = holeEntryFromCommit(commit);
      if (!entry.ok) {
        return { ok: false, reasonKey: entry.reasonKey };
      }
      return commitHole(context, {
        diameter: commit.values.diameter ?? DEFAULT_HOLE_DIAMETER,
        depth,
        ...(entry.entry === undefined ? {} : { entry: entry.entry }),
        ...planar.value,
        tiltAngle: DEFAULT_TILT_ANGLE,
        tiltAzimuth: DEFAULT_TILT_AZIMUTH,
        // 「円筒の側面に」を入れたときだけ、高さと角度で位置を決める。
        ...(commit.flags.cylinderFace === true
          ? {
              cylindrical: {
                height: commit.values.holeCylinderHeight ?? DEFAULT_CYLINDER_HOLE_HEIGHT,
                angle: commit.values.holeCylinderAngle ?? DEFAULT_CYLINDER_HOLE_ANGLE,
              },
            }
          : {}),
      });
    }
    case 'threadHole': {
      const depth: HoleDepth =
        commit.flags.through === true
          ? { kind: 'through' }
          : { kind: 'blind', depth: commit.values.depth ?? DEFAULT_HOLE_DEPTH };
      const planar = planarInputFromCommit(commit);
      if (!planar.ok) return { ok: false, reasonKey: planar.reasonKey };
      const entry = holeEntryFromCommit(commit);
      if (!entry.ok) {
        return { ok: false, reasonKey: entry.reasonKey };
      }
      return commitThreadHole(context, {
        designation: commit.threadDesignation ?? DEFAULT_THREAD_DESIGNATION,
        series: commit.threadSeries ?? 'coarse',
        depth,
        ...(entry.entry === undefined ? {} : { entry: entry.entry }),
        ...planar.value,
        threadLength: commit.values.threadLength ?? DEFAULT_THREAD_LENGTH,
        representation: commit.flags.modeledThread === true ? 'modeled' : 'simplified',
        tiltAngle: DEFAULT_TILT_ANGLE,
        tiltAzimuth: DEFAULT_TILT_AZIMUTH,
        // 「円筒の側面に」を入れたときだけ、高さと角度で位置を決める(穴と同じ)。
        ...(commit.flags.cylinderFace === true
          ? {
              cylindrical: {
                height: commit.values.holeCylinderHeight ?? DEFAULT_CYLINDER_HOLE_HEIGHT,
                angle: commit.values.holeCylinderAngle ?? DEFAULT_CYLINDER_HOLE_ANGLE,
              },
            }
          : {}),
      });
    }
    case 'fillet':
      return commitFillet(context, {
        radius: commit.values.radius ?? DEFAULT_FILLET_RADIUS,
        // 「終わりを別の半径に」を入れたときだけ終わりの半径を持たせる。
        ...(commit.flags.variableRadius === true
          ? { radiusEnd: commit.values.filletRadiusEnd ?? DEFAULT_FILLET_RADIUS_END }
          : {}),
      });
    case 'chamfer': {
      const mode = commit.chamferMode ?? 'equal';
      let size: ChamferSize;
      switch (mode) {
        case 'equal':
          size = {
            kind: 'equal',
            distance: commit.values.chamferDistance ?? DEFAULT_CHAMFER_DISTANCE,
          };
          break;
        case 'twoDistances':
          size = {
            kind: 'twoDistances',
            distance1: commit.values.chamferDistance ?? DEFAULT_CHAMFER_DISTANCE,
            distance2: commit.values.chamferDistance2 ?? DEFAULT_CHAMFER_DISTANCE,
          };
          break;
        case 'distanceAngle':
          size = {
            kind: 'distanceAngle',
            distance: commit.values.chamferDistance ?? DEFAULT_CHAMFER_DISTANCE,
            angle: commit.values.chamferAngle ?? DEFAULT_CHAMFER_ANGLE,
          };
          break;
      }
      return commitChamfer(context, { size });
    }
    case 'linearPattern': {
      const direction: PatternDirection = commit.axis ?? DEFAULT_LINEAR_PATTERN_DIRECTION;
      return commitPattern(context, {
        placement: {
          kind: 'linear',
          direction,
          spacing: commit.values.spacing ?? DEFAULT_PATTERN_SPACING,
          count: commit.values.count ?? DEFAULT_PATTERN_COUNT_VALUE,
          symmetric: commit.flags.patternSymmetric ?? false,
        },
      });
    }
    case 'circularPattern': {
      const axis: PatternDirection = commit.axis ?? DEFAULT_CIRCULAR_PATTERN_AXIS;
      return commitPattern(context, {
        placement: {
          kind: 'circular',
          axis,
          angle: commit.values.angle ?? DEFAULT_CIRCULAR_PATTERN_ANGLE,
          count: commit.values.count ?? DEFAULT_CIRCULAR_PATTERN_COUNT_VALUE,
          fullCircle: commit.flags.fullCircle ?? true,
        },
      });
    }
    case 'extrude':
    case 'revolve':
    case 'sew':
    case 'spring':
    case 'sphere':
    case 'box':
    case 'cylinder':
    case 'cone':
    case 'torus':
    case 'sphereGridPoint':
    case 'ruled':
    case 'loft':
    case 'draft':
    case 'faceOffset':
    case 'holeTranslate':
    case 'faceRotate':
    case 'mirrorSolid':
    case 'transform':
    case 'scale':
    case 'sweep':
    case 'rib':
    case 'emboss':
    case 'threadShaft':
    case 'pointPattern':
    case 'curvePattern':
    case 'surface':
    case 'thicken':
    case 'offsetBody':
    case 'blend':
    case 'shell':
    case 'cut':
      /*
        加工でない道具(押し出し・回転・縫合)とばねはここでは作らない
        (それぞれ solidCommands.ts / commitSpring の担当)。**基本形状5種**(FR-429)
        と**面をつなぐ・ロフト**(FR-430、FR-410)も加工ではない
        (どちらも対象を消費しない「作る」フィーチャー)ので
        `primitiveCommands.ts` / `ruledCommands.ts` の担当で、振り分けは
        `solidCommands.ts` の `commitSolidInput` が行う。ここは switch を網羅するための枝。

        Should / Could 群 16 種(FR-401、FR-409、FR-415〜428、FR-432)も
        同じ枝に入る。**コマンドの本体は確定側**(切断は `cutCommands.ts`)で、
        `solidCommands.ts` の `commitSolidInput` も同じ「まだ使えません」を返す。
      */
      return { ok: false, reasonKey: 'solidError.notYetAvailable' };
  }
}

/**
 * その道具がいま押せるか(NFR-UX-5)。`solidToolReadiness`(solidCommands.ts)と同じ形で返す。
 * 判定は実際に作るときと同じ関数(`resolveMachiningFace` / `gatherFilletTargets` /
 * `machiningTargetOf` / `selectedPatternSource`)を使うので、対象面の判定を共有する。平面だけでも配置方法を選ぶ入力を開けるが、
 * 点モードの確定には中心点が必要である。
 */
export function machiningToolReadiness(
  context: MachiningContext,
  tool: MachiningToolId,
): SolidToolReadiness {
  switch (tool) {
    case 'hole':
    case 'threadHole': {
      const face = resolveMachiningFace(context);
      if (!face.ok) {
        return { ready: false, reasonKey: face.reasonKey };
      }
      const centers = selectedCenterPoints(context.document, context.selection);
      // 穴もねじ穴も円筒の面だけで押せる(その場入力で「円筒の側面に」と高さ・角度を入れる)。
      // 平面だけでも入力を開ける。既定の点モードの確定には引き続き中心点が必要。
      if (isCylinderFace(face.ref)) {
        return centers.length === 0 ? READY : { ready: false, reasonKey: 'machiningError.cylinderHoleWithPoints' };
      }
      if (!isPlaneFace(face.ref)) {
        return { ready: false, reasonKey: 'numericInput.error.holeUnsupportedSurface' };
      }
      return READY;
    }
    case 'fillet':
    case 'chamfer': {
      const targets = gatherFilletTargets(context);
      if (targets.length === 0) {
        return { ready: false, reasonKey: 'machiningError.noEdge' };
      }
      const target = machiningTargetOf(context);
      return target === null ? { ready: false, reasonKey: 'machiningError.noTargetBody' } : READY;
    }
    case 'linearPattern':
    case 'circularPattern': {
      const source = selectedPatternSource(context.document, context.selection);
      return source.ok ? READY : { ready: false, reasonKey: source.reasonKey };
    }
    case 'curvePattern': {
      const sources = selectedBodyIds(context.selection, liveBodyIds(context.document));
      return sources.length === 1 && selectedPatternSource(context.document, sources).ok
        ? READY : { ready: false, reasonKey: 'machiningError.curvePattern.source' };
    }
  }
}
