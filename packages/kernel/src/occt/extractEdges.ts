import type { BRepAdaptor_Curve, OpenCascadeInstance, TopoDS_Edge, TopoDS_Shape } from 'opencascade.js/dist/opencascade.full.js';

import {
  DEFAULT_ANGULAR_DEFLECTION,
  DEFAULT_LINEAR_DEFLECTION,
  type TessellationOptions,
  type Vec3Tuple,
} from '../types.js';
import { createAllocations, type Allocations } from './allocations.js';
import type { ExpandedNativeTopology } from './expandedNativeTopology.js';
import { localFloat32Coordinates, type MeshCoordinateFrame } from './meshCoordinateFrame.js';

/**
 * 辺 1 本ぶんの線分の位置。positions の線分単位(6 個で 1 本)で数える。
 *
 * 辺 i の線分は positions[segmentOffset * 6] から segmentCount * 6 個ぶん並ぶ。
 * 辺の当たり判定と強調表示がこの範囲を使う。
 */
export interface EdgeSegmentRange {
  readonly segmentOffset: number;
  readonly segmentCount: number;
}

export interface EdgeLines {
  /** 線分1本あたり 6 個(始点 xyz + 終点 xyz)。 */
  readonly positions: Float32Array;
  /** 辺の本数。折れ線が作れなかった辺も 1 本として数える(edgeRanges.length と必ず一致)。 */
  readonly edgeCount: number;
  /**
   * TopExp.MapShapes_2 の順に並ぶ、辺ごとの線分の範囲。
   * 折れ線が作れなかった辺も segmentCount: 0 で必ず 1 つ積む
   * (積まないと通し番号がずれ、subShapes.ts の辺の番号と対応しなくなる)。
   */
  readonly edgeRanges: readonly EdgeSegmentRange[];
}

const EDGE_MINIMUM_SEGMENT = 1.0e-7;

export interface ExpandedEdgeLine {
  readonly curve: BRepAdaptor_Curve;
  readonly start: Vec3Tuple;
  readonly end: Vec3Tuple;
}

function expandedLineEndpoints(oc: OpenCascadeInstance, edge: TopoDS_Edge, curve: BRepAdaptor_Curve,
  owner: Allocations): ExpandedEdgeLine | undefined {
  if (curve.GetType() !== oc.GeomAbs_CurveType.GeomAbs_Line || oc.BRep_Tool.Degenerated(edge)) return undefined;
  const first = curve.FirstParameter(), last = curve.LastParameter();
  if (!Number.isFinite(first) || !Number.isFinite(last) || last - first <= EDGE_MINIMUM_SEGMENT) return undefined;
  // Same native curve parameter order as the general deflection sampler.
  const from = owner.keep(curve.Value(first));
  const to = owner.keep(curve.Value(last));
  const start: Vec3Tuple = [from.X(), from.Y(), from.Z()], end: Vec3Tuple = [to.X(), to.Y(), to.Z()];
  return start.every(Number.isFinite) && end.every(Number.isFinite) ? { curve, start, end } : undefined;
}

interface ExpandedEdgeVisit {
  readonly edge: TopoDS_Edge;
  readonly index: number;
  readonly range: EdgeSegmentRange;
  readonly owner: Allocations;
  readonly line: ExpandedEdgeLine;
}

/** The verified world display and the edge table borrow the same native curve and double endpoints. */
export function extractExpandedEdges(oc: OpenCascadeInstance, topology: ExpandedNativeTopology,
  visit: (sample: ExpandedEdgeVisit) => void): EdgeLines | undefined {
  const positions = new Float32Array(topology.edges.length * 6);
  const edgeRanges: EdgeSegmentRange[] = [];
  for (const [index, position] of topology.edges.entries()) {
    const owner = createAllocations();
    try {
      const member = owner.keep(topology.index.FindKey(position));
      const edge = owner.keep(oc.TopoDS.Edge_1(member));
      const curve = owner.keep(new oc.BRepAdaptor_Curve_2(edge));
      const line = expandedLineEndpoints(oc, edge, curve, owner);
      if (line === undefined) return undefined;
      const range = { segmentOffset: index, segmentCount: 1 };
      positions.set(line.start, index * 6);
      positions.set(line.end, index * 6 + 3);
      visit({ edge, index, range, owner, line });
      edgeRanges.push(range);
    } finally {
      owner.release();
    }
  }
  return { positions, edgeCount: edgeRanges.length, edgeRanges };
}

/**
 * 稜線を折れ線へ分解する(FR-105 のワイヤーフレーム/シェーディング+エッジ表示に使う)。
 *
 * あわせて「辺ごとに線分がどこから何本あるか」の範囲表(edgeRanges)を返す。
 * 並びは下の MapShapes_2 の順で、tessellate の faceRanges と同じく
 * subShapes.ts が数える辺の通し番号と 1 対 1 に対応する。
 *
 * TopExp_Explorer ではなく TopExp.MapShapes_2 を使う理由は2つある。
 * 1. TopExp_Explorer は面ごとに稜線をたどるため、隣り合う2面が共有する稜線を
 *    2回返す(箱なら 12 本が 24 回)。同じ稜線を1本として数えるには重複を
 *    取り除く TopTools_IndexedMapOfShape が要る。
 * 2. opencascade.js の型定義では列挙の各値(TopAbs_EDGE 等)が空の型 `{}` になっており、
 *    列挙を引数に取る TopExp_Explorer.Init は強制変換なしでは型検査を通せない
 *    (詳しくは tessellate.ts の説明)。
 */
export function extractEdges(
  oc: OpenCascadeInstance,
  shape: TopoDS_Shape,
  options: TessellationOptions = {},
  frame?: MeshCoordinateFrame,
  admitBytes?: (segments: number, edges: number) => void,
  topology?: ExpandedNativeTopology,
): EdgeLines {
  const linearDeflection = options.linearDeflection ?? DEFAULT_LINEAR_DEFLECTION;
  const angularDeflection = options.angularDeflection ?? DEFAULT_ANGULAR_DEFLECTION;
  const defaultDeflections = options.linearDeflection === undefined && options.angularDeflection === undefined;

  const segments: number[] = [];
  const edgeRanges: EdgeSegmentRange[] = [];
  admitBytes?.(0, 0);

  const shared = createAllocations();

  try {
    // 第3・第4引数は「向きと位置を親からたどって積み上げる」指定で、
    // TopExp_Explorer と同じ結果になる既定値。
    const sameShape = topology?.shape === shape ? topology : undefined;
    const subShapes = sameShape?.index ?? shared.keep(new oc.TopTools_IndexedMapOfShape_1());
    if (sameShape === undefined) oc.TopExp.MapShapes_2(shape, subShapes, true, true);
    const edgeType = oc.TopAbs_ShapeEnum.TopAbs_EDGE;
    const subShapeCount = sameShape?.edges.length ?? subShapes.Size();

    for (let subShapeIndex = 1; subShapeIndex <= subShapeCount; subShapeIndex += 1) {
      const subShape = subShapes.FindKey(sameShape?.edges[subShapeIndex - 1] ?? subShapeIndex);
      try {
        if (sameShape === undefined && subShape.ShapeType() !== edgeType) {
          continue;
        }

        // この辺の線分は、いま積み終わっている線分の次から始まる。
        const segmentOffset = segments.length / 6;
        const perEdge = createAllocations();

        try {
          const edge = perEdge.keep(oc.TopoDS.Edge_1(subShape));
          const adaptor = perEdge.keep(new oc.BRepAdaptor_Curve_2(edge));
          const endpoints = sameShape === undefined || !defaultDeflections ? undefined
            : expandedLineEndpoints(oc, edge, adaptor, perEdge);
          if (endpoints !== undefined) {
            admitBytes?.(segmentOffset + 1, edgeRanges.length + 1);
            segments.push(...endpoints.start, ...endpoints.end);
            edgeRanges.push({ segmentOffset, segmentCount: 1 });
            continue;
          }
          const discretizer = perEdge.keep(
            new oc.GCPnts_TangentialDeflection_2(
              adaptor,
              angularDeflection,
              linearDeflection,
              2,
              1.0e-9,
              EDGE_MINIMUM_SEGMENT,
            ),
          );

          // 個数の型 Graphic3d_ZLayerId は型定義のどこにも無いので整数へ直してから使う
          // (tessellate.ts の NbNodes() と同じ理由)。点が 1 つ以下の辺は線分が 0 本になり、
          // 範囲表には 0 本として積まれる。
          const pointCount = Number(discretizer.NbPoints());
          if (!Number.isSafeInteger(pointCount) || pointCount < 0) {
            throw new RangeError('Edge point count is invalid');
          }
          admitBytes?.(segmentOffset + Math.max(0, pointCount - 1), edgeRanges.length + 1);
          for (let i = 1; i < pointCount; i += 1) {
            const from = discretizer.Value(i);
            try {
              const to = discretizer.Value(i + 1);
              try {
                segments.push(from.X(), from.Y(), from.Z(), to.X(), to.Y(), to.Z());
              } finally {
                to.delete();
              }
            } finally {
              from.delete();
            }
          }
        } finally {
          perEdge.release();
        }

        admitBytes?.(segments.length / 6, edgeRanges.length + 1);
        edgeRanges.push({
          segmentOffset,
          segmentCount: segments.length / 6 - segmentOffset,
        });
      } finally {
        subShape.delete();
      }
    }
  } finally {
    shared.release();
  }

  return {
    positions: frame === undefined ? new Float32Array(segments) : localFloat32Coordinates(segments, frame),
    edgeCount: edgeRanges.length,
    edgeRanges,
  };
}
