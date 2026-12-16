import type {
  BRep_Builder, OpenCascadeInstance, TopoDS_Edge, TopoDS_Face, TopoDS_Shape, TopoDS_Vertex, TopTools_IndexedMapOfShape,
} from 'opencascade.js/dist/opencascade.full.js';

import type { Vec3Tuple } from '../types.js';
import { createAllocations, type Allocations } from './allocations.js';
import { EXPANDED_METAL_MAX_FACES } from './expandedMetalBoundary.js';
import { exceedsMagnitude } from './tolerances.js';
import type { OcctShapeHandle } from './makeBox.js';
import { writeLocalFloat32, type MeshCoordinateFrame } from './meshCoordinateFrame.js';
import { isValidShape, measureVolume } from './solidMesh.js';
import { checkTessellationCapacity, type FaceTriangleRange, type SurfaceMesh, type TessellationAdmission } from './tessellate.js';

export interface ExpandedIndexedBoundary {
  readonly vertices: readonly Vec3Tuple[];
  readonly faces: readonly (readonly number[])[];
}

interface ExpandedBoundarySolid extends OcctShapeHandle {
  readonly volume: number;
  readonly prepareSurface: (admission?: TessellationAdmission, frame?: MeshCoordinateFrame) => SurfaceMesh | undefined;
}

const MIN_VOLUME_MM3 = 1e-9;
// A boundary polygon has 3 to 8 vertices, hence at most six fan triangles.
const FAN_TRIANGLE_MASK = 0b111111;
const REVERSED_FAN_BIT = 1 << 6;
const FAN_VERTEX_COUNT_UNIT = 1 << 7;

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
    // A face that cannot be certified here still uses the original solid integral.
    return false;
  } finally {
    release();
  }
}

interface IndexedFaceConstruction {
  readonly builder: BRep_Builder;
  readonly polygon: readonly number[];
  readonly edge: (from: number, to: number) => TopoDS_Edge;
}

function buildIndexedExpandedFace(oc: OpenCascadeInstance, local: Allocations,
  { builder, polygon, edge }: IndexedFaceConstruction): TopoDS_Face {
  const wire = local.keep(new oc.TopoDS_Wire());
  builder.MakeWire(wire);
  // The verified cycle reuses the same native vertex at each join. Keep the
  // order and the explicit edge orientation instead of searching for joins.
  for (const [index, from] of polygon.entries()) {
    const to = polygon[(index + 1) % polygon.length];
    const forward = edge(from, to);
    const directed = from < to ? forward : local.keep(oc.TopoDS.Edge_1(local.keep(forward.Reversed())));
    builder.Add(wire, directed);
  }
  wire.Closed_2(true);
  const face = local.keep(new oc.BRepBuilderAPI_MakeFace_15(wire, true));
  if (!face.IsDone()) throw badBoundary();
  return local.keep(face.Face());
}

/** Build shared CAD topology directly, without thousands of fuses or a separate STL attachment. */
export async function makeExpandedMetalBoundary(oc: OpenCascadeInstance, boundary: ExpandedIndexedBoundary,
  isCancelled: () => boolean | Promise<boolean>): Promise<ExpandedBoundarySolid | null> {
  if (!(await verifyBoundary(boundary, isCancelled))) return null;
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
    function vertex(index: number): TopoDS_Vertex {
      const known = vertices.get(index);
      if (known !== undefined) return known;
      const local = createAllocations();
      try {
        const point = local.keep(new oc.gp_Pnt_3(...boundary.vertices[index]));
        const maker = local.keep(new oc.BRepBuilderAPI_MakeVertex(point));
        const created = topology.keep(maker.Vertex());
        vertices.set(index, created);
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
    for (const [index, polygon] of boundary.faces.entries()) {
      if (index % 128 === 0 && await isCancelled()) {
        owner.release();
        return null;
      }
      const local = createAllocations();
      try {
        const nativeFace = buildIndexedExpandedFace(oc, local, { builder, polygon, edge });
        if (nativeFaces.Add(nativeFace) !== index + 1) throw badBoundary();
        linearPlanarBoundary = linearPlanarBoundary && hasLinearPlanarBoundary(oc, nativeFace);
        builder.Add(shell, nativeFace);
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
    const signedVolume = measureVolume(oc, raw, linearPlanarBoundary), volume = Math.abs(signedVolume);
    if (!Number.isFinite(volume) || volume < MIN_VOLUME_MM3 || !isValidShape(oc, raw)) throw badBoundary();
    if (await isCancelled()) {
      owner.release();
      return null;
    }
    const shape = signedVolume < 0 ? owner.keep(raw.Reversed()) : raw;
    const faceCount = boundary.faces.length;
    const nodes = boundary.faces.reduce((count, face) => count + face.length, 0);
    const maximumFaceNodes = boundary.faces.reduce((maximum, face) => Math.max(maximum, face.length), 0);
    const prepareSurface = prepareExpandedSurface(oc, { shape, faceCount, nodes, maximumFaceNodes },
      { boundary, createdFaces: nativeFaces, release: proofOwner.release });
    return { shape, volume, delete: owner.release, prepareSurface };
  } catch (error) {
    owner.release();
    throw error;
  }
}

class UnprovenExpandedSurface extends Error {}

function surfaceError(): UnprovenExpandedSurface {
  return new UnprovenExpandedSurface('エキスパンドメタルの立体境界を構成できません。');
}

function faceOutwardNormal(oc: OpenCascadeInstance, face: TopoDS_Face, points: readonly Vec3Tuple[]): Vec3Tuple {
  const { keep, release } = createAllocations();
  try {
    const location = keep(face.Location_1());
    const orientation = face.Orientation_1();
    const forward = orientation === oc.TopAbs_Orientation.TopAbs_FORWARD;
    if (!location.IsIdentity() || (!forward && orientation !== oc.TopAbs_Orientation.TopAbs_REVERSED)) throw surfaceError();
    const surface = keep(new oc.BRepAdaptor_Surface_2(face, true));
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
    return forward ? normal : [-normal[0], -normal[1], -normal[2]];
  } finally {
    release();
  }
}

function planeTurn(normal: Vec3Tuple) {
  return (first: Vec3Tuple, second: Vec3Tuple, third: Vec3Tuple): number => {
    const [x, y, z] = [second[0] - first[0], second[1] - first[1], second[2] - first[2]];
    const [u, v, w] = [third[0] - first[0], third[1] - first[1], third[2] - first[2]];
    return (y * w - z * v) * normal[0] + (z * u - x * w) * normal[1] + (x * v - y * u) * normal[2];
  };
}

/** Every edge must support the whole convex polygon in the same direction. */
function polygonDirection(points: readonly Vec3Tuple[], turnAt: ReturnType<typeof planeTurn>): number {
  let direction = 0;
  for (let i = 0; i < points.length; i++) {
    const next = (i + 1) % points.length;
    for (let index = 0; index < points.length; index++) {
      if (index === i || index === next) continue;
      const turn = turnAt(points[i], points[next], points[index]);
      if (!Number.isFinite(turn)) throw surfaceError();
      const sign = Math.sign(turn);
      if (sign === 0) continue;
      if (direction !== 0 && direction !== sign) throw surfaceError();
      direction = sign;
    }
  }
  if (direction === 0) throw surfaceError();
  return direction;
}

interface ExactSurfaceBuffers {
  readonly frame: MeshCoordinateFrame | undefined;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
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

function appendPolygon(buffers: ExactSurfaceBuffers, points: readonly Vec3Tuple[], normal: Vec3Tuple): void {
  const offset = buffers.nodes;
  const start = buffers.index;
  appendPolygonVertices(buffers, points, normal);
  const triangles = visitFan(points, normal, (second, third) => {
    if (buffers.index + 3 > buffers.indices.length) throw surfaceError();
    buffers.indices[buffers.index++] = offset;
    buffers.indices[buffers.index++] = offset + second;
    buffers.indices[buffers.index++] = offset + third;
  });
  buffers.ranges.push({ triangleOffset: start / 3, triangleCount: triangles });
}

interface ExpandedPlanarGeometry {
  readonly shape: TopoDS_Shape;
  readonly faceCount: number;
  readonly nodes: number;
  readonly maximumFaceNodes: number;
}

interface ExpandedConstructionProof {
  readonly boundary: ExpandedIndexedBoundary;
  readonly createdFaces: TopTools_IndexedMapOfShape;
  readonly release: () => void;
}

function prepareExpandedSurface(oc: OpenCascadeInstance, geometry: ExpandedPlanarGeometry,
  construction: ExpandedConstructionProof | undefined): ExpandedBoundarySolid['prepareSurface'] {
  return (admission, frame) => {
    try { return recoverExactSurface(oc, geometry, { admission, frame, construction }); }
    catch (error) {
      // Only the first world build may select the unchanged native mesher. An exact
      // cached world surface must use the same proof for a later frame.
      if (construction !== undefined && error instanceof UnprovenExpandedSurface) return undefined;
      throw error;
    } finally {
      construction?.release();
      construction = undefined;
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

function faceVertices(oc: OpenCascadeInstance, face: TopoDS_Face, maximum: number): readonly Vec3Tuple[] {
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
    const occurrences: TopoDS_Edge[] = [];
    while (edges.More()) {
      const member = keep(edges.Value());
      if (occurrences.length >= maximum || member.ShapeType() !== oc.TopAbs_ShapeEnum.TopAbs_EDGE) throw surfaceError();
      occurrences.push(keep(oc.TopoDS.Edge_1(member)));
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
        const point = step.keep(oc.BRep_Tool.Pnt(vertex));
        const coordinates: Vec3Tuple = [point.X(), point.Y(), point.Z()];
        if (!coordinates.every(Number.isFinite)) throw surfaceError();
        points.push(coordinates);
      } finally {
        step.release();
      }
      walk.Next();
    }
    if (points.length < 3 || points.length !== occurrences.length) throw surfaceError();
    return points;
  } finally {
    release();
  }
}

interface ExpandedPass {
  readonly ordered: TopTools_IndexedMapOfShape;
  readonly deadline?: TessellationAdmission['checkDeadline'];
  readonly construction?: ExpandedConstructionProof;
  readonly visit: (points: readonly Vec3Tuple[], normal: Vec3Tuple) => void;
}

/** Read native double vertices in one face order shared by world and every cached frame. */
function visitOrderedFaces(
  oc: OpenCascadeInstance, geometry: ExpandedPlanarGeometry, pass: ExpandedPass,
): void {
  const { construction, deadline, ordered, visit } = pass;
  const consumed = new Set<number>();
  let faces = 0, nodes = 0;
  for (let index = 1; index <= ordered.Size(); index++) {
    deadline?.();
    const local = createAllocations();
    try {
      const entry = local.keep(ordered.FindKey(index));
      if (entry.ShapeType() !== oc.TopAbs_ShapeEnum.TopAbs_FACE) continue;
      const face = local.keep(oc.TopoDS.Face_1(entry));
      const points = faceVertices(oc, face, geometry.maximumFaceNodes);
      if (construction !== undefined) {
        const nativeIndex = construction.createdFaces.FindIndex(entry);
        const polygon = construction.boundary.faces[nativeIndex - 1];
        if (polygon === undefined || consumed.has(nativeIndex)) throw surfaceError();
        consumed.add(nativeIndex);
        verifyRing(points, polygon, construction.boundary.vertices);
      }
      nodes += points.length;
      faces++;
      visit(points, faceOutwardNormal(oc, face, points));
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
}

interface ExpandedFanWrite {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly commands: Uint16Array;
  readonly triangles: number;
}

function prepareFanWrite(oc: OpenCascadeInstance, geometry: ExpandedPlanarGeometry,
  pass: Omit<ExpandedPass, 'visit'> & { readonly frame?: MeshCoordinateFrame }): ExpandedFanWrite {
  const { nodes, faceCount } = geometry;
  const { frame, ...nativePass } = pass;
  const buffers = { frame, positions: new Float32Array(nodes * 3), normals: new Float32Array(nodes * 3), nodes: 0 };
  const commands = new Uint16Array(faceCount);
  let faceIndex = 0;
  let triangles = 0;
  visitOrderedFaces(oc, geometry, { ...nativePass, visit: (points, normal) => {
    if (faceIndex >= commands.length) throw surfaceError();
    appendPolygonVertices(buffers, points, normal);
    let command = points.length * FAN_VERTEX_COUNT_UNIT;
    triangles += visitFan(points, normal, (second, third) => {
      command |= 1 << (Math.min(second, third) - 1);
      if (second > third) command |= REVERSED_FAN_BIT;
    });
    commands[faceIndex++] = command;
  } });
  if (faceIndex !== faceCount || buffers.nodes !== nodes) throw surfaceError();
  return { positions: buffers.positions, normals: buffers.normals, commands, triangles };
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
    faceRanges.push({ triangleOffset: start / 3, triangleCount: (index - start) / 3 });
    vertexOffset += Math.floor(command / FAN_VERTEX_COUNT_UNIT);
  }
  if (index !== indices.length || vertexOffset !== nodes) throw surfaceError();
  return { indices, faceRanges };
}

function recoverExactSurface(oc: OpenCascadeInstance, geometry: ExpandedPlanarGeometry,
  { admission, frame, construction }: ExpandedSurfaceOptions): SurfaceMesh {
  const { shape, faceCount, nodes } = geometry;
  const fixedBytes = nodes * 24 + faceCount * 64;
  admission?.checkDeadline();
  if (admission !== undefined) checkTessellationCapacity(admission, 0, fixedBytes);
  const { keep, release } = createAllocations();
  try {
    const ordered = keep(new oc.TopTools_IndexedMapOfShape_1());
    oc.TopExp.MapShapes_2(shape, ordered, true, true);
    const deadline = admission === undefined ? undefined : () => admission.checkDeadline();
    const commandBytes = faceCount * Uint16Array.BYTES_PER_ELEMENT;
    const maximumTriangles = nodes - 2 * faceCount;
    // Use the existing count-first path when admitting temporary fan commands
    // could consume memory needed by the exact mesh itself.
    if (admission === undefined || fixedBytes + commandBytes + maximumTriangles * 12 <= admission.remainingJsBytes) {
      const fan = prepareFanWrite(oc, geometry, { ordered, deadline, frame, construction });
      deadline?.();
      if (admission !== undefined) checkTessellationCapacity(admission, fan.triangles, fixedBytes + commandBytes + fan.triangles * 12);
      const { indices, faceRanges } = writeFanIndices(fan, nodes, deadline);
      deadline?.();
      return { positions: fan.positions, normals: fan.normals, indices, triangleCount: fan.triangles, faceCount,
        missingTriangulationFaces: 0, mesherDone: false, mesherStatus: 0, faceRanges };
    }
    let triangles = 0;
    // Count only the nondegenerate fan triangles before allocating any backing buffers.
    visitOrderedFaces(oc, geometry, { ordered, deadline, construction, visit: (points, normal) => {
      triangles += visitFan(points, normal);
    } });
    deadline?.();
    if (admission !== undefined) checkTessellationCapacity(admission, triangles, fixedBytes + triangles * 12);
    const buffers: ExactSurfaceBuffers = { frame, positions: new Float32Array(nodes * 3), normals: new Float32Array(nodes * 3),
      indices: new Uint32Array(triangles * 3), ranges: [], nodes: 0, index: 0 };
    visitOrderedFaces(oc, geometry, { ordered, deadline, visit: (points, normal) => appendPolygon(buffers, points, normal) });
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
