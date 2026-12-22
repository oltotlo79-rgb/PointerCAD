import type {
  BRepAdaptor_Surface, BRep_Builder, OpenCascadeInstance, TopoDS_Edge, TopoDS_Face, TopoDS_Shape, TopoDS_Vertex, TopoDS_Wire,
  TopTools_IndexedMapOfShape,
} from 'opencascade.js/dist/opencascade.full.js';

import type { Vec3Tuple } from '../types.js';
import { createAllocations, type Allocations } from './allocations.js';
import { EXPANDED_METAL_MAX_FACES } from './expandedMetalBoundary.js';
import type { ExpandedNativeTopology } from './expandedNativeTopology.js';
import { exceedsMagnitude, GEOMETRIC_CONFUSION_MM } from './tolerances.js';
import type { OcctShapeHandle } from './makeBox.js';
import { writeLocalFloat32, type MeshCoordinateFrame } from './meshCoordinateFrame.js';
import { isValidShape, measureVolume } from './solidMesh.js';
import {
  checkTessellationCapacity, PLANAR_MOMENT_BYTES, type FaceTriangleRange, type SurfaceMesh, type TessellationAdmission,
} from './tessellate.js';

export interface ExpandedIndexedBoundary {
  readonly vertices: readonly Vec3Tuple[];
  readonly faces: readonly (readonly number[])[];
}

interface ExpandedBoundarySolid extends OcctShapeHandle {
  readonly volume: number;
  readonly linearExpandedBoundary?: true;
  readonly prepareSurface: (admission?: TessellationAdmission, frame?: MeshCoordinateFrame,
    topology?: ExpandedNativeTopology) => SurfaceMesh | undefined;
}

const MIN_VOLUME_MM3 = 1e-9;
// A boundary polygon has 3 to 8 vertices, hence at most six fan triangles.
const FAN_TRIANGLE_MASK = 0b111111;
const REVERSED_FAN_BIT = 1 << 6;
const FAN_VERTEX_COUNT_UNIT = 1 << 7;
// The polygon's own plane replaces the native plane search only while every vertex lies
// within 1% of the geometric confusion of it; any other face keeps the native search.
const POLYGON_PLANE_DEVIATION_MM = GEOMETRIC_CONFUSION_MM / 100;

function badBoundary() {
  return new Error('エキスパンドメタルの立体境界を構成できません。');
}

function edgeKey(a: number, b: number): number {
  return Math.min(a, b) * EXPANDED_METAL_MAX_FACES + Math.max(a, b);
}

async function verifyBoundary(boundary: ExpandedIndexedBoundary, isCancelled: () => boolean | Promise<boolean>): Promise<boolean> {
  const { vertices, faces } = boundary;
  if (vertices.length < 4 || vertices.length >= EXPANDED_METAL_MAX_FACES || faces.length < 4
    || faces.length > EXPANDED_METAL_MAX_FACES || vertices.some((vertex) => !vertex.every(Number.isFinite))) throw badBoundary();

  const openEdges = new Map<number, number>();
  const closedEdges = new Set<number>();
  const connected = new Int32Array(vertices.length);
  connected.fill(-1);
  function root(vertex: number): number {
    while (connected[vertex] >= 0 && connected[vertex] !== vertex) {
      const parent = connected[vertex];
      connected[vertex] = connected[parent];
      vertex = parent;
    }
    return vertex;
  }

  for (const [faceIndex, face] of faces.entries()) {
    if (faceIndex % 512 === 0 && await isCancelled()) return false;
    if (face.length < 3 || face.length > 8 || new Set(face).size !== face.length) throw badBoundary();
    for (const vertex of face) {
      if (!Number.isSafeInteger(vertex) || vertex < 0 || vertex >= vertices.length) throw badBoundary();
      if (connected[vertex] < 0) connected[vertex] = vertex;
    }
    for (let index = 0; index < face.length; index++) {
      const a = face[index], b = face[(index + 1) % face.length];
      const key = edgeKey(a, b);
      if (a === b || closedEdges.has(key)) throw badBoundary();
      const direction = a < b ? 1 : -1;
      const previous = openEdges.get(key);
      if (previous === direction) throw badBoundary();
      if (previous === undefined) openEdges.set(key, direction);
      else {
        openEdges.delete(key);
        closedEdges.add(key);
      }
      connected[root(Math.max(a, b))] = root(Math.min(a, b));
    }
  }
  if (openEdges.size !== 0 || connected.some((value, vertex) => value < 0 || root(vertex) !== root(0))) throw badBoundary();
  return true;
}

/**
 * Check the actual face that will be inserted into the solid. A plane bounded
 * only by line pcurves needs the ordinary exact OCCT volume integral, without
 * searching the whole solid for periodic/spline integration alternatives.
 */
function hasLinearPlanarBoundary(oc: OpenCascadeInstance, face: TopoDS_Face): boolean {
  const { keep, release } = createAllocations();
  try {
    const surface = keep(new oc.BRepAdaptor_Surface_2(face, false));
    if (surface.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Plane) return false;
    const wire = keep(new oc.TopoDS_Iterator_2(face, true, true));
    if (!wire.More()) return false;
    const boundary = keep(wire.Value());
    if (boundary.ShapeType() !== oc.TopAbs_ShapeEnum.TopAbs_WIRE) return false;
    wire.Next();
    if (wire.More()) return false;
    const edges = keep(new oc.TopoDS_Iterator_2(boundary, true, true));
    if (!edges.More()) return false;
    while (edges.More()) {
      const part = keep(edges.Value());
      if (part.ShapeType() !== oc.TopAbs_ShapeEnum.TopAbs_EDGE) return false;
      const edge = keep(oc.TopoDS.Edge_1(part));
      const curve = keep(new oc.BRepAdaptor_Curve2d_2(edge, face));
      if (curve.GetType() !== oc.GeomAbs_CurveType.GeomAbs_Line) return false;
      edges.Next();
    }
    return true;
  } catch {
    // Uncertified native curves still use the original solid integral.
    return false;
  } finally {
    release();
  }
}

interface IndexedFaceConstruction {
  readonly builder: BRep_Builder;
  readonly polygon: readonly number[];
  readonly vertices: readonly Vec3Tuple[];
  readonly edge: (from: number, to: number) => TopoDS_Edge;
}

interface FacePlane {
  readonly origin: Vec3Tuple;
  readonly normal: Vec3Tuple;
}

/**
 * The plane through the vertex centroid, normal to the polygon's vector area (Newell).
 * Only a convex polygon turning counterclockwise about it, with every vertex inside
 * POLYGON_PLANE_DEVIATION_MM, uses it: the native inside check would then keep the wire
 * as built, so the material side is decided as before.
 */
function polygonPlane(points: readonly Vec3Tuple[]): FacePlane | undefined {
  const [first] = points;
  const area: [number, number, number] = [0, 0, 0];
  const offset: [number, number, number] = [0, 0, 0];
  for (let i = 1; i < points.length; i++) {
    const [x, y, z] = [points[i][0] - first[0], points[i][1] - first[1], points[i][2] - first[2]];
    offset[0] += x;
    offset[1] += y;
    offset[2] += z;
    if (i + 1 === points.length) continue;
    const [u, v, w] = [points[i + 1][0] - first[0], points[i + 1][1] - first[1], points[i + 1][2] - first[2]];
    area[0] += y * w - z * v;
    area[1] += z * u - x * w;
    area[2] += x * v - y * u;
  }
  const length = Math.hypot(...area);
  if (!Number.isFinite(length) || length === 0) return undefined;
  const normal: Vec3Tuple = [area[0] / length, area[1] / length, area[2] / length];
  const origin: Vec3Tuple = [first[0] + offset[0] / points.length, first[1] + offset[1] / points.length,
    first[2] + offset[2] / points.length];
  if (points.some(point => exceedsMagnitude((point[0] - origin[0]) * normal[0] + (point[1] - origin[1]) * normal[1]
    + (point[2] - origin[2]) * normal[2], POLYGON_PLANE_DEVIATION_MM))) return undefined;
  return convexDirection(points, planeTurn(normal)) === 1 ? { origin, normal } : undefined;
}

/**
 * The face on the polygon's own plane, or undefined when OCCT does not build an unplaced
 * face there; every native object is owned by `local` before any later call can throw.
 */
function planeFace(oc: OpenCascadeInstance, local: Allocations, wire: TopoDS_Wire, plane: FacePlane): TopoDS_Face | undefined {
  try {
    const origin = local.keep(new oc.gp_Pnt_3(...plane.origin));
    const normal = local.keep(new oc.gp_Dir_4(...plane.normal));
    // The wire already turns counterclockwise about this plane; skip the inside check.
    const maker = local.keep(new oc.BRepBuilderAPI_MakeFace_16(local.keep(new oc.gp_Pln_3(origin, normal)), wire, false));
    const face = maker.IsDone() ? local.keep(maker.Face()) : undefined;
    return face !== undefined && local.keep(face.Location_1()).IsIdentity() ? face : undefined;
  } catch {
    // A face that cannot be built on this plane still uses the original plane search.
    return undefined;
  }
}

/** `searched` is true when the face used the native plane search (the fallback). */
function buildIndexedExpandedFace(oc: OpenCascadeInstance, local: Allocations,
  { builder, polygon, vertices, edge }: IndexedFaceConstruction): { readonly face: TopoDS_Face; readonly searched: boolean } {
  const wire = local.keep(new oc.TopoDS_Wire());
  builder.MakeWire(wire);
  // The verified cycle reuses the same native vertex at each join. Keep the
  // order and the explicit edge orientation instead of searching for joins.
  for (const [index, from] of polygon.entries()) {
    const to = polygon[(index + 1) % polygon.length];
    const forward = edge(from, to);
    const directed = from < to ? forward : local.keep(forward.Reversed());
    builder.Add(wire, directed);
  }
  wire.Closed_2(true);
  const plane = polygonPlane(polygon.map(index => vertices[index]));
  const planar = plane === undefined ? undefined : planeFace(oc, local, wire, plane);
  if (planar !== undefined) return { face: planar, searched: false };
  const face = local.keep(new oc.BRepBuilderAPI_MakeFace_15(wire, true));
  if (!face.IsDone()) throw badBoundary();
  return { face: local.keep(face.Face()), searched: true };
}

/**
 * Store each plane pcurve once, after every face exists, so the face construction
 * itself is unchanged. OCCT otherwise rebuilds the same projection in each later
 * check and integral; the stored curve is the result of that same projection.
 */
function storePlanePcurves(oc: OpenCascadeInstance, face: TopoDS_Face, polygon: readonly number[],
  edge: IndexedFaceConstruction['edge']): void {
  for (const [index, from] of polygon.entries()) {
    oc.BRepLib.BuildPCurveForEdgeOnPlane_1(edge(from, polygon[(index + 1) % polygon.length]), face);
  }
}

async function storeExpandedPcurves(oc: OpenCascadeInstance, boundary: ExpandedIndexedBoundary,
  nativeFaces: TopTools_IndexedMapOfShape, edge: IndexedFaceConstruction['edge'],
  isCancelled: () => boolean | Promise<boolean>): Promise<boolean> {
  for (let index = 1; index <= boundary.faces.length; index++) {
    if (index % 128 === 0 && await isCancelled()) return false;
    const local = createAllocations();
    try {
      const face = local.keep(oc.TopoDS.Face_1(local.keep(nativeFaces.FindKey(index))));
      storePlanePcurves(oc, face, boundary.faces[index - 1], edge);
    } finally {
      local.release();
    }
  }
  return true;
}

/** Elapsed milliseconds per construction phase, written once for slow-run diagnosis. */
function createPhaseClock() {
  const phases: Record<string, number> = {};
  let last = performance.now();
  return {
    lap(phase: string): void {
      const now = performance.now();
      phases[phase] = (phases[phase] ?? 0) + now - last;
      last = now;
    },
    report(fields: Record<string, number>): void {
      const rounded = Object.fromEntries(Object.entries(phases).map(([phase, ms]) => [phase, Math.round(ms * 10) / 10]));
      console.debug('[pcad:expanded-metal-phase]', JSON.stringify({ phase: 'construction', ...fields, phases: rounded }));
    },
  };
}

/** Build shared CAD topology directly, without thousands of fuses or a separate STL attachment. */
export async function makeExpandedMetalBoundary(oc: OpenCascadeInstance, boundary: ExpandedIndexedBoundary,
  isCancelled: () => boolean | Promise<boolean>, retainWorldRingProof = false): Promise<ExpandedBoundarySolid | null> {
  const clock = createPhaseClock();
  if (!(await verifyBoundary(boundary, isCancelled))) return null;
  clock.lap('verify');
  const owner = createAllocations();
  const topology = createAllocations();
  owner.keep({ delete: topology.release });
  const proofOwner = createAllocations();
  owner.keep({ delete: proofOwner.release });
  try {
    const builder = topology.keep(new oc.BRep_Builder());
    const shell = topology.keep(new oc.TopoDS_Shell());
    builder.MakeShell(shell);
    const nativeFaces = proofOwner.keep(new oc.TopTools_IndexedMapOfShape_1());
    const vertices = new Map<number, TopoDS_Vertex>();
    const edges = new Map<number, TopoDS_Edge>();
    const exactPoints = retainWorldRingProof ? new Uint8Array(boundary.vertices.length) : undefined;
    const ringProof = retainWorldRingProof ? new Uint8Array(boundary.faces.length) : undefined;
    const planeProof = retainWorldRingProof ? new Float64Array(boundary.faces.length * 6) : undefined;
    function vertex(index: number): TopoDS_Vertex {
      const known = vertices.get(index);
      if (known !== undefined) return known;
      const local = createAllocations();
      try {
        const point = local.keep(new oc.gp_Pnt_3(...boundary.vertices[index]));
        const maker = local.keep(new oc.BRepBuilderAPI_MakeVertex(point));
        const created = topology.keep(maker.Vertex());
        vertices.set(index, created);
        if (exactPoints !== undefined) {
          exactPoints[index] = Number(sameNativeVertexPoint(oc, local, created, boundary.vertices[index]));
        }
        return created;
      } finally {
        local.release();
      }
    }

    function edge(from: number, to: number): TopoDS_Edge {
      const key = edgeKey(from, to);
      const known = edges.get(key);
      if (known !== undefined) return known;
      const local = createAllocations();
      try {
        const firstVertex = vertex(Math.min(from, to));
        const lastVertex = vertex(Math.max(from, to));
        const maker = local.keep(new oc.BRepBuilderAPI_MakeEdge_2(firstVertex, lastVertex));
        if (!maker.IsDone()) throw badBoundary();
        const created = topology.keep(maker.Edge());
        // Certify the native limits once, before sharing this edge between face wires.
        const nativeFirst = local.keep(oc.TopExp.FirstVertex(created, true));
        const nativeLast = local.keep(oc.TopExp.LastVertex(created, true));
        if (!nativeFirst.IsSame(firstVertex) || !nativeLast.IsSame(lastVertex)) throw badBoundary();
        edges.set(key, created);
        return created;
      } finally {
        local.release();
      }
    }

    let linearPlanarBoundary = true;
    let searchedPlanes = 0, provenFaces = 0;
    for (const [index, polygon] of boundary.faces.entries()) {
      if (index % 128 === 0 && await isCancelled()) {
        owner.release();
        return null;
      }
      const local = createAllocations();
      try {
        const built = buildIndexedExpandedFace(oc, local, { builder, polygon, vertices: boundary.vertices, edge });
        if (built.searched) searchedPlanes++;
        if (nativeFaces.Add(built.face) !== index + 1) throw badBoundary();
        builder.Add(shell, built.face);
      } finally {
        local.release();
      }
    }
    clock.lap('faces');
    // Later faces may add pcurves to a shared edge. Certify the world wire only after the final write.
    if (ringProof !== undefined && !(await storeExpandedPcurves(oc, boundary, nativeFaces, edge, isCancelled))) {
      owner.release();
      return null;
    }
    if (ringProof !== undefined) clock.lap('pcurves');
    for (let index = 1; index <= boundary.faces.length; index++) {
      if (index % 128 === 0 && await isCancelled()) {
        owner.release();
        return null;
      }
      const local = createAllocations();
      try {
        const nativeFace = local.keep(oc.TopoDS.Face_1(local.keep(nativeFaces.FindKey(index))));
        const polygon = boundary.faces[index - 1];
        if (ringProof === undefined) {
          storePlanePcurves(oc, nativeFace, polygon, edge);
          clock.lap('pcurves');
        }
        const certified: CertifiedFace | undefined = !linearPlanarBoundary || ringProof === undefined || planeProof === undefined || exactPoints === undefined
          ? undefined : certifyConstructedFace(oc, { face: nativeFace, polygon, points: boundary.vertices, vertices, edges, exactPoints });
        if (certified !== undefined) {
          planeProof?.set(certified.plane.origin, (index - 1) * 6);
          planeProof?.set(certified.plane.normal, (index - 1) * 6 + 3);
          ringProof?.fill(certified.code, index - 1, index);
          provenFaces++;
        }
        // A certified face has already shown the same single wire of line pcurves on a plane.
        linearPlanarBoundary = linearPlanarBoundary && (certified !== undefined || hasLinearPlanarBoundary(oc, nativeFace));
        clock.lap('linearCheck');
      } finally {
        local.release();
      }
    }
    if (await isCancelled()) {
      owner.release();
      return null;
    }
    shell.Closed_2(true);
    const maker = owner.keep(new oc.BRepBuilderAPI_MakeSolid_3(shell));
    if (!maker.IsDone()) throw badBoundary();
    const raw = owner.keep(maker.Solid());
    clock.lap('solid');
    const faceProof = linearPlanarBoundary && ringProof !== undefined && planeProof !== undefined
      ? { rings: ringProof, planes: planeProof } : undefined;
    const signedVolume = (faceProof === undefined ? undefined : provenSignedVolume(boundary, faceProof))
      ?? measureVolume(oc, raw, linearPlanarBoundary);
    const volume = Math.abs(signedVolume);
    clock.lap('volume');
    if (!Number.isFinite(volume) || volume < MIN_VOLUME_MM3 || !isValidShape(oc, raw)) throw badBoundary();
    clock.lap('validity');
    if (await isCancelled()) {
      owner.release();
      return null;
    }
    const shape = signedVolume < 0 ? owner.keep(raw.Reversed()) : raw;
    const faceCount = boundary.faces.length;
    const nodes = boundary.faces.reduce((count, face) => count + face.length, 0);
    const maximumFaceNodes = boundary.faces.reduce((maximum, face) => Math.max(maximum, face.length), 0);
    const prepareSurface = prepareExpandedSurface(oc, { shape, faceCount, nodes, maximumFaceNodes },
      { boundary, createdFaces: nativeFaces, release: proofOwner.release,
        ...(shape === raw && faceProof !== undefined ? { faceProof } : {}) });
    clock.report({ faces: faceCount, edges: edges.size, vertices: vertices.size, linearPlanar: linearPlanarBoundary ? 1 : 0,
      searchedPlanes, provenFaces });
    return { shape, volume, delete: owner.release, prepareSurface,
      ...(linearPlanarBoundary ? { linearExpandedBoundary: true as const } : {}) };
  } catch (error) {
    owner.release();
    throw error;
  }
}

class UnprovenExpandedSurface extends Error {}

function surfaceError(): UnprovenExpandedSurface {
  return new UnprovenExpandedSurface('エキスパンドメタルの立体境界を構成できません。');
}

/** The native plane's origin and its normal turned outward by the face orientation. */
function faceOutwardPlane(oc: OpenCascadeInstance, face: TopoDS_Face, points: readonly Vec3Tuple[]): FacePlane {
  const owner = createAllocations();
  try {
    return readNativeFacePlane(oc, owner, face, points);
  } finally {
    owner.release();
  }
}

function readNativeFacePlane(oc: OpenCascadeInstance, { keep }: Allocations, face: TopoDS_Face,
  points: readonly Vec3Tuple[], surfaceProof?: BRepAdaptor_Surface): FacePlane {
  const location = keep(face.Location_1());
  const orientation = face.Orientation_1();
  const forward = orientation === oc.TopAbs_Orientation.TopAbs_FORWARD;
  if (!location.IsIdentity() || (!forward && orientation !== oc.TopAbs_Orientation.TopAbs_REVERSED)) throw surfaceError();
  // Only the plane itself is read, so skip the face's parameter bounds (same Plane()).
  const surface = surfaceProof ?? keep(new oc.BRepAdaptor_Surface_2(face, false));
  if (surface.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Plane) throw surfaceError();
  const plane = keep(surface.Plane());
  const origin = keep(plane.Location());
  const direction = keep(keep(plane.Axis()).Direction());
  const normal: Vec3Tuple = [direction.X(), direction.Y(), direction.Z()];
  const tolerance = oc.BRep_Tool.Tolerance_1(face);
  const [x, y, z] = [origin.X(), origin.Y(), origin.Z()];
  if (!Number.isFinite(tolerance) || tolerance <= 0 || !normal.every(Number.isFinite)
    || points.some(point => exceedsMagnitude((point[0] - x) * normal[0] + (point[1] - y) * normal[1]
      + (point[2] - z) * normal[2], tolerance))) throw surfaceError();
  return { origin: [x, y, z], normal: forward ? normal : [-normal[0], -normal[1], -normal[2]] };
}

function planeTurn(normal: Vec3Tuple) {
  return (first: Vec3Tuple, second: Vec3Tuple, third: Vec3Tuple): number => {
    const [x, y, z] = [second[0] - first[0], second[1] - first[1], second[2] - first[2]];
    const [u, v, w] = [third[0] - first[0], third[1] - first[1], third[2] - first[2]];
    return (y * w - z * v) * normal[0] + (z * u - x * w) * normal[1] + (x * v - y * u) * normal[2];
  };
}

/** Every edge must support the whole convex polygon in the same direction; 0 when it does not. */
function convexDirection(points: readonly Vec3Tuple[], turnAt: ReturnType<typeof planeTurn>): number {
  let direction = 0;
  for (let i = 0; i < points.length; i++) {
    const next = (i + 1) % points.length;
    for (let index = 0; index < points.length; index++) {
      if (index === i || index === next) continue;
      const turn = turnAt(points[i], points[next], points[index]);
      if (!Number.isFinite(turn)) return 0;
      const sign = Math.sign(turn);
      if (sign === 0) continue;
      if (direction !== 0 && direction !== sign) return 0;
      direction = sign;
    }
  }
  return direction;
}

function polygonDirection(points: readonly Vec3Tuple[], turnAt: ReturnType<typeof planeTurn>): number {
  const direction = convexDirection(points, turnAt);
  if (direction === 0) throw surfaceError();
  return direction;
}

/**
 * Write [area, x, y, z] of one convex face at 4 * face. The fan's turns about the unit
 * plane normal are twice the triangle areas projected on the native plane, so these are
 * the moments the native face integral takes over that projected polygon (rounding aside).
 */
function writePlanarMoments(moments: Float64Array, face: number, points: readonly Vec3Tuple[], plane: FacePlane): void {
  const { origin, normal } = plane;
  const turnAt = planeTurn(normal);
  const [first] = points;
  const sum: [number, number, number] = [0, 0, 0];
  let weight = 0;
  for (let i = 1; i + 1 < points.length; i++) {
    const turn = turnAt(first, points[i], points[i + 1]);
    weight += turn;
    for (let axis = 0; axis < 3; axis++) sum[axis] += turn * (points[i][axis] + points[i + 1][axis] - 2 * first[axis]);
  }
  const [x, y, z] = [first[0] + sum[0] / (3 * weight), first[1] + sum[1] / (3 * weight), first[2] + sum[2] / (3 * weight)];
  const height = (x - origin[0]) * normal[0] + (y - origin[1]) * normal[1] + (z - origin[2]) * normal[2];
  moments.set([Math.abs(weight) / 2, x - height * normal[0], y - height * normal[1], z - height * normal[2]], face * 4);
}

interface ExactSurfaceBuffers {
  readonly frame: MeshCoordinateFrame | undefined;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
  readonly moments: Float64Array | undefined;
  readonly ranges: FaceTriangleRange[];
  nodes: number;
  index: number;
}

function visitFan(
  points: readonly Vec3Tuple[], normal: Vec3Tuple, append?: (second: number, third: number) => void,
): number {
  const turnAt = planeTurn(normal);
  const direction = polygonDirection(points, turnAt);
  let triangles = 0;
  for (let i = 1; i + 1 < points.length; i++) {
    const turn = turnAt(points[0], points[i], points[i + 1]);
    if (turn === 0) continue;
    if (direction * turn <= 0) throw surfaceError();
    if (direction > 0) append?.(i, i + 1);
    else append?.(i + 1, i);
    triangles++;
  }
  if (triangles === 0) throw surfaceError();
  return triangles;
}

function appendPolygonVertices(buffers: Pick<ExactSurfaceBuffers, 'frame' | 'positions' | 'normals' | 'nodes'>,
  points: readonly Vec3Tuple[], normal: Vec3Tuple): void {
  if ((buffers.nodes + points.length) * 3 > buffers.positions.length) throw surfaceError();
  for (const point of points) {
    if (buffers.frame === undefined) buffers.positions.set(point, buffers.nodes * 3);
    else writeLocalFloat32(buffers.positions, buffers.nodes * 3, point, buffers.frame);
    buffers.normals.set(normal, buffers.nodes * 3);
    buffers.nodes++;
  }
}

function appendPolygon(buffers: ExactSurfaceBuffers, points: readonly Vec3Tuple[], plane: FacePlane): void {
  const offset = buffers.nodes;
  const start = buffers.index;
  appendPolygonVertices(buffers, points, plane.normal);
  const triangles = visitFan(points, plane.normal, (second, third) => {
    if (buffers.index + 3 > buffers.indices.length) throw surfaceError();
    buffers.indices[buffers.index++] = offset;
    buffers.indices[buffers.index++] = offset + second;
    buffers.indices[buffers.index++] = offset + third;
  });
  const { moments } = buffers;
  if (moments !== undefined) {
    if ((buffers.ranges.length + 1) * 4 > moments.length) throw surfaceError();
    writePlanarMoments(moments, buffers.ranges.length, points, plane);
  }
  buffers.ranges.push(exactRange(start / 3, triangles, moments));
}

/**
 * Only the world surface (no local frame) carries the shared moment table; its bytes are in the
 * world admission (recoverExactSurface) and the world peak (surfaceBackingBytes). A local-frame
 * rebuild keeps the face integral, so its reply reserves nothing for a table.
 */
function worldMomentTable(faceCount: number, frame: MeshCoordinateFrame | undefined): Float64Array | undefined {
  return frame === undefined ? new Float64Array(faceCount * 4) : undefined;
}

function exactRange(triangleOffset: number, triangleCount: number, planarMoments: Float64Array | undefined): FaceTriangleRange {
  return planarMoments === undefined ? { triangleOffset, triangleCount } : { triangleOffset, triangleCount, planarMoments };
}

interface ExpandedPlanarGeometry {
  readonly shape: TopoDS_Shape;
  readonly faceCount: number;
  readonly nodes: number;
  readonly maximumFaceNodes: number;
}

/** One ring code (0 = unproven) and six plane values (origin, outward normal) per constructed face. */
interface ExpandedFaceProof {
  readonly rings: Uint8Array;
  readonly planes: Float64Array;
}

interface ExpandedConstructionProof {
  readonly boundary: ExpandedIndexedBoundary;
  readonly createdFaces: TopTools_IndexedMapOfShape;
  readonly faceProof?: ExpandedFaceProof;
  readonly release: () => void;
}

function prepareExpandedSurface(oc: OpenCascadeInstance, geometry: ExpandedPlanarGeometry,
  construction: ExpandedConstructionProof | undefined): ExpandedBoundarySolid['prepareSurface'] {
  return (admission, frame, topology) => {
    const started = performance.now();
    try { return recoverExactSurface(oc, geometry, { admission, frame, construction, topology }); }
    catch (error) {
      // Only the first world build may select the unchanged native mesher. An exact
      // cached world surface must use the same proof for a later frame.
      if (construction !== undefined && error instanceof UnprovenExpandedSurface) return undefined;
      throw error;
    } finally {
      construction?.release();
      construction = undefined;
      console.debug('[pcad:expanded-metal-phase]', JSON.stringify({
        phase: 'surface', faces: geometry.faceCount, elapsedMs: Math.round((performance.now() - started) * 10) / 10,
      }));
    }
  };
}

function samePoint(left: Vec3Tuple, right: Vec3Tuple): boolean {
  return left[0] === right[0] && left[1] === right[1] && left[2] === right[2];
}

/** The native wire may choose a different starting vertex or traversal orientation. */
function verifyRing(points: readonly Vec3Tuple[], polygon: readonly number[], vertices: readonly Vec3Tuple[]): void {
  if (points.length !== polygon.length) throw surfaceError();
  const start = points.findIndex(point => samePoint(point, vertices[polygon[0]]));
  if (start < 0 || ![1, -1].some(direction => polygon.every((vertex, index) =>
    samePoint(points[(start + direction * index + points.length) % points.length], vertices[vertex])))) throw surfaceError();
}

interface ConstructedFaceEvidence {
  readonly face: TopoDS_Face;
  readonly polygon: readonly number[];
  readonly points: readonly Vec3Tuple[];
  readonly vertices: ReadonlyMap<number, TopoDS_Vertex>;
  readonly edges: ReadonlyMap<number, TopoDS_Edge>;
  readonly exactPoints: Uint8Array;
}

interface CertifiedFace {
  readonly code: number;
  readonly plane: FacePlane;
}

const REVERSE_RING_BIT = 16;

function ringVertex(polygon: readonly number[], start: number, direction: number, offset: number): number {
  return polygon[(start + direction * offset + polygon.length) % polygon.length];
}

/** The first native vertex and edge fix the ring's start and direction; 0 when they are not this polygon's. */
function ringStart({ polygon, vertices, edges }: ConstructedFaceEvidence, vertex: TopoDS_Vertex, edge: TopoDS_Edge): number {
  const start = polygon.findIndex(id => {
    const expected = vertices.get(id);
    return expected !== undefined && vertex.IsSame(expected);
  });
  if (start < 0) return 0;
  const direction = [1, -1].find(step => {
    const expected = edges.get(edgeKey(polygon[start], ringVertex(polygon, start, step, 1)));
    return expected !== undefined && edge.IsSame(expected);
  });
  return direction === undefined ? 0 : start + 1 + (direction < 0 ? REVERSE_RING_BIT : 0);
}

/**
 * One native walk certifies the ring (start, direction, complete edge consumption) and that
 * every pcurve is a line. Each step must be the polygon's own next native edge, whose limits
 * were certified when it was made; the polygon's vertices are distinct, so a walk of as many
 * steps as the wire has children visits every one of them exactly once.
 */
function readConstructedRing(oc: OpenCascadeInstance, owner: Allocations, evidence: ConstructedFaceEvidence,
  wire: TopoDS_Wire): number {
  const { face, polygon, edges } = evidence;
  const length = polygon.length;
  if (!wire.Closed_1() || wire.NbChildren() !== length) return 0;
  const walk = owner.keep(new oc.BRepTools_WireExplorer_3(wire, face));
  let code = 0, offset = 0;
  for (; walk.More(); walk.Next()) {
    if (offset >= length) return 0;
    const edge = owner.keep(walk.Current());
    if (offset === 0) {
      const vertex = owner.keep(walk.CurrentVertex());
      code = vertex.IsNull() ? 0 : ringStart(evidence, vertex, edge);
      if (code === 0) return 0;
    } else {
      const { start, direction } = ringPlacement(code);
      const expected = edges.get(edgeKey(ringVertex(polygon, start, direction, offset),
        ringVertex(polygon, start, direction, offset + 1)));
      if (expected === undefined || !edge.IsSame(expected)) return 0;
    }
    const curve = owner.keep(new oc.BRepAdaptor_Curve2d_2(edge, face));
    if (curve.GetType() !== oc.GeomAbs_CurveType.GeomAbs_Line) return 0;
    offset++;
  }
  return offset === length ? code : 0;
}

/**
 * The ring and the native plane of one finished forward face, or undefined when any part is not
 * shown; an uncertified face keeps the separate linear check and the native reads.
 */
function certifyConstructedFace(oc: OpenCascadeInstance, evidence: ConstructedFaceEvidence): CertifiedFace | undefined {
  const { face, polygon, points, exactPoints } = evidence;
  const owner = createAllocations();
  try {
    if (face.Orientation_1() !== oc.TopAbs_Orientation.TopAbs_FORWARD || face.NbChildren() !== 1
      || polygon.some(index => exactPoints[index] !== 1)) return undefined;
    const surface = owner.keep(new oc.BRepAdaptor_Surface_2(face, false));
    if (surface.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Plane) return undefined;
    const wire = owner.keep(oc.BRepTools.OuterWire(face));
    if (wire.IsNull()) return undefined;
    const code = readConstructedRing(oc, owner, evidence, wire);
    if (code === 0) return undefined;
    return { code, plane: readNativeFacePlane(oc, owner, face, decodedRing(points, polygon, code), surface) };
  } catch {
    return undefined;
  } finally {
    owner.release();
  }
}

function sameNativeVertexPoint(oc: OpenCascadeInstance, owner: Allocations, vertex: TopoDS_Vertex,
  expected: Vec3Tuple): boolean {
  try {
    const native = owner.keep(oc.BRep_Tool.Pnt(vertex));
    return Object.is(native.X(), expected[0]) && Object.is(native.Y(), expected[1]) && Object.is(native.Z(), expected[2]);
  } catch {
    return false;
  }
}

function ringPlacement(code: number): { readonly start: number; readonly direction: number } {
  return { start: (code & ~REVERSE_RING_BIT) - 1, direction: (code & REVERSE_RING_BIT) === 0 ? 1 : -1 };
}

function decodedRing(vertices: readonly Vec3Tuple[], polygon: readonly number[], code: number): readonly Vec3Tuple[] {
  const { start, direction } = ringPlacement(code);
  return polygon.map((_, offset) => vertices[ringVertex(polygon, start, direction, offset)]);
}

function provenPlane({ planes }: ExpandedFaceProof, faceIndex: number): FacePlane {
  const at = faceIndex * 6;
  return { origin: [planes[at], planes[at + 1], planes[at + 2]], normal: [planes[at + 3], planes[at + 4], planes[at + 5]] };
}

/**
 * The signed volume the native integral takes over certified faces: a third of each projected
 * polygon's area times its plane's signed distance from the origin. Undefined (the native
 * integral is used) unless every face is certified and its native ring turns about its normal.
 */
function provenSignedVolume({ vertices, faces }: ExpandedIndexedBoundary, proof: ExpandedFaceProof): number | undefined {
  let sixfold = 0;
  for (const [index, polygon] of faces.entries()) {
    const code = proof.rings[index];
    if (code === 0) return undefined;
    const points = decodedRing(vertices, polygon, code);
    const { origin, normal } = provenPlane(proof, index);
    const turnAt = planeTurn(normal);
    let turn = 0;
    for (let i = 1; i + 1 < points.length; i++) turn += turnAt(points[0], points[i], points[i + 1]);
    if (!(turn > 0)) return undefined;
    sixfold += turn * (origin[0] * normal[0] + origin[1] * normal[1] + origin[2] * normal[2]);
  }
  return sixfold / 6;
}

interface SurfaceFacePoints {
  readonly points: readonly Vec3Tuple[];
  readonly plane?: FacePlane;
}

function provenRing(owner: Allocations, construction: ExpandedConstructionProof,
  entry: TopoDS_Shape, nativeIndex: number, polygon: readonly number[]): SurfaceFacePoints | undefined {
  const proof = construction.faceProof;
  const code = proof?.rings[nativeIndex - 1] ?? 0;
  if (code === 0 || proof === undefined || !entry.IsEqual(owner.keep(construction.createdFaces.FindKey(nativeIndex)))) return undefined;
  // Only a forward occurrence can acquire a proof. IsEqual also matches that occurrence's orientation and location.
  return { points: decodedRing(construction.boundary.vertices, polygon, code), plane: provenPlane(proof, nativeIndex - 1) };
}

function faceVertices(oc: OpenCascadeInstance, face: TopoDS_Face, maximum: number,
  topology?: ExpandedNativeTopology): readonly Vec3Tuple[] {
  const { keep, release } = createAllocations();
  try {
    const orientation = face.Orientation_1();
    const reversed = orientation === oc.TopAbs_Orientation.TopAbs_REVERSED;
    if (!reversed && orientation !== oc.TopAbs_Orientation.TopAbs_FORWARD) throw surfaceError();
    const forward = reversed ? keep(oc.TopoDS.Face_1(keep(face.Reversed()))) : face;
    const wires = keep(new oc.TopoDS_Iterator_2(forward, true, true));
    if (!wires.More()) throw surfaceError();
    const value = keep(wires.Value());
    wires.Next();
    if (wires.More() || value.ShapeType() !== oc.TopAbs_ShapeEnum.TopAbs_WIRE) throw surfaceError();
    const wire = keep(oc.TopoDS.Wire_1(value));
    if (!wire.Closed_1()) throw surfaceError();
    const edges = keep(new oc.TopoDS_Iterator_2(wire, true, true));
    const occurrences: TopoDS_Shape[] = [];
    while (edges.More()) {
      const member = keep(edges.Value());
      if (occurrences.length >= maximum || member.ShapeType() !== oc.TopAbs_ShapeEnum.TopAbs_EDGE) throw surfaceError();
      // Both IsEqual and the shared shape map use TopoDS_Shape. The native occurrence is already checked as an edge.
      occurrences.push(member);
      edges.Next();
    }
    const walk = keep(new oc.BRepTools_WireExplorer_3(wire, forward));
    const points: Vec3Tuple[] = [], consumed = new Set<number>();
    while (walk.More()) {
      const step = createAllocations();
      try {
        const edge = step.keep(walk.Current());
        const index = occurrences.findIndex(candidate => candidate.IsEqual(edge));
        if (index < 0 || consumed.has(index)) throw surfaceError();
        consumed.add(index);
        const vertex = step.keep(walk.CurrentVertex());
        if (vertex.IsNull()) throw surfaceError();
        let coordinates = topology?.vertexPoint(vertex);
        if (coordinates === undefined) {
          const point = step.keep(oc.BRep_Tool.Pnt(vertex));
          coordinates = [point.X(), point.Y(), point.Z()];
        }
        if (!coordinates.every(Number.isFinite)) throw surfaceError();
        points.push(coordinates);
      } finally {
        step.release();
      }
      walk.Next();
    }
    if (points.length < 3 || points.length !== occurrences.length) throw surfaceError();
    topology?.observeFaceEdges(occurrences);
    return points;
  } finally {
    release();
  }
}

interface ExpandedPass {
  readonly ordered: TopTools_IndexedMapOfShape;
  readonly facePositions?: readonly number[] | undefined;
  readonly topology?: ExpandedNativeTopology | undefined;
  readonly deadline?: TessellationAdmission['checkDeadline'];
  readonly construction?: ExpandedConstructionProof;
  readonly visit: (points: readonly Vec3Tuple[], plane: FacePlane) => void;
}

interface SurfaceFaceRead {
  readonly entry: TopoDS_Shape;
  readonly face: TopoDS_Face;
  readonly construction: ExpandedConstructionProof | undefined;
  readonly topology: ExpandedNativeTopology | undefined;
  readonly consumed: Set<number>;
}

function surfaceFacePoints(oc: OpenCascadeInstance, owner: Allocations, geometry: ExpandedPlanarGeometry,
  { entry, face, construction, topology, consumed }: SurfaceFaceRead): SurfaceFacePoints {
  if (construction === undefined) return { points: faceVertices(oc, face, geometry.maximumFaceNodes, topology) };
  const nativeIndex = construction.createdFaces.FindIndex(entry);
  const polygon = construction.boundary.faces[nativeIndex - 1];
  if (polygon === undefined || consumed.has(nativeIndex)) throw surfaceError();
  consumed.add(nativeIndex);
  const cached = provenRing(owner, construction, entry, nativeIndex, polygon);
  if (cached !== undefined) {
    // Distinct verified edges of this same final face all belong to its final shape index.
    topology?.observeCertifiedFaceEdgeCount(cached.points.length);
    return cached;
  }
  const points = faceVertices(oc, face, geometry.maximumFaceNodes, topology);
  verifyRing(points, polygon, construction.boundary.vertices);
  return { points };
}

/** Read native double vertices in one face order shared by world and every cached frame. */
function visitOrderedFaces(
  oc: OpenCascadeInstance, geometry: ExpandedPlanarGeometry, pass: ExpandedPass,
): void {
  const { construction, deadline, ordered, facePositions, topology, visit } = pass;
  const consumed = new Set<number>();
  let faces = 0, nodes = 0;
  const count = facePositions?.length ?? ordered.Size();
  for (let offset = 0; offset < count; offset++) {
    deadline?.();
    const local = createAllocations();
    try {
      const entry = local.keep(ordered.FindKey(facePositions?.[offset] ?? offset + 1));
      if (facePositions === undefined && entry.ShapeType() !== oc.TopAbs_ShapeEnum.TopAbs_FACE) continue;
      const face = local.keep(oc.TopoDS.Face_1(entry));
      const { points, plane } = surfaceFacePoints(oc, local, geometry, { entry, face, construction, topology, consumed });
      nodes += points.length;
      faces++;
      visit(points, plane ?? faceOutwardPlane(oc, face, points));
    } finally {
      local.release();
    }
  }
  if (faces !== geometry.faceCount || nodes !== geometry.nodes) throw surfaceError();
}

interface ExpandedSurfaceOptions {
  readonly admission?: TessellationAdmission;
  readonly frame?: MeshCoordinateFrame;
  readonly construction?: ExpandedConstructionProof;
  readonly topology?: ExpandedNativeTopology | undefined;
}

interface ExpandedFanWrite {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly commands: Uint16Array;
  readonly moments: Float64Array | undefined;
  readonly triangles: number;
}

function prepareFanWrite(oc: OpenCascadeInstance, geometry: ExpandedPlanarGeometry,
  pass: Omit<ExpandedPass, 'visit'> & { readonly frame?: MeshCoordinateFrame }): ExpandedFanWrite {
  const { nodes, faceCount } = geometry;
  const { frame, ...nativePass } = pass;
  const buffers = { frame, positions: new Float32Array(nodes * 3), normals: new Float32Array(nodes * 3), nodes: 0 };
  const commands = new Uint16Array(faceCount);
  const moments = worldMomentTable(faceCount, frame);
  let faceIndex = 0;
  let triangles = 0;
  visitOrderedFaces(oc, geometry, { ...nativePass, visit: (points, plane) => {
    if (faceIndex >= commands.length) throw surfaceError();
    appendPolygonVertices(buffers, points, plane.normal);
    let command = points.length * FAN_VERTEX_COUNT_UNIT;
    triangles += visitFan(points, plane.normal, (second, third) => {
      command |= 1 << (Math.min(second, third) - 1);
      if (second > third) command |= REVERSED_FAN_BIT;
    });
    if (moments !== undefined) writePlanarMoments(moments, faceIndex, points, plane);
    commands[faceIndex++] = command;
  } });
  if (faceIndex !== faceCount || buffers.nodes !== nodes) throw surfaceError();
  return { positions: buffers.positions, normals: buffers.normals, commands, moments, triangles };
}

function writeFanIndices(fan: ExpandedFanWrite, nodes: number, deadline?: TessellationAdmission['checkDeadline']) {
  const indices = new Uint32Array(fan.triangles * 3);
  const faceRanges: FaceTriangleRange[] = [];
  let vertexOffset = 0;
  let index = 0;
  for (const command of fan.commands) {
    deadline?.();
    const start = index;
    const reversed = (command & REVERSED_FAN_BIT) !== 0;
    const triangleMask = command & FAN_TRIANGLE_MASK;
    for (let triangle = 0; triangle < 6; triangle++) {
      if ((triangleMask & (1 << triangle)) === 0) continue;
      const second = vertexOffset + triangle + 1;
      if (index + 3 > indices.length) throw surfaceError();
      indices[index++] = vertexOffset;
      indices[index++] = reversed ? second + 1 : second;
      indices[index++] = reversed ? second : second + 1;
    }
    faceRanges.push(exactRange(start / 3, (index - start) / 3, fan.moments));
    vertexOffset += Math.floor(command / FAN_VERTEX_COUNT_UNIT);
  }
  if (index !== indices.length || vertexOffset !== nodes) throw surfaceError();
  return { indices, faceRanges };
}

function recoverExactSurface(oc: OpenCascadeInstance, geometry: ExpandedPlanarGeometry,
  { admission, frame, construction, topology }: ExpandedSurfaceOptions): SurfaceMesh {
  const { shape, faceCount, nodes } = geometry;
  const fixedBytes = nodes * 24 + faceCount * (64 + (frame === undefined ? PLANAR_MOMENT_BYTES : 0));
  admission?.checkDeadline();
  if (admission !== undefined) checkTessellationCapacity(admission, 0, fixedBytes);
  const { keep, release } = createAllocations();
  try {
    const sameShape = topology?.shape === shape ? topology : undefined;
    const ordered = sameShape?.index ?? keep(new oc.TopTools_IndexedMapOfShape_1());
    if (sameShape === undefined) oc.TopExp.MapShapes_2(shape, ordered, true, true);
    const facePositions = sameShape?.faces;
    const deadline = admission === undefined ? undefined : () => admission.checkDeadline();
    const commandBytes = faceCount * Uint16Array.BYTES_PER_ELEMENT;
    const maximumTriangles = nodes - 2 * faceCount;
    // Use the existing count-first path when admitting temporary fan commands
    // could consume memory needed by the exact mesh itself.
    if (admission === undefined || fixedBytes + commandBytes + maximumTriangles * 12 <= admission.remainingJsBytes) {
      const fan = prepareFanWrite(oc, geometry, { ordered, deadline, frame, construction, facePositions, topology: sameShape });
      deadline?.();
      if (admission !== undefined) checkTessellationCapacity(admission, fan.triangles, fixedBytes + commandBytes + fan.triangles * 12);
      const { indices, faceRanges } = writeFanIndices(fan, nodes, deadline);
      deadline?.();
      return { positions: fan.positions, normals: fan.normals, indices, triangleCount: fan.triangles, faceCount,
        missingTriangulationFaces: 0, mesherDone: false, mesherStatus: 0, faceRanges };
    }
    let triangles = 0;
    // Count only the nondegenerate fan triangles before allocating any backing buffers.
    visitOrderedFaces(oc, geometry, { ordered, deadline, construction, facePositions, visit: (points, plane) => {
      triangles += visitFan(points, plane.normal);
    } });
    deadline?.();
    if (admission !== undefined) checkTessellationCapacity(admission, triangles, fixedBytes + triangles * 12);
    const buffers: ExactSurfaceBuffers = { frame, positions: new Float32Array(nodes * 3), normals: new Float32Array(nodes * 3),
      indices: new Uint32Array(triangles * 3), moments: worldMomentTable(faceCount, frame), ranges: [], nodes: 0, index: 0 };
    visitOrderedFaces(oc, geometry, { ordered, deadline, facePositions,
      visit: (points, plane) => appendPolygon(buffers, points, plane) });
    deadline?.();
    if (buffers.nodes !== nodes || buffers.index !== buffers.indices.length || buffers.ranges.length !== faceCount) {
      throw surfaceError();
    }
    return { positions: buffers.positions, normals: buffers.normals, indices: buffers.indices,
      triangleCount: triangles, faceCount, missingTriangulationFaces: 0, mesherDone: false, mesherStatus: 0,
      faceRanges: buffers.ranges };
  } finally {
    release();
  }
}
