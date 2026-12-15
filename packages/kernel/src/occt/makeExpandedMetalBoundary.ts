import type { OpenCascadeInstance, TopoDS_Edge, TopoDS_Vertex } from 'opencascade.js/dist/opencascade.full.js';

import type { Vec3Tuple } from '../types.js';
import { createAllocations } from './allocations.js';
import { EXPANDED_METAL_MAX_FACES } from './expandedMetalBoundary.js';
import type { OcctShapeHandle } from './makeBox.js';
import { isValidShape, measureVolume } from './solidMesh.js';

export interface ExpandedIndexedBoundary {
  readonly vertices: readonly Vec3Tuple[];
  readonly faces: readonly (readonly number[])[];
}

const MIN_VOLUME_MM3 = 1e-9;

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

/** Build shared CAD topology directly, without thousands of fuses or a separate STL attachment. */
export async function makeExpandedMetalBoundary(oc: OpenCascadeInstance, boundary: ExpandedIndexedBoundary,
  isCancelled: () => boolean | Promise<boolean>): Promise<(OcctShapeHandle & { readonly volume: number }) | null> {
  if (!(await verifyBoundary(boundary, isCancelled))) return null;
  const owner = createAllocations();
  const topology = createAllocations();
  owner.keep({ delete: topology.release });
  try {
    const builder = topology.keep(new oc.BRep_Builder());
    const shell = topology.keep(new oc.TopoDS_Shell());
    builder.MakeShell(shell);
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
        const maker = local.keep(new oc.BRepBuilderAPI_MakeEdge_2(vertex(Math.min(from, to)), vertex(Math.max(from, to))));
        if (!maker.IsDone()) throw badBoundary();
        const created = topology.keep(maker.Edge());
        edges.set(key, created);
        return created;
      } finally {
        local.release();
      }
    }

    for (const [index, polygon] of boundary.faces.entries()) {
      if (index % 128 === 0 && await isCancelled()) {
        owner.release();
        return null;
      }
      const local = createAllocations();
      try {
        const wireMaker = local.keep(new oc.BRepBuilderAPI_MakeWire_1());
        polygon.forEach((from, position) => {
          const to = polygon[(position + 1) % polygon.length], forward = edge(from, to);
          wireMaker.Add_1(from < to ? forward : local.keep(oc.TopoDS.Edge_1(local.keep(forward.Reversed()))));
        });
        if (!wireMaker.IsDone()) throw badBoundary();
        const wire = local.keep(wireMaker.Wire());
        if (!wire.Closed_1()) throw badBoundary();
        const face = local.keep(new oc.BRepBuilderAPI_MakeFace_15(wire, true));
        if (!face.IsDone()) throw badBoundary();
        builder.Add(shell, local.keep(face.Face()));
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
    const signedVolume = measureVolume(oc, raw), volume = Math.abs(signedVolume);
    if (!Number.isFinite(volume) || volume < MIN_VOLUME_MM3 || !isValidShape(oc, raw)) throw badBoundary();
    if (await isCancelled()) {
      owner.release();
      return null;
    }
    return { shape: signedVolume < 0 ? owner.keep(raw.Reversed()) : raw, volume, delete: owner.release };
  } catch (error) {
    owner.release();
    throw error;
  }
}
