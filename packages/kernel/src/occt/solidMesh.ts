import { createAllocations } from './allocations.js';
import { countSolidShapes } from './solidTopology.js';
import { shapeBodyKind, measureClosedBodyVolume } from './shapeBodyKind.js';
import type { ExpandedNativeTopology } from './expandedNativeTopology.js';
import type { OpenCascadeInstance, TopoDS_Shape } from 'opencascade.js/dist/opencascade.full.js';

import type {
  SolidBodyKind,
  SolidBodyMesh,
  SolidEdgeInfo,
  TessellationOptions,
  ThreadMarkInfo,
} from '../types.js';
import { extractEdges, extractExpandedEdges } from './extractEdges.js';
import type { MeshCoordinateFrame } from './meshCoordinateFrame.js';
import { buildEdgeInfo, collectSubShapes } from './subShapes.js';
import { tessellate, type SurfaceMesh, type TessellationAdmission } from './tessellate.js';

export interface SolidMeshJsAdmission {
  readonly admitEdges: (segments: number, edges: number) => void;
  readonly admitSubShapes: (entries: number) => void;
}
import { computeVolumeProperties } from './volumeProperties.js';

/**
 * computeVolumePropertiesのOnlyClosed=falseについての従来の実測。
 *
 * 2026-09-03 に Node で実測した結果:
 *   10 × 20 × 30 の箱     OnlyClosed=false → 6000 / OnlyClosed=true → 6000
 *   同じ箱を縫合した立体   OnlyClosed=false → 6000 / OnlyClosed=true → 6000
 *   箱の 5 面だけの開いた殻 OnlyClosed=false → 4800 / OnlyClosed=true → 0
 *
 * 閉じた立体ではどちらでも同じ値になるので false を採る。
 * 閉じ切らなかった形で 0 ではなく途中までの値が出るほうが、
 * 「縫合が閉じなかった」ことに気づきやすく原因を追いやすいため(FR-504)。
 * 閉じているかどうかは hasSolid と isValidShape で別に判定する。
 */

/**
 * 立体の体積(mm³)。
 * 閉じていない形では 0 に近い値や負の値が出るので、呼び出し側が妥当性も見る。
 */
export function measureVolume(oc: OpenCascadeInstance, shape: TopoDS_Shape, knownPlanar = false): number {
  const { keep, release } = createAllocations();
  try {
    const properties = keep(new oc.GProp_GProps_1());
    // この口はMassだけを返す。重心/慣性のcallerは従来の完全測定を使う。
    computeVolumeProperties(oc, shape, properties, knownPlanar, true);
    return properties.Mass();
  } finally {
    release();
  }
}

/**
 * 形の表面積(mm²)。測定(FR-1102)と曲面の検証(FR-428)に使う。
 *
 * 体積(`measureVolume`)と同じ約束で測る。第 3・第 4 引数は SkipShared と
 * UseTriangulation で、共有面を飛ばさず、三角形近似ではなく厳密な面で積分する
 * (面 1 枚ごとの面積を測る `subShapes.ts` の `buildFaceInfo` とも同じ指定なので、
 * 全体の表面積と面ごとの面積の合計が食い違わない)。
 *
 * 閉じていない形(面だけの殻)でも面の合計がそのまま返るので、
 * `bodyKind` が `'shell'` のボディでも 0 にはならない(設計の
 * 「shell の段だけ体積 0 を通して面積 > 0 を確かめる」の材料)。
 */
export function measureArea(oc: OpenCascadeInstance, shape: TopoDS_Shape): number {
  const { keep, release } = createAllocations();
  try {
    const properties = keep(new oc.GProp_GProps_1());
    oc.BRepGProp.SurfaceProperties_1(shape, properties, false, false);
    return properties.Mass();
  } finally {
    release();
  }
}

/**
 * B-rep として妥当か(自己交差・不正な向きが無いか)。
 * 第 2 引数 true は曲面そのものの検査も行う指定、第 3 引数 false は並列実行しない指定。
 * IsValid_2() は引数を取らない版で、構築時に渡した形を検査する
 * (IsValid_1(S) は部分形状を指定する版なので使わない)。
 */
export function isValidShape(oc: OpenCascadeInstance, shape: TopoDS_Shape): boolean {
  const { keep, release } = createAllocations();
  try {
    const analyzer = keep(new oc.BRepCheck_Analyzer(shape, true, false));
    return analyzer.IsValid_2();
  } finally {
    release();
  }
}

/**
 * 形が閉じたソリッドを 1 つ以上含むか。
 *
 * tessellate.ts と同じく TopExp_Explorer を使わず TopExp.MapShapes_2 で部分形状を集め、
 * ShapeType() の値どうしの比較でソリッドを選ぶ。opencascade.js の型定義では
 * 列挙の各値(TopAbs_SOLID 等)が空の型 `{}` になっており、列挙を引数に取る
 * TopExp_Explorer.Init は強制変換なしでは型検査を通せないため。
 * MapShapes_2 は形そのものも含めて数えるので、単体のソリッドでも true になる。
 */
export function hasSolid(oc: OpenCascadeInstance, shape: TopoDS_Shape): boolean {
  return countSolidShapes(oc, shape, 1) > 0;
}

/**
 * 表示用データを 1 回でまとめて作る(FR-105、FR-310)。
 * 面の三角形は tessellate、稜線は extractEdges が作り、両方の範囲表を
 * `collectSubShapes`(subShapes.ts)へ渡して面・辺・頂点の一覧(指紋の材料)を添える。
 * 3 つの関数はすべて同じ `TopExp.MapShapes_2(shape, ..., true, true)` の並びで
 * 部分形状を数えるので、通し番号は必ず 1 対 1 に対応する(tessellate.ts / extractEdges.ts /
 * subShapes.ts の注釈のとおり)。返す値は TypedArray と数値・文字列・配列だけなので、
 * そのまま Comlink 越しに渡せる。形の解放は呼び出し側の責任(この関数は shape を消費しない)。
 *
 * `threadMarks` はねじ穴だけが渡す、B-rep に現れない描画用の印。
 * 渡されなければ空配列にする(押し出し・回転・穴・面取り・ばね等はねじの印を持たない)。
 *
 * **形の種類(`bodyKind`)は必ず返す**(FR-428。`SolidBodyMesh` の必須の欄)。
 * 判定は実際の位相による。閉じた立体以外に面が残る場合は `mixed` とし、**体積では決めない**。開いた殻は体積が 0 とは
 * 限らない(実測: 体積 8000 の開いた殻)ので、体積からは見分けられないためである。
 * `'shell'` が来るのは曲面の段(`makeSurface.ts`)から。
 *
 * **表面積(`area`)は `measureAreas` が true のときだけ返す**。
 * 形が手元にあるこの場でしか安く測れないが、それでもただではない
 * (2026-09-05 実測: 面 26 枚の板で 11.4ms)ので、測定・質量特性(FR-1101・FR-1102)が
 * 値を要る依頼のときだけ測る。理由の全文は `types.ts` の `SolidRecomputeRequest.measureAreas`
 * の注釈にある。**測るときは、面ごとの面積を足し合わせるのではなく形そのものから直に測る**
 * (足し合わせると、面の一覧の作り方(共有面の数え方)に結果が引きずられるため)。
 *
 * **表面積も `knownArea` が渡されたらそれを使い、測り直さない**。
 * 曲面の段(`makeSurface.ts`)は「面ができたか」を確かめるために結果の面積を
 * 必ず 1 回測っており(`SurfaceResult.area`)、同じ形をもう一度測っても同じ値にしかならない。
 * `knownVolume` とまったく同じ流儀で、**測るかどうかの判断(`measureAreas`)は変えない**
 * ——求められていなければ、覚えている値があっても欄ごと落とす(振る舞いを変えないため)。
 *
 * **体積(`volume`)は `knownVolume` が渡されたらそれを使い、測り直さない。**
 * ブーリアンを通った段(和・差・積・穴)は
 * `booleanOp` が「立体が残ったか」の判定のために同じ形の体積をすでに測っている
 * (`booleanOp.ts` の `BooleanResult`)。同じ形をもう一度測っても必ず同じ値になるので、
 * 測り直すぶん(面 26 枚・辺 72 本の板で 7.5〜11ms)がそのまま無駄になる。
 * 渡されなければ従来どおりここで測る。
 */
export function buildSolidBodyMesh(
  oc: OpenCascadeInstance,
  id: string,
  shape: TopoDS_Shape,
  options: TessellationOptions & { readonly admission?: TessellationAdmission;
    readonly jsAdmission?: SolidMeshJsAdmission; readonly expandedTopology?: ExpandedNativeTopology } = {},
  threadMarks: readonly ThreadMarkInfo[] = [],
  measureAreas = true,
  knownVolume?: number,
  knownArea?: number,
  preparedSurface?: SurfaceMesh | ((frame: MeshCoordinateFrame | undefined) => SurfaceMesh),
  frame?: MeshCoordinateFrame,
): SolidBodyMesh {
  // An already built surface has no frame certificate. Only a builder called with
  // this exact frame can supply a prepared surface for the corresponding local edges.
  if (frame !== undefined && preparedSurface !== undefined && typeof preparedSurface !== 'function') {
    throw new RangeError('A prepared surface cannot prove the requested mesh frame');
  }
  const surface = typeof preparedSurface === 'function'
    ? preparedSurface(frame) : preparedSurface ?? tessellate(oc, shape, options, undefined, frame);
  const topology = options.expandedTopology?.shape === shape ? options.expandedTopology : undefined;
  const canShareEdges = topology !== undefined && frame === undefined && options.admission === undefined
    && options.jsAdmission === undefined && options.linearDeflection === undefined && options.angularDeflection === undefined;
  const precomputedEdges: SolidEdgeInfo[] = [];
  const sharedEdges = canShareEdges ? extractExpandedEdges(oc, topology, ({ edge, index, range, owner, line }) => {
    precomputedEdges.push(buildEdgeInfo(oc, edge, index, range, owner, line));
  }) : undefined;
  if (sharedEdges === undefined) precomputedEdges.length = 0;
  const edges = sharedEdges ?? extractEdges(oc, shape, options, frame, options.jsAdmission?.admitEdges, topology);
  const subShapes = collectSubShapes(oc, shape, surface.faceRanges, edges.edgeRanges,
    undefined, topology === undefined ? options.jsAdmission?.admitSubShapes
      : { topology, admitEntries: options.jsAdmission?.admitSubShapes,
        sharedEdges: sharedEdges === undefined ? undefined : { ranges: sharedEdges.edgeRanges, entries: precomputedEdges } });
  const bodyKind: SolidBodyKind = shapeBodyKind(oc, shape);

  return {
    id,
    ...(frame === undefined ? {} : { coordinateFrame: { space: 'local' as const,
      origin: frame.origin, maximumFloat32ErrorMm: frame.maximumFloat32ErrorMm } }),
    positions: surface.positions,
    normals: surface.normals,
    indices: surface.indices,
    edgePositions: edges.positions,
    triangleCount: surface.triangleCount,
    faceCount: surface.faceCount,
    edgeCount: edges.edgeCount,
    volume: knownVolume ?? (bodyKind === 'mixed' ? measureClosedBodyVolume(oc, shape, solid => measureVolume(oc, solid)) : measureVolume(oc, shape)),
    // 求められていないときは欄ごと落とす(undefined を入れるのと同じだが、
    // 「測っていない」ことが JSON の見た目でも分かるようにする)。
    // 作り手がすでに測ってあれば(`knownArea`)その値を使い、同じ形を測り直さない。
    ...(measureAreas ? { area: knownArea ?? measureArea(oc, shape) } : {}),
    bodyKind,
    faces: subShapes.faces,
    edges: subShapes.edges,
    vertices: subShapes.vertices,
    threadMarks,
  };
}
