import type { FailureText } from '../failureText.js';
/**
 * タイムライン(FR-507)の並び・依存・並べ替えの妥当性と、
 * 途中までの文書(FR-506)。
 *
 * **帯の並び**: `references`(順)→ `solids`(順)の 1 本の通し。
 * スケッチ(`PartDocument.sketches`)は帯に出さない。配列ではあるが履歴ではなく、
 * 「何番目に作られたか」を表す欄をどこにも持たないためである(帯へ混ぜると、
 * 作られた順を推測で決めることになる)。スケッチは、それを使う立体の依存として
 * 間接的に帯へ効く(下の「立体 → スケッチ → 立体」)。
 *
 * **依存の集め方**: 「他のフィーチャーを指す欄」をすべて数え上げ、指し先が帯の中の
 * ものなら辺を 1 本張る。既にある正本は写さずそのまま呼ぶ。
 *
 * | 依存 | 材料(正本) |
 * |---|---|
 * | 立体 → 立体(消費) | `consumedTargetsOf`(createPartDocument.ts) |
 * | 立体 → スケッチ → 立体 / 作業平面 | `referencedSketchIds`(resolvePart.ts)+ そのスケッチの依存 |
 * | 立体 → 立体(部分形状) | `SubShapeRef.bodyFeatureId`(穴・ねじ穴の面、フィレット・面取りの辺) |
 * | 立体 → 立体(消費しないが指す) | ミラーの対象・鏡の面、曲面の `face`、罫線面/ロフトの立体の面と球、基本形状の頂点、押し出しの「選んだ面まで」 |
 * | 立体 → 基準ジオメトリ | `AxisSpec` の `reference`(回転軸・パターンの向き・ばねの軸) |
 * | 基準ジオメトリ → 何でも | `PlaneSpec` / `ReferenceAxisDefinition` / `ReferencePointDefinition` / `AxisSpec` / `PointReference` |
 * | スケッチ → 立体 | 投影(`SketchProjectedCurveFeature.source`)・交差(`planeSection.targetFeatureId`)・3D スケッチの頂点参照(`PointReference` の `subShape`)・球面上の点(同 `sphereGrid`、FR-431) |
 * | スケッチ → 基準ジオメトリ | 各要素の作図面 `planeId`(任意の作業平面 FR-328)、鏡像の平面 |
 *
 * **順序の規則**: 「どのフィーチャーも、自分が指す先より後ろにいる」。
 * 既存の `resolveReferences.ts`(基準ジオメトリの前方参照の禁止)と `resolvePart.ts`
 * (投影のもとはスケッチを使う立体より前)が解決のときに断っているものと同じ規約で、
 * ここでは**並べ替える前に**新たな違反と、移動した当事者による既存違反の悪化を断る。
 * 基準ジオメトリは立体より前の区間に固定されるので、立体の面に載る作業平面などの
 * 既存の逆転を理由に、無関係な項目の移動まで断らない(TL-01、FR-328)。
 *
 * 例外を投げず、断りは日本語で相手の名前つきに返す(FR-504、NFR-RE-1)。
 *
 * **図形の測定値を使う係数の順序**: `reorderTimeline` / `canMoveHistoryItem` /
 * `moveHistoryItem` は任意引数 `extraDependencies` で、この帯の依存グラフに合わせる追加の
 * 辺を受け取れる(`mergedDependencyGraph`)。図形の測定値(計測した形)を係数経由で使う形は、
 * 測った形より履歴の後ろでなければならないという別の規則を、
 * `historyDependencies` 自体を変えずに足すためのもの。辺は `measure/mathGeometryDependencies.ts`
 * の `mathGeometryHistoryEdges(document)` が作るが、そちらが `historyDependencies` を import
 * しているため、ここから逆に import すると循環する。呼出し側が計算済みの辺を渡す形にして
 * 循環を避けている。省略すれば従来どおりの判定になる。
 */

import type { AxisSpec, PlaneSpec } from '../geometry/planeSpec.js';
import type { SubShapeRef } from '../geometry/subShapeRef.js';
import type { WorkPlaneId } from '../sketch/planeMath.js';
import type {
  CoordinateInput,
  CopyPlacement,
  PointArrayLayout,
  PointReference,
  SketchDocument,
  SketchFeature,
} from '../sketch/types.js';
import { consumedTargetsOf } from './createPartDocument.js';
import { referencedSketchIds, sketchProfileFeatureIds } from './solidSketchReferences.js';
import type {
  PartDocument,
  ReferenceAxisDefinition,
  ReferenceFeature,
  ReferenceFeatureKind,
  ReferencePointDefinition,
  RuledSection,
  SolidFeature,
  SolidFeatureKind,
} from './types.js';

/** 帯の 1 件がどちらの履歴のものか。配列が 2 本あるので、差し込み位置の計算に要る。 */
export type TimelineSection = 'reference' | 'solid';

/** タイムラインの帯に並べる 1 つ。`references`(順)→ `solids`(順)の通し。 */
export interface TimelineEntry {
  /** 帯の中の通し番号(0 始まり)。つまみの位置はこの番号で表す。 */
  readonly index: number;
  readonly section: TimelineSection;
  readonly featureId: string;
  readonly name: string;
  readonly kind: ReferenceFeatureKind | SolidFeatureKind;
  /**
   * 抑制されているか(FR-503)。抑制は削除ではないので帯には出る。
   * 基準ジオメトリは抑制の欄を持たない(`visible` は表示の切替であって、
   * 非表示でも参照はできる)ので常に false。
   */
  readonly suppressed: boolean;
}

/** 並べ替えを断った理由。`blockingFeatureId` は原因になったフィーチャー。 */
export interface ReorderRefusal {
  readonly ok: false;
  /** 日本語の理由。相手のフィーチャーの名前を必ず含める(FR-504、NFR-UX-5)。 */
  readonly reason: string;
  readonly text?: FailureText;
  /**
   * 断りの原因になったフィーチャーの id。依存が壊れるときは「壊れる側」
   * (指している方)の id。位置が履歴の外だったときだけ空文字になる。
   */
  readonly blockingFeatureId: string;
}

type HistoryMoveFailureText =
  | { readonly key: 'featureTree.historyRefusal.missingItem'; readonly parameters: Readonly<Record<string, never>> }
  | { readonly key: 'featureTree.historyRefusal.outsideHistory'; readonly parameters: { readonly name: string } }
  | { readonly key: 'featureTree.historyRefusal.dependency'; readonly parameters: { readonly dependent: string; readonly dependency: string } }
  | { readonly key: 'featureTree.historyRefusal.referenceIntoSolids'; readonly parameters: { readonly name: string } }
  | { readonly key: 'featureTree.historyRefusal.solidIntoReferences'; readonly parameters: { readonly name: string } };

/** Legacy string field for model callers. The UI uses the typed text payload. */
function legacyHistoryMoveReason({ key, parameters: p }: HistoryMoveFailureText): string {
  switch (key) {
    case 'featureTree.historyRefusal.missingItem': return '動かすものが履歴の中にありません。';
    case 'featureTree.historyRefusal.outsideHistory': return `${p.name}を置こうとした位置が履歴の外です。`;
    case 'featureTree.historyRefusal.dependency': return `${p.dependent}は${p.dependency}を使っているので、${p.dependency}より後ろでなければなりません。`;
    case 'featureTree.historyRefusal.referenceIntoSolids': return `${p.name}は基準ジオメトリなので、ソリッドの間へは動かせません。`;
    case 'featureTree.historyRefusal.solidIntoReferences': return `${p.name}はソリッドなので、基準ジオメトリの間へは動かせません。`;
  }
}

function reorderRefusal(blockingFeatureId: string, text: HistoryMoveFailureText): ReorderRefusal {
  const refusal: ReorderRefusal = { ok: false, reason: legacyHistoryMoveReason(text), blockingFeatureId };
  // Keep the public enumerable result used by existing model callers.
  Object.defineProperty(refusal, 'text', { value: text });
  return refusal;
}

export type ReorderOutcome = { readonly ok: true; readonly document: PartDocument } | ReorderRefusal;

/** 動かせるかどうかだけを見た結果(文書を作らない)。 */
export type MoveCheck = { readonly ok: true } | ReorderRefusal;

/* ------------------------------------------------------------------ *
 * 帯を組み立てる
 * ------------------------------------------------------------------ */

/** 帯に並べる 1 本の列を作る(FR-507)。抑制された段も出す(FR-503)。 */
export function buildTimeline(document: PartDocument): readonly TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  for (const feature of document.references) {
    entries.push({
      index: entries.length,
      section: 'reference',
      featureId: feature.id,
      name: feature.name,
      kind: feature.kind,
      suppressed: false,
    });
  }
  for (const feature of document.solids) {
    entries.push({
      index: entries.length,
      section: 'solid',
      featureId: feature.id,
      name: feature.name,
      kind: feature.kind,
      suppressed: feature.suppressed,
    });
  }
  return entries;
}

/** 帯の中の通し番号。履歴に無ければ null。 */
export function timelineIndexOf(document: PartDocument, featureId: string): number | null {
  const found = buildTimeline(document).find((entry) => entry.featureId === featureId);
  return found === undefined ? null : found.index;
}

/* ------------------------------------------------------------------ *
 * 依存グラフ
 * ------------------------------------------------------------------ */

/** 依存を集めるときの手掛かり。文書 1 つにつき 1 回だけ組み立てる。 */
interface DependencyContext {
  /** 基準ジオメトリの id。 */
  readonly referenceIds: ReadonlySet<string>;
  /** 立体(= ボディ)の id。 */
  readonly solidIds: ReadonlySet<string>;
  readonly sketches: readonly SketchDocument[];
  /** スケッチの要素の id → そのスケッチの id。部品文書からの点・端点の参照を引く。 */
  readonly sketchOfElement: ReadonlyMap<string, string>;
  /** スケッチ 1 本ぶんの依存の覚え書き(同じスケッチを何度も歩かないため)。 */
  readonly sketchCache: Map<string, readonly string[]>;
  readonly preciseProfiles: boolean;
}

function createContext(document: PartDocument, preciseProfiles = false): DependencyContext {
  const sketchOfElement = new Map<string, string>();
  for (const sketch of document.sketches) {
    for (const feature of sketch.features) {
      // 同じ id が 2 本のスケッチにあるときは先に出たほうを採る(決定性のため。
      // resolveReferences.ts の点の探し方と同じ約束)。
      if (!sketchOfElement.has(feature.id)) {
        sketchOfElement.set(feature.id, sketch.id);
      }
    }
  }
  return {
    referenceIds: new Set(document.references.map((feature) => feature.id)),
    solidIds: new Set(document.solids.map((feature) => feature.id)),
    sketches: document.sketches,
    sketchOfElement,
    sketchCache: new Map(),
    preciseProfiles,
  };
}

/** 並び順を保ったまま重複を落とす。 */
function dedupe(ids: readonly string[]): readonly string[] {
  return ids.length <= 1 ? ids : [...new Set(ids)];
}

/** 指し先が基準ジオメトリなら 1 本の辺、そうでなければ辺なし。 */
function referenceDependency(context: DependencyContext, featureId: string): readonly string[] {
  return context.referenceIds.has(featureId) ? [featureId] : [];
}

/** 指し先が立体なら 1 本の辺、そうでなければ辺なし。 */
function solidDependency(context: DependencyContext, featureId: string): readonly string[] {
  return context.solidIds.has(featureId) ? [featureId] : [];
}

/** 面・辺・頂点の参照は、その形を持つボディへの依存になる。 */
function subShapeDependencies(context: DependencyContext, ref: SubShapeRef): readonly string[] {
  return solidDependency(context, ref.bodyFeatureId);
}

/**
 * 作図面の id は、基準の 3 面(`'xy'` 等)・3D スケッチ(`'free'`)・任意の作業平面
 * (基準ジオメトリの id)のいずれか。最後のときだけ依存になる。
 */
function workPlaneDependencies(
  context: DependencyContext,
  planeId: WorkPlaneId,
): readonly string[] {
  return referenceDependency(context, planeId);
}

/** スケッチの要素の id(点列の n 番目は `featureId#n`)から、それを持つスケッチを引く。 */
function sketchIdOfElement(context: DependencyContext, elementId: string): string | null {
  const separator = elementId.indexOf('#');
  const featureId = separator < 0 ? elementId : elementId.slice(0, separator);
  return context.sketchOfElement.get(featureId) ?? null;
}

function axisSpecDependencies(context: DependencyContext, spec: AxisSpec): readonly string[] {
  switch (spec.kind) {
    case 'world':
      return [];
    case 'line':
      return sketchDependencies(context, spec.line.sketchId, spec.line.lineFeatureId);
    case 'reference':
      return referenceDependency(context, spec.referenceFeatureId);
  }
}

function pointReferenceDependencies(
  context: DependencyContext,
  reference: PointReference,
): readonly string[] {
  switch (reference.kind) {
    case 'functionPoint': return [...(reference.parent.kind==='surface'?solidDependency(context,reference.parent.featureId)
      :sketchDependencies(context,reference.parent.sketchId,reference.parent.featureId)),...(reference.direction?.sourcePointId
      ?pointReferenceDependencies(context,{kind:'point',pointId:reference.direction.sourcePointId}):[])];
    case 'origin':
      return [];
    case 'previous':
      // 「直前の点」は同じスケッチの中の文脈で、他のフィーチャーを指さない。
      return [];
    case 'point': {
      // 部品文書では基準点を先に見て、無ければスケッチの点を探す
      // (resolveReferences.ts の `pointAt` と同じ順序)。
      const asReference = referenceDependency(context, reference.pointId);
      if (asReference.length > 0) {
        return asReference;
      }
      const sketchId = sketchIdOfElement(context, reference.pointId);
      return sketchId === null ? [] : sketchDependencies(context, sketchId, reference.pointId);
    }
    case 'vertex': {
      const sketchId = sketchIdOfElement(context, reference.featureId);
      return sketchId === null ? [] : sketchDependencies(context, sketchId, reference.featureId);
    }
    case 'subShape':
      return subShapeDependencies(context, reference.ref);
    case 'sphereGrid':
      // 球面上の点(FR-431)は球そのものに乗っているので、球のフィーチャーへ
      // 依存する。球の半径・中心を変えると点が動く(要件 FR-431)ことを、依存の向きでも表す。
      return solidDependency(context, reference.sphereFeatureId);
  }
}

function coordinateDependencies(
  context: DependencyContext,
  input: CoordinateInput,
): readonly string[] {
  return input.mode === 'absolute' ? [] : pointReferenceDependencies(context, input.base);
}

function pointArrayDependencies(
  context: DependencyContext,
  layout: PointArrayLayout,
): readonly string[] {
  switch (layout.kind) {
    case 'linear':
      return coordinateDependencies(context, layout.base);
    case 'circular':
      return coordinateDependencies(context, layout.center);
    case 'grid':
      return coordinateDependencies(context, layout.base);
  }
}

function copyPlacementDependencies(
  context: DependencyContext,
  placement: CopyPlacement,
): readonly string[] {
  switch (placement.kind) {
    case 'mirror':
      // 軸は同じスケッチの線分なので依存にならない。平面は作業平面を指しうる。
      return placement.basis.kind === 'plane'
        ? workPlaneDependencies(context, placement.basis.planeId)
        : [];
    case 'translate':
      return coordinateDependencies(context, placement.delta);
    case 'linearArray':
      return coordinateDependencies(context, placement.direction);
    case 'circularArray':
      return coordinateDependencies(context, placement.center);
  }
}

/**
 * スケッチの要素 1 つが、帯の中の何を指しているか。
 * 網羅 switch にしてあるので、新しい種類を足すとここで型検査が落ちて足し忘れを防げる。
 */
function sketchFeatureDependencies(
  context: DependencyContext,
  feature: SketchFeature,
): readonly string[] {
  switch (feature.kind) {
    case 'point':
      return coordinateDependencies(context, feature.at);
    case 'line':
      return [
        ...coordinateDependencies(context, feature.from),
        ...coordinateDependencies(context, feature.to),
      ];
    case 'arc': {
      const orientation = feature.freeOrientation;
      return [
        ...coordinateDependencies(context, feature.center),
        ...(orientation === undefined
          ? []
          : [
              ...coordinateDependencies(context, orientation.normal),
              ...coordinateDependencies(context, orientation.xAxis),
            ]),
      ];
    }
    case 'pointArray':
      return pointArrayDependencies(context, feature.layout);
    case 'face':
      // 境界に並ぶのは同じスケッチの要素だけ(帯の外)。
      return [];
    case 'rectangle':
      return [
        ...coordinateDependencies(context, feature.corner1),
        ...coordinateDependencies(context, feature.corner2),
      ];
    case 'polygon':
      return coordinateDependencies(context, feature.center);
    case 'slot':
      return [
        ...coordinateDependencies(context, feature.center1),
        ...coordinateDependencies(context, feature.center2),
      ];
    case 'ellipse':
      return coordinateDependencies(context, feature.center);
    case 'spline':
      return feature.points.flatMap((point) => coordinateDependencies(context, point));
    case 'offset':
    case 'functionCurve':
      // オフセットが持つのは同じスケッチの要素の参照と距離だけ。
      return [];
    case 'copy':
      return copyPlacementDependencies(context, feature.placement);
    case 'projectedCurve':
      return [...(context.preciseProfiles ? [feature.id] : []), ...subShapeDependencies(context, feature.source)];
    case 'planeSection':
      return [...(context.preciseProfiles ? [feature.id] : []), ...solidDependency(context, feature.targetFeatureId)];
  }
}

/**
 * スケッチ 1 本が帯の中の何を指しているか(作図面の作業平面と、投影・交差・頂点参照の立体)。
 *
 * 覚え書きへ先に空を入れてから歩くのは、スケッチの中の点が同じスケッチの点を基準に
 * している(相対座標)ときに自分自身を呼び戻すため。外側の呼び出しが全部を集めるので、
 * 呼び戻された側は空を返してよい。
 *
 * 拘束(`SketchDocument.constraints`、FR-313)は見ない。`ConstraintTarget` が指せるのは
 * 同じスケッチの点・端点・曲線だけで、帯の中のものを指す欄を持たないため。
 */
function sketchDependencies(context: DependencyContext, sketchId: string, rootId?: string): readonly string[] {
  const key = JSON.stringify([sketchId, context.preciseProfiles ? rootId : null]);
  const remembered = context.sketchCache.get(key);
  if (remembered !== undefined) {
    return remembered;
  }
  context.sketchCache.set(key, []);
  const sketch = context.sketches.find((candidate) => candidate.id === sketchId);
  if (sketch === undefined) {
    return [];
  }
  const found: string[] = [];
  const selected = context.preciseProfiles && rootId !== undefined ? sketchProfileFeatureIds(sketch, rootId) : null;
  for (const feature of sketch.features) {
    if (selected !== null && !selected.has(feature.id)) continue;
    found.push(...workPlaneDependencies(context, feature.planeId));
    found.push(...sketchFeatureDependencies(context, feature));
  }
  const unique = dedupe(found);
  context.sketchCache.set(key, unique);
  return unique;
}

/**
 * ソリッドフィーチャー 1 つが指しているもの。
 *
 * 消費(ブーリアンの対象と相手・加工の対象・パターンのもと)は `consumedTargetsOf`、
 * 使うスケッチは `referencedSketchIds` が正本なので、ここには写さずそのまま呼ぶ。
 * 残るのは部分形状の参照(`SubShapeRef`)と基準軸の参照だけで、そこだけを網羅 switch で
 * 数え上げる(新しい種類を足すと型検査が落ちる)。
 */
function solidDependencies(
  context: DependencyContext,
  feature: SolidFeature,
): readonly string[] {
  const found: string[] = [];
  for (const consumedId of consumedTargetsOf(feature)) {
    found.push(...solidDependency(context, consumedId));
  }
  // スケッチの一覧を渡すのは、拡大縮小の中心と点集合パターンの点(`PointReference`)が
  // 「どのスケッチか」を持たず、id で探さないと数えられないためである。
  if (context.preciseProfiles && feature.kind === 'revolve') {
    // Recompute needs only the profile; the axis closure is added below.
    found.push(...sketchDependencies(context, feature.profile.sketchId, feature.profile.faceFeatureId));
  } else if (feature.kind === 'pattern' && feature.placement.kind === 'curve') {
    const { sketchId, curveIds, unavailable } = feature.placement.path;
    if (unavailable !== true) found.push(...sketchDependencies(context, sketchId, curveIds[0]));
  } else {
    for (const sketchId of referencedSketchIds(feature, context.sketches)) {
      found.push(...sketchDependencies(context, sketchId, feature.kind === 'extrude' ? feature.profile.faceFeatureId : undefined));
    }
  }
  switch (feature.kind) {
    case 'sew':
      for (const face of feature.surfaceFaces ?? []) {
        found.push(...subShapeDependencies(context, face));
      }
      break;
    case 'boolean':
      // 対象の id は上の消費の一覧で数え終えている。
      break;
    case 'extrude':
      /*
        押し出し(FR-401、FR-415)。「選んだ面まで」(`end.toFace`)だけが立体の面を指す。
        **消費しないが上流を指す**ので、ここで数えないと
        「面を借りている立体」より前へ押し出しを動かせてしまう(FR-507)。
        「次の面まで」(`toNext`)は相手を指す欄を持たない(解決が「直前の生きた立体」を
        選ぶ)ので、文書だけを見るここでは数えられない。
      */
      if (feature.end !== undefined && feature.end.kind === 'toFace') {
        found.push(...subShapeDependencies(context, feature.end.face));
      }
      // 「対象を貫く」(`end.throughTarget`)は対象の立体を名指しする。消費しないが上流を
      // 指すので、ここで数えないと切断の押し出しを対象より前へ動かせてしまう(FR-507)。
      if (feature.end !== undefined && feature.end.kind === 'throughTarget') {
        found.push(...solidDependency(context, feature.end.targetFeatureId));
      }
      break;
    case 'revolve':
      found.push(...axisSpecDependencies(context, feature.axis));
      break;
    case 'hole':
    case 'threadHole':
      found.push(...subShapeDependencies(context, feature.face));
      // 辺からの距離の穴(M-02)は 2 本の辺も上流を指す。
      if (feature.planar?.kind === 'edge-distance') {
        found.push(...subShapeDependencies(context, feature.planar.edge1), ...subShapeDependencies(context, feature.planar.edge2));
      }
      break;
    case 'fillet':
    case 'chamfer':
      for (const target of feature.targets) {
        found.push(...subShapeDependencies(context, target));
      }
      break;
    case 'pattern':
      // 再計算では、配置点が指す頂点や基準点を経由して自分へ戻る参照も調べる。
      if (feature.placement.kind === 'points') {
        if (context.preciseProfiles) {
          for (const slot of feature.placement.points) found.push(...pointReferenceDependencies(context, slot.reference));
        }
      } else if (feature.placement.kind !== 'curve') {
        found.push(
          ...axisSpecDependencies(
            context,
            feature.placement.kind === 'linear'
              ? feature.placement.direction
              : feature.placement.axis,
          ),
        );
      }
      break;
    case 'spring':
      found.push(...axisSpecDependencies(context, feature.axis));
      break;
    case 'primitive':
      // 基本形状(FR-429)。中心の頂点指定と相対座標の参照は上流を指す(**消費しない**)。
      // 向きの軸は他の種類と同じ扱い。
      if (feature.origin.kind === 'vertex') {
        found.push(...subShapeDependencies(context, feature.origin.ref));
      } else if (feature.origin.kind === 'coordinate') {
        found.push(...coordinateDependencies(context, feature.origin.value));
      }
      found.push(...axisSpecDependencies(context, feature.axis));
      break;
    case 'ruled':
      found.push(...ruledSectionDependencies(context, [feature.first, feature.second]));
      break;
    case 'loft':
      found.push(...ruledSectionDependencies(context, feature.sections));
      break;
    case 'draft':
      // 抜き勾配(FR-417)。対象は消費するので上で数え終えているが、面の指紋は別の
      // ボディを指しうる(解決は断るが、並べ替えの判定は解決の成否と無関係に効く)。
      for (const face of [...feature.faces, feature.neutralFace]) {
        found.push(...subShapeDependencies(context, face));
      }
      break;
    case 'mirror':
      /*
        ミラー(FR-419)。**対象を消費しないので `consumedTargetsOf` には
        現れない**が、鏡に映すもとの立体は必ず自分より前になければならない。
        鏡が立体の面のときは
        その面を持つ立体も同じ理由で数える。
      */
      found.push(...solidDependency(context, feature.targetFeatureId));
      if (feature.plane.kind === 'workPlane') {
        found.push(...workPlaneDependencies(context, feature.plane.planeId));
      } else {
        found.push(...subShapeDependencies(context, feature.plane.face));
      }
      break;
    case 'transform':
      // 移動/回転(FR-424)。対象は消費するので上で数え終えている。軸だけを足す。
      if (feature.rotationAxis !== null) {
        found.push(...axisSpecDependencies(context, feature.rotationAxis));
      }
      break;
    case 'scale':
      // 拡大縮小(FR-424)。中心は `PointReference` なので、基準点・立体の頂点を
      // 指していれば数えられる(スケッチの点は id から引く。`pointReferenceDependencies`)。
      found.push(...pointReferenceDependencies(context, feature.origin));
      break;
    case 'sweep':
      // スイープ(FR-409)。断面も経路もスケッチの中なので、上のスケッチの依存で数え終えている。
      break;
    case 'rib':
      // リブ(FR-420)。対象は消費するので上で数え終えており、輪郭はスケッチの中にある。
      break;
    case 'emboss':
    case 'threadShaft':
      // エンボス・外ねじ(FR-421、FR-423)。対象は消費するので上で数え終えているが、
      // 面の指紋は別のボディを指しうる(解決は断るが、並べ替えの判定は解決の成否と無関係)。
      found.push(...subShapeDependencies(context, feature.face));
      break;
    case 'surface':
      /*
        曲面(FR-428)。**どの作り方でも消費しない**が、`face`(立体の面を
        取り出す)のときだけ上流を指すので、ミラーと同じ理由で数える。
        ほかの 4 種はスケッチの面・軸だけで、上の 2 つに数え終えている。
      */
      if (feature.operation.kind === 'face' || feature.operation.kind === 'offset') {
        // 面を借りる立体は `targetFeatureId` と面の指紋の両方が指す(ふつうは同じ id)。
        // 面のオフセット(6 種目)も面を借りるだけなので同じ扱い。
        found.push(...solidDependency(context, feature.operation.targetFeatureId));
        found.push(...subShapeDependencies(context, feature.operation.face));
      } else if (feature.operation.kind === 'blend') {
        found.push(...subShapeDependencies(context, feature.operation.a), ...subShapeDependencies(context, feature.operation.b));
      } else if (feature.operation.kind === 'offsetBody') {
        found.push(...solidDependency(context, feature.operation.targetFeatureId));
      } else if (feature.operation.kind === 'revolve') {
        found.push(...axisSpecDependencies(context, feature.operation.axis));
      }
      break;
    case 'faceRotate':
      found.push(...subShapeDependencies(context, feature.hinge));
      found.push(...subShapeDependencies(context, feature.face));
      break;
    case 'holeTranslate':
    case 'faceOffset':
      // 平らな面の移動。対象は消費するので上で数え終えているが、面の指紋は
      // 別のボディを指しうる(解決は断るが、並べ替えの判定は解決の成否と無関係)。
      found.push(...subShapeDependencies(context, feature.face));
      break;
    case 'shell':
      // くり抜き(FR-418)。対象は消費するので上で数え終えているが、開ける面の
      // 指紋は別のボディを指しうる(解決は断るが、並べ替えの判定は解決の成否と無関係)。
      for (const face of feature.openFaces) {
        found.push(...subShapeDependencies(context, face));
      }
      break;
    case 'surfaceCut':
      if (feature.blade.kind === 'plane') {
        found.push(...planeSpecDependencies(context, feature.blade.plane));
      } else if (feature.blade.kind === 'surface') {
        found.push(...solidDependency(context, feature.blade.surfaceFeatureId));
      }
      // Extrusion sketch dependencies were collected above. Pair links are not dependencies.
      break;
    case 'cut':
      /*
        平面による切断(FR-432)。対象は消費するので上で数え終えているが、
        **切断面が指すもの**(点・辺・面・軸・作業平面)は別のボディや基準ジオメトリを
        指しうる。基準ジオメトリの平面とまったく同じものを指せるので、
        `planeSpecDependencies` をそのまま使う(規則を 2 か所に書かない)。
        `pairedWith` は依存ではない(対の相手は同じ対象を切るだけで、互いを材料にしない)。
      */
      found.push(...planeSpecDependencies(context, feature.plane));
      break;
    case 'thicken': // 消費する対象は consumedTargetsOf で記録済み。
      break;
    case 'functionSurface':
      // 関数は係数だけを参照し、他の履歴の形状には依存しない。
      break;
    case 'importedSolid':
    case 'importedMesh':
      /*
        読み込んだ形の 2 種(FR-802)。**依存は 1 つも無い。**
        スケッチも立体の面も基準ジオメトリも指さず、ファイルから入った形そのものを
        持っているだけなので、履歴のどこへでも動かせる(FR-507)。
      */
      break;
  }
  return found;
}

/**
 * 罫線面・ロフト(FR-430、FR-410)の断面が指しているもの。
 *
 * **立体の面(`solidFace`)と球(`sphere`)は消費しない**ので `consumedTargetsOf` には
 * 現れないが、輪郭を借りるもとの立体は必ず自分より前になければならない
 * ため、ここで数える。
 * スケッチの面は上のスケッチの依存で数え終えている。
 */
function ruledSectionDependencies(
  context: DependencyContext,
  sections: readonly RuledSection[],
): readonly string[] {
  return sections.flatMap((section) => {
    switch (section.kind) {
      case 'sketchFace':
      case 'sketchCurves':
        return [];
      case 'sphere':
        return solidDependency(context, section.sphereFeatureId);
      case 'solidFace':
        return subShapeDependencies(context, section.ref);
    }
  });
}

function referenceAxisDependencies(
  context: DependencyContext,
  definition: ReferenceAxisDefinition,
): readonly string[] {
  switch (definition.kind) {
    case 'twoPoints':
      return [
        ...pointReferenceDependencies(context, definition.from),
        ...pointReferenceDependencies(context, definition.to),
      ];
    case 'edge':
      return subShapeDependencies(context, definition.edge);
    case 'faceNormal':
      return subShapeDependencies(context, definition.face);
    case 'faceIntersection':
      return [
        ...subShapeDependencies(context, definition.face1),
        ...subShapeDependencies(context, definition.face2),
      ];
  }
}

function referencePointDependencies(
  context: DependencyContext,
  definition: ReferencePointDefinition,
): readonly string[] {
  switch (definition.kind) {
    case 'coordinate':
      return coordinateDependencies(context, definition.at);
    case 'vertex':
      return subShapeDependencies(context, definition.vertex);
    case 'edgeMidpoint':
      return subShapeDependencies(context, definition.edge);
    case 'faceCenter':
      return subShapeDependencies(context, definition.face);
  }
}

function planeSpecDependencies(
  context: DependencyContext,
  spec: PlaneSpec,
): readonly string[] {
  switch (spec.kind) {
    case 'threePoints':
      return [
        ...pointReferenceDependencies(context, spec.p1),
        ...pointReferenceDependencies(context, spec.p2),
        ...pointReferenceDependencies(context, spec.p3),
      ];
    case 'pointAndEdge':
      return [
        ...pointReferenceDependencies(context, spec.point),
        ...subShapeDependencies(context, spec.edge),
      ];
    case 'pointAndAxis':
      return [
        ...pointReferenceDependencies(context, spec.point),
        ...axisSpecDependencies(context, spec.axis),
      ];
    case 'pointAndParallelFace':
      return [
        ...pointReferenceDependencies(context, spec.point),
        ...subShapeDependencies(context, spec.face),
      ];
    case 'face':
      return subShapeDependencies(context, spec.face);
    case 'workPlane':
      return workPlaneDependencies(context, spec.planeId);
    case 'tilted':
      return [
        ...workPlaneDependencies(context, spec.base),
        ...axisSpecDependencies(context, spec.axis),
      ];
  }
}

/** 基準ジオメトリ 1 つが指しているもの。 */
function referenceDependencies(
  context: DependencyContext,
  feature: ReferenceFeature,
): readonly string[] {
  switch (feature.kind) {
    case 'referencePlane':
      return planeSpecDependencies(context, feature.plane);
    case 'referenceAxis':
      return referenceAxisDependencies(context, feature.definition);
    case 'referencePoint':
      return referencePointDependencies(context, feature.definition);
    case 'referenceCoordinateSystem':
      return [
        ...pointReferenceDependencies(context, feature.origin),
        ...axisSpecDependencies(context, feature.xAxis),
        ...axisSpecDependencies(context, feature.yAxis),
      ];
  }
}

/**
 * 帯の全項目について「自分より前になければならない項目の id」を作る(FR-507)。
 *
 * 既定では自分自身への辺は落とす。参照が自分へ戻ってくる文書(作業平面 → スケッチの点 →
 * その作業平面)は解決のときに `circularReference` として断られるもので、
 * 並べ替えの可否をここで二重に断らない(同じ規約を 2 か所に書かない)。
 * 再計算は includeSelf を指定し、同じ走査から自己循環も検出する。
 */
export function historyDependencies(
  document: PartDocument,
  options: { readonly includeSelf?: boolean } = {},
): ReadonlyMap<string, readonly string[]> {
  return collectHistoryDependencies(document, options, false);
}

/** Internal recomputation graph; timeline ordering keeps its existing whole-sketch contract. */
export function recomputeHistoryDependencies(document: PartDocument): ReadonlyMap<string, readonly string[]> {
  return collectHistoryDependencies(document, { includeSelf: true }, true);
}

function collectHistoryDependencies(
  document: PartDocument,
  options: { readonly includeSelf?: boolean },
  preciseProfiles: boolean,
): ReadonlyMap<string, readonly string[]> {
  const context = createContext(document, preciseProfiles);
  const graph = new Map<string, readonly string[]>();
  for (const feature of document.references) {
    const ids = referenceDependencies(context, feature);
    graph.set(feature.id, options.includeSelf ? dedupe(ids) : withoutSelf(feature.id, ids));
  }
  for (const feature of document.solids) {
    const ids = solidDependencies(context, feature);
    graph.set(feature.id, options.includeSelf ? dedupe(ids) : withoutSelf(feature.id, ids));
  }
  return graph;
}

function withoutSelf(featureId: string, ids: readonly string[]): readonly string[] {
  return dedupe(ids).filter((id) => id !== featureId);
}

/** そのフィーチャーが参照している(自分より前になければならない)フィーチャーの id。 */
export function dependenciesOf(
  document: PartDocument,
  featureId: string,
): readonly string[] {
  return historyDependencies(document).get(featureId) ?? [];
}

/* ------------------------------------------------------------------ *
 * 並べ替えの妥当性
 * ------------------------------------------------------------------ */

/** 移動で新たに生じた、または移動した当事者が悪化させた依存の逆転。 */
interface DependencyViolation {
  /** 壊れる側(指している方)。 */
  readonly dependent: TimelineEntry;
  /** 指されている方。 */
  readonly dependency: TimelineEntry;
}

/**
 * 前後の位置を比較し、依存先との逆転が生じた辺を探す(TL-01)。既存の逆転は、
 * その辺の当事者を動かして隔たりを広げた場合だけ悪化とする。第三の独立項目が
 * 間へ出入りして隔たりが変わっただけなら、その辺の順序は壊していない。
 * 配列の位置で比較し、仮の並びに残る `TimelineEntry.index` は使わない。
 */
function firstNewOrWorsenedViolation(
  before: readonly TimelineEntry[],
  order: readonly TimelineEntry[],
  graph: ReadonlyMap<string, readonly string[]>,
  movedFeatureId: string,
): DependencyViolation | null {
  const previousPosition = new Map<string, number>();
  before.forEach((entry, index) => {
    if (!previousPosition.has(entry.featureId)) {
      previousPosition.set(entry.featureId, index);
    }
  });
  const position = new Map<string, number>();
  order.forEach((entry, index) => {
    if (!position.has(entry.featureId)) {
      position.set(entry.featureId, index);
    }
  });
  for (let index = 0; index < order.length; index += 1) {
    const entry = order[index];
    for (const dependencyId of graph.get(entry.featureId) ?? []) {
      const at = position.get(dependencyId);
      if (at !== undefined && at >= index) {
        const previousDependent = previousPosition.get(entry.featureId);
        const previousDependency = previousPosition.get(dependencyId);
        if (previousDependent === undefined || previousDependency === undefined) {
          continue;
        }
        const previousGap = previousDependency - previousDependent;
        const movedEndpoint = entry.featureId === movedFeatureId || dependencyId === movedFeatureId;
        if (previousGap < 0 || (movedEndpoint && at - index > previousGap)) {
          return { dependent: entry, dependency: order[at] };
        }
      }
    }
  }
  return null;
}

/**
 * 既存の逆転を挟む経路(立体 → 作業平面 → 立体)でも、新しく上流を追い越してはならない。
 * 移動で前後関係が変わるのは移動項目と追い越した項目だけ。上流(前へ移動)または
 * 下流(後ろへ移動)を1巡して照合し、historyDependencies の辺自体は変えない。
 */
function firstCrossedDependency(
  entries: readonly TimelineEntry[],
  from: number,
  to: number,
  graph: ReadonlyMap<string, readonly string[]>,
): DependencyViolation | null {
  let traversal = graph;
  if (from < to) {
    const dependents = new Map<string, string[]>();
    for (const [id, dependencies] of graph) {
      for (const dependency of dependencies) {
        const users = dependents.get(dependency);
        if (users === undefined) dependents.set(dependency, [id]);
        else users.push(id);
      }
    }
    traversal = dependents;
  }
  const moved = entries[from];
  const visited = new Set<string>([moved.featureId]);
  const queue = [moved.featureId];
  for (let index = 0; index < queue.length; index += 1) {
    for (const id of traversal.get(queue[index]) ?? []) {
      if (!visited.has(id)) {
        visited.add(id);
        queue.push(id);
      }
    }
  }
  for (let index = Math.min(from, to); index <= Math.max(from, to); index += 1) {
    if (index !== from && visited.has(entries[index].featureId)) {
      return from > to
        ? { dependent: moved, dependency: entries[index] }
        : { dependent: entries[index], dependency: moved };
    }
  }
  return null;
}

/** from の位置のものを抜き、to の位置へ差し込んだ新しい配列。 */
function moveInArray<T>(items: readonly T[], from: number, to: number): readonly T[] {
  const moved = items[from];
  const rest = items.filter((_, index) => index !== from);
  return [...rest.slice(0, to), moved, ...rest.slice(to)];
}

interface ReorderPlan {
  readonly section: TimelineSection;
  readonly arrayFrom: number;
  readonly arrayTo: number;
}

/** 並べ替えの下調べ。`plan` が null なら動かす必要が無い(from === to)。 */
type ReorderPlanOutcome = { readonly ok: true; readonly plan: ReorderPlan | null } | ReorderRefusal;

/**
 * `historyDependencies` の帯の依存グラフへ、呼出し側が持ってきた追加の辺を合わせる
 * (図形の測定値を使う係数の
 * 順序規則「測る形は、その値を使う形より履歴の前」)。
 *
 * `measure/mathGeometryDependencies.ts` の `mathGeometryHistoryEdges(document)` がこの形
 * (featureId → 自分より前になければならない featureId の一覧)の辺を作るが、その関数は
 * `historyDependencies`・`buildTimeline` をこのファイルから import しているため、
 * ここから静的 import すると循環になる。そのため**呼出し側が計算済みの辺を引数で渡す**
 * 形にし、このファイルは合わせるだけにする(`historyDependencies` 自体は変えない)。
 * 追加の辺が無い(`undefined` または空)ときは `base` をそのまま返し、図形由来の係数が
 * 無い文書では従来と同じグラフ・同じ結果になる(追加の解析の費用も増えない)。
 */
function mergedDependencyGraph(
  base: ReadonlyMap<string, readonly string[]>,
  extra: ReadonlyMap<string, readonly string[]> | undefined,
): ReadonlyMap<string, readonly string[]> {
  if (extra === undefined || extra.size === 0) {
    return base;
  }
  const merged = new Map<string, readonly string[]>(base);
  for (const [featureId, dependencyIds] of extra) {
    if (dependencyIds.length === 0) {
      continue;
    }
    const existing = merged.get(featureId);
    merged.set(
      featureId,
      existing === undefined || existing.length === 0
        ? dependencyIds
        : dedupe([...existing, ...dependencyIds]),
    );
  }
  return merged;
}

function planReorder(
  document: PartDocument,
  from: number,
  to: number,
  extraDependencies?: ReadonlyMap<string, readonly string[]>,
): ReorderPlanOutcome {
  const entries = buildTimeline(document);
  if (!Number.isInteger(from) || from < 0 || from >= entries.length) {
    return reorderRefusal('', { key: 'featureTree.historyRefusal.missingItem', parameters: {} });
  }
  const moved = entries[from];
  if (!Number.isInteger(to) || to < 0 || to >= entries.length) {
    return reorderRefusal(moved.featureId,
      { key: 'featureTree.historyRefusal.outsideHistory', parameters: { name: moved.name } });
  }
  if (from === to) {
    return { ok: true, plan: null };
  }
  // 先に依存を見るのは、断りの理由として「どのフィーチャーが困るのか」が
  // いちばん役に立つため(FR-504)。置き場の食い違いはその後に見る。
  const graph = mergedDependencyGraph(historyDependencies(document), extraDependencies);
  const violation = firstNewOrWorsenedViolation(
    entries, moveInArray(entries, from, to), graph, moved.featureId,
  ) ?? firstCrossedDependency(entries, from, to, graph);
  if (violation !== null) {
    return reorderRefusal(violation.dependent.featureId, { key: 'featureTree.historyRefusal.dependency',
        parameters: { dependent: violation.dependent.name, dependency: violation.dependency.name } });
  }
  // 基準ジオメトリと立体は別々の配列なので、帯の上でも互いの区間へは入れない。
  const referenceCount = document.references.length;
  const insideSection = moved.section === 'reference' ? to < referenceCount : to >= referenceCount;
  if (!insideSection) {
    const reference = moved.section === 'reference';
    return reorderRefusal(moved.featureId, {
      key: reference ? 'featureTree.historyRefusal.referenceIntoSolids' : 'featureTree.historyRefusal.solidIntoReferences',
      parameters: { name: moved.name },
    });
  }
  const offset = moved.section === 'reference' ? 0 : referenceCount;
  return { ok: true, plan: { section: moved.section, arrayFrom: from - offset, arrayTo: to - offset } };
}

/**
 * 帯の from の位置のものを to の位置へ動かす(FR-507)。
 * 依存を壊すなら理由つきで断り、文書は変えない(FR-504)。
 *
 * `extraDependencies`(任意)は `historyDependencies` の辺に合わせる追加の辺
 * (featureId → 自分より前になければならない featureId の一覧)。図形の測定値を使う係数の
 * 順序規則を効かせるときは、呼出し側が
 * `mathGeometryHistoryEdges(document)`(`measure/mathGeometryDependencies.ts`)を渡す。
 * 省略すれば従来どおり `historyDependencies(document)` だけで判定する。
 */
export function reorderTimeline(
  document: PartDocument,
  from: number,
  to: number,
  extraDependencies?: ReadonlyMap<string, readonly string[]>,
): ReorderOutcome {
  const outcome = planReorder(document, from, to, extraDependencies);
  if (!outcome.ok) {
    return outcome;
  }
  if (outcome.plan === null) {
    // 動かす必要が無いときは同じ文書をそのまま返す(形状キャッシュの鍵を変えない)。
    return { ok: true, document };
  }
  const { section, arrayFrom, arrayTo } = outcome.plan;
  return {
    ok: true,
    document:
      section === 'reference'
        ? { ...document, references: moveInArray(document.references, arrayFrom, arrayTo) }
        : { ...document, solids: moveInArray(document.solids, arrayFrom, arrayTo) },
  };
}

/**
 * そのフィーチャーを帯の `newIndex` へ動かせるか(ドラッグ中の予告に使う。NFR-UX-5)。
 * 文書を作らないので、ドラッグのたびに何度呼んでもよい。
 *
 * `extraDependencies`(任意)は `reorderTimeline` と同じ追加の辺。図形由来の係数が
 * 無い文書では省略でき、費用は増えない(`mathGeometryHistoryEdges` 側が空で早期に返す)。
 */
export function canMoveHistoryItem(
  document: PartDocument,
  featureId: string,
  newIndex: number,
  extraDependencies?: ReadonlyMap<string, readonly string[]>,
): MoveCheck {
  const from = timelineIndexOf(document, featureId);
  if (from === null) {
    return reorderRefusal('', { key: 'featureTree.historyRefusal.missingItem', parameters: {} });
  }
  const outcome = planReorder(document, from, newIndex, extraDependencies);
  return outcome.ok ? { ok: true } : outcome;
}

/**
 * そのフィーチャーを帯の `newIndex` へ動かした新しい文書(`reorderTimeline` の id 版)。
 * `extraDependencies`(任意)は `reorderTimeline` と同じ追加の辺。
 */
export function moveHistoryItem(
  document: PartDocument,
  featureId: string,
  newIndex: number,
  extraDependencies?: ReadonlyMap<string, readonly string[]>,
): ReorderOutcome {
  const from = timelineIndexOf(document, featureId);
  if (from === null) {
    return reorderRefusal('', { key: 'featureTree.historyRefusal.missingItem', parameters: {} });
  }
  return reorderTimeline(document, from, newIndex, extraDependencies);
}

/* ------------------------------------------------------------------ *
 * 途中までの文書(ロールバック、FR-506)
 * ------------------------------------------------------------------ */

/** つまみを `index` に置いたとき、各配列に残る件数。抑制も 1 件として数える(帯の見た目と揃える)。 */
function cutCounts(
  document: PartDocument,
  index: number,
): { readonly references: number; readonly solids: number } {
  const kept = index + 1;
  return {
    references: Math.min(Math.max(kept, 0), document.references.length),
    solids: Math.min(Math.max(kept - document.references.length, 0), document.solids.length),
  };
}

/**
 * つまみを `index` に置いたときの「途中までの文書」(FR-506、FR-507)。
 * `index` は帯の通し番号で、**その段までを含む**。`null` なら文書そのもの。
 *
 * **フィーチャーそのものは複製しない**(配列を切るだけ)。複製すると
 * `resolvePart` が作る段の鍵が変わり、つまみを動かすたびに全段が作り直しになる
 * (NFR-PF-3 に反する)。つまみの位置は保存しないので、この関数は文書へ欄を足さない
 * (抑制 `suppressed` は利用者の指定であって、つまみとは別のもの)。
 */
export function documentUpTo(document: PartDocument, index: number | null): PartDocument {
  const total = document.references.length + document.solids.length;
  if (index === null || index >= total - 1) {
    // 末尾(またはそれ以降)なら切るものが無い。同じ文書をそのまま返す。
    return document;
  }
  const counts = cutCounts(document, index);
  return {
    ...document,
    references: document.references.slice(0, counts.references),
    solids: document.solids.slice(0, counts.solids),
  };
}

/**
 * つまみが `index` にあるとき、新しいフィーチャーを差し込む**配列の**位置(FR-507)。
 * 帯は 1 本の通し番号だが、配列は `references` と `solids` の 2 本あるので、
 * どちらへ入れるかを `section` で受け取る。
 */
export function insertPositionAt(
  document: PartDocument,
  index: number | null,
  section: TimelineSection,
): number {
  const total = document.references.length + document.solids.length;
  const end = section === 'reference' ? document.references.length : document.solids.length;
  if (index === null || index >= total - 1) {
    return end;
  }
  const counts = cutCounts(document, index);
  return section === 'reference' ? counts.references : counts.solids;
}
