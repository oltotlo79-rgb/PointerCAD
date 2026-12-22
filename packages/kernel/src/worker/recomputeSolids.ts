import type {
  BRepBuilderAPI_Copy,
  OpenCascadeInstance,
  TopoDS_Shape,
  TopoDS_Wire,
} from 'opencascade.js/dist/opencascade.full.js';

import { createAllocations } from '../occt/allocations.js';
import { booleanOp } from '../occt/booleanOp.js';
import { recordSweptCylinderPhase } from '../occt/buildBooleanShape.js';
import { booleanPattern } from '../occt/booleanPattern.js';
import { readBrepBytes } from '../occt/brepBytes.js';
import { moveSolidHole } from '../occt/moveSolidHole.js';
import { rotateSolidFace } from '../occt/rotateSolidFace.js';
import { pickSubShape, MISSING_SUB_SHAPE_MESSAGE } from '../occt/pickSubShape.js';
import { editSolidFace } from '../occt/editSolidFace.js';
import type { OcctShapeHandle } from '../occt/makeBox.js';
import { expandedMetalBoundary, type RaisedExpandedMetalSpec } from '../occt/expandedMetalBoundary.js';
import { makeExpandedMetalBoundary } from '../occt/makeExpandedMetalBoundary.js';
import { makeChamfer } from '../occt/makeChamfer.js';
import { makeCut } from '../occt/makeCut.js';
import { makeSurfaceCut, SurfaceCutError } from '../occt/makeSurfaceCut.js';
import { makeDraft } from '../occt/makeDraft.js';
import { makeEmboss } from '../occt/makeEmboss.js';
import { makeFillet } from '../occt/makeFillet.js';
import { EdgeDistanceHoleError, makeHole, resolveHoleFrame } from '../occt/makeHole.js';
import { makePrimitive, resolvePrimitiveOrigin } from '../occt/makePrimitive.js';
import { createMeshCoordinateFrame, type MeshCoordinateFrame } from '../occt/meshCoordinateFrame.js';
import { makeRib } from '../occt/makeRib.js';
import { makeShell } from '../occt/makeShell.js';
import { makeSheetMetalBase } from '../occt/makeSheetMetalBase.js';
import { makeSheetMetalFlanges } from '../occt/makeSheetMetalFlange.js';
import { makeSheetMetalBody } from '../occt/makeSheetMetalBody.js';
import { joinSheetMetalShapes } from '../occt/sheetMetalJoin.js';
import { makeExtrudeSolid, makeRevolveSolid } from '../occt/makeSolidSweep.js';
import { makeSpring, springInputCode } from '../occt/makeSpring.js';
import { makeMeasuredSpring, MeasuredSpringShapeError } from '../occt/makeMeasuredSpring.js';
import type { SurfaceResult } from '../occt/makeSurface.js';
import { makeBlendSurface } from '../occt/makeBlendSurface.js';
import { BlendSurfaceError } from '../occt/blendBoundary.js';
import { makeSurface } from '../occt/makeSurface.js';
import type { FunctionSurfaceInput } from '../occt/functionSurfaceGeometrySpec.js';
import { SurfaceThickenError } from '../occt/makeSurfaceThicken.js';
import { makeSurfaceBodyStep, sourceSurfaceGeometry } from './surfaceBodyStep.js';
import { makeFunctionSurfaceBody } from '../occt/makeFunctionSurfaceBody.js';
import { boundingBoxOf, boundingBoxRange } from '../occt/placeBodies.js';
import { makeSweep } from '../occt/makeSweep.js';
import { makeThinExtrude } from '../occt/makeThinExtrude.js';
import { makeThreadHole, makeThreadShaft } from '../occt/makeThread.js';
import { retainsExternalUnionMark } from '../occt/unionThreadMark.js';
import { curvePatternStations } from '../occt/curvePatternTransforms.js';
import { makeThruSections, sectionWireFromFace } from '../occt/makeThruSections.js';
import { makeVariableFillet } from '../occt/makeVariableFillet.js';
import { resolveFaceReference } from '../occt/matchSubShape.js';
import { sewSolid, sewSolidFaces, SewFacesError } from '../occt/sewSolid.js';
import { mirrorShape, scaleShape, transformShape } from '../occt/transformShape.js';
import { rebindTransformedOrigins } from '../occt/subShapeOrigins.js';
import { buildSolidBodyMesh, measureArea, type SolidMeshJsAdmission } from '../occt/solidMesh.js';
import { planarMomentBytes, tessellate, type SurfaceMesh, type TessellationAdmission } from '../occt/tessellate.js';
import { collectExpandedNativeTopology, type ExpandedNativeTopology } from '../occt/expandedNativeTopology.js';
import { rememberTriangulation, type KnownTriangulation } from '../occt/triangulationReuse.js';
import { ADJACENCY_LINK_LIMIT, boundingDiagonal, faceAt } from '../occt/subShapes.js';
import type {
  AppearanceMatch,
  AppearanceQuery,
  BlendSurfaceStepSpec,
  BooleanStepSpec,
  ExtrudeStepSpec,
  FilletStepSpec,
  HoleStepSpec,
  ImportedSolidStepSpec,
  MeshJsAccounting,
  PrimitiveStepSpec,
  SolidBodyMesh,
  SolidProgress,
  SolidRecomputeRequest,
  SolidRecomputeResult,
  SolidStepFailure,
  SolidStepRequest,
  SolidStepSpec,
  SpringStepSpec,
  SubShapeQuery,
  SurfaceStepSpec,
  TessellationOptions,
  ThreadMarkInfo,
  ThreadStepSpec,
  ThruSectionsStepSpec,
} from '../types.js';
import { meshBackingBytes, meshBackingFailureReason, type MeshBufferSnapshot, type ShapeCache,
  type ShapeCacheStats } from './shapeCache.js';
import { createSheetBodyReuse } from './sheetBodyReuse.js';
import { createPrimitiveReuse } from './primitiveReuse.js';
import { OriginCacheBudget, originBytes as measuredOriginBytes, originRows, withinBodyOriginBudget, withinReplyOriginBudget } from './originBudget.js';
import { EdgeTreatmentFailure } from '../occt/edgeTreatmentFailure.js';
import { HoleFailure } from '../occt/holeFailure.js';
import { SolidSweepFailure } from '../occt/solidSweepFailure.js';
import { isNothingLeft, KernelStepError, sketchInputReason } from '../occt/kernelStepError.js';
import { taggedSolidGeometryReason, GEOMETRY_INTERNAL_MESSAGE, isSolidGeometryFailure, releaseGeometryOnError, SolidGeometryFailure } from '../occt/solidGeometryFailure.js';

const originCacheBudgets = new WeakMap<ShapeCache<CachedSolid>, OriginCacheBudget>();

/**
 * 掃引体(ばね・実らせん)専用の粗いテッセレーション許容値。
 *
 * **背景.** 既定(線形 0.1mm・角度 0.5rad)は φ6 の穴のような小さい円柱面を
 * 「1 周 24 分割以上」に保つぎりぎりの値で(2026-09-04 実測: 半径 3mm の円柱面で
 * 26 分割)、これ以上緩めると穴が角張って見える。**一方で掃引体(ばね・実らせんの溝)は
 * 円柱ではなく B スプライン曲面で近似されるため、同じ許容値でも桁違いに多くの
 * 三角形を要る**(2026-09-04 実測: ばね D20/d2/p5/n4 で三角形 10114 枚・
 * tessellate 380〜900ms。穴 20 個の板全体でも三角形 2172 枚しか無いのと対照的)。
 *
 * **選定根拠(一時的な検査ファイルで実測、検査は削除済み)。**
 * 線形 0.15mm・角度 0.7rad を境に、ばねの三角形数がなだらかに下がる領域(線形
 * 0.13〜0.16mm・角度 0.65〜0.75rad)を見つけた。この領域の外側(0.12 以下・0.18 以上)
 * では逆に増えることがある(BRepMesh が B スプライン曲面を分割する内部の閾値に
 * よる非単調な挙動。2026-09-04 実測)ため、領域の中央である 0.15 / 0.7 を採る。
 *
 * | 形状 | 既定(0.1/0.5) | 0.15/0.7 | 三角形の増減 |
 * |---|---|---|---|
 * | ばね D20/d2/p5/n4 | 10114 枚・380〜900ms | 2066 枚・108〜137ms | -80% |
 * | ばね D10/d1/p2/n4(細い) | 5736 枚 | 3568 枚 | -38% |
 * | ばね D30/d4/p8/n4(太い) | 8198 枚 | 4792 枚 | -42% |
 * | ばね D20/d2/p5/n20(巻数20) | 24262 枚 | 11130 枚 | -54% |
 * | 実らせん M6×1・10巻きの溝 | 1998 枚・93ms | 1506 枚・72ms | -25% |
 *
 * **見た目の確認(0.15/0.7 で線材の断面が何分割になるか、頂点の角度から実測)。**
 * 線径 1mm(半径 0.5mm、最小クラス)でも 18 分割、線径 2mm(半径 1mm)で 18 分割。
 * どちらも要件の下限「8 分割以上」に十分な余裕がある。すべての試したばねの寸法
 * (細い・太い・巻数多い)で既定より必ず速くなり(最悪でも -25%)、悪化した例は無い。
 *
 * **穴には適用しない.** 穴・面取り・押し出し等は既定のまま(このファイルの
 * `isRelaxableSweepStep` が対象を絞る)。穴 20 個の所要(実測 485〜510ms)は
 * ほぼ全て `makeHole` 自身(ブーリアン)が占め、テッセレーションは 1〜2 割
 * (実測 111〜210ms のうち tessellate は 111〜156ms)に過ぎないうえ、
 * 上で書いたとおり緩める余地が無い(24 分割の下限にすでに近い)。
 */
const SWEEP_LINEAR_DEFLECTION = 0.15;
const SWEEP_ANGULAR_DEFLECTION = 0.7;

/** 上の注釈の許容値をまとめた 1 個。 */
const SWEEP_TESSELLATION_OPTIONS: TessellationOptions = {
  linearDeflection: SWEEP_LINEAR_DEFLECTION,
  angularDeflection: SWEEP_ANGULAR_DEFLECTION,
};

/**
 * 粗いテッセレーションを当ててよい段か。
 *
 * ばね(FR-414)は必ず対象。ねじ穴(FR-406)は**実らせんを切ったとき**だけ対象にする
 * (`thread !== null`)。簡略表示(`thread === null`)は下穴の円柱面だけなので、
 * 穴と同じ理由で既定のまま(緩めると円柱面が角張る)。
 *
 * **基本形状(FR-429)は対象にしない**(2026-09-05 実測)。
 * 球とトーラスは面 1 枚の曲面なので三角形が増えることを心配したが、既定
 * (線形 0.1mm・角度 0.5rad)での実測は下表のとおりで、掃引体のような桁違いの
 * 増え方はしなかった(ばねは既定で 10114 枚・380〜900ms)。
 *
 * | 形(既定の寸法) | 既定 0.1/0.5 | 掃引体 0.15/0.7 | 角度だけ 0.8 |
 * |---|---|---|---|
 * | 球 r=10 | 978 枚・47.6ms | 638 枚・19.9ms | 978 枚・28.6ms |
 * | トーラス R=20 r=5 | 2600 枚・56.4ms | 1558 枚・31.7ms | 2300 枚・47.4ms |
 * | 円柱 r=10 h=20 | 124 枚・6.7ms | 100 枚・4.5ms | 124 枚・5.3ms |
 * | 円錐 R=10 h=20 | 385 枚・14.4ms | 279 枚・7.3ms | 385 枚・11.1ms |
 * | 箱 20³ | 12 枚・4.4ms | 12 枚・5.0ms | 12 枚・4.2ms |
 *
 * 緩める目安(球 r=10 で三角形 2000 枚超、または 100ms 超)に**どれも届かない**ので、
 * 見た目を落としてまで緩める理由が無い。**当初の案の
 * 「基本形状だけ `angularDeflection: 0.8`」は、この寸法では効かない**(球で 978 → 978 枚、
 * トーラスで 2600 → 2300 枚)。これらの大きさでは角度ではなく線形の許容値のほうが
 * 細かさを決めているためで、角度だけを緩めても三角形はほとんど減らない。
 *
 * 大きな球(r=100 で 10108 枚・272ms)は既定でも重いが、NFR-PF-2 の上限 500ms には
 * 収まっている。必要になれば段ごとの指定(`SolidStepRequest.tessellation`)で
 * 寸法に応じて緩められるので、ここに寸法の分岐を作らない。
 *
 * **2 種を足した。** どちらも上の表の「掃引体」そのもので、
 * B スプライン曲面が出る作り方だから同じ扱いにする:
 * - **スイープ(FR-409)** は `BRepOffsetAPI_MakePipeShell`(ばねと同じ道具)。
 * - **外ねじ(FR-423)** は**実らせんを切ったとき**(`modeled`)だけ。簡略表示は
 *   B-rep に触れず対象の形をそのまま返すので、対象の粗さを変えてはいけない
 *   (ねじ穴の `thread === null` と同じ理由)。
 *
 * **曲面(FR-428)・切断・抜き勾配などは対象にしない。** 平面と円柱面が主で、
 * 穴と同じ理由(24 分割の下限に近い)で緩める余地が無い。
 */
function isRelaxableSweepStep(step: SolidStepSpec): boolean {
  if (step.kind === 'spring' || step.kind === 'sweep') {
    return true;
  }
  if (step.kind === 'threadShaft') {
    return step.modeled;
  }
  return step.kind === 'thread' && step.thread !== null;
}

/** 許容値が 1 つでも指定されているか(空なら「既定のまま」を意味する)。 */
function hasDeflection(options: TessellationOptions | undefined): options is TessellationOptions {
  return (
    options !== undefined &&
    (options.linearDeflection !== undefined || options.angularDeflection !== undefined)
  );
}

async function createExpandedMetalStep(oc: OpenCascadeInstance, recipe: RaisedExpandedMetalSpec, retainWorldRingProof: boolean,
  shouldCancel?: SolidCancelToken) {
  const checkpoint = async (): Promise<boolean> => {
    if (shouldCancel === undefined) return false;
    await yieldToMessages();
    return shouldCancel();
  };
  const boundary = await expandedMetalBoundary(recipe, checkpoint);
  const solid = boundary === null ? null : await makeExpandedMetalBoundary(oc, boundary, checkpoint, retainWorldRingProof);
  return solid === null ? { status: 'cancelled' } as const : noMarks(solid, solid.volume);
}

/**
 * 段の種類に応じてテッセレーション許容値を選ぶ(「形に応じて緩める」)。
 *
 * 優先順位は **① 段ごとの指定(`SolidStepRequest.tessellation`)→
 * ② 呼び出し側が渡した全体の指定 → ③ 段の種類ごとの既定**(掃引体だけ粗くする)。
 *
 * **呼び出し側が明示的に許容値を指定しているときは、その指定を必ず尊重する.**
 * 掃引体だからと言って上書きすると、呼び出し側の意図(検査で細かい値を敢えて
 * 指定した場合など)を壊すため、①②のどちらも空のときだけ③で選び直す。
 */
function resolveTessellationOptions(
  options: TessellationOptions,
  request: SolidStepRequest,
): TessellationOptions {
  if (hasDeflection(request.tessellation)) {
    return request.tessellation;
  }
  if (hasDeflection(options)) {
    return options;
  }
  return isRelaxableSweepStep(request.step) ? SWEEP_TESSELLATION_OPTIONS : options;
}

/**
 * キャッシュに命中した段のメッシュへ、必要なら表面積を後から足す。
 *
 * 表面積は依頼が `measureAreas` で求めたときだけ測る(`SolidRecomputeRequest` の注釈)。
 * そのため、先の再計算が求めなかった依頼だと、覚えてあるメッシュに `area` が入っていない。
 * ここでその場で測って足す。**形はキャッシュが持っているので段を作り直さない**ので、
 * 費用は表面積の測定 1 回ぶん(面 26 枚の板で 11.4ms)だけで済む。
 */
function withMeasuredArea(
  oc: OpenCascadeInstance,
  mesh: SolidBodyMesh,
  shape: TopoDS_Shape,
  wanted: boolean,
): SolidBodyMesh {
  if (!wanted || mesh.area !== undefined) {
    return mesh;
  }
  return { ...mesh, area: measureArea(oc, shape) };
}

/**
 * キャッシュに預ける 1 件。形と、その形から作った表示用データを組にして持つ。
 *
 * メッシュも一緒に覚えるのは、鍵が当たったときに三角形分割と体積計算まで
 * やり直さずに済ませるため(NFR-PF-3。当たった段は OCCT を一切呼ばない)。
 * `mesh` には面・辺・頂点の一覧(指紋の材料)も入っているので、
 * 加工の段(穴・ねじ穴・R 面取り・C 面取り)が上流を入力にするときも
 * 一覧を作り直さない(「一覧を作り直さない」)。
 * delete() は形と、形を作るために確保した領域(maker 等)の両方を手放す
 * (makeBox.ts の OcctShapeHandle と同じ約束)。
 */
type PrepareExactSurface = (admission?: TessellationAdmission, frame?: MeshCoordinateFrame,
  topology?: ExpandedNativeTopology) => SurfaceMesh | undefined;

export interface CachedSolid {
  readonly prepareSurface?: PrepareExactSurface;
  /** このキャッシュ項目の delete まで借りられるリブの追加材料。 */
  readonly ribTool?: TopoDS_Shape;
  readonly surfaceGeometry?: FunctionSurfaceInput;
  readonly shape: TopoDS_Shape;
  readonly triangulation?: KnownTriangulation;
  readonly tessellation?: TessellationOptions;
  readonly mesh: SolidBodyMesh;
  delete(): void;
}

/**
 * 再計算に要るもの。Worker の中で 1 組だけ作って使い回す。
 *
 * キャッシュを外から渡す形にしてあるのは、検査でキャッシュの当たり外れと
 * 作り直した回数を直に観測できるようにするため。
 */
export interface SolidRecomputeDeps {
  readonly oc: OpenCascadeInstance;
  readonly cache: ShapeCache<CachedSolid>;
  /**
   * Worker-retained display arrays outside this request (every part's adopted display meshes).
   * kernelApi supplies them so that a local request's live budget unions them with the cache by
   * ArrayBuffer identity. Direct callers retain no display meshes and omit it.
   */
  readonly retainedMeshBuffers?: () => Iterable<ArrayBufferLike>;
}

/** The four arrays a body retains, for whole-backing identity accounting. */
export function solidMeshBuffers(
  mesh: Pick<SolidBodyMesh, 'positions' | 'normals' | 'indices' | 'edgePositions'>,
): readonly ArrayBufferLike[] {
  return [mesh.positions.buffer, mesh.normals.buffer, mesh.indices.buffer, mesh.edgePositions.buffer];
}

/** 段を始める前に 1 回ずつ呼ばれる。Comlink 越しでは Comlink.proxy した関数が入る。 */
export type SolidProgressCallback = (progress: SolidProgress) => void;

/**
 * 中止を尋ねる口。true を返すと、残りの段を計算せずに打ち切る。
 *
 * Comlink 越しの呼び出しは必ず Promise を返すので、真偽値と Promise の
 * どちらも受け取れる形にしてある(呼ぶ側は await する)。
 */
export type SolidCancelToken = () => boolean | Promise<boolean>;

/** ブーリアンの相手がキャッシュにも失敗の記録にも無いとき(FR-504、NFR-RE-1)。 */
const MISSING_INPUT_MESSAGE = 'もとになるソリッドが見つかりませんでした。';

/**
 * 読み込んだ三角形の形(`bodyKind: 'mesh'`)を段の材料にしようとしたとき
 * (FR-802)。
 *
 * **メッシュは B-rep へ変換しない**と決めてある(三角形の数だけ面ができて
 * フィレット・穴あけが実用にならないため)。だから三角形の形には**削る形も、材料も、
 * 頂点を借りることも**できない。文言は断りの表のまま。
 */
const MESH_NOT_MACHINABLE_MESSAGE = '読み込んだ三角形の形には、穴あけや面取りはできません。';

/** ブーリアンの相手が、同じ再計算の中で作れなかった段だったとき(FR-504)。 */
function upstreamFailedMessage(label: string): string {
  return `もとになるソリッド「${label}」を作れなかったため、このソリッドも作れませんでした。`;
}

/**
 * 例外から、利用者へそのまま見せる日本語を取り出す。
 *
 * 各 make*.ts(makeHole・makeThread・makeFillet・makeChamfer・makeSpring)は、
 * OCCT の C++ 側が投げる例外(embind を通ると実体へのポインタを指す**数値**として
 * 飛んでくる。makeFillet.ts / makeChamfer.ts の 2026-09-03 実測)をすでに
 * 日本語の Error へ包んで投げ直している。この関数はその最後の網で、
 * 万一 Error でない値(数値・undefined 等)がそのまま飛んできても、
 * 画面に数字や `[object Object]` を出さない(NFR-RE-1「止めずに理由を出す」)。
 */
function toFailureMessage(error: unknown): string {
  if ((isSolidGeometryFailure(error) && error.code === 'geometry-internal')
    || taggedSolidGeometryReason(error)?.code === 'geometry-internal') return GEOMETRY_INTERNAL_MESSAGE;
  if (error instanceof Error) {
    return error.message;
  }
  return '幾何カーネルの内部で失敗しました。値を見直して、もう一度お試しください。';
}

/** 符号を持つ計算部の誤り(面による切断・面の厚み付け・つなぎ面・加工のもとが無い/立体が残らない)の符号。無ければ空。 */
function failureCode(error: unknown, stepId: string, step?: SolidStepSpec): Pick<SolidStepFailure, 'code' | 'parameters'> {
  if (isSolidGeometryFailure(error)) {
    if (error.code === 'geometry-internal' || error.code === 'geometry-spring-internal') {
      console.error('PointerCAD solid geometry', stepId, 'cause' in error ? error.cause : error);
    }
    return { code: error.code, ...(error.parameters === undefined ? {} : { parameters: error.parameters }) };
  }
  const taggedGeometry = taggedSolidGeometryReason(error);
  if (taggedGeometry !== undefined) {
    if (taggedGeometry.code === 'geometry-internal') console.error('PointerCAD solid geometry', stepId, error);
    return taggedGeometry;
  }
  if (step?.kind === 'boolean' && isNothingLeft(error)) {
    return { code: 'nothingLeft', parameters: { geometryCode: 'geometry-nothing-left', operation: step.operation } };
  }
  if (error instanceof SolidSweepFailure) {
    if (error.code === 'sweep-internal') console.error('PointerCAD solid sweep', error.cause);
    return { code: error.code, ...(error.parameters === undefined ? {} : { parameters: error.parameters }) };
  }
  if (error instanceof EdgeTreatmentFailure) {
    if (error.code === 'edge-treatment-internal') console.error('PointerCAD edge treatment', error);
    return { code: error.code, ...(error.parameters === undefined ? {} : { parameters: error.parameters }) };
  }
  if (error instanceof HoleFailure) {
    if (error.code === 'hole-internal') console.error('PointerCAD hole', error);
    return { code: error.code, ...(error.parameters === undefined ? {} : { parameters: error.parameters }) };
  }
  if (error instanceof SewFacesError) return { code: error.reason };
  return error instanceof SurfaceCutError || error instanceof SurfaceThickenError || error instanceof BlendSurfaceError
    || error instanceof KernelStepError || error instanceof EdgeDistanceHoleError ? { code: error.code } : {};
}

/**
 * 段と段の間で 1 回だけ制御を譲る。
 *
 * Promise の解決(マイクロタスク)では Worker は受信待ちの通知を処理できないので、
 * setTimeout を挟んでイベントループを 1 周させる。ここで中止の知らせが届く。
 *
 * **限界:** 止まれるのは段と段の間だけで、1 段の OCCT 演算そのものは途中で止められない。
 * 時間のかかるブーリアン 1 回を打ち切ることはできない。
 */
import { yieldToMessages } from './yieldToMessages.js';

function createSpringSolid(oc: OpenCascadeInstance, spec: SpringStepSpec): OcctShapeHandle & { readonly volume?: number } {
  try {
    const ends = spec.catalogEnds;
    return ends === undefined ? makeSpring(oc, spec) : makeMeasuredSpring(oc, spec, ends.first, ends.second);
  } catch (error) {
    if (error instanceof MeasuredSpringShapeError) {
      const code = error.issue === 'notSingleSolid' ? 'geometry-spring-not-solid' : 'geometry-spring-build';
      throw new SolidGeometryFailure(code, toFailureMessage(error), { end: error.issue }, { cause: error });
    }
    const code = error instanceof Error
      ? springInputCode(error) ?? (error.name === 'AbortError' ? 'geometry-spring-interrupted' : 'geometry-spring-internal')
      : 'geometry-spring-internal';
    throw new SolidGeometryFailure(code, toFailureMessage(error), undefined, { cause: error });
  }
}

function patternInputError(legacyMessage: string, pattern: boolean,
  code: 'geometry-pattern-missing-input' | 'geometry-pattern-upstream-failed' | 'geometry-pattern-mesh-input',
  parameters?: Readonly<Record<string, string>>): Error {
  return pattern ? new SolidGeometryFailure(code, legacyMessage, parameters) : new Error(legacyMessage);
}

/**
 * 段の入力をキャッシュから引く。無ければ理由をつけて断る。
 * 同じ再計算の中で作れなかった段が入力なら、その段の名前を出す(下流も理由つきで失敗させる)。
 *
 * ブーリアンと加工(穴・ねじ穴・R 面取り・C 面取り)の両方が使うので、
 * どちらも同じ「もとになるソリッドが見つかりませんでした。」の文言で断る
 * (もとは findBooleanInput という名前だった)。
 *
 * **「読み込んだ三角形の形(`bodyKind: 'mesh'`)は材料にできない」の断りもここ 1 か所。**
 * 上流の形を触る段は**例外なくこの関数を通る**ので、
 * 段の種類ごとに同じ判定を書き足さずに済む(削る段も、借りるだけの段も、
 * 三角形の形からは面も頂点も取り出せないことに変わりは無い)。
 */
function findStepInput(
  cache: ShapeCache<CachedSolid>,
  failedLabels: ReadonlyMap<string, string>,
  key: string,
  pattern = false,
): CachedSolid {
  const found = cache.get(key);
  if (found !== undefined) {
    if (found.mesh.bodyKind === 'mesh') {
      throw patternInputError(MESH_NOT_MACHINABLE_MESSAGE, pattern, 'geometry-pattern-mesh-input');
    }
    return found;
  }
  const failedLabel = failedLabels.get(key);
  if (failedLabel === undefined) throw patternInputError(MISSING_INPUT_MESSAGE, pattern, 'geometry-pattern-missing-input');
  throw patternInputError(upstreamFailedMessage(failedLabel), pattern, 'geometry-pattern-upstream-failed', { label: failedLabel });
}

/** Classify raw exceptions only while the requested geometry producer is running. */
function runGeometryProducer<T>(operation: string, build: () => T): T {
  try {
    return build();
  } catch (error) {
    if (isSolidGeometryFailure(error) || isNothingLeft(error)) throw error;
    throw new SolidGeometryFailure('geometry-internal', GEOMETRY_INTERNAL_MESSAGE, undefined,
      { cause: { operation, error } });
  }
}

// Shared curve and planar makers already report input facts to the sketch Worker.
function runProfileGeometryProducer<T>(build: () => T): T {
  try {
    return build();
  } catch (error) {
    if (error instanceof KernelStepError || (error instanceof Error && error.name === 'AbortError')) throw error;
    if (isSolidGeometryFailure(error) && !error.code.startsWith('geometry-transform-')) throw error;
    if (taggedSolidGeometryReason(error)?.code.startsWith('geometry-profile-')) throw error;
    const original = error instanceof Error ? error : undefined;
    const reason = original === undefined ? undefined : sketchInputReason(original);
    switch (reason?.code) {
      case 'arcRadius':
        throw new SolidGeometryFailure('geometry-profile-arcRadius', original?.message ?? GEOMETRY_INTERNAL_MESSAGE, { radius: reason.radius });
      case 'faceNoCurves': case 'notConnected': case 'faceOpen': case 'faceNotPlanar':
      case 'faceSelfIntersection': case 'segmentEdge': case 'arcEdge':
        throw new SolidGeometryFailure(`geometry-profile-${reason.code}`, original?.message ?? GEOMETRY_INTERNAL_MESSAGE);
      default:
        throw new SolidGeometryFailure('geometry-internal', GEOMETRY_INTERNAL_MESSAGE, undefined, { cause: error });
    }
  }
}

/**
 * 2 つの立体を組み合わせる段。
 * 入力の形はキャッシュの持ち物なので、この段では解放しない(booleanOp も引数に触れない)。
 */
function isPositiveZAxis(axis: readonly [number, number, number]): boolean {
  return axis[0] === 0 && axis[1] === 0 && axis[2] === 1;
}

function sweptCylinderSubtraction(spec: SolidStepSpec, steps: ReadonlyMap<string, SolidStepSpec>): boolean {
  if (spec.kind !== 'boolean' || spec.operation !== 'subtract' || spec.transforms !== undefined || spec.requireRemoval === true) return false;
  const target = steps.get(spec.targetKey), tool = steps.get(spec.toolKey);
  if (target?.kind !== 'primitive' || target.shape.kind !== 'cylinder' || target.originQuery !== null
    || tool?.kind !== 'transform' || tool.rotationAngle !== 0 || !isPositiveZAxis(target.axis)) return false;
  const sweep = steps.get(tool.targetKey);
  return sweep?.kind === 'spring' && sweep.catalogEnds === undefined && isPositiveZAxis(sweep.direction)
    && sweep.coilDiameter === target.shape.radius * 2
    && sweep.origin[0] + tool.translation[0] === target.origin[0]
    && sweep.origin[1] + tool.translation[1] === target.origin[1];
}

/** Only the real intermediate tools of a proven swept-cylinder cut can reuse their measured mass. */
function sweptCylinderToolKeys(steps: ReadonlyMap<string, SolidStepSpec>): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const candidate of steps.values()) {
    if (candidate.kind !== 'boolean' || !sweptCylinderSubtraction(candidate, steps)) continue;
    const moved = steps.get(candidate.toolKey);
    if (moved?.kind !== 'transform' || moved.translation[0] !== 0 || moved.translation[1] !== 0
      || !Number.isFinite(moved.translation[2]) || moved.translation[2] <= 0) continue;
    keys.add(candidate.toolKey);
    keys.add(moved.targetKey);
  }
  return keys;
}

function inheritedSweptVolume(proofs: WeakMap<TopoDS_Shape, number> | undefined,
  source: TopoDS_Shape, moved: OcctShapeHandle): number | undefined {
  const volume = proofs?.get(source);
  if (volume === undefined || !Number.isFinite(volume) || volume <= 0) return undefined;
  try {
    return !source.IsNull() && !moved.shape.IsNull() ? volume : undefined;
  } catch (error) {
    releaseGeometryOnError(() => moved.delete(), error);
  }
}

interface SolidStepContext {
  readonly featureId: string | undefined;
  readonly stepsByKey: ReadonlyMap<string, SolidStepSpec>;
  readonly useOrientedBounds: boolean;
  readonly sweptToolVolumes: WeakMap<TopoDS_Shape, number> | undefined;
}

/** ねじ段を直接一方の入力に使う一度の和だけを調べる。 */
function prepareUnionThreadMark(
  oc: OpenCascadeInstance,
  spec: BooleanStepSpec,
  context: SolidStepContext,
  target: CachedSolid,
  tool: CachedSolid,
): { readonly observe: NonNullable<Parameters<typeof booleanOp>[5]>; readonly marks: () => readonly ThreadMarkInfo[] } | undefined {
  if (spec.operation !== 'union') return undefined;
  const targetStep = context.stepsByKey.get(spec.targetKey);
  const toolStep = context.stepsByKey.get(spec.toolKey);
  const targetIsShaft = targetStep?.kind === 'threadShaft';
  const toolIsShaft = toolStep?.kind === 'threadShaft';
  if (targetIsShaft === toolIsShaft) return undefined;
  const [shaft, other] = targetIsShaft ? [target, tool] : [tool, target];
  const shaftStep = targetIsShaft ? targetStep : toolStep;
  if (shaftStep?.kind !== 'threadShaft') return undefined;
  const [mark] = shaft.mesh.threadMarks;
  if (shaft.mesh.threadMarks.length !== 1 || mark?.drawing?.kind !== 'external') return undefined;
  let retained = false;
  return {
    observe: (maker, output) => {
      retained = retainsExternalUnionMark(oc, shaft.shape, other.shape, output, mark, shaftStep.modeled ? undefined : maker);
    },
    marks: () => retained ? [mark] : [],
  };
}

function createBooleanSolid(
  oc: OpenCascadeInstance,
  spec: BooleanStepSpec,
  cache: ShapeCache<CachedSolid>,
  failedLabels: ReadonlyMap<string, string>,
  context: SolidStepContext,
): StepSolidResult {
  const { featureId, useOrientedBounds } = context;
  const pattern = spec.transforms !== undefined || spec.curvePattern !== undefined;
  const target = findStepInput(cache, failedLabels, spec.targetKey, pattern);
  const tool = findStepInput(cache, failedLabels, spec.toolKey, pattern);
  if (pattern) {
    const shape = spec.patternTool === 'rib' ? tool.ribTool : tool.shape;
    const combined = runGeometryProducer('boolean-pattern', () => {
      if (shape === undefined) throw new Error(MISSING_INPUT_MESSAGE);
      const transforms = spec.curvePattern === undefined ? spec.transforms ?? []
        : curvePatternStations(oc, spec.curvePattern).transforms;
      return booleanPattern(oc, spec, transforms, { shape: target.shape, origins: target.mesh.origins }, shape, featureId);
    });
    return noMarks(combined, combined.volume);
  }
  const semantic = featureId !== undefined && target.mesh.origins?.state === 'tracked'
    && tool.mesh.origins?.state === 'tracked'
    ? { featureId, target: target.mesh.origins, tool: tool.mesh.origins } : undefined;
  const thread = prepareUnionThreadMark(oc, spec, context, target, tool);
  // 「何も削れない差」の断りは、段の欄が立っているときだけ頼む(既定は従来どおり)。
  const combined = runGeometryProducer(spec.operation, () => booleanOp(oc, spec.operation, target.shape, tool.shape, semantic, thread?.observe,
    spec.requireRemoval === true ? { requireRemoval: true } : useOrientedBounds ? { useOrientedBounds: true } : undefined));
  return { handle: combined, volume: combined.volume, threadMarks: thread?.marks() ?? [] };
}

/**
 * 頂点を基準にする基本形状なのに、頂点を持つ立体の段が指定されていないとき(FR-504)。
 * `originQuery` と `targetKey` は必ず組で来る約束(`PrimitiveStepSpec` の注釈)なので、
 * ここへ来るのは組み立て側の取りこぼしだが、画面を止めずに理由を出す(NFR-RE-1)。
 */
const MISSING_PRIMITIVE_TARGET_MESSAGE =
  '中心にする頂点を持つソリッドが見つかりません。頂点を選び直してください。';

/**
 * 基本形状の段(FR-429)。ふつうは中心・向き・寸法だけで決まるので上流の形を見ない。
 *
 * **`originQuery` があるときだけ、`targetKey` の形から頂点を引いて基準点にする。**
 * そのとき `origin` は「頂点からのオフセット」になるので、
 * 頂点の座標へ足してから `makePrimitive` へ渡す。
 *
 * **対象は消費しない。** 穴・ねじ穴・面取り・ブーリアンの `targetKey` は対象を食べるが、
 * ここは頂点の座標を読むだけなので、対象のボディはそのまま画面に残る(結果は 2 ボディ)。
 * 消費の有無を決めているのは段の `visible` で、この関数はそれに一切触れない。
 *
 * 頂点の一覧は `CachedSolid.mesh.vertices`(上流の段が作ったときの一覧)をそのまま使うので、
 * 一覧を作り直さない(NFR-PF-2、「一覧を作り直さない」)。
 */
function createPrimitiveSolid(
  oc: OpenCascadeInstance,
  spec: PrimitiveStepSpec,
  cache: ShapeCache<CachedSolid>,
  failedLabels: ReadonlyMap<string, string>,
  featureId?: string,
): OcctShapeHandle {
  if (spec.originQuery === null) {
    return makePrimitive(oc, spec, featureId);
  }
  if (spec.targetKey === null) {
    throw new Error(MISSING_PRIMITIVE_TARGET_MESSAGE);
  }
  const target = findStepInput(cache, failedLabels, spec.targetKey);
  const origin = resolvePrimitiveOrigin(
    oc,
    spec.originQuery,
    spec.origin,
    target.shape,
    target.mesh.vertices,
    target.mesh.origins,
  );
  // 解決し終えた指紋と鍵は落として渡す。makePrimitive は世界座標だけを見る約束なので、
  // 解決済みであることを型ではなく値で示しておく(二重に解決する余地を残さない)。
  return makePrimitive(oc, { ...spec, origin, originQuery: null, targetKey: null }, featureId);
}

/**
 * 罫線面(FR-430)・ロフト(FR-410)の段。
 *
 * 断面が**立体の面(`faceQuery`)のときだけ**、`targetKey` の形と部分形状の一覧を
 * キャッシュから引いて面を選び直し、その外周を輪郭として取り出す(`sectionWireFromFace`)。
 * 引き方は穴・ねじ穴・面取りとまったく同じ `findStepInput` で、**同じ手順を 2 か所に書かない**。
 * 一覧(`CachedSolid.mesh`)は上流の段が作ったものをそのまま使うので作り直さない。
 *
 * **対象は消費しない**。輪郭を貸した立体はそのまま画面に残るので、
 * 1 つにまとめたければ利用者が和(FR-404)を取る。消費の有無を決めているのは段の
 * `visible` で、この関数はそれに一切触れない。
 *
 * 取り出した輪郭は出来上がった形と寿命を揃える(結果を手放すときに一緒に手放す)。
 * `makeThruSections` の中で確保したものと同じ扱いにして、解放の責任を 1 か所にまとめる。
 */
function createThruSectionsSolid(
  oc: OpenCascadeInstance,
  spec: ThruSectionsStepSpec,
  options: TessellationOptions,
  cache: ShapeCache<CachedSolid>,
  failedLabels: ReadonlyMap<string, string>,
): OcctShapeHandle {
  const { keep, release } = createAllocations();
  try {
    const faceWires = new Map<number, TopoDS_Wire>();
    for (let index = 0; index < spec.sections.length; index += 1) {
      const section = spec.sections[index];
      if (section.kind !== 'faceQuery') {
        continue;
      }
      const target = findStepInput(cache, failedLabels, section.targetKey);
      faceWires.set(
        index,
        runProfileGeometryProducer(() => sectionWireFromFace(oc, target.shape, target.mesh, section.query, keep)),
      );
    }
    const handle = keep(runProfileGeometryProducer(() => makeThruSections(oc, spec, options, faceWires)));
    return {
      shape: handle.shape,
      delete: release,
    };
  } catch (error) {
    try {
      releaseGeometryOnError(release, error);
    } catch (failure) {
      if (failure === error) throw error;
      throw new SolidGeometryFailure('geometry-internal', GEOMETRY_INTERNAL_MESSAGE, undefined, { cause: failure });
    }
  }
}

/**
 * 薄板押し出し(FR-416)に、終端の指定やテーパ角が一緒に来たとき(FR-504)。
 *
 * 薄板は輪郭をオフセットして帯を押し出す別の作り方(`occt/makeThinExtrude.ts`)で、
 * 終端(両側・次の面まで)とテーパは受け取れない。**黙って無視すると、利用者が
 * 指定したはずの終端が効かない形が黙ってできる**ので、理由をつけて断る。
 */
const THIN_EXTRUDE_SHAPING_MESSAGE =
  '薄い板の押し出しでは、終端の指定と側面の傾きは使えません。厚みを外すか、指定を外してください。';

/**
 * 押し出しの段(FR-401、FR-415、FR-416)。従来の「距離ぶん片側へ」に、
 * 終端・テーパ・薄板が乗った(`ExtrudeStepSpec` の注釈)。
 *
 * 3 通りに分かれる:
 * - **薄板**(`thin`)は `makeThinExtrude`。輪郭をオフセットした帯を押し出す別の作り方。
 * - **「次の面まで」**(`end.kind === 'toNext'`)は相手の形が要るので、`targetKey` の段を
 *   キャッシュから引いて渡す。**相手は消費しない**(材料の位置を読むだけ)。
 * - それ以外は `makeExtrudeSolid` へそのまま渡す。欄をすべて省いた依頼は
 *   従来の押し出しと 1 ドットも変わらない。
 */
function createExtrudeSolid(
  oc: OpenCascadeInstance,
  spec: ExtrudeStepSpec,
  options: TessellationOptions,
  cache: ShapeCache<CachedSolid>,
  failedLabels: ReadonlyMap<string, string>,
  featureId?: string,
): OcctShapeHandle {
  if (spec.thin !== undefined) {
    if (spec.end !== undefined || spec.taperAngle !== undefined) {
      throw new Error(THIN_EXTRUDE_SHAPING_MESSAGE);
    }
    return makeThinExtrude(
      oc,
      {
        profile: spec.profile,
        direction: spec.direction,
        distance: spec.distance,
        thickness: spec.thin.thickness,
        side: spec.thin.side,
      },
      options,
    );
  }

  let target: TopoDS_Shape | null = null;
  if (spec.end?.kind === 'toNext' || spec.end?.kind === 'throughTarget') {
    if (spec.targetKey === undefined || spec.targetKey === null) {
      throw new SolidSweepFailure(spec.end.kind === 'toNext' ? 'extrude-next-target' : 'extrude-through-target');
    }
    // どちらも相手を消費しない(長さを決めるために形を読むだけ)。
    target = findStepInput(cache, failedLabels, spec.targetKey).shape;
  }

  return makeExtrudeSolid(oc, spec, options, {
    end: spec.end,
    taperAngle: spec.taperAngle,
    taperOutward: spec.taperOutward,
    target,
  }, featureId);
}

/**
 * R 面取りの段(FR-407、FR-426)。半径が数 1 つなら一定半径、始点と終点の 2 つなら可変半径。
 *
 * **振り分けはここ 1 か所だけ**にして、作り手(`makeFillet.ts` / `makeVariableFillet.ts`)は
 * それぞれ 1 種類の半径だけを見る(ファイルは別のまま)。
 * 可変半径は段の中のすべての辺に同じ 2 値を当てる(`FilletRadiusSpec` の注釈)。
 */
function createFilletSolid(
  oc: OpenCascadeInstance,
  spec: FilletStepSpec,
  target: CachedSolid,
  featureId?: string,
): OcctShapeHandle {
  const radius = spec.radius;
  if (typeof radius === 'number') {
    return makeFillet(oc, { ...spec, radius }, target.shape, target.mesh,
      featureId !== undefined && target.mesh.origins?.state === 'tracked'
        ? { featureId, origins: target.mesh.origins } : undefined);
  }
  return makeVariableFillet(oc, target.shape, target.mesh, {
    targets: spec.targets.map((subShape) => ({
      target: subShape,
      startRadius: radius.start,
      endRadius: radius.end,
    })),
  });
}

/**
 * 辺からの距離の穴・ねじ穴(M-02)。`makeHole`・`makeThreadHole` は辺の一覧を受け取らないので、今の形の辺の一覧
 * (`target.mesh.edges`)を渡した `resolveHoleFrame` で中心を求め、同じ面・傾きの中心点の穴に直して渡す
 * (中心は面の上にあり、中心点の穴の面への写しで変わらない)。ほかの置き方の依頼はそのまま返す。
 * 断りの文(辺が見つからない・直線でない・面の縁でない・平行・面の外)は `resolveHoleFrame` のまま段の失敗になる。
 */
function withEdgeDistanceCenters<T extends HoleStepSpec | ThreadStepSpec>(oc: OpenCascadeInstance, spec: T, target: CachedSolid): T {
  if (spec.planar?.kind !== 'edge-distance') return spec;
  const frame = resolveHoleFrame(oc, target.shape, target.mesh.faces, spec, target.mesh.origins, target.mesh.edges);
  return { ...spec, planar: undefined, centers: frame.origins };
}

/**
 * 曲面の段(FR-428)。**閉じた立体ではなく面のボディ**を作る。
 *
 * 作り方が「すでにある立体の面を取り出す」(`shape.kind === 'face'`)か「その面を距離だけ
 * 離す」(`shape.kind === 'offset'`)ときだけ、`targetKey` の形と部分形状の一覧を
 * キャッシュから引いて渡す。引き方は穴・面取り・罫線面とまったく同じ `findStepInput` で、
 * **同じ手順を 2 か所に書かない**。**対象は消費しない**(面を貸した立体は画面に残る)。
 *
 * `makeSurface` は「面ができたか」の判定のために面積を必ず 1 回測っており、その値を
 * `SurfaceResult.area` に添えて返す。**その面積をそのまま持ち帰り、`buildSolidBodyMesh` の
 * `knownArea` へ渡して測り直さない**(ブーリアンが体積を添えて返すのと同じ流儀)。
 * 面積を欄に載せるかどうかの判断(`measureAreas`)は変えていない。
 */
function createSurfaceSolid(
  oc: OpenCascadeInstance,
  spec: SurfaceStepSpec,
  options: TessellationOptions,
  cache: ShapeCache<CachedSolid>,
  failedLabels: ReadonlyMap<string, string>,
  featureId?: string,
): SurfaceResult {
  if (spec.targetKey === null) {
    return runProfileGeometryProducer(() => makeSurface(oc, spec.shape, null, null, options, featureId));
  }
  const target = findStepInput(cache, failedLabels, spec.targetKey);
  return runProfileGeometryProducer(() => makeSurface(oc, spec.shape, target.shape, target.mesh, options, featureId));
}

/**
 * 読み込んだ形のベースボディの段(FR-802)。
 *
 * **抱き込んであるバイト列から B-rep を戻すだけ**で、形を作り替えない。読み込んだ形は
 * 再計算で変わりようがないので、**2 回目以降は段の鍵(`shapeRef`)が形状キャッシュに当たり、
 * この関数は呼ばれない**(`SolidRecomputeResult.cacheHits` が増える。
 * 「キャッシュの形をそのまま返す」)。ここが走るのは初回と、Worker が作り直された後だけである。
 *
 * 戻した形の持ち主はこの段で、`OcctShapeHandle` の約束どおり `delete()` で手放す
 * (`readBrepBytes` は形 1 つしか確保しないので、一緒に解放する道具が無い)。
 * 読めなかったときは `readBrepBytes` が日本語の理由で断り、段 1 つの失敗になる(FR-504)。
 */
function createImportedSolid(
  oc: OpenCascadeInstance,
  spec: ImportedSolidStepSpec,
): OcctShapeHandle {
  const shape = readBrepBytes(oc, spec.bytes);
  return {
    shape,
    delete(): void {
      shape.delete();
    },
  };
}

/**
 * 1 段ぶんの作り手の結果。ねじ穴・おねじ、おねじを端でつないだ和は画面へ返すねじの印を持つ。
 * 印のない段は空配列で揃える。
 */
type StepShapeHandle = OcctShapeHandle & { readonly ribTool?: TopoDS_Shape;
  readonly prepareSurface?: PrepareExactSurface; readonly linearExpandedBoundary?: true };

interface StepSolidResult {
  readonly handle: StepShapeHandle;
  readonly threadMarks: readonly ThreadMarkInfo[];
  /**
   * 作り手がすでに測ってある体積(mm³)。無ければ `buildSolidBodyMesh` がその場で測る。
   *
   * ブーリアンを通る段(和・差・積・穴)は、`booleanOp` が「立体が残ったか」の判定のために
   * 結果の体積を必ず 1 回測っている(`booleanOp.ts` の `BooleanResult`)。同じ形なので
   * 測り直しても同じ値になるだけで、そのぶん(面 26 枚の板で 7.5〜11ms)が無駄になる。
   */
  readonly volume?: number;
  /**
   * 作り手がすでに測ってある表面積(mm²)。無ければ `buildSolidBodyMesh` がその場で測る
   * (求められているときだけ。`SolidBodyMesh.area` の注釈)。
   *
   * いま値を持って帰るのは曲面の段(`makeSurface`)だけで、「面ができたか」の判定のために
   * 結果の面積を必ず 1 回測っている(`makeSurface.ts` の `SurfaceResult`)。
   * 同じ形なので測り直しても同じ値になるだけである。
   */
  readonly area?: number;
}

class CancelProbeError extends Error {}

async function createBlendStep(oc: OpenCascadeInstance, spec: BlendSurfaceStepSpec, cache: ShapeCache<CachedSolid>,
  failedLabels: ReadonlyMap<string, string>, shouldCancel?: SolidCancelToken) {
  const boundary = (edge: BlendSurfaceStepSpec['a']) => {
    const source = findStepInput(cache, failedLabels, edge.sourceKey);
    return { shape: source.shape, tables: source.mesh, query: edge.query };
  };
  const input = { a: boundary(spec.a), b: boundary(spec.b), weightA: spec.weightA, weightB: spec.weightB, flipB: spec.flipB };
  const result = shouldCancel === undefined ? makeBlendSurface(oc, input) : await makeBlendSurface(oc, input, undefined, async () => {
    await yieldToMessages();
    try { return await shouldCancel(); }
    catch (cause) { throw new CancelProbeError('取り消しの確認に失敗しました。', { cause }); }
  });
  return result.status === 'shape' ? noMarks(result, 0) : result;
}

function makeShellStep(oc: OpenCascadeInstance, spec: Extract<SolidStepSpec, { kind: 'shell' }>, target: CachedSolid): StepSolidResult {
  return noMarks(makeShell(oc, target.shape, target.mesh, spec));
}

/** ねじの印を持たない段の結果を組み立てる(押し出し・穴・面取り・ばね等)。 */
function noMarks(handle: StepShapeHandle, volume?: number, area?: number): StepSolidResult {
  return { handle, threadMarks: [], volume, area };
}

function createSewStep(
  oc: OpenCascadeInstance,
  spec: Extract<SolidStepSpec, { kind: 'sew' }>,
  options: TessellationOptions,
  cache: ShapeCache<CachedSolid>,
  failedLabels: ReadonlyMap<string, string>,
): StepSolidResult {
  if ('profiles' in spec) {
    try {
      return noMarks(sewSolid(oc, spec, options));
    } catch (error) {
      if (isSolidGeometryFailure(error) || (error instanceof Error && error.name === 'AbortError')) throw error;
      throw new SolidGeometryFailure('geometry-internal', GEOMETRY_INTERNAL_MESSAGE, undefined, { cause: error });
    }
  }
  const { keep, release } = createAllocations();
  try {
    const faces = spec.faces.map(({ targetKey, query }) => {
      const target = findStepInput(cache, failedLabels, targetKey);
      if (query.kind !== 'face') throw new SewFacesError('missing-face');
      const match = resolveFaceReference(target.mesh.faces, query,
        boundingDiagonal(oc, target.shape) * 0.5, target.mesh.origins);
      if (match.status !== 'matched') throw new SewFacesError('missing-face');
      const face = faceAt(oc, target.shape, match.match.index);
      if (face === null) throw new SewFacesError('missing-face');
      // faceAt の wrapper はここが所有し、下地を共有するキャッシュの形は借用のまま。
      return { ownership: 'borrowed' as const, face: keep(face) };
    });
    const result = sewSolidFaces(oc, { faces, tolerance: spec.tolerance });
    return noMarks(result, result.volume);
  } finally {
    release();
  }
}

/**
 * 段の種類ごとに作り手を選ぶ。各節は return で閉じる(no-fallthrough)。
 * 作れないときは、どの作り手も利用者へ見せられる日本語の Error を投げる。
 *
 * **加工の段(穴・ねじ穴・R 面取り・C 面取り)は入力の形と部分形状の一覧が要る**ので、
 * `findStepInput` でキャッシュから取り出す。`CachedSolid.mesh` にはすでに
 * `faces` / `edges` / `vertices` が入っているので、一覧を作り直さない(NFR-PF-2)。
 * `mesh` は `SubShapeTables`(`{ faces, edges, vertices }`)の上位互換の形なので、
 * R 面取り・C 面取りへはそのまま渡せる(構造的部分型)。
 * **ばね(FR-414)は `targetKey` を持たないので、この取り出しを行わない**
 * (押し出し・回転・縫合と同じ「新しいボディを作る」段)。
 * **基本形状(FR-429)も同じ「作る」段だが、基準点を立体の頂点にしたときだけ
 * `targetKey` の形から頂点を引く**。それでも対象は消費しない
 * (`createPrimitiveSolid` の注釈)。
 *
 * **Should 群・Could 群も同じ 3 通りに分かれる:**
 * - **対象を取らない「作る」段**: スイープ(FR-409)、曲面(FR-428。ただし面を取り出す
 *   作り方だけは対象の形を借りる)。
 * - **対象を借りるが消費しない段**: ミラー(FR-419)、
 *   押し出しの「次の面まで」(FR-415)、曲面の「面を取り出す」(FR-428)。
 * - **対象を消費する段**: 抜き勾配・移動/回転・拡大縮小・リブ・エンボス・外ねじ・
 *   切断・くり抜き。
 *
 * 消費するかどうかを決めているのは段の `visible`(model が組み立てる)で、
 * この関数はそれに一切触れない。ここに書いてあるのは model が取り違えないための覚え書き。
 */
function createStepSolid(
  oc: OpenCascadeInstance,
  spec: Exclude<SolidStepSpec, { kind: 'blend' | 'raisedExpandedMetal' }>,
  options: TessellationOptions,
  cache: ShapeCache<CachedSolid>,
  failedLabels: ReadonlyMap<string, string>,
  context: SolidStepContext,
): StepSolidResult {
  const { featureId } = context;
  switch (spec.kind) {
    case 'functionSurface': {
      const result = makeFunctionSurfaceBody(oc, spec.geometry);
      return noMarks(result, result.volume, result.area);
    }
    case 'sheetBody': {
      const result = makeSheetMetalBody(oc, spec);
      return noMarks(result, result.volume);
    }
    case 'sheetJoin': {
      const target = findStepInput(cache, failedLabels, spec.targetKey), tool = findStepInput(cache, failedLabels, spec.toolKey);
      return noMarks(joinSheetMetalShapes(oc, target.shape, tool.shape, 'flat'));
    }
    case 'sheetBase':
      return noMarks(makeSheetMetalBase(oc, spec));
    case 'sheetFlange': {
      const target = findStepInput(cache, failedLabels, spec.targetKey);
      return noMarks(makeSheetMetalFlanges(oc, target.shape, spec.flanges));
    }
    case 'extrude':
      // 終端(FR-415)・テーパ(FR-401)・薄板(FR-416)の振り分けは createExtrudeSolid に
      // 集めてある。欄をすべて省いた依頼は 従来の押し出しと同じ道を通る。
      return noMarks(createExtrudeSolid(oc, spec, options, cache, failedLabels, featureId));
    case 'revolve':
      return noMarks(makeRevolveSolid(oc, spec, options));
    case 'sew':
      return createSewStep(oc, spec, options, cache, failedLabels);
    case 'boolean':
      return createBooleanSolid(oc, spec, cache, failedLabels, context);
    case 'hole': {
      const target = findStepInput(cache, failedLabels, spec.targetKey, spec.transforms.length > 0 || spec.curvePattern !== undefined);
      // 入口の形(ざぐり・皿もみ、FR-422)。省かれていれば makeHole が真っ直ぐな穴にする。
      const drilled = makeHole(oc, withEdgeDistanceCenters(oc, spec, target), target.shape, target.mesh.faces, {
        entry: spec.entry, origins: target.mesh.origins, featureId,
      });
      return noMarks(drilled, drilled.volume);
    }
    case 'thread': {
      const target = findStepInput(cache, failedLabels, spec.targetKey, spec.transforms.length > 0 || spec.curvePattern !== undefined);
      // 入口の形(ざぐり・皿もみ、FR-422)は段の欄のまま `makeThreadHole` が読む
      // (段の型が作り手の依頼の上位互換なので詰め替えない)。省かれていれば真っ直ぐな下穴。
      const { handle, marks } = makeThreadHole(oc, withEdgeDistanceCenters(oc, spec, target), target.shape, target.mesh.faces, target.mesh.origins, featureId);
      return { handle, threadMarks: marks };
    }
    case 'fillet': {
      const target = findStepInput(cache, failedLabels, spec.targetKey);
      // 一定半径と可変半径(FR-426)の振り分けは createFilletSolid の 1 か所だけ。
      return noMarks(createFilletSolid(oc, spec, target, featureId));
    }
    case 'chamfer': {
      const target = findStepInput(cache, failedLabels, spec.targetKey);
      return noMarks(makeChamfer(oc, spec, target.shape, target.mesh,
        featureId !== undefined && target.mesh.origins?.state === 'tracked'
          ? { featureId, origins: target.mesh.origins } : undefined));
    }
    case 'spring': {
      const handle = createSpringSolid(oc, spec);
      const { volume } = handle;
      const proofs = context.sweptToolVolumes;
      if (proofs === undefined || volume === undefined || !Number.isFinite(volume) || volume <= 0) return noMarks(handle);
      proofs.set(handle.shape, volume);
      return noMarks(handle, volume);
    }
    case 'primitive':
      // 基本形状(FR-429)。中心・向き・寸法だけで決まるが、基準点を立体の頂点に
      // したときだけ対象の形から頂点を引く(消費はしない)。
      return noMarks(createPrimitiveSolid(oc, spec, cache, failedLabels, featureId));
    case 'thruSections':
      // 罫線面(FR-430)とロフト(FR-410)。断面が立体の面(faceQuery)のときだけ
      // 上流の形を見て輪郭を取り出す。それでも材料にした立体は
      // 消費しない(要るなら利用者が和を取る)。
      return noMarks(createThruSectionsSolid(oc, spec, options, cache, failedLabels));

    // ここから下は Should 群・Could 群。
    // 段の型は作り手の依頼(`*Input`)の上位互換なので、詰め替えずにそのまま渡す。

    case 'draft': {
      const target = findStepInput(cache, failedLabels, spec.targetKey);
      return noMarks(makeDraft(oc, target.shape, target.mesh, spec));
    }
    case 'holeTranslate':
    case 'faceRotate': {
      const target = findStepInput(cache, failedLabels, spec.targetKey);
      if (spec.face.kind !== 'face' || (spec.kind === 'faceRotate' && spec.hinge.kind !== 'edge')) {
        throw new KernelStepError('missingSubShape', MISSING_SUB_SHAPE_MESSAGE);
      }
      const owned = createAllocations();
      try {
        const pickedFace = pickSubShape(oc, target.shape, target.mesh, spec.face);
        if (pickedFace === null) throw new KernelStepError('missingSubShape', MISSING_SUB_SHAPE_MESSAGE);
        owned.keep(pickedFace);
        const face = owned.keep(oc.TopoDS.Face_1(pickedFace));
        if (spec.kind === 'holeTranslate') {
          const moved = moveSolidHole(oc, target.shape, face, spec.translation);
          return noMarks(moved, moved.volume);
        }
        const pickedHinge = pickSubShape(oc, target.shape, target.mesh, spec.hinge);
        if (pickedHinge === null) throw new KernelStepError('missingSubShape', MISSING_SUB_SHAPE_MESSAGE);
        owned.keep(pickedHinge);
        const hinge = owned.keep(oc.TopoDS.Edge_1(pickedHinge));
        const rotated = rotateSolidFace(oc, target.shape, face, hinge, spec.angle);
        return noMarks(rotated, rotated.volume);
      } finally {
        owned.release();
      }
    }
    case 'faceOffset': {
      // 平らな面の移動。段の型は作り手の依頼の上位互換なので詰め替えない。
      // 対象の形は借りるだけで、断ったときも元の形はキャッシュに残る(editSolidFace の約束)。
      const target = findStepInput(cache, failedLabels, spec.targetKey);
      const moved = editSolidFace(oc, target.shape, target.mesh, spec);
      return noMarks(moved, moved.volume);
    }
    case 'mirror': {
      // ミラー(FR-419)は対象を消費しない。鏡像を 1 つ作るだけで、
      // 元と鏡像を 1 つにまとめたければ利用者が和(FR-404)を取る。
      const target = findStepInput(cache, failedLabels, spec.targetKey);
      // 鏡像は形の全ての部分を一対一に写す(向きの反転は OCCT が面の向きで直す)。対象の tracked の出どころを
      // 実の変換の履歴で写し、鏡像の面・辺の参照を意味のまま保つ(以前は untracked と記録された)。
      const source = target.mesh.origins;
      const rebound: { origins?: NonNullable<typeof source> } = {};
      const mirrored = runGeometryProducer('mirror', () => mirrorShape(oc, target.shape, spec, source?.state === 'tracked'
        ? (maker, output) => { rebound.origins = rebindTransformedOrigins(oc, source, target.shape, maker, output); }
        : undefined));
      return noMarks(rebound.origins === undefined ? mirrored
        : { shape: mirrored.shape, origins: rebound.origins, delete: () => mirrored.delete() });
    }
    case 'transform': {
      const target = findStepInput(cache, failedLabels, spec.targetKey);
      // A rigid move keeps every native member: carry the target's tracked origin index through the actual
      // transform history, so references to the moved body stay semantic (previously recorded as untracked).
      const source = target.mesh.origins;
      const rebound: { origins?: NonNullable<typeof source> } = {};
      const moved = runGeometryProducer('transform', () => transformShape(oc, target.shape, spec, source?.state === 'tracked'
        ? (maker, output) => { rebound.origins = rebindTransformedOrigins(oc, source, target.shape, maker, output); }
        : undefined));
      // This lookup uses the original handle consumed by the positive axial
      // translation above. No value survives the request or enters the Boolean result.
      const volume = inheritedSweptVolume(context.sweptToolVolumes, target.shape, moved);
      return noMarks(rebound.origins === undefined ? moved
        : { shape: moved.shape, origins: rebound.origins, delete: () => moved.delete() }, volume);
    }
    case 'scale': {
      const target = findStepInput(cache, failedLabels, spec.targetKey);
      // 全体の倍率は相似変換(BRepBuilderAPI_Transform)で全ての部分を一対一に写すので、出どころを実の履歴で写す。
      // 軸ごとの倍率(GTransform)は scaleShape が onBuilt を呼ばず、従来どおり untracked(unsupported-producer)。
      const source = target.mesh.origins;
      const rebound: { origins?: NonNullable<typeof source> } = {};
      const scaled = runGeometryProducer('scale', () => scaleShape(oc, target.shape, spec, source?.state === 'tracked'
        ? (maker, output) => { rebound.origins = rebindTransformedOrigins(oc, source, target.shape, maker, output); }
        : undefined));
      return noMarks(rebound.origins === undefined ? scaled
        : { shape: scaled.shape, origins: rebound.origins, delete: () => scaled.delete() });
    }
    case 'sweep':
      // スイープ(FR-409)は対象を取らない「作る」段(ばね・基本形状と同じ)。
      return noMarks(runProfileGeometryProducer(() => makeSweep(oc, spec)));
    case 'rib': {
      const target = findStepInput(cache, failedLabels, spec.targetKey);
      // 「材料まで伸ばすか」(`extendToBody`)も段の欄のまま `makeRib` が読む。
      // 省かれていれば今までどおり材料に当たるまで伸ばす。
      const ribbed = makeRib(oc, target.shape, spec);
      return noMarks(ribbed, ribbed.volume);
    }
    case 'emboss': {
      const target = findStepInput(cache, failedLabels, spec.targetKey);
      const embossed = makeEmboss(oc, target.shape, target.mesh, spec);
      return noMarks(embossed, embossed.volume);
    }
    case 'threadShaft': {
      // 外ねじ(FR-423)。ねじ穴と違って**面の一覧だけでなく `SubShapeTables` を丸ごと**渡す
      // (円柱面の軸を読むのに辺・頂点も要る)。印は画面の簡略表示に載る。
      const target = findStepInput(cache, failedLabels, spec.targetKey);
      const { handle, mark } = makeThreadShaft(oc, target.shape, target.mesh, spec);
      return { handle, threadMarks: [mark] };
    }
    case 'surface': {
      // 曲面(FR-428)。実際の位相から面ボディと判定される。
      // 判定そのものは buildSolidBodyMesh の hasSolid が行うので、ここに分岐は要らない。
      // 面積は makeSurface が測り済みなので添えて返し、測り直させない。
      const surface = createSurfaceSolid(oc, spec, options, cache, failedLabels, featureId);
      return noMarks(surface, undefined, surface.area);
    }
    case 'surfaceCut': {
      const target = findStepInput(cache, failedLabels, spec.targetKey);
      const blade = spec.blade.kind === 'surface'
        ? { kind: 'surface' as const, shape: findStepInput(cache, failedLabels, spec.blade.sourceKey).shape }
        : spec.blade;
      const { keep, release } = createAllocations();
      try {
        const result = makeSurfaceCut(oc, target.shape, blade);
        try {
          const piece = result.pieces.find(candidate => candidate.side === (spec.keepPositive ? 1 : -1));
          if (piece === undefined) throw new SurfaceCutError('ambiguous-side');
          // The result owns its pieces. Cache an independent copy before releasing the result.
          const copier = keep(new oc.BRepBuilderAPI_Copy_2(piece.shape, true, false));
          const shape = keep(copier.Shape());
          return noMarks({ shape, delete: release }, piece.volume);
        } finally {
          result.delete();
        }
      } catch (error) {
        release();
        throw error;
      }
    }
    case 'cut': {
      // 平面による切断(FR-432)。`makeCut` は積(intersect)を通るので体積を測り済みだが、
      // 平面が対象と交わらない道(複製して返す)では測っていないため、戻りは
      // `OcctShapeHandle` のままにしてある。体積は buildSolidBodyMesh が 1 回測る。
      const target = findStepInput(cache, failedLabels, spec.targetKey);
      return noMarks(makeCut(oc, target.shape, spec));
    }
    case 'shell': return makeShellStep(oc, spec, findStepInput(cache, failedLabels, spec.targetKey));
    case 'offsetBody':
    case 'thicken':
      return noMarks(makeSurfaceBodyStep(oc, findStepInput(cache, failedLabels, spec.targetKey), spec), spec.kind === 'offsetBody' ? 0 : undefined);
    case 'importedSolid':
      // 読み込んだ形のベースボディ(FR-802)。対象を取らない「作る」段で、
      // 抱き込んだバイト列から形を戻すだけ(`createImportedSolid` の注釈)。
      return noMarks(createImportedSolid(oc, spec));
  }
}

interface SolidOriginAdmission {
  readonly key: string;
  readonly cache: OriginCacheBudget;
  readonly cacheEmpty: boolean;
  readonly isLive: (key: string) => boolean;
}

/**
 * 作った形に表示用データを添えて、キャッシュに預けられる形にする。
 * 三角形分割の途中で断られたときは、預ける前なので自分で形を手放す。
 *
 * 立体になっているかの確認(hasSolid / isValidShape / 体積)は、
 * それぞれの作り手(makeExtrudeSolid・sewSolid・booleanOp・makeHole 等)が済ませている。
 *
 * `threadMarks` には段の作り手が確定したねじの印が入る。印のない段は `noMarks` が空配列にする。
 * `measureAreas` は依頼が表面積を求めたかどうか(`SolidRecomputeRequest` の注釈)。
 * `knownVolume` / `knownArea` は作り手がすでに測ってある体積・表面積
 * (`StepSolidResult.volume` / `.area` の注釈)。
 */
function buildCachedSolid(
  oc: OpenCascadeInstance,
  id: string,
  handle: StepShapeHandle,
  options: TessellationOptions,
  threadMarks: readonly ThreadMarkInfo[],
  measureAreas: boolean,
  knownVolume?: number,
  knownArea?: number,
  copiedTriangulation?: KnownTriangulation,
  originBudget?: SolidOriginAdmission,
  memoryBudget?: { readonly maximumLiveMeshBytes: number; readonly cacheBytes: number;
    readonly retainedReplyBytes: number; readonly reservePeak: (bytes: number) => void;
    readonly isolatedCut?: IsolatedCutTessellation | undefined },
): CachedSolid {
  let topology: ExpandedNativeTopology | undefined;
  try {
    const boundedOrigins = handle.origins === undefined ? undefined : withinBodyOriginBudget(handle.origins);
    const originBytes = boundedOrigins === undefined ? 0
      : checkedLocalBytes(measuredOriginBytes(boundedOrigins) * 2, originRows(boundedOrigins) * 512);
    const fixedBytes = checkedLocalBytes(4096, originBytes);
    const baseBytes = memoryBudget === undefined ? 0
      : checkedLocalBytes(memoryBudget.cacheBytes, memoryBudget.retainedReplyBytes, fixedBytes);
    if (memoryBudget !== undefined) memoryBudget.reservePeak(checkedLocalBytes(baseBytes, 1));
    if (memoryBudget !== undefined && baseBytes >= memoryBudget.maximumLiveMeshBytes) {
      throw new RangeError(LOCAL_MESH_BUDGET_MESSAGE);
    }
    // Tessellation admits each array against remainingJsBytes before allocation. Until it
    // returns its actual byte count, reserve the whole finite allowance as an upper bound.
    if (memoryBudget !== undefined) memoryBudget.reservePeak(memoryBudget.maximumLiveMeshBytes);
    const admission: TessellationAdmission | undefined = memoryBudget === undefined ? undefined : {
      remainingTriangles: Number.MAX_SAFE_INTEGER,
      remainingJsBytes: memoryBudget.maximumLiveMeshBytes - baseBytes,
      checkDeadline: (): void => {},
    };
    if (handle.linearExpandedBoundary === true && admission === undefined && handle.prepareSurface !== undefined) {
      topology = collectExpandedNativeTopology(oc, handle.shape, ADJACENCY_LINK_LIMIT);
    }
    const prepared = handle.prepareSurface?.(admission, undefined, topology);
    if (prepared === undefined) {
      topology?.delete();
      topology = undefined;
    }
    const meshOptions = admission === undefined ? options : { ...options, admission };
    const isolated = memoryBudget?.isolatedCut;
    const surface = prepared ?? readIsolatedCutSurface(oc, isolated, meshOptions)
      ?? tessellate(oc, handle.shape, meshOptions, copiedTriangulation);
    const surfaceBytes = checkedLocalBytes(surfaceBackingBytes(surface), surface.faceRanges.length * 64);
    let edgeSegments = 0;
    let edgeCount = 0;
    const reserveWorld = (entries: number): void => {
      if (memoryBudget === undefined) return;
      const peak = checkedLocalBytes(baseBytes, surfaceBytes, edgeSegments * 72,
        edgeCount * 64, entries * 520);
      memoryBudget.reservePeak(peak);
      if (peak > memoryBudget.maximumLiveMeshBytes) throw new RangeError(LOCAL_MESH_BUDGET_MESSAGE);
    };
    const jsAdmission: SolidMeshJsAdmission | undefined = memoryBudget === undefined ? undefined : {
      admitEdges: (segments, edges): void => {
        edgeSegments = segments;
        edgeCount = edges;
        reserveWorld(0);
      },
      admitSubShapes: (entries): void => reserveWorld(entries),
    };
    reserveWorld(0);
    const bodyOptions = { ...options, ...(jsAdmission === undefined ? {} : { jsAdmission }),
      ...(topology === undefined ? {} : { expandedTopology: topology }) };
    const mesh = buildSolidBodyMesh(
      oc,
      id,
      handle.shape,
      bodyOptions,
      threadMarks,
      measureAreas,
      knownVolume,
      knownArea,
      surface,
    );
    topology?.delete();
    topology = undefined;
    const bounded = withinBodyOriginBudget(handle.origins
      ?? { version: 1, state: 'untracked', reason: 'unsupported-producer' });
    const origins = originBudget === undefined ? bounded
      : originBudget.cache.admit(originBudget.key, bounded, originBudget.cacheEmpty, originBudget.isLive);
    const meshWithOrigins: SolidBodyMesh = { ...mesh, origins };
    return {
      shape: handle.shape,
      ribTool: handle.ribTool,
      mesh: meshWithOrigins,
      ...(prepared === undefined ? {} : { prepareSurface: handle.prepareSurface }),
      triangulation: isolated?.triangulation === undefined ? rememberTriangulation(surface, options) : undefined,
      tessellation: Object.freeze({ ...options }),
      delete(): void {
        handle.delete();
      },
    };
  } catch (error) {
    try {
      topology?.delete();
    } finally {
      handle.delete();
    }
    throw error;
  }
}

interface ColdStepDisplay {
  readonly step: SolidStepRequest;
  readonly result: StepSolidResult;
  readonly meshOptions: TessellationOptions;
  readonly copiedTriangulation: KnownTriangulation | undefined;
  readonly isolateCut: boolean;
  readonly measureAreas: boolean;
  readonly originBudget: SolidOriginAdmission;
}

interface ColdStepDisplayBudget {
  readonly local: NonNullable<SolidRecomputeRequest['localMesh']> | undefined;
  readonly cacheBytes: number;
  readonly retainedReplyBytes: number;
  readonly reservePeak: (bytes: number) => void;
  readonly liveBytes: (known?: SolidBodyMesh, uncached?: SolidBodyMesh) => number;
}

function buildColdStepDisplay(oc: OpenCascadeInstance,
  { step, result, meshOptions, copiedTriangulation, isolateCut, measureAreas, originBudget }: ColdStepDisplay,
  { local, cacheBytes, retainedReplyBytes, reservePeak, liveBytes }: ColdStepDisplayBudget,
): { readonly entry: CachedSolid; readonly local: ReturnType<typeof localReplyFromWorld> | undefined } {
  if (isolateCut) recordSweptCylinderPhase('world-display-start');
  let isolated: IsolatedCutTessellation | undefined;
  if (isolateCut && step.visible && local !== undefined) {
    try {
      isolated = isolateCutTessellation(oc, result.handle.shape);
    } catch (error) {
      releaseGeometryOnError(() => result.handle.delete(), error);
    }
  }
  let entry: CachedSolid | undefined;
  try {
    try {
      const meshStarted = performance.now();
      entry = buildCachedSolid(oc, step.id, result.handle, meshOptions, result.threadMarks, measureAreas,
        result.volume, result.area, copiedTriangulation, originBudget,
        local === undefined ? undefined : { maximumLiveMeshBytes: local.maximumLiveMeshBytes,
          cacheBytes, retainedReplyBytes, reservePeak, isolatedCut: isolated });
      if (step.step.kind === 'functionSurface') console.debug('[pcad:function-phase]', JSON.stringify({ phase: 'display-mesh', elapsedMs: performance.now() - meshStarted }));
      if (isolateCut) recordSweptCylinderPhase('world-display-return', isolated?.triangulation !== undefined);
      if (!step.visible || local === undefined) return { entry, local: undefined };
      // The new world body is not cached yet; union its own buffers with the live set.
      const world = entry.mesh;
      const meshSource = isolated?.triangulation === undefined ? entry : { ...entry, isolatedCut: isolated };
      if (isolateCut) recordSweptCylinderPhase('local-display-start', isolated?.triangulation !== undefined);
      const reply = localReplyFromWorld(oc, () => liveBytes(undefined, world), world, meshSource,
        step.id, meshOptions, local, retainedReplyBytes, reservePeak);
      if (isolateCut) recordSweptCylinderPhase('local-display-return', isolated?.triangulation !== undefined);
      return { entry, local: reply };
    } finally {
      isolated?.delete();
    }
  } catch (error) {
    if (entry !== undefined) {
      const ownedEntry = entry;
      releaseGeometryOnError(() => ownedEntry.delete(), error);
    }
    throw error;
  }
}

const MAX_LOCAL_MESH_BYTES = 512 * 1024 * 1024;
const LOCAL_MESH_BUDGET_MESSAGE = '表示メッシュの追加メモリが上限を超えました。';
class LocalMeshAccountingOverflow extends RangeError {}

function localMeshBudget(request: SolidRecomputeRequest): NonNullable<SolidRecomputeRequest['localMesh']> | undefined {
  const budget = request.localMesh;
  if (budget === undefined) return undefined;
  if (budget === null || !Number.isFinite(budget.maximumFloat32ErrorMm)
    || budget.maximumFloat32ErrorMm <= 0
    || !Number.isSafeInteger(budget.maximumLiveMeshBytes)
    || budget.maximumLiveMeshBytes <= 0 || budget.maximumLiveMeshBytes > MAX_LOCAL_MESH_BYTES) {
    throw new RangeError('Local mesh requires finite positive display and memory budgets');
  }
  return budget;
}

function localBackingBytes(buffers: readonly ArrayBufferLike[]): number {
  try {
    return meshBackingBytes(buffers);
  } catch (error) {
    if (meshBackingFailureReason(error) === 'overflow') {
      throw new LocalMeshAccountingOverflow(LOCAL_MESH_BUDGET_MESSAGE, { cause: error });
    }
    throw new RangeError(LOCAL_MESH_BUDGET_MESSAGE, { cause: error });
  }
}

/** Each array backing once, plus the planar moment table an exact world surface shares across its ranges. */
function surfaceBackingBytes(
  mesh: Pick<SurfaceMesh, 'positions' | 'normals' | 'indices'> & Partial<Pick<SurfaceMesh, 'faceRanges'>>,
): number {
  const arrays = localBackingBytes([mesh.positions.buffer, mesh.normals.buffer, mesh.indices.buffer]);
  return mesh.faceRanges === undefined ? arrays : checkedLocalBytes(arrays, planarMomentBytes({ faceRanges: mesh.faceRanges }));
}

/** Whole backing buffers the body keeps alive (each ArrayBuffer once). */
function bodyBackingBytes(mesh: SolidBodyMesh): number {
  return localBackingBytes(solidMeshBuffers(mesh));
}

/** The four views themselves: the size of a fresh copy (local reply, structured clone, same-topology check). */
function meshArrayBytes(mesh: SolidBodyMesh): number {
  return checkedLocalBytes(mesh.positions.byteLength, mesh.normals.byteLength, mesh.indices.byteLength,
    mesh.edgePositions.byteLength);
}

/** The known body in the cache's own unit: whole backings when the cache counts them, else views. */
function knownCacheBytes(cache: ShapeCache<CachedSolid>, known: SolidBodyMesh): number {
  return cache.meshBufferSnapshot?.().status === 'known' ? bodyBackingBytes(known) : meshArrayBytes(known);
}

function checkedLocalBytes(...parts: readonly number[]): number {
  const total = parts.reduce((sum, part) => sum + part, 0);
  if (parts.some(part => !Number.isSafeInteger(part) || part < 0)
    || !Number.isSafeInteger(total)) throw new LocalMeshAccountingOverflow(LOCAL_MESH_BUDGET_MESSAGE);
  return total;
}

function validCacheByteCounts(
  counts: ShapeCacheStats['meshByteCounts'] | undefined,
): counts is Extract<ShapeCacheStats['meshByteCounts'], { readonly status: 'known' }> {
  if (counts?.status !== 'known') return false;
  const values = [counts.activeBytes, counts.retiredBytes, counts.protectedBytes, counts.totalBytes];
  return values.every(value => Number.isSafeInteger(value) && value >= 0)
    && Number.isSafeInteger(counts.activeBytes + counts.retiredBytes)
    && counts.totalBytes === counts.activeBytes + counts.retiredBytes
    && counts.protectedBytes <= counts.totalBytes;
}

function measuredCacheBytes(cache: ShapeCache<CachedSolid>, known?: SolidBodyMesh): number {
  const stats = cache.stats();
  const counts = stats.meshByteCounts;
  if (!validCacheByteCounts(counts)) {
    throw new RangeError(LOCAL_MESH_BUDGET_MESSAGE);
  }
  const bytes = counts.totalBytes;
  if (stats.meshBytesMeasured !== true || !Number.isSafeInteger(bytes) || bytes < 0
    || !Number.isSafeInteger(stats.shapeCount) || stats.shapeCount < cache.size
    || (stats.shapeCount > 0 && bytes === 0)
    || (known !== undefined && bytes < knownCacheBytes(cache, known))) {
    throw new RangeError(LOCAL_MESH_BUDGET_MESSAGE);
  }
  return bytes;
}

type LiveBackingBytes =
  | { readonly status: 'known'; readonly bytes: number }
  | Extract<MeshBufferSnapshot, { readonly status: 'unknown' }>;

/**
 * Unions the cache's whole backing buffers with Worker-retained display arrays and an uncached
 * world body by ArrayBuffer identity. Undefined keeps the legacy numeric cache total, which is
 * only allowed when no retained display arrays must be unioned.
 */
function liveBackingBytes(
  cache: ShapeCache<CachedSolid>,
  retained: (() => Iterable<ArrayBufferLike>) | undefined,
  uncached?: SolidBodyMesh,
): LiveBackingBytes | undefined {
  const snapshot = cache.meshBufferSnapshot?.() ?? { status: 'unknown', reason: 'callback-missing' };
  if (snapshot.status === 'unknown') {
    // Display arrays may alias cache entries; without cache identities they cannot be unioned.
    return retained === undefined && snapshot.reason === 'callback-missing' ? undefined : snapshot;
  }
  let extra: ArrayBufferLike[];
  try {
    extra = [...(retained?.() ?? []), ...(uncached === undefined ? [] : solidMeshBuffers(uncached))];
  } catch {
    return { status: 'unknown', reason: 'callback-error' };
  }
  try {
    return { status: 'known', bytes: meshBackingBytes([...snapshot.active, ...snapshot.retired, ...extra]) };
  } catch (error) {
    return { status: 'unknown', reason: meshBackingFailureReason(error) };
  }
}

/** Cache plus retained display (plus an uncached world body), validated as a live JS budget term. */
function measuredLiveBytes(
  cache: ShapeCache<CachedSolid>,
  retained: (() => Iterable<ArrayBufferLike>) | undefined,
  known?: SolidBodyMesh,
  uncached?: SolidBodyMesh,
): number {
  const cacheBytes = measuredCacheBytes(cache, known);
  const live = liveBackingBytes(cache, retained, uncached);
  if (live === undefined) {
    return checkedLocalBytes(cacheBytes, uncached === undefined ? 0 : bodyBackingBytes(uncached));
  }
  if (live.status === 'unknown') {
    if (live.reason === 'overflow') throw new LocalMeshAccountingOverflow(LOCAL_MESH_BUDGET_MESSAGE);
    throw new RangeError(LOCAL_MESH_BUDGET_MESSAGE);
  }
  if (live.bytes < cacheBytes) throw new RangeError(LOCAL_MESH_BUDGET_MESSAGE);
  return live.bytes;
}

interface IsolatedCutTessellation extends OcctShapeHandle {
  triangulation?: KnownTriangulation;
}

/** Verify that the copy preserves every original number used by face ranges and selection. */
function correspondingCutShapes(oc: OpenCascadeInstance, source: TopoDS_Shape,
  { shape, copier }: { readonly shape: TopoDS_Shape; readonly copier: BRepBuilderAPI_Copy }): boolean {
  const { keep, release } = createAllocations();
  try {
    const originals = keep(new oc.TopTools_IndexedMapOfShape_1());
    const copies = keep(new oc.TopTools_IndexedMapOfShape_1());
    oc.TopExp.MapShapes_2(source, originals, true, true);
    oc.TopExp.MapShapes_2(shape, copies, true, true);
    if (copies.Size() !== originals.Size()) return false;
    for (let index = 1; index <= originals.Size(); index += 1) {
      const original = keep(originals.FindKey(index));
      const changed = keep(copier.Modified(original));
      if (changed.Size() !== 1) return false;
      const expected = keep(changed.First_1()), actual = keep(copies.FindKey(index));
      if (expected.IsNull() || !expected.IsSame(actual) || actual.Orientation_1() !== original.Orientation_1()) return false;
    }
    return true;
  } finally {
    release();
  }
}

function isolateCutTessellation(oc: OpenCascadeInstance, source: TopoDS_Shape): IsolatedCutTessellation | undefined {
  const { keep, release } = createAllocations();
  try {
    const copier = keep(new oc.BRepBuilderAPI_Copy_2(source, false, false));
    const shape = copier.IsDone() ? keep(copier.Shape()) : undefined;
    if (shape !== undefined && !shape.IsNull() && !shape.IsSame(source)
      && correspondingCutShapes(oc, source, { shape, copier })) {
      return { shape, delete: release };
    }
    release();
    return undefined;
  } catch (error) {
    releaseGeometryOnError(release, error);
  }
}

function readIsolatedCutSurface(oc: OpenCascadeInstance, isolated: IsolatedCutTessellation | undefined,
  options: TessellationOptions & { readonly admission?: TessellationAdmission }): SurfaceMesh | undefined {
  if (isolated === undefined) return undefined;
  const surface = tessellate(oc, isolated.shape, options);
  const completed = rememberTriangulation(surface, options);
  if (completed !== undefined && oc.BRepTools.Triangulation(isolated.shape, completed.linearDeflection, false)) {
    isolated.triangulation = completed;
    return surface;
  }
  // Fall back as one pair. Neither world nor local may use an unconfirmed isolated mesh.
  isolated.delete();
  return undefined;
}

/** A deliberately conservative JS reservation, not a claim about the whole WASM/GPU process. */
function localReplyReservation(mesh: SolidBodyMesh): { readonly retained: number; readonly transient: number;
  readonly surfaceAdmission: number } {
  const arrays = meshArrayBytes(mesh);
  const boundedOrigins = mesh.origins === undefined ? undefined : withinBodyOriginBudget(mesh.origins);
  const metadata = checkedLocalBytes(4096, 512 * (mesh.faces.length + mesh.edges.length
    + mesh.vertices.length + mesh.threadMarks.length
    + (boundedOrigins === undefined ? 0 : originRows(boundedOrigins))),
    boundedOrigins === undefined ? 0 : measuredOriginBytes(boundedOrigins) * 2);
  // The second full array copy is the structured-clone reply. Edges use a temporary
  // JS number array before Float32 conversion; reserve four times its final bytes.
  const retained = checkedLocalBytes(arrays, arrays, metadata);
  const transient = checkedLocalBytes(mesh.edgePositions.byteLength * 4,
    mesh.positions.byteLength * 2, metadata);
  const surfaceAdmission = checkedLocalBytes(surfaceBackingBytes(mesh), mesh.faceCount * 64);
  return { retained, transient, surfaceAdmission };
}

function localReplyFromWorld(
  oc: OpenCascadeInstance,
  measureLiveBytes: () => number,
  world: SolidBodyMesh,
  cached: Pick<CachedSolid, 'shape' | 'prepareSurface'> & { readonly isolatedCut?: IsolatedCutTessellation },
  id: string,
  options: TessellationOptions,
  budget: NonNullable<SolidRecomputeRequest['localMesh']>,
  retainedReplyBytes: number,
  reservePeak: (bytes: number) => void,
): { readonly mesh: SolidBodyMesh; readonly retainedBytes: number } {
  if (world.coordinateFrame !== undefined) throw new RangeError('Cached mesh must use world coordinates');
  const cacheBytes = measureLiveBytes();
  const replyOrigins = world.origins === undefined ? undefined : withinBodyOriginBudget(world.origins);
  const reservation = localReplyReservation({ ...world, origins: replyOrigins });
  const requestedBytes = checkedLocalBytes(cacheBytes, retainedReplyBytes,
    reservation.retained, reservation.transient);
  reservePeak(requestedBytes);
  if (requestedBytes > budget.maximumLiveMeshBytes) {
    throw new RangeError(LOCAL_MESH_BUDGET_MESSAGE);
  }
  const { shape, prepareSurface } = cached;
  const box = boundingBoxOf(oc, shape);
  try {
    const range = boundingBoxRange(box.box);
    const frame = createMeshCoordinateFrame({ minimum: range.min, maximum: range.max },
      budget.maximumFloat32ErrorMm);
    const maximumSegments = world.edgePositions.length / 6;
    const maximumEntries = checkedLocalBytes(world.faces.length, world.edges.length,
      world.vertices.length);
    const admission = { remainingTriangles: world.triangleCount, remainingJsBytes: reservation.surfaceAdmission,
      checkDeadline: (): void => {} };
    const isolated = cached.isolatedCut;
    const prepared = prepareSurface === undefined && isolated === undefined ? undefined : (exactFrame: MeshCoordinateFrame | undefined) => {
      if (exactFrame === undefined) throw new RangeError('The prepared surface needs a local frame');
      const local = isolated?.triangulation === undefined ? prepareSurface?.(admission, exactFrame)
        : tessellate(oc, isolated.shape, { ...options, admission },
          { shape: isolated.shape, triangulation: isolated.triangulation }, exactFrame);
      if (local === undefined) throw new RangeError('The cached exact surface needs the same native frame');
      return local;
    };
    const local = buildSolidBodyMesh(oc, id, shape, {
      ...options, admission,
      jsAdmission: {
        admitEdges: (segments, edges): void => {
          if (segments > maximumSegments || edges > world.edgeCount) {
            throw new RangeError(LOCAL_MESH_BUDGET_MESSAGE);
          }
        },
        admitSubShapes: (entries): void => {
          if (entries > maximumEntries) throw new RangeError(LOCAL_MESH_BUDGET_MESSAGE);
        },
      },
    }, world.threadMarks, world.area !== undefined, world.volume, world.area, prepared, frame);
    if (meshArrayBytes(local) !== meshArrayBytes(world)
      || local.positions.length !== world.positions.length || local.normals.length !== world.normals.length
      || local.indices.length !== world.indices.length || local.edgePositions.length !== world.edgePositions.length) {
      throw new RangeError('Local and cached meshes do not have the same native topology');
    }
    if (local.coordinateFrame === undefined) throw new RangeError('Local mesh frame is missing');
    return { mesh: { ...local, coordinateFrame: {
      ...local.coordinateFrame, maximumLiveMeshBytes: budget.maximumLiveMeshBytes,
    }, origins: replyOrigins }, retainedBytes: reservation.retained };
  } finally {
    box.delete();
  }
}

/** Re-tessellate a borrowed cached native shape; retain cache ownership and world arrays. */
export function localCachedReferenceMesh(
  oc: OpenCascadeInstance, cache: ShapeCache<CachedSolid>, cached: CachedSolid, id: string,
  budget: NonNullable<SolidRecomputeRequest['localMesh']>,
  retained: () => Iterable<ArrayBufferLike>,
  retainedReplies: readonly SolidBodyMesh[] = [],
): SolidBodyMesh {
  if (!Number.isFinite(budget.maximumFloat32ErrorMm) || budget.maximumFloat32ErrorMm <= 0
    || !Number.isSafeInteger(budget.maximumLiveMeshBytes) || budget.maximumLiveMeshBytes <= 0
    || budget.maximumLiveMeshBytes > MAX_LOCAL_MESH_BYTES) {
    throw new RangeError('Local mesh requires finite positive display and memory budgets');
  }
  return localReplyFromWorld(oc, () => measuredLiveBytes(cache, retained, cached.mesh),
    cached.mesh, cached, id, cached.tessellation ?? {}, budget,
    retainedReplies.reduce((bytes, mesh) => checkedLocalBytes(bytes, localReplyReservation(mesh).retained), 0),
    (bytes): void => { if (bytes > budget.maximumLiveMeshBytes) throw new RangeError(LOCAL_MESH_BUDGET_MESSAGE); }).mesh;
}

/**
 * 外観を割り当てた面 1 つを、できたボディの面へ照合し直す(FR-1106)。
 *
 * 採点は部分形状の参照とまったく同じ `resolveFaceReference`(重み 0.35/0.25/0.2/0.2、
 * しきい値 0.6)で、**外観のための別の規約は作らない**。届かなければ `null` を返し、
 * 呼び出し側(UI)が「見つからない」と断って既定の外観に戻す。
 *
 * 面以外(辺・頂点)の指紋を渡されたときも `null` を返す。外観は面にしか付かないので、
 * 辺や頂点に当てはまる面を探すこと自体に意味が無いためである。
 *
 * `scale` は位置の点を正規化する物差し(境界箱の対角長の半分)。測れなかった形
 * (中身が無く対角長が 0 になる形)では、位置が判断材料にならないまま軸と大きさだけで
 * 当たってしまうので、照合せずに「見つからない」とする。
 */
function matchAppearanceFace(
  query: SubShapeQuery,
  body: SolidBodyMesh,
  scale: number,
): number | null {
  if (query.kind !== 'face') {
    return null;
  }
  if (!Number.isFinite(scale) || scale <= 0) {
    return null;
  }
  const found = resolveFaceReference(body.faces, query, scale, body.origins);
  return found.status === 'matched' ? found.match.index : null;
}

/**
 * 外観の面の指紋を、できたボディの面へまとめて照合し直す(FR-1106)。
 *
 * **OCCT を一切使わない純関数。** 引数はすべて `recomputeSolids` が集めた素の値で、
 * 50MB の WASM を読み込まずに Node で検査できる(`matchSubShape.ts` と同じ理由)。
 *
 * 返す並びと件数は依頼と必ず 1 対 1 に対応する(1 件も落とさない)。
 * 画面に出るボディが鍵に見つからないとき — 消費された段(`visible: false`)、
 * 作れなかった段、そもそも履歴から消えた段 — は `bodyId` を空文字、
 * `faceIndex` を `null` にする。**割り当て自体は文書から消さない**ので、
 * 利用者が形を元に戻せば次の再計算で復活する。
 */
export function matchAppearances(
  queries: readonly AppearanceQuery[],
  bodies: readonly SolidBodyMesh[],
  bodyIdByKey: ReadonlyMap<string, string>,
  scaleByBodyId: ReadonlyMap<string, number>,
): readonly AppearanceMatch[] {
  if (queries.length === 0) {
    return [];
  }

  const bodyById = new Map<string, SolidBodyMesh>();
  for (const body of bodies) {
    bodyById.set(body.id, body);
  }
  const references = new Map<string, number | null>();

  return queries.map((query) => {
    const bodyId = bodyIdByKey.get(query.bodyKey);
    if (bodyId === undefined) {
      return { id: query.id, bodyId: '', faceIndex: null };
    }
    const body = bodyById.get(bodyId);
    const scale = scaleByBodyId.get(bodyId);
    if (body === undefined || scale === undefined) {
      return { id: query.id, bodyId, faceIndex: null };
    }
    const referenceKey = JSON.stringify([bodyId, query.query]);
    if (!references.has(referenceKey)) references.set(referenceKey, matchAppearanceFace(query.query, body, scale));
    return { id: query.id, bodyId, faceIndex: references.get(referenceKey) ?? null };
  });
}

/** Shared real cache/backing accounting, including the no-native-work request. */
function readMeshJsAccounting(
  { cache, retainedMeshBuffers }: Pick<SolidRecomputeDeps, 'cache' | 'retainedMeshBuffers'>,
  localBudget: SolidRecomputeRequest['localMesh'], retainedReplyBytes: number,
  requestPeakReservedBytes: number, accountingOverflow: boolean,
): MeshJsAccounting | undefined {
  let meshJsAccounting: MeshJsAccounting | undefined;
  if (localBudget !== undefined) {
    const stats = cache.stats();
    const counts = stats.meshByteCounts;
    if (accountingOverflow) {
      meshJsAccounting = { status: 'unknown', limitBytes: localBudget.maximumLiveMeshBytes,
        reason: 'overflow' };
    } else if (counts === undefined) {
      meshJsAccounting = { status: 'unknown', limitBytes: localBudget.maximumLiveMeshBytes,
        reason: 'missing-counts' };
    } else if (counts.status === 'unknown') {
      meshJsAccounting = { status: 'unknown', limitBytes: localBudget.maximumLiveMeshBytes,
        reason: counts.reason };
    } else if (!validCacheByteCounts(counts) || stats.meshBytesMeasured !== true
      || !Number.isSafeInteger(stats.shapeCount) || stats.shapeCount < cache.size
      || (stats.shapeCount > 0 && counts.totalBytes === 0)) {
      meshJsAccounting = { status: 'unknown', limitBytes: localBudget.maximumLiveMeshBytes,
        reason: 'invalid-byte-count' };
    } else {
      // Retained display arrays outside the cache are part of the live peak, not cache fields.
      const live = liveBackingBytes(cache, retainedMeshBuffers);
      const totalLiveBytes = live === undefined ? counts.totalBytes
        : live.status === 'known' ? live.bytes : Number.NaN;
      const currentBytes = totalLiveBytes + retainedReplyBytes;
      if (live?.status === 'unknown') {
        meshJsAccounting = { status: 'unknown', limitBytes: localBudget.maximumLiveMeshBytes,
          reason: live.reason };
      } else if (totalLiveBytes < counts.totalBytes) {
        meshJsAccounting = { status: 'unknown', limitBytes: localBudget.maximumLiveMeshBytes,
          reason: 'invalid-byte-count' };
      } else if (!Number.isSafeInteger(currentBytes)) {
        meshJsAccounting = { status: 'unknown', limitBytes: localBudget.maximumLiveMeshBytes,
          reason: 'overflow' };
      } else {
        requestPeakReservedBytes = Math.max(requestPeakReservedBytes, currentBytes);
        meshJsAccounting = { status: 'known', limitBytes: localBudget.maximumLiveMeshBytes,
          cacheActiveBytes: counts.activeBytes, cacheRetiredBytes: counts.retiredBytes,
          cacheProtectedBytes: counts.protectedBytes, retainedReplyBytes,
          requestPeakReservedBytes };
      }
    }
  }

  return meshJsAccounting;
}

/** Empty work still releases old display ownership and reports actual retained bytes. */
export function recomputeEmptySolids(
  deps: Pick<SolidRecomputeDeps, 'cache' | 'retainedMeshBuffers'>,
  request: SolidRecomputeRequest,
): SolidRecomputeResult {
  if (request.steps.length !== 0) throw new RangeError('Empty recompute requires no solid steps');
  const localBudget = localMeshBudget(request);
  const meshJsAccounting = readMeshJsAccounting(deps, localBudget, 0, 0, false);
  return { bodies: [], failures: [], cacheHits: 0, cancelled: false,
    appearanceMatches: matchAppearances(request.appearanceQueries ?? [], [], new Map(), new Map()),
    ...(meshJsAccounting === undefined ? {} : { meshJsAccounting }) };
}

/** Only material-consuming references suppress the input of a failed edit or pattern. */
function consumesBody(candidate: SolidStepSpec, source: SolidStepRequest): boolean {
  switch (candidate.kind) {
    case 'boolean': return candidate.targetKey === source.key
      || (candidate.transforms === undefined && candidate.toolKey === source.key);
    case 'sheetJoin': return candidate.targetKey === source.key || candidate.toolKey === source.key;
    case 'hole': case 'thread': case 'fillet': case 'chamfer': case 'draft':
    case 'holeTranslate': case 'faceRotate': case 'faceOffset': case 'transform': case 'scale':
    case 'rib': case 'emboss': case 'threadShaft': case 'shell': case 'thicken': case 'cut': case 'surfaceCut':
    case 'sheetFlange': return candidate.targetKey === source.key;
    case 'sew': return 'faces' in candidate
      && (source.step.kind === 'surface' || source.step.kind === 'functionSurface' || source.step.kind === 'offsetBody' || source.step.kind === 'blend')
      && candidate.faces.some(face => face.targetKey === source.key);
    // Mirrors and surface/primitive/section references borrow their input without consuming it.
    default: return false;
  }
}

function recoverableTargetKey(step: SolidStepSpec): string | undefined {
  switch (step.kind) {
    case 'holeTranslate': case 'faceRotate': case 'faceOffset': case 'thicken': return step.targetKey;
    case 'boolean': return step.transforms === undefined ? undefined : step.targetKey;
    default: return undefined;
  }
}

/**
 * 履歴の段を先頭から順に計算し直す(要件§6.3、NFR-PF-3、NFR-PF-4、FR-504)。
 *
 * - **鍵で作り直しを省く.** 段の鍵(model が解決済みのパラメータと上流の鍵から作る)が
 *   キャッシュに当たれば、OCCT を呼ばずに覚えていたメッシュをそのまま使う。
 * - **キャッシュの掃除はしない.** 再計算のたびに retain を呼ぶと、Undo で 1 段戻したときに
 *   作り直しが起きる。容量 SHAPE_CACHE_CAPACITY の LRU に任せる。
 *   段の数が容量を超える依頼では、先頭に近い段から追い出されることになる。
 * - **止めずに理由を出す.** 作れなかった段は failures に積んで次の段へ進む。
 *   その段を入力にするブーリアンも、上流の名前を添えた理由で失敗させて続ける(FR-504)。
 * - **消費されたボディは返さない.** visible が false の段はキャッシュに残す。
 *   直接編集や立体のパターンが失敗した入力は、別の成功した加工に消費されていなければ表示へ戻す。
 * - **外観の面を選び直す.** 全段を計算し終えたあと、`appearanceQueries` の指紋を
 *   できたボディの面へ照合し直して `appearanceMatches` で返す(FR-1106)。
 *   依頼が無ければこの段は何もせず、OCCT を 1 回も呼ばない。
 *
 * 進捗と中止は呼び出し側の関数で受け取る。Comlink 越しでは Comlink.proxy した関数が渡る。
 * 各段の開始前に中止を尋ねる。実行前に取り消された1段だけの依頼も計算しない。
 */
export async function recomputeSolids(
  deps: SolidRecomputeDeps,
  request: SolidRecomputeRequest,
  options: TessellationOptions = {},
  onProgress?: SolidProgressCallback,
  shouldCancel?: SolidCancelToken,
): Promise<SolidRecomputeResult> {
  const { oc, cache, retainedMeshBuffers } = deps;
  const localBudget = localMeshBudget(request);
  /** Cache plus Worker-retained display arrays, measured at each admission point. */
  const liveBytes = (known?: SolidBodyMesh, uncached?: SolidBodyMesh): number =>
    measuredLiveBytes(cache, retainedMeshBuffers, known, uncached);
  let retainedReplyBytes = 0;
  let requestPeakReservedBytes = 0;
  let accountingOverflow = false;
  const reservePeak = (bytes: number): void => {
    if (localBudget === undefined) return;
    if (!Number.isSafeInteger(bytes) || bytes < 0) {
      accountingOverflow = true;
      throw new LocalMeshAccountingOverflow(LOCAL_MESH_BUDGET_MESSAGE);
    }
    if (bytes > localBudget.maximumLiveMeshBytes) throw new RangeError(LOCAL_MESH_BUDGET_MESSAGE);
    requestPeakReservedBytes = Math.max(requestPeakReservedBytes, bytes);
  };
  let originCacheBudget = originCacheBudgets.get(cache);
  if (originCacheBudget === undefined) {
    originCacheBudget = new OriginCacheBudget();
    originCacheBudgets.set(cache, originCacheBudget);
  }
  const sheetBodies = createSheetBodyReuse(oc, cache);
  const primitives = createPrimitiveReuse(oc, cache);
  const total = request.steps.length;
  const stepsByKey = new Map(request.steps.map(step => [step.key, step.step]));
  const sweptTools = sweptCylinderToolKeys(stepsByKey);
  const sweptToolVolumes = sweptTools.size === 0 ? undefined : new WeakMap<TopoDS_Shape, number>();
  const bodies: SolidBodyMesh[] = [];
  const failures: SolidStepFailure[] = [];
  const attempted = new Set<string>();
  /** 作れなかった段の鍵 → その段の表示名。下流の理由に使う。 */
  const failedLabels = new Map<string, string>();
  let cacheHits = 0;
  let cancelled = false;

  const appearanceQueries = request.appearanceQueries ?? [];
  /** 表面積を測るか。省略なら測らない。 */
  const measureAreas = request.measureAreas === true;
  /** 外観の依頼が 1 件も無ければ、照合の材料も集めない(費用ゼロ)。 */
  const collectsAppearance = appearanceQueries.length > 0;
  /** 段の鍵 → 画面に出したボディの id。同じ鍵を複数の段が使うときは先に来た段を採る。 */
  const bodyIdByKey = new Map<string, string>();
  /** ボディの id → 指紋の位置を正規化する物差し(境界箱の対角長の半分)。 */
  const scaleByBodyId = new Map<string, number>();

  /**
   * 画面に出したボディを照合の材料として覚える。
   *
   * 物差しを測る `boundingDiagonal` は OCCT を呼ぶので、外観の依頼があるときだけ測る。
   * 覚えるのは画面に出るボディだけで、消費された段(`visible: false`)は入れない
   * (見えない面に外観を割り当てても描きようがないため)。
   */
  function rememberBodyForAppearance(key: string, id: string, shape: TopoDS_Shape): void {
    if (!collectsAppearance) {
      return;
    }
    if (!bodyIdByKey.has(key)) {
      bodyIdByKey.set(key, id);
    }
    if (!scaleByBodyId.has(id)) {
      scaleByBodyId.set(id, boundingDiagonal(oc, shape) * 0.5);
    }
  }

  for (let index = 0; index < total; index += 1) {
    const step = request.steps[index];

    // 中止の口が渡されているときだけ制御を譲る。渡されていなければ拾うものが無い。
    if (shouldCancel !== undefined) {
      if (index > 0) await yieldToMessages();
      if (await shouldCancel()) {
        cancelled = true;
        break;
      }
    }

    onProgress?.({ stepId: step.id, index, total, label: step.label });
    attempted.add(step.id);

    const cached = cache.get(step.key);
    if (cached !== undefined && (cached.mesh.origins?.state !== 'tracked' || cached.mesh.id === step.id)) {
      cacheHits += 1;
      sheetBodies.remember(step.step, step.key);
      primitives.remember(step.step, step.key);
      if (step.visible) {
        try {
          // 同じ形を別のフィーチャーが使うことがあるので、id はこの段のものに差し替える。
          // 表面積を求められていて覚えていなければ、覚えてある形からその場で測って足す。
          const world = withMeasuredArea(oc, cached.mesh, cached.shape, measureAreas);
          if (localBudget === undefined) bodies.push({ ...world, id: step.id });
          else {
            const local = localReplyFromWorld(oc, () => liveBytes(world), world, cached, step.id,
              resolveTessellationOptions(options, step), localBudget, retainedReplyBytes, reservePeak);
            retainedReplyBytes = checkedLocalBytes(retainedReplyBytes, local.retainedBytes);
            bodies.push(local.mesh);
          }
          rememberBodyForAppearance(step.key, step.id, cached.shape);
        } catch (error) {
          if (error instanceof LocalMeshAccountingOverflow) accountingOverflow = true;
          failures.push({ id: step.id, message: toFailureMessage(error), ...failureCode(error, step.id, step.step) });
          failedLabels.set(step.key, step.label);
        }
      }
      continue;
    }

    try {
      const cacheBytes = localBudget === undefined ? 0 : liveBytes();
      if (localBudget !== undefined) {
        reservePeak(checkedLocalBytes(cacheBytes, retainedReplyBytes, 4096, 1));
      }
      const surfaceGeometry = sourceSurfaceGeometry(step.step, cache);
      const sheetCopy = sheetBodies.copy(step.step);
      const primitiveCopy = sheetCopy === null ? primitives.copy(step.step, step.id) : null;
      const reused = sheetCopy ?? primitiveCopy;
      const useOrientedBounds = sweptCylinderSubtraction(step.step, stepsByKey);
      const sameTool = sweptTools.has(step.key) && stepsByKey.get(step.key) === step.step;
      if (useOrientedBounds) recordSweptCylinderPhase('cut-step-start');
      const stepResult = step.step.kind === 'raisedExpandedMetal'
        ? await createExpandedMetalStep(oc, step.step.recipe,
          localBudget === undefined && !hasDeflection(resolveTessellationOptions(options, step)), shouldCancel)
        : step.step.kind === 'blend' ? await createBlendStep(oc, step.step, cache, failedLabels, shouldCancel)
          : reused === null ? createStepSolid(oc, step.step, options, cache, failedLabels,
            { featureId: step.id, stepsByKey, useOrientedBounds, sweptToolVolumes: sameTool ? sweptToolVolumes : undefined })
            : noMarks(reused, reused.volume);
      if ('status' in stepResult) {
        if (stepResult.status === 'cancelled') {
          cancelled = true;
          break;
        }
        failures.push({ id: step.id, code: stepResult.status, message: stepResult.status });
        failedLabels.set(step.key, step.label);
        continue;
      }
      if (useOrientedBounds) recordSweptCylinderPhase('cut-shape-ready');
      const { entry, local } = buildColdStepDisplay(oc, { step, result: stepResult,
        meshOptions: resolveTessellationOptions(options, step), copiedTriangulation: primitiveCopy?.triangulation,
        isolateCut: useOrientedBounds, measureAreas,
        originBudget: { key: step.key, cache: originCacheBudget, cacheEmpty: cache.size === 0,
          isLive: key => cache.has(key) },
      }, { local: localBudget, cacheBytes, retainedReplyBytes, reservePeak, liveBytes });
      // set consumes ownership even if replacement disposal or trim throws.
      // The outer failure handler must not infer ownership from get()/has().
      cache.set(step.key, surfaceGeometry === undefined ? entry : { ...entry, surfaceGeometry });
      sheetBodies.remember(step.step, step.key);
      primitives.remember(step.step, step.key);
      if (step.visible) {
        if (localBudget === undefined) bodies.push(entry.mesh);
        else if (local !== undefined) {
          retainedReplyBytes = checkedLocalBytes(retainedReplyBytes, local.retainedBytes);
          bodies.push(local.mesh);
        }
        rememberBodyForAppearance(step.key, step.id, entry.shape);
      }
    } catch (error) {
      if (error instanceof CancelProbeError) throw error.cause;
      if (error instanceof LocalMeshAccountingOverflow) accountingOverflow = true;
      failures.push({ id: step.id, message: toFailureMessage(error), ...failureCode(error, step.id, step.step) });
      failedLabels.set(step.key, step.label);
    }
  }

  const failedIds = new Set(failures.map(failure => failure.id));
  const succeeded = new Set([...attempted].filter(id => !failedIds.has(id)));
  for (const step of request.steps) {
    if (cancelled) break;
    if (!failedIds.has(step.id)) continue;
    const targetKey = recoverableTargetKey(step.step);
    if (targetKey === undefined) continue;
    const source = request.steps.find(candidate => candidate.key === targetKey);
    const cached = cache.get(targetKey);
    if (source === undefined || cached === undefined || !succeeded.has(source.id)
      || bodies.some(body => body.id === source.id)) continue;
    // Another successful consumer still owns this input; never duplicate it.
    if (request.steps.some(candidate => succeeded.has(candidate.id)
      && consumesBody(candidate.step, source))) continue;
    try {
      const world = withMeasuredArea(oc, cached.mesh, cached.shape, measureAreas);
      if (localBudget === undefined) bodies.push({ ...world, id: source.id });
      else {
        const local = localReplyFromWorld(oc, () => liveBytes(world), world, cached, source.id,
          resolveTessellationOptions(options, source), localBudget, retainedReplyBytes, reservePeak);
        retainedReplyBytes = checkedLocalBytes(retainedReplyBytes, local.retainedBytes);
        bodies.push(local.mesh);
      }
      rememberBodyForAppearance(targetKey, source.id, cached.shape);
      // Keep the original document order when restoring an upstream body.
      const order = new Map(request.steps.map((item, position) => [item.id, position]));
      bodies.sort((left, right) => (order.get(left.id) ?? total) - (order.get(right.id) ?? total));
    } catch (error) {
      if (error instanceof LocalMeshAccountingOverflow) accountingOverflow = true;
      failures.push({ id: source.id, message: toFailureMessage(error), ...failureCode(error, source.id) });
    }
  }

  const meshJsAccounting = readMeshJsAccounting(deps, localBudget,
    retainedReplyBytes, requestPeakReservedBytes, accountingOverflow);

  return {
    bodies: withinReplyOriginBudget(bodies),
    failures,
    cacheHits,
    cancelled,
    // 途中で取り消したときも、そこまでに出来たボディに対して照合しておく。
    // 依頼が空なら空配列が返るだけで、OCCT は 1 回も呼ばれない。
    appearanceMatches: matchAppearances(appearanceQueries, bodies, bodyIdByKey, scaleByBodyId),
    ...(meshJsAccounting === undefined ? {} : { meshJsAccounting }),
  };
}
