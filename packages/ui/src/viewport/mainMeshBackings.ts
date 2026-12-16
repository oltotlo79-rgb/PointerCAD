import type { PartRecomputeResult, SolidBody } from '@pointercad/model';

const EMPTY_BACKINGS: ReadonlySet<ArrayBuffer> = new Set<ArrayBuffer>();

/** Main-thread attachment and display copies, verified against the worker's separately issued limit. */
export function mainDisplayMeshBackings(bodies: readonly SolidBody[], main: PartRecomputeResult['mainMeshBacking']): ReadonlySet<ArrayBuffer> | null {
  if (main === undefined) return bodies.some(body => body.bodyKind === 'mesh') ? null : EMPTY_BACKINGS;
  const buffers = new Set<ArrayBuffer>();
  let bytes = 0;
  for (const buffer of main.buffers) {
    if (!(buffer instanceof ArrayBuffer) || buffers.has(buffer)
      || ('resizable' in buffer && buffer.resizable === true)) return null;
    buffers.add(buffer);
    bytes += buffer.byteLength;
  }
  if (!Number.isSafeInteger(bytes) || bytes !== main.retainedBackingBytes
    || !Number.isSafeInteger(main.limitBytes) || main.limitBytes > 512 * 1024 * 1024 || bytes >= main.limitBytes) return null;
  for (const { bodyKind, mesh } of bodies) {
    if (bodyKind !== 'mesh') continue;
    for (const array of [mesh.positions, mesh.normals, mesh.indices, mesh.edgePositions]) {
      if (array.byteLength !== 0 && (!(array.buffer instanceof ArrayBuffer) || !buffers.has(array.buffer))) return null;
    }
  }
  return buffers;
}
