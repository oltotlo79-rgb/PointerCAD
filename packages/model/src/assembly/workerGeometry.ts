import type { EmbeddedPartMesh } from './partLibrary.js';
import { WORKER_HEIGHTS_MM, type WorkerSegment } from './workerPose.js';

export const WORKER_COLORS = {
  jacket: '#2463a3', jacketTrim: '#163c68', zipper: '#a7b8c6', trousers: '#343d4c',
  boots: '#252a30', sole: '#171b20', skin: '#c8926c', helmet: '#efba37', helmetBand: '#d3971b',
} as const;

export type WorkerSurface = keyof typeof WORKER_COLORS;

interface Ring {
  readonly z: number;
  readonly x: number;
  readonly y: number;
  readonly radiusX: number;
  readonly radiusY: number;
}

const ring = (z: number, radiusX: number, radiusY: number, x = 0, y = 0): Ring => ({ z, x, y, radiusX, radiusY });
const SIDES = 24;

function connectRings(rings: readonly Ring[]): Uint32Array {
  const indices: number[] = [];
  for (let row = 0; row < rings.length - 1; row++) {
    for (let side = 0; side < SIDES; side++) {
      const a = row * SIDES + side;
      const b = row * SIDES + ((side + 1) % SIDES);
      indices.push(a, b, b + SIDES, a, b + SIDES, a + SIDES);
    }
  }
  for (let side = 0; side < SIDES; side++) {
    const next = (side + 1) % SIDES;
    const top = (rings.length - 1) * SIDES;
    indices.push(rings.length * SIDES, next, side, rings.length * SIDES + 1, top + side, top + next);
  }
  return Uint32Array.from(indices);
}

function meshNormals(vertices: Float32Array, indices: Uint32Array): Float32Array {
  const normals = new Float32Array(vertices.length);
  for (let face = 0; face < indices.length; face += 3) {
    const a = indices[face] * 3;
    const b = indices[face + 1] * 3;
    const c = indices[face + 2] * 3;
    const ux = vertices[b] - vertices[a], uy = vertices[b + 1] - vertices[a + 1], uz = vertices[b + 2] - vertices[a + 2];
    const vx = vertices[c] - vertices[a], vy = vertices[c + 1] - vertices[a + 1], vz = vertices[c + 2] - vertices[a + 2];
    for (const corner of [a, b, c]) {
      normals[corner] = normals[corner] + uy * vz - uz * vy;
      normals[corner + 1] = normals[corner + 1] + uz * vx - ux * vz;
      normals[corner + 2] = normals[corner + 2] + ux * vy - uy * vx;
    }
  }
  for (let index = 0; index < normals.length; index += 3) {
    const length = Math.hypot(normals[index], normals[index + 1], normals[index + 2]);
    if (length === 0) continue;
    normals[index] = normals[index] / length;
    normals[index + 1] = normals[index + 1] / length;
    normals[index + 2] = normals[index + 2] / length;
  }
  return normals;
}

/** Closed, shaded profile in a segment's local coordinate system. Rings run from sole to crown (+Z). */
function loft(rings: readonly [Ring, Ring, ...Ring[]], height: number): EmbeddedPartMesh {
  const vertices: number[] = [];
  for (const profile of rings) {
    for (let side = 0; side < SIDES; side++) {
      const angle = 2 * Math.PI * side / SIDES;
      vertices.push((profile.x + profile.radiusX * Math.cos(angle)) * height,
        (profile.y + profile.radiusY * Math.sin(angle)) * height, profile.z * height);
    }
  }
  const last = rings[rings.length - 1];
  vertices.push(rings[0].x * height, rings[0].y * height, rings[0].z * height, last.x * height, last.y * height, last.z * height);
  const positions = Float32Array.from(vertices);
  const indices = connectRings(rings);
  return { positions, indices, normals: meshNormals(positions, indices) };
}

interface Profile {
  readonly segment: WorkerSegment;
  readonly surface: WorkerSurface;
  readonly rings: readonly [Ring, Ring, ...Ring[]];
}

const BODY: readonly Profile[] = [
  { segment: 'upperBody', surface: 'jacket', rings: [
    ring(-0.008, 0.096, 0.056), ring(0.024, 0.104, 0.064), ring(0.13, 0.101, 0.066),
    ring(0.20, 0.114, 0.075), ring(0.25, 0.128, 0.063), ring(0.274, 0.107, 0.05), ring(0.292, 0.044, 0.038),
  ] },
  { segment: 'upperBody', surface: 'jacketTrim', rings: [
    ring(0.276, 0.043, 0.040), ring(0.301, 0.038, 0.036), ring(0.31, 0.035, 0.033),
  ] },
  { segment: 'upperBody', surface: 'zipper', rings: [
    ring(0.008, 0.0021, 0.004, 0, -0.060), ring(0.13, 0.0021, 0.004, 0, -0.065),
    ring(0.20, 0.0021, 0.004, 0, -0.075), ring(0.27, 0.0021, 0.004, 0, -0.046), ring(0.303, 0.0021, 0.004, 0, -0.036),
  ] },
  { segment: 'lowerBody', surface: 'trousers', rings: [
    ring(-0.084, 0.092, 0.048), ring(-0.068, 0.108, 0.058), ring(-0.02, 0.106, 0.064), ring(0.009, 0.095, 0.055),
  ] },
  { segment: 'neck', surface: 'skin', rings: [
    ring(-0.029, 0.025, 0.025), ring(-0.006, 0.026, 0.028), ring(0.009, 0.032, 0.038, 0, -0.006),
    ring(0.025, 0.046, 0.043), ring(0.057, 0.051, 0.048), ring(0.083, 0.046, 0.044), ring(0.10, 0.029, 0.029),
  ] },
  { segment: 'neck', surface: 'helmet', rings: [
    ring(0.052, 0.058, 0.058), ring(0.071, 0.061, 0.057), ring(0.098, 0.051, 0.049),
    ring(0.119, 0.031, 0.035), ring(0.13, 0.006, 0.009),
  ] },
  { segment: 'neck', surface: 'helmetBand', rings: [
    ring(0.050, 0.063, 0.067, 0, -0.011), ring(0.055, 0.064, 0.066, 0, -0.011), ring(0.058, 0.06, 0.060, 0, -0.007),
  ] },
];

function limbProfiles(side: 'left' | 'right'): readonly Profile[] {
  const sign = side === 'left' ? -1 : 1;
  return [
    { segment: `${side}Shoulder`, surface: 'jacket', rings: [
      ring(-0.184, 0.024, 0.025, sign * 0.015), ring(-0.127, 0.031, 0.032, sign * 0.013),
      ring(-0.045, 0.040, 0.039, sign * 0.005), ring(-0.006, 0.042, 0.040),
      ring(0.018, 0.031, 0.033),
    ] },
    { segment: `${side}Elbow`, surface: 'jacket', rings: [
      ring(-0.145, 0.022, 0.023, sign * 0.009), ring(-0.095, 0.026, 0.027, sign * 0.006),
      ring(-0.024, 0.032, 0.032), ring(0.017, 0.026, 0.027),
    ] },
    { segment: `${side}Elbow`, surface: 'jacketTrim', rings: [
      ring(-0.151, 0.021, 0.021, sign * 0.009), ring(-0.134, 0.023, 0.024, sign * 0.009),
    ] },
    { segment: `${side}Wrist`, surface: 'skin', rings: [
      ring(-0.083, 0.009, 0.012), ring(-0.066, 0.018, 0.018), ring(-0.041, 0.018, 0.026, 0, 0.003),
      ring(-0.013, 0.016, 0.018), ring(0.009, 0.016, 0.017),
    ] },
    { segment: `${side}Hip`, surface: 'trousers', rings: [
      ring(-0.241, 0.034, 0.038), ring(-0.194, 0.038, 0.043), ring(-0.10, 0.049, 0.052),
      ring(-0.026, 0.053, 0.054), ring(0.028, 0.049, 0.053),
    ] },
    { segment: `${side}Knee`, surface: 'trousers', rings: [
      ring(-0.228, 0.026, 0.030), ring(-0.183, 0.033, 0.034), ring(-0.104, 0.039, 0.039),
      ring(-0.04, 0.038, 0.036), ring(0.014, 0.032, 0.035),
    ] },
    { segment: `${side}Ankle`, surface: 'boots', rings: [
      ring(-0.033, 0.036, 0.071, 0, -0.036), ring(-0.017, 0.035, 0.069, 0, -0.035),
      ring(0.002, 0.032, 0.055, 0, -0.024), ring(0.022, 0.029, 0.033, 0, -0.003), ring(0.036, 0.027, 0.029),
    ] },
    { segment: `${side}Ankle`, surface: 'sole', rings: [
      ring(-0.038, 0.035, 0.070, 0, -0.036), ring(-0.032, 0.038, 0.073, 0, -0.036),
    ] },
  ];
}

const WORKER_PROFILES = [...BODY, ...limbProfiles('left'), ...limbProfiles('right')];

export interface WorkerMesh {
  readonly segment: WorkerSegment;
  readonly surface: WorkerSurface;
  readonly color: string;
  readonly mesh: EmbeddedPartMesh;
}

export function workerMeshes(heightMm: number): readonly WorkerMesh[] {
  if (!WORKER_HEIGHTS_MM.includes(heightMm)) return [];
  return WORKER_PROFILES.map(({ segment, surface, rings }) => ({
    segment, surface, color: WORKER_COLORS[surface], mesh: loft(rings, heightMm),
  }));
}
