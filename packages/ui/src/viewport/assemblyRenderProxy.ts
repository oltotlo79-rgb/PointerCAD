import { BoxGeometry, CylinderGeometry } from 'three';
import type { BufferGeometry } from 'three';
import type { SolidBody, Vec3 } from '@pointercad/model';

export type AssemblyRenderPrimitive = 'box' | 'cylinder';

interface Bounds {
  readonly center: Vec3;
  readonly size: Vec3;
  readonly radialExtent: number;
}

const boundsByBody = new WeakMap<SolidBody, Bounds | null>();

function calculateBounds(body: SolidBody): Bounds | null {
  if (!body.isValid || body.mesh.positions.length < 9 || body.mesh.positions.length % 3 !== 0) return null;
  const source = body.mesh.positions;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index < source.length; index += 1) {
    const axis = index % 3;
    const number = source[index];
    if (!Number.isFinite(number)) return null;
    min[axis] = Math.min(min[axis], number);
    max[axis] = Math.max(max[axis], number);
  }
  const center: Vec3 = [min[0] / 2 + max[0] / 2, min[1] / 2 + max[1] / 2, min[2] / 2 + max[2] / 2];
  const size: Vec3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  if (!size.every(number => Number.isFinite(number) && number > 0)) return null;
  let radialExtent = 0;
  for (let index = 0; index < source.length; index += 3) {
    radialExtent = Math.max(radialExtent, Math.hypot(source[index] - center[0], source[index + 1] - center[1]));
  }
  return Number.isFinite(radialExtent) ? { center, size, radialExtent } : null;
}

/** Draw-only envelope in the real body's existing local coordinate frame. */
export function assemblyProxyGeometry(body: SolidBody, kind: AssemblyRenderPrimitive): BufferGeometry | null {
  let bounds = boundsByBody.get(body);
  if (bounds === undefined) {
    bounds = calculateBounds(body);
    boundsByBody.set(body, bounds);
  }
  if (bounds === null) return null;
  const [x, y, z] = bounds.size;
  const segments = 12;
  const triangles = kind === 'cylinder' ? segments * 4 : 12;
  if (body.mesh.triangleCount <= triangles) return null;
  const circumradius = bounds.radialExtent / Math.cos(Math.PI / segments);
  const geometry = kind === 'cylinder'
    ? new CylinderGeometry(circumradius, circumradius, z, segments).rotateX(Math.PI / 2)
    : new BoxGeometry(x, y, z);
  geometry.translate(...bounds.center);
  geometry.clearGroups();
  return geometry;
}
