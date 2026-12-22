import type {
  OpenCascadeInstance, TopoDS_Shape, TopoDS_Vertex, TopTools_IndexedMapOfShape,
} from 'opencascade.js/dist/opencascade.full.js';

import type { Vec3Tuple } from '../types.js';
import { createAllocations } from './allocations.js';

/** Borrowed only during creation of the world mesh for one finished, checked shape. */
export interface ExpandedNativeTopology {
  readonly shape: TopoDS_Shape;
  readonly index: TopTools_IndexedMapOfShape;
  readonly faces: readonly number[];
  readonly edges: readonly number[];
  readonly vertices: readonly number[];
  readonly vertexPoint: (vertex: TopoDS_Vertex) => Vec3Tuple | undefined;
  readonly observeFaceEdges: (edges: readonly TopoDS_Shape[]) => void;
  readonly observeCertifiedFaceEdgeCount: (count: number) => void;
  readonly adjacencyLimitExceeded: boolean;
  readonly delete: () => void;
}

export function collectExpandedNativeTopology(oc: OpenCascadeInstance, shape: TopoDS_Shape,
  adjacencyLimit: number): ExpandedNativeTopology {
  const owner = createAllocations();
  try {
    const index = owner.keep(new oc.TopTools_IndexedMapOfShape_1());
    oc.TopExp.MapShapes_2(shape, index, true, true);
    const faces: number[] = [];
    const edges: number[] = [];
    const vertices: number[] = [];
    const count = index.Size();
    const kinds = oc.TopAbs_ShapeEnum;
    for (let position = 1; position <= count; position++) {
      const entry = index.FindKey(position);
      try {
        const type = entry.ShapeType();
        if (type === kinds.TopAbs_FACE) faces.push(position);
        else if (type === kinds.TopAbs_EDGE) edges.push(position);
        else if (type === kinds.TopAbs_VERTEX) vertices.push(position);
      } finally {
        entry.delete();
      }
    }
    const slots = new Uint32Array(count + 1);
    vertices.forEach((position, offset) => { slots[position] = offset + 1; });
    const points = new Float64Array(3 * vertices.length);
    points.fill(NaN);
    const vertexPoint = (vertex: TopoDS_Vertex): Vec3Tuple | undefined => {
      // IndexedMap identity includes location. Vertex orientation does not affect Pnt.
      const slot = slots[index.FindIndex(vertex)];
      if (slot === undefined || slot === 0) return undefined;
      const offset = 3 * (slot - 1);
      if (!Number.isFinite(points[offset])) {
        const point = oc.BRep_Tool.Pnt(vertex);
        try {
          const coordinates = [point.X(), point.Y(), point.Z()];
          if (!coordinates.every(Number.isFinite)) return undefined;
          points.set(coordinates, offset);
        } finally {
          point.delete();
        }
      }
      return [points[offset], points[offset + 1], points[offset + 2]];
    };
    let adjacencyLinks = 0;
    const observeCertifiedFaceEdgeCount = (count: number): void => {
      if (adjacencyLinks <= adjacencyLimit) adjacencyLinks += count;
    };
    const observeFaceEdges = (members: readonly TopoDS_Shape[]) => {
      if (adjacencyLinks > adjacencyLimit) return;
      const unique = new Set<number>();
      for (const edge of members) {
        const position = index.FindIndex(edge);
        if (position > 0) unique.add(position);
      }
      // Count only known native edges; this is a lower bound on collectSubShapes' total.
      observeCertifiedFaceEdgeCount(unique.size);
    };
    return { shape, index, faces, edges, vertices, vertexPoint, observeFaceEdges, observeCertifiedFaceEdgeCount,
      get adjacencyLimitExceeded() { return adjacencyLinks > adjacencyLimit; },
      delete: owner.release };
  } catch (error) {
    owner.release();
    throw error;
  }
}
