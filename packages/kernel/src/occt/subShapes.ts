import { exceedsMagnitude } from './tolerances.js';
import { crossVec, dotVec as dot } from './sketchCorner.js';
import { readNativePlanarBasis } from './planarFaceBasis.js';
import { taggedSolidGeometryError } from './solidGeometryFailure.js';
import type {
  OpenCascadeInstance,
  gp_Circ,
  TopoDS_Edge,
  TopoDS_Face,
  TopoDS_Shape,
  TopoDS_Vertex,
  gp_Dir,
  gp_Pnt,
} from 'opencascade.js/dist/opencascade.full.js';

import type {
  EdgeCurveKind,
  FaceSurfaceKind,
  SolidEdgeInfo,
  SolidFaceInfo,
  SolidVertexInfo,
  Vec3Tuple,
} from '../types.js';
import type { CurrentOriginIndex } from '../subShapeOrigin.js';
import type { Allocations } from './allocations.js';
import { createAllocations } from './allocations.js';
import type { ExpandedNativeTopology } from './expandedNativeTopology.js';
import { cylindricalFaceAxialExtent, cylindricalFaceSpan } from './cylindricalFaceSpan.js';
import { readCylinderDisplayBasis } from './cylinderDisplayBasis.js';
import type { EdgeSegmentRange, ExpandedEdgeLine } from './extractEdges.js';
import type { FaceTriangleRange } from './tessellate.js';

/**
 * 形の中の面・辺・頂点の一覧。並びはすべて TopExp.MapShapes_2 の順(0 始まりの通し番号)。
 *
 * tessellate の faceRanges・extractEdges の edgeRanges と同じ並びで、
 * faces[i] の三角形の範囲は faceRanges[i]、edges[i] の線分の範囲は edgeRanges[i] になる。
 */
export interface SubShapeTables {
  readonly faces: readonly SolidFaceInfo[];
  readonly edges: readonly SolidEdgeInfo[];
  readonly vertices: readonly SolidVertexInfo[];
  /** Current body only. A query with origin fails closed when this table is absent. */
  readonly origins?: CurrentOriginIndex;
}

/**
 * -0 を +0 へ揃える。
 *
 * 指紋は「形が同じなら必ず同じ値になる」ことが前提なので、
 * 見た目が同じで符号だけ違う 0 が混ざらないようにする。JavaScript の === では
 * -0 === 0 が真になるが、Object.is や JSON の文字列では別物になり、
 * 鍵(cacheKeyFor)の文字列が揺れて要らない再計算を招くため。
 */
function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

/** 点を数値 3 つのタプルへ直す(-0 は +0 に揃える)。 */
function pointToTuple(point: gp_Pnt): Vec3Tuple {
  return [normalizeZero(point.X()), normalizeZero(point.Y()), normalizeZero(point.Z())];
}

/**
 * 向きを長さ 1 のタプルへ直す。reverse が真なら符号を反転する。
 *
 * gp_Dir は OCCT が構築時に長さ 1 へ揃えるが、指紋の採点(matchSubShape.ts)が
 * 内積をそのまま点数に使うため、こちらでも長さで割って念を入れる
 * (長さがちょうど 1 のときは IEEE754 の除算が値を変えないので副作用が無い)。
 * 長さが取れない向きは null を返し、採点では「軸が無い」として扱われる。
 */
function directionToTuple(direction: gp_Dir, reverse: boolean): Vec3Tuple | null {
  const sign = reverse ? -1 : 1;
  const x = direction.X() * sign;
  const y = direction.Y() * sign;
  const z = direction.Z() * sign;
  const length = Math.hypot(x, y, z);
  if (!Number.isFinite(length) || length <= 0) {
    return null;
  }
  return [normalizeZero(x / length), normalizeZero(y / length), normalizeZero(z / length)];
}

/** 面の下地の曲面から取れる素性(種類・軸・半径)。 */
interface FaceGeometry {
  readonly planarBasis?: SolidFaceInfo['planarBasis'];
  readonly cylinderBasis?: SolidFaceInfo['cylinderBasis'];
  readonly analyticSurface?: SolidFaceInfo['analyticSurface'];
  readonly cylinderSpan?: readonly [number, number] | null;
  readonly cylinderAxialExtent?: readonly [number, number] | null;
  readonly cylinderExterior?: boolean;
  readonly surfaceKind: FaceSurfaceKind;
  readonly axis: Vec3Tuple | null;
  readonly axisOrigin: Vec3Tuple | null;
  readonly radius: number | null;
}

/**
 * 面の種類・軸・半径を読む。
 *
 * **軸の向きの決め:** 下地の曲面が持つ軸は面の向き(Orientation)を見ていないので、
 * そのままでは材料の内側を向くことがある。2026-09-03 に Node で実測したところ、
 * 10×20×30 の箱の 6 面の法線は下地のままだと (1,0,0)(1,0,0)(0,1,0)(0,1,0)(0,0,1)(0,0,1)
 * の 3 方向しか出ず、x=0・y=0・z=0 の 3 面が TopAbs_REVERSED だった。
 * そこで **面が反転しているときは軸の符号を反転する**。平面ではこれが「外向きの法線」
 * そのものになり、箱の上面が [0,0,1]、下面が [0,0,-1] と別物になるので、
 * 指紋の採点(裏の面を内積 -1 で落とす)が働く。
 *
 * 円柱・円錐・トーラスの軸は「外向き」という意味を持たないが、同じ規則で符号を揃える。
 * 面の向きは同じ形なら常に同じなので決定性は保たれ、そのうえで
 * 「内側の穴の面」と「外側の出っ張りの面」が逆向きの軸になって区別できる利点がある。
 *
 * 球は軸の向きを一意に決められない(どの向きも同等)ので null にする。
 * トーラスは半径が 2 つ(主半径と管半径)あってどちらか一方では形を言い表せないため、
 * radius は null にして軸・面積・位置で照合する(types.ts の SolidFaceInfo.radius の
 * 説明どおり、半径を持つのは円柱・円錐・球だけ)。
 */
function readFaceGeometry(
  oc: OpenCascadeInstance,
  face: TopoDS_Face,
  allocations: Allocations,
): FaceGeometry {
  const { keep } = allocations;
  // 第 2 引数 false は「面の境界(トリム)を読み込まない」指定。種類・軸・半径だけが要るので
  // 境界の読み込みを省く(面積と重心は BRepGProp が別に測る)。
  const adaptor = keep(new oc.BRepAdaptor_Surface_2(face, false));
  const surfaceType = adaptor.GetType();
  const kinds = oc.GeomAbs_SurfaceType;
  const reversed = face.Orientation_1() !== oc.TopAbs_Orientation.TopAbs_FORWARD;

  // 列挙の各値は型定義では空の型 `{}` なので、引数に渡すことはできないが
  // 戻り値どうしの比較はできる(2026-09-03 実測。tessellate.ts の ShapeType と同じ仕組み)。
  if (surfaceType === kinds.GeomAbs_Plane) {
    const plane = keep(adaptor.Plane());
    const axis = keep(plane.Axis());
    const direction = keep(axis.Direction());
    const planarBasis = readNativePlanarBasis(oc, face, keep, { plane, direction });
    return { surfaceKind: 'plane', axis: directionToTuple(direction, reversed), axisOrigin: null, radius: null,
      ...(planarBasis === null ? {} : { planarBasis }) };
  }
  if (surfaceType === kinds.GeomAbs_Cylinder) {
    const cylinder = keep(adaptor.Cylinder());
    const axis = keep(cylinder.Axis());
    const direction = keep(axis.Direction());
    // Location() は独立した gp_Pnt の複製(2026-09-07 実測: 別ptr・変更非波及)。
    // adaptor が形の Location を適用済みなので、ここで変換を重ねない。
    const origin = keep(cylinder.Location());
    const orientedAxis = directionToTuple(direction, reversed);
    const axisOrigin = pointToTuple(origin);
    const radius = normalizeZero(cylinder.Radius());
    return {
      surfaceKind: 'cylinder',
      axis: orientedAxis,
      cylinderBasis: readCylinderDisplayBasis(oc, face, allocations),
      axisOrigin,
      radius,
      cylinderSpan: cylindricalFaceSpan(oc, face, axisOrigin, orientedAxis, radius, allocations),
      // Patch extent without the full-circumference proof (split / helically trimmed walls). Not a fingerprint.
      cylinderAxialExtent: cylindricalFaceAxialExtent(oc, face, axisOrigin, orientedAxis, radius, allocations),
      // dU cross dV is radial for a direct cylinder and inward for an indirect cylinder.
      // Material orientation reverses that normal; the already-oriented axis is not a normal.
      ...(face.Orientation_1() === oc.TopAbs_Orientation.TopAbs_FORWARD
        || face.Orientation_1() === oc.TopAbs_Orientation.TopAbs_REVERSED
        ? { cylinderExterior: cylinder.Direct() !== reversed } : {}),
    };
  }
  if (surfaceType === kinds.GeomAbs_Cone) {
    const cone = keep(adaptor.Cone());
    const axis = keep(cone.Axis());
    const direction = keep(axis.Direction());
    // Axis() とその Location() はそれぞれ複製。基準断面の中心は解析軸上にあり、
    // 部分円錐でも面重心に依らない(2026-09-07 の所有権・配置の実測)。
    const origin = keep(axis.Location());
    const analyticAxis = directionToTuple(direction, false);
    if (analyticAxis === null) throw new Error('Native cone has no finite axis');
    // 円錐の半径は場所によって変わるので、基準の平面での半径(RefRadius)を採る。
    // 同じ形なら常に同じ値になり、円錐どうしを見分ける材料になる。
    return {
      surfaceKind: 'cone',
      axis: directionToTuple(direction, reversed),
      axisOrigin: pointToTuple(origin),
      radius: normalizeZero(cone.RefRadius()),
      analyticSurface: { kind: 'cone', origin: pointToTuple(origin), axis: analyticAxis,
        referenceRadius: normalizeZero(cone.RefRadius()), semiAngle: cone.SemiAngle() },
    };
  }
  if (surfaceType === kinds.GeomAbs_Sphere) {
    const sphere = keep(adaptor.Sphere());
    const center = keep(sphere.Location());
    return { surfaceKind: 'sphere', axis: null, axisOrigin: pointToTuple(center), radius: normalizeZero(sphere.Radius()) };
  }
  if (surfaceType === kinds.GeomAbs_Torus) {
    const torus = keep(adaptor.Torus());
    const axis = keep(torus.Axis());
    const direction = keep(axis.Direction());
    const origin = keep(torus.Location());
    const analyticAxis = directionToTuple(direction, false);
    if (analyticAxis === null) throw new Error('Native torus has no finite axis');
    return { surfaceKind: 'torus', axis: directionToTuple(direction, reversed), axisOrigin: null, radius: null,
      analyticSurface: { kind: 'torus', origin: pointToTuple(origin), axis: analyticAxis,
        majorRadius: torus.MajorRadius(), minorRadius: torus.MinorRadius() } };
  }
  return { surfaceKind: 'other', axis: null, axisOrigin: null, radius: null };
}

/** 辺の下地の曲線から取れる素性(種類・軸・半径・両端)。 */
interface EdgeGeometry {
  readonly circleBasis?: SolidEdgeInfo['circleBasis'];
  readonly curveKind: EdgeCurveKind;
  readonly axis: Vec3Tuple | null;
  readonly axisOrigin: Vec3Tuple | null;
  readonly radius: number | null;
  readonly start: Vec3Tuple;
  readonly end: Vec3Tuple;
}

/** Native parameter basis, with owned OCCT copies and no inferred or normalized axes. */
function readCircleBasis(oc: OpenCascadeInstance, edge: TopoDS_Edge, circle: gp_Circ,
  parameterRange: readonly [number, number], origin: Vec3Tuple, allocations: Allocations): SolidEdgeInfo['circleBasis'] {
  const orientation = edge.Orientation_1();
  if (orientation !== oc.TopAbs_Orientation.TopAbs_FORWARD && orientation !== oc.TopAbs_Orientation.TopAbs_REVERSED) return undefined;
  const [first, last] = parameterRange, radius = circle.Radius();
  if (![...origin, first, last, radius].every(Number.isFinite) || radius <= 0 || !(last > first)
    || !Number.isFinite((last - first) * radius)) return undefined;
  const { keep } = allocations;
  const position = keep(circle.Position()), x = keep(position.XDirection()), y = keep(position.YDirection()), z = keep(position.Direction());
  const xAxis: Vec3Tuple = [x.X(), x.Y(), x.Z()], yAxis: Vec3Tuple = [y.X(), y.Y(), y.Z()], normal: Vec3Tuple = [z.X(), z.Y(), z.Z()];
  const cross = crossVec(xAxis, yAxis);
  if (![...xAxis, ...yAxis, ...normal].every(Number.isFinite)
    || [xAxis, yAxis, normal].some(axis => exceedsMagnitude(Math.hypot(...axis) - 1, 1e-9))
    || exceedsMagnitude(dot(xAxis, yAxis), 1e-9) || exceedsMagnitude(dot(xAxis, normal), 1e-9) || exceedsMagnitude(dot(yAxis, normal), 1e-9)
    || Math.hypot(cross[0] - normal[0], cross[1] - normal[1], cross[2] - normal[2]) > 1e-9) return undefined;
  return { origin, xAxis, yAxis, normal, parameterRange: [first, last],
    orientation: orientation === oc.TopAbs_Orientation.TopAbs_FORWARD ? 1 : -1 };
}

/**
 * 辺の種類・軸・半径・両端を読む。
 *
 * 両端は曲線のパラメータの下端・上端の点で取る。辺の向き(Orientation)では入れ替えない。
 * BRepAdaptor_Curve は向きを見ずに下地の曲線をそのまま渡すので、
 * 同じ辺なら向きが反転していても同じ 2 点が出る(決定性。2026-09-03 実測)。
 * 面の軸と違って辺の向きには「外向き」に当たる意味が無いため、符号も反転しない。
 */
function readEdgeGeometry(
  oc: OpenCascadeInstance,
  edge: TopoDS_Edge,
  allocations: Allocations,
  linear?: ExpandedEdgeLine,
): EdgeGeometry {
  const { keep } = allocations;
  // 3D 曲線を持たない辺ではこの構築が C++ の例外を投げる。その例外は段の失敗として
  // recomputeSolids が受け止めるので、アプリは落ちない(NFR-RE-1)。
  const curve = linear?.curve ?? keep(new oc.BRepAdaptor_Curve_2(edge));
  const kinds = oc.GeomAbs_CurveType;
  const curveType = linear === undefined ? curve.GetType() : kinds.GeomAbs_Line;
  const start = linear === undefined ? pointToTuple(keep(curve.Value(curve.FirstParameter()))) : zeroNormalized(linear.start);
  const end = linear === undefined ? pointToTuple(keep(curve.Value(curve.LastParameter()))) : zeroNormalized(linear.end);

  if (curveType === kinds.GeomAbs_Line) {
    const line = keep(curve.Line());
    const direction = keep(line.Direction());
    return {
      curveKind: 'line',
      axis: directionToTuple(direction, false),
      axisOrigin: null,
      radius: null,
      start,
      end,
    };
  }
  if (curveType === kinds.GeomAbs_Circle) {
    const circle = keep(curve.Circle());
    const axis = keep(circle.Axis());
    const direction = keep(axis.Direction());
    // 全周でない円弧も中心は Location() から取れる。戻りは複製なので keep する。
    // 2026-09-07 実測: 点を書き換えても円へ波及せず、配置済みの中心を返す。
    const origin = keep(circle.Location());
    const circleBasis = readCircleBasis(oc, edge, circle, [curve.FirstParameter(), curve.LastParameter()], pointToTuple(origin), allocations);
    return {
      ...(circleBasis === undefined ? {} : { circleBasis }),
      curveKind: 'circle',
      axis: directionToTuple(direction, false),
      axisOrigin: pointToTuple(origin),
      radius: normalizeZero(circle.Radius()),
      start,
      end,
    };
  }
  if (curveType === kinds.GeomAbs_Ellipse) {
    const ellipse = keep(curve.Ellipse());
    const axis = keep(ellipse.Axis());
    const direction = keep(axis.Direction());
    // 楕円の半径は長半径と短半径の 2 つあり、どちらか一方では形を言い表せないので持たない
    // (types.ts の SolidEdgeInfo.radius の説明どおり、半径を持つのは円だけ)。
    return { curveKind: 'ellipse', axis: directionToTuple(direction, false), axisOrigin: null, radius: null, start, end };
  }
  return { curveKind: 'other', axis: null, axisOrigin: null, radius: null, start, end };
}

/** 隣の面の数え上げの上限(面と辺の組の総数)。超えた形では隣の面を持たせない(形の計算は続ける)。 */
export const ADJACENCY_LINK_LIMIT = 400_000;

/** 面の辺の通し番号(`collectSubShapes` の形全体の並び)。seam の辺も1度だけ数える。 */
function faceEdgeIndices(
  oc: OpenCascadeInstance,
  face: TopoDS_Face,
  subShapes: { FindIndex(shape: TopoDS_Shape): number },
  edgeIndexByPosition: ReadonlyMap<number, number>,
  allocations: Allocations,
): { readonly indices: readonly number[]; readonly complete: boolean } {
  const own = allocations.keep(new oc.TopTools_IndexedMapOfShape_1());
  oc.TopExp.MapShapes_2(face, own, true, true);
  const result: number[] = [];
  let complete = true;
  for (let position = 1; position <= own.Size(); position += 1) {
    const member = allocations.keep(own.FindKey(position));
    if (member.ShapeType() !== oc.TopAbs_ShapeEnum.TopAbs_EDGE) continue;
    const edge = edgeIndexByPosition.get(subShapes.FindIndex(member));
    if (edge !== undefined) result.push(edge);
    else complete = false;
  }
  // Do not promote a partial map or an unproved empty boundary to complete evidence.
  return { indices: result, complete: complete && result.length > 0
    && result.every(edge => Number.isSafeInteger(edge) && edge >= 0 && edge < edgeIndexByPosition.size)
    && new Set(result).size === result.length };
}

/** 全ての面へ、今の辺を共有する他の面を付ける(実行時だけ。溝の平面の端も鎖の証拠に使うため種類で選ばない)。 */
function attachAdjacency(faces: SolidFaceInfo[], faceEdges: readonly (readonly number[])[]): void {
  if (faceEdges.length !== faces.length) return;
  const incident = new Map<number, number[]>();
  for (const [faceIndex, edgesOfFace] of faceEdges.entries()) {
    for (const edge of edgesOfFace) {
      const found = incident.get(edge) ?? [];
      found.push(faceIndex); incident.set(edge, found);
    }
  }
  for (const [faceIndex, info] of faces.entries()) {
    const neighbours = new Set<number>();
    for (const edge of faceEdges[faceIndex] ?? []) {
      for (const other of incident.get(edge) ?? []) if (other !== faceIndex) neighbours.add(other);
    }
    faces[faceIndex] = { ...info, adjacentFaces: [...neighbours].sort((a, b) => a - b) };
  }
}

interface FaceMoments {
  readonly area: number;
  readonly centroid: Vec3Tuple;
}

/** 範囲が共有する `planarMoments` の表から、面 index の面積と重心を読む。表が無ければ undefined。 */
function tabulatedMoments(range: FaceTriangleRange, index: number): FaceMoments | undefined {
  const table = range.planarMoments;
  const at = index * 4;
  if (table === undefined || table.length < at + 4) return undefined;
  return { area: normalizeZero(table[at]),
    centroid: [normalizeZero(table[at + 1]), normalizeZero(table[at + 2]), normalizeZero(table[at + 3])] };
}

/** 面の面積と重心を、厳密な面で積分して読む。 */
function integrateFace(oc: OpenCascadeInstance, face: TopoDS_Face, allocations: Allocations): FaceMoments {
  const properties = allocations.keep(new oc.GProp_GProps_1());
  // 第 3・第 4 引数は SkipShared と UseTriangulation。共有面を飛ばさず、
  // 三角形近似ではなく厳密な面で積分する(solidMesh.ts の体積の測り方と同じ)。
  oc.BRepGProp.SurfaceProperties_1(face, properties, false, false);
  return { area: normalizeZero(properties.Mass()), centroid: pointToTuple(allocations.keep(properties.CentreOfMass())) };
}

/**
 * 面 1 枚の素性を組み立てる。範囲に `planarMoments` があり面が平面なら、積分の代わりにその面積と重心を使う
 * (tessellate.ts の注。積分する領域と同じ多角形の式で、差は丸めの桁だけ)。
 */
function buildFaceInfo(
  oc: OpenCascadeInstance,
  face: TopoDS_Face,
  index: number,
  range: FaceTriangleRange,
  allocations: Allocations,
): SolidFaceInfo {
  const geometry = readFaceGeometry(oc, face, allocations);
  const { area, centroid } = (geometry.surfaceKind === 'plane' ? tabulatedMoments(range, index) : undefined)
    ?? integrateFace(oc, face, allocations);

  return {
    index,
    surfaceKind: geometry.surfaceKind,
    ...(geometry.planarBasis === undefined ? {} : { planarBasis: geometry.planarBasis }),
    ...(geometry.cylinderBasis === undefined ? {} : { cylinderBasis: geometry.cylinderBasis }),
    ...(geometry.analyticSurface === undefined ? {} : { analyticSurface: geometry.analyticSurface }),
    area,
    centroid,
    ...(geometry.cylinderSpan === undefined ? {} : { cylinderSpan: geometry.cylinderSpan }),
    ...(geometry.cylinderAxialExtent === undefined ? {} : { cylinderAxialExtent: geometry.cylinderAxialExtent }),
    ...(geometry.cylinderExterior === undefined ? {} : { cylinderExterior: geometry.cylinderExterior }),
    axis: geometry.axis,
    axisOrigin: geometry.axisOrigin,
    radius: geometry.radius,
    triangleOffset: range.triangleOffset,
    triangleCount: range.triangleCount,
  };
}

/** 辺 1 本の素性を組み立てる。 */
export function buildEdgeInfo(
  oc: OpenCascadeInstance,
  edge: TopoDS_Edge,
  index: number,
  range: EdgeSegmentRange,
  allocations: Allocations,
  linear?: ExpandedEdgeLine,
): SolidEdgeInfo {
  const geometry = readEdgeGeometry(oc, edge, allocations, linear);
  const properties = allocations.keep(new oc.GProp_GProps_1());
  oc.BRepGProp.LinearProperties(edge, properties, false, false);
  const length = normalizeZero(properties.Mass());

  // 長さ 0 の辺(円錐の頂点にできる「退化した辺」など)では、重心の計算が
  // 質量 0 の割り算になって原点 (0,0,0) が返る(2026-09-03 実測)。
  // 原点は形と無関係な場所なので、そのまま指紋にすると遠くの辺と取り違える。
  // 両端の中点(退化した辺では両端が同じ点なので、その点そのもの)で置き換える。
  const midpoint: Vec3Tuple =
    length > 0
      ? pointToTuple(allocations.keep(properties.CentreOfMass()))
      : [
          normalizeZero((geometry.start[0] + geometry.end[0]) / 2),
          normalizeZero((geometry.start[1] + geometry.end[1]) / 2),
          normalizeZero((geometry.start[2] + geometry.end[2]) / 2),
        ];

  return {
    index,
    curveKind: geometry.curveKind,
    ...(geometry.circleBasis === undefined || !(Number.isFinite(length) && length > 0) ? {} : { circleBasis: geometry.circleBasis }),
    length,
    midpoint,
    start: geometry.start,
    end: geometry.end,
    axis: geometry.axis,
    axisOrigin: geometry.axisOrigin,
    radius: geometry.radius,
    segmentOffset: range.segmentOffset,
    segmentCount: range.segmentCount,
  };
}

/** 頂点 1 つの素性を組み立てる。 */
function zeroNormalized([x, y, z]: Vec3Tuple): Vec3Tuple {
  return [normalizeZero(x), normalizeZero(y), normalizeZero(z)];
}

function buildVertexInfo(
  oc: OpenCascadeInstance,
  vertex: TopoDS_Vertex,
  index: number,
  allocations: Allocations,
  topology?: ExpandedNativeTopology,
): SolidVertexInfo {
  const cached = topology?.vertexPoint(vertex);
  if (cached !== undefined) return { index, position: zeroNormalized(cached) };
  const point = allocations.keep(oc.BRep_Tool.Pnt(vertex));
  return { index, position: pointToTuple(point) };
}

/**
 * 面・辺・頂点の素性を集める。
 *
 * faceRanges / edgeRanges は tessellate / extractEdges が返したもので、
 * ここで数える順と 1 対 1 に対応する(対応が崩れると指紋の照合が別の形を指す)。
 * どちらも同じ TopExp.MapShapes_2(shape, map, true, true) の並びなので、
 * 同じ形から呼んでいる限り枚数・本数は必ず一致する。一致しないときは
 * 別の形から作った範囲表を渡している合図なので、理由をつけて断る。
 *
 * 面の取り出しに TopExp_Explorer を使わない理由は tessellate.ts の説明と同じで、
 * 列挙を引数に取る API が強制変換なしでは型検査を通らないためである。
 */
export function collectSubShapes(
  oc: OpenCascadeInstance,
  shape: TopoDS_Shape,
  faceRanges: readonly FaceTriangleRange[],
  edgeRanges: readonly EdgeSegmentRange[],
  // 所有権の検査で確保・解放を数える口。各部分形状の寿命は既定と同じに保つ。
  allocationsFactory: () => Allocations = createAllocations,
  admission?: ((entries: number) => void) | {
    readonly topology: ExpandedNativeTopology;
    readonly admitEntries?: ((entries: number) => void) | undefined;
    readonly sharedEdges?: { readonly ranges: readonly EdgeSegmentRange[]; readonly entries: SolidEdgeInfo[] } | undefined;
  },
): SubShapeTables {
  const topology = typeof admission === 'object' ? admission.topology : undefined;
  const admitEntries = typeof admission === 'function' ? admission : admission?.admitEntries;
  const faces: SolidFaceInfo[] = [];
  const sharedEdges = typeof admission === 'object' && topology?.shape === shape ? admission.sharedEdges : undefined;
  const edges = sharedEdges?.ranges === edgeRanges && sharedEdges.entries.length === edgeRanges.length ? sharedEdges.entries : [];
  const vertices: SolidVertexInfo[] = [];
  admitEntries?.(0);

  const shared = allocationsFactory();

  try {
    // 第 3・第 4 引数は「向きと位置を親からたどって積み上げる」指定で、
    // tessellate.ts / extractEdges.ts と同じ並びになる。
    const sameShape = topology?.shape === shape ? topology : undefined;
    const subShapes = sameShape?.index ?? shared.keep(new oc.TopTools_IndexedMapOfShape_1());
    if (sameShape === undefined) oc.TopExp.MapShapes_2(shape, subShapes, true, true);
    const faceType = oc.TopAbs_ShapeEnum.TopAbs_FACE;
    const edgeType = oc.TopAbs_ShapeEnum.TopAbs_EDGE;
    const vertexType = oc.TopAbs_ShapeEnum.TopAbs_VERTEX;
    const subShapeCount = sameShape === undefined ? subShapes.Size() : 0;

    // 1 周目: どの位置が面・辺・頂点かを数えるだけ。範囲表と食い違うなら、
    // 重い素性の計算を始める前に断る。
    const nativeFaces: number[] = [];
    const nativeEdges: number[] = [];
    const nativeVertices: number[] = [];
    let entryCount = 0;
    for (let position = 1; position <= subShapeCount; position += 1) {
      const subShape = subShapes.FindKey(position);
      try {
        const shapeType = subShape.ShapeType();
        if (shapeType === faceType || shapeType === edgeType || shapeType === vertexType) {
          admitEntries?.(entryCount + 1);
          entryCount += 1;
          if (shapeType === faceType) nativeFaces.push(position);
          else if (shapeType === edgeType) nativeEdges.push(position);
          else nativeVertices.push(position);
        }
      } finally {
        subShape.delete();
      }
    }

    const facePositions = sameShape?.faces ?? nativeFaces;
    const edgePositions = sameShape?.edges ?? nativeEdges;
    const vertexPositions = sameShape?.vertices ?? nativeVertices;
    if (sameShape !== undefined) admitEntries?.(facePositions.length + edgePositions.length + vertexPositions.length);
    if (facePositions.length !== faceRanges.length) {
      throw taggedSolidGeometryError(
        'geometry-internal',
        `面の枚数(${facePositions.length})と三角形の範囲表の長さ(${faceRanges.length})が食い違います。同じ形から tessellate と collectSubShapes を呼んでください。`,
      );
    }
    if (edgePositions.length !== edgeRanges.length) {
      throw taggedSolidGeometryError(
        'geometry-internal',
        `辺の本数(${edgePositions.length})と線分の範囲表の長さ(${edgeRanges.length})が食い違います。同じ形から extractEdges と collectSubShapes を呼んでください。`,
      );
    }

    // 2 周目: 素性を読む。1 つぶんの確保はその場で作った順の逆に返し、
    // 面が数百枚ある形でも控えが伸び続けないようにする。
    const adjacencyDiscarded = sameShape?.adjacencyLimitExceeded === true;
    const edgeIndexByPosition = adjacencyDiscarded ? undefined
      : new Map<number, number>(edgePositions.map((position, index) => [position, index]));
    const faceEdges: (readonly number[])[] = [];
    const completeBoundaries: boolean[] = [];
    let adjacencyLinks = 0;
    for (const [index, position] of facePositions.entries()) {
      const perItem = allocationsFactory();
      try {
        const subShape = perItem.keep(subShapes.FindKey(position));
        const face = perItem.keep(oc.TopoDS.Face_1(subShape));
        faces.push(buildFaceInfo(oc, face, index, faceRanges[index], perItem));
        if (edgeIndexByPosition !== undefined && adjacencyLinks <= ADJACENCY_LINK_LIMIT) {
          const edgesOfFace = faceEdgeIndices(oc, face, subShapes, edgeIndexByPosition, perItem);
          adjacencyLinks += edgesOfFace.indices.length;
          faceEdges.push(edgesOfFace.indices);
          completeBoundaries.push(edgesOfFace.complete);
        }
      } finally {
        perItem.release();
      }
    }
    if (!adjacencyDiscarded && adjacencyLinks <= ADJACENCY_LINK_LIMIT) {
      attachAdjacency(faces, faceEdges);
      for (const [index, face] of faces.entries()) {
        if (completeBoundaries[index]) faces[index] = { ...face,
          boundaryEdgeIndices: Object.freeze([...faceEdges[index]]) };
      }
    }

    for (const [index, position] of edgePositions.entries()) {
      if (edges[index] !== undefined) continue;
      const perItem = allocationsFactory();
      try {
        const subShape = perItem.keep(subShapes.FindKey(position));
        const edge = perItem.keep(oc.TopoDS.Edge_1(subShape));
        edges[index] = buildEdgeInfo(oc, edge, index, edgeRanges[index], perItem);
      } finally {
        perItem.release();
      }
    }

    for (const [index, position] of vertexPositions.entries()) {
      const perItem = allocationsFactory();
      try {
        const subShape = perItem.keep(subShapes.FindKey(position));
        const vertex = perItem.keep(oc.TopoDS.Vertex_1(subShape));
        vertices.push(buildVertexInfo(oc, vertex, index, perItem, sameShape));
      } finally {
        perItem.release();
      }
    }
  } finally {
    shared.release();
  }

  return { faces, edges, vertices };
}

/**
 * 通し番号が index 番目の部分形状を取り出す。範囲の外なら null。
 *
 * 種類は列挙を引数に取らずに済むよう、呼び出し側が渡す判定の関数で決める
 * (列挙の各値は型定義では空の型 `{}` で、引数の型 TopAbs_ShapeEnum へ渡せないため)。
 * 戻り値は embind が作った複製なので、map を解放したあとも生きている(2026-09-03 実測)。
 */
function findSubShapeAt(
  oc: OpenCascadeInstance,
  shape: TopoDS_Shape,
  index: number,
  matches: (candidate: TopoDS_Shape) => boolean,
): TopoDS_Shape | null {
  if (!Number.isInteger(index) || index < 0) {
    return null;
  }

  const inputs = createAllocations();
  const returned = createAllocations();
  try {
    let selected: TopoDS_Shape | null = null;
    try {
      const subShapes = inputs.keep(new oc.TopTools_IndexedMapOfShape_1());
      oc.TopExp.MapShapes_2(shape, subShapes, true, true);
      const subShapeCount = subShapes.Size();
      let found = 0;
      for (let position = 1; position <= subShapeCount; position += 1) {
        const candidate = createAllocations();
        let transferred = false;
        try {
          const subShape = candidate.keep(subShapes.FindKey(position));
          if (matches(subShape)) {
            if (found === index) {
              selected = returned.keep(subShape);
              transferred = true;
              break;
            }
            found += 1;
          }
        } finally {
          if (!transferred) candidate.release();
        }
      }
    } finally {
      inputs.release();
    }
    // The caller receives ownership only after the native map was released.
    return selected;
  } catch (error) {
    returned.release();
    throw error;
  }
}

/** A typed copy is transferred only if its source wrapper was released successfully. */
function castFoundShape<T extends TopoDS_Shape>(found: TopoDS_Shape, cast: (shape: TopoDS_Shape) => T): T {
  const inputs = createAllocations();
  const returned = createAllocations();
  inputs.keep(found);
  try {
    let result: T;
    try {
      result = returned.keep(cast(found));
    } finally {
      inputs.release();
    }
    return result;
  } catch (error) {
    returned.release();
    throw error;
  }
}

/** 通し番号から面の実体を取り出す。範囲の外なら null。呼び出し側が delete() する。 */
export function faceAt(
  oc: OpenCascadeInstance,
  shape: TopoDS_Shape,
  index: number,
): TopoDS_Face | null {
  const faceType = oc.TopAbs_ShapeEnum.TopAbs_FACE;
  const found = findSubShapeAt(oc, shape, index, (candidate) => candidate.ShapeType() === faceType);
  if (found === null) {
    return null;
  }
  return castFoundShape(found, shape => oc.TopoDS.Face_1(shape));
}

/** 通し番号から辺の実体を取り出す。範囲の外なら null。呼び出し側が delete() する。 */
export function edgeAt(
  oc: OpenCascadeInstance,
  shape: TopoDS_Shape,
  index: number,
): TopoDS_Edge | null {
  const edgeType = oc.TopAbs_ShapeEnum.TopAbs_EDGE;
  const found = findSubShapeAt(oc, shape, index, (candidate) => candidate.ShapeType() === edgeType);
  if (found === null) {
    return null;
  }
  return castFoundShape(found, shape => oc.TopoDS.Edge_1(shape));
}

/** 通し番号から頂点の実体を取り出す。範囲の外なら null。呼び出し側が delete() する。 */
export function vertexAt(
  oc: OpenCascadeInstance,
  shape: TopoDS_Shape,
  index: number,
): TopoDS_Vertex | null {
  const vertexType = oc.TopAbs_ShapeEnum.TopAbs_VERTEX;
  const found = findSubShapeAt(
    oc,
    shape,
    index,
    (candidate) => candidate.ShapeType() === vertexType,
  );
  if (found === null) {
    return null;
  }
  return castFoundShape(found, shape => oc.TopoDS.Vertex_1(shape));
}

/**
 * 辺に接する面の通し番号を、並びの順に返す(C 面取りの基準面)。
 * 辺の番号が範囲の外なら空の配列を返す。
 *
 * 面ごとに部分形状の一覧を作り、その中に同じ辺があるかを Contains で見る。
 * Contains の照合は向きを無視する(IsSame と同じ規則。2026-09-03 実測で
 * FindIndex(edge.Reversed()) が同じ辺を指すことを確かめた)ので、
 * 面の側で辺が反転して現れていても取りこぼさない。
 */
export function facesTouchingEdge(
  oc: OpenCascadeInstance,
  shape: TopoDS_Shape,
  edgeIndex: number,
): readonly number[] {
  const edge = edgeAt(oc, shape, edgeIndex);
  if (edge === null) {
    return [];
  }

  const result: number[] = [];
  const shared = createAllocations();

  try {
    shared.keep(edge);
    const subShapes = shared.keep(new oc.TopTools_IndexedMapOfShape_1());
    oc.TopExp.MapShapes_2(shape, subShapes, true, true);
    const faceType = oc.TopAbs_ShapeEnum.TopAbs_FACE;
    const subShapeCount = subShapes.Size();
    let faceIndex = 0;

    for (let position = 1; position <= subShapeCount; position += 1) {
      const perFace = createAllocations();
      try {
        const subShape = perFace.keep(subShapes.FindKey(position));
        if (subShape.ShapeType() !== faceType) {
          continue;
        }
        const faceParts = perFace.keep(new oc.TopTools_IndexedMapOfShape_1());
        oc.TopExp.MapShapes_2(subShape, faceParts, true, true);
        if (faceParts.Contains(edge)) {
          result.push(faceIndex);
        }
        faceIndex += 1;
      } finally {
        perFace.release();
      }
    }

    return result;
  } finally {
    shared.release();
  }
}

/**
 * 頂点に集まる辺の通し番号を、並びの順に返す(R 面取りの頂点)。
 * 頂点の番号が範囲の外なら空の配列を返す。
 *
 * 辺ごとに両端の頂点を取り、対象の頂点と同じかを IsSame で見る。
 * 第 2 引数 false は「辺の向きを反映しない」指定で、下地の曲線の
 * パラメータの下端側が必ず FirstVertex になる(start / end と同じ並び)。
 * 円のように両端が同じ頂点になる辺は、1 本として 1 回だけ数える。
 */
export function edgesTouchingVertex(
  oc: OpenCascadeInstance,
  shape: TopoDS_Shape,
  vertexIndex: number,
): readonly number[] {
  const vertex = vertexAt(oc, shape, vertexIndex);
  if (vertex === null) {
    return [];
  }

  const result: number[] = [];
  const shared = createAllocations();

  try {
    shared.keep(vertex);
    const subShapes = shared.keep(new oc.TopTools_IndexedMapOfShape_1());
    oc.TopExp.MapShapes_2(shape, subShapes, true, true);
    const edgeType = oc.TopAbs_ShapeEnum.TopAbs_EDGE;
    const subShapeCount = subShapes.Size();
    let edgeIndex = 0;

    for (let position = 1; position <= subShapeCount; position += 1) {
      const perEdge = createAllocations();
      try {
        const subShape = perEdge.keep(subShapes.FindKey(position));
        if (subShape.ShapeType() !== edgeType) {
          continue;
        }
        const edge = perEdge.keep(oc.TopoDS.Edge_1(subShape));
        const first = perEdge.keep(oc.TopExp.FirstVertex(edge, false));
        const last = perEdge.keep(oc.TopExp.LastVertex(edge, false));
        const touches =
          (!first.IsNull() && first.IsSame(vertex)) || (!last.IsNull() && last.IsSame(vertex));
        if (touches) {
          result.push(edgeIndex);
        }
        edgeIndex += 1;
      } finally {
        perEdge.release();
      }
    }

    return result;
  } finally {
    shared.release();
  }
}

/**
 * 形の境界箱の対角長(mm)。貫通穴の長さと、指紋の位置の正規化に使う。
 * 中身の無い形では 0 を返す。
 *
 * BRepBndLib.Add は形の許容誤差ぶん(既定 1e-7)だけ箱を広げるので、
 * そのままだと 10×20×30 の箱の対角長が √1400 から 3e-7 ほどずれる(2026-09-03 実測)。
 * ずれは形ではなく許容誤差に由来する見かけの値なので、SetGap(0) で広げぶんを取り除き、
 * 幾何そのものの大きさを返す。
 *
 * Bnd_Box.Get(xmin, ..., zmax) は数値を参照渡しで返す形なので JS からは値を受け取れない。
 * 角の点を返す CornerMin() / CornerMax() を使う。
 */
export function boundingDiagonal(oc: OpenCascadeInstance, shape: TopoDS_Shape): number {
  const { keep, release } = createAllocations();

  try {
    const box = keep(new oc.Bnd_Box_1());
    // 第 3 引数 false は「三角形分割を使わず厳密な面から測る」指定。
    oc.BRepBndLib.Add(shape, box, false);
    if (box.IsVoid()) {
      return 0;
    }
    box.SetGap(0);
    const low = keep(box.CornerMin());
    const high = keep(box.CornerMax());
    return Math.hypot(high.X() - low.X(), high.Y() - low.Y(), high.Z() - low.Z());
  } finally {
    release();
  }
}

/** 余裕の割合(境界箱の対角長に対する 1%)。`booleanMargin` の中だけで使う。 */
const BOOLEAN_MARGIN_RATIO = 0.01;

/** 余裕の下限(mm)。部品が小さくても必ずこれだけは離す。 */
const BOOLEAN_MARGIN_MIN_MM = 1;

/**
 * ブーリアンで「面と面がぴったり重なる」配置を避けるための余裕(mm)。
 *
 * 対象の境界箱の対角長 L に対し `L × 0.01 + 1mm` を返す。割合(1%)と下限(1mm)の
 * 2 本立てにしてあるのは、部品が大きいときは比例して、小さいときでも必ず 1mm 以上の
 * 余裕を取るためである。OCCT のブーリアンが最も苦手とするのは接触面ができる配置なので、
 * 工具はこのぶんだけ対象より大きく・遠くに取って必ず突き抜けさせる。
 *
 * **同じ式が `makeHole.ts` / `makeEmboss.ts` / `makeRib.ts` / `makeCut.ts` /
 * `makeSolidSweep.ts` の 5 か所に写されていたので、ここ 1 か所へまとめた。**
 * 値は 5 か所とまったく同じで、振る舞いは変えていない。
 *
 * 対角長が数でない・0 以下のときは呼び出し側がすでに断っている前提だが、
 * ここでも下限だけは返せるように、そのまま式を通す(NaN はそのまま NaN になる)。
 */
export function booleanMargin(diagonal: number): number {
  return diagonal * BOOLEAN_MARGIN_RATIO + BOOLEAN_MARGIN_MIN_MM;
}
