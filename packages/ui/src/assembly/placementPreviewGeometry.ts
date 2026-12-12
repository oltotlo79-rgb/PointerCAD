import type { SolidBody, Vec3 } from '@pointercad/model';

export interface PlacementPreviewMesh {
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
  readonly origin: Vec3;
}

export type PlacementPreviewGeometry =
  | { readonly phase: 'loading' }
  | { readonly phase: 'ready'; readonly bodies: readonly SolidBody[] }
  | { readonly phase: 'unavailable' };

const readyMeshes = new WeakMap<readonly SolidBody[], readonly PlacementPreviewMesh[]>();
const ORIGIN: Vec3 = [0, 0, 0];

/** Use existing display arrays and each mesh's local origin without duplicating the vertex buffers. */
export function placementPreviewMeshes(bodies: readonly SolidBody[] | undefined): readonly PlacementPreviewMesh[] | undefined {
  if (bodies === undefined) return undefined;
  let result = readyMeshes.get(bodies);
  if (result === undefined) {
    result = bodies.filter((body) => body.isValid && body.mesh.indices.length > 0).map((body) => ({
      positions: body.mesh.positions, indices: body.mesh.indices, origin: body.coordinateFrame?.origin ?? ORIGIN,
    }));
    readyMeshes.set(bodies, result);
  }
  return result.length === 0 ? undefined : result;
}
