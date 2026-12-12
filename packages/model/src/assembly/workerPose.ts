import type { Vec3 } from '../sketch/vec3.js';

import { composePlacement, IDENTITY_QUATERNION, multiplyQuaternion, quaternionFromAxisAngle,
  type Quaternion, type RigidPlacement } from './placementMath.js';

export const WORKER_HEIGHTS_MM = Object.freeze(Array.from({ length: 21 }, (_, index) => 1000 + 50 * index));

export const WORKER_JOINTS = [
  'neck', 'leftShoulder', 'leftElbow', 'leftWrist', 'rightShoulder', 'rightElbow', 'rightWrist',
  'leftHip', 'leftKnee', 'leftAnkle', 'rightHip', 'rightKnee', 'rightAnkle',
] as const;

export type WorkerJoint = (typeof WORKER_JOINTS)[number];
export type WorkerSegment = 'upperBody' | 'lowerBody' | WorkerJoint;

interface WorkerBodyAngles {
  readonly bend: number;
  readonly twist: number;
}

/** Coordinates are in millimetres, angles in radians. The neutral origin is beneath the pelvis. */
export interface WorkerPose {
  readonly heightMm: number;
  readonly position: Vec3;
  readonly rotation: Vec3;
  readonly upperBody: WorkerBodyAngles;
  readonly lowerBody: WorkerBodyAngles;
  readonly joints: Readonly<Record<WorkerJoint, Vec3>>;
}

export interface WorkerPoseRecord {
  readonly id: string;
  readonly pose: WorkerPose;
}

const ZERO: Vec3 = [0, 0, 0];

export function neutralWorkerPose(heightMm = 1700): WorkerPose {
  return {
    heightMm, position: ZERO, rotation: ZERO, upperBody: { bend: 0, twist: 0 }, lowerBody: { bend: 0, twist: 0 },
    joints: {
      neck: ZERO,
      leftShoulder: ZERO, leftElbow: ZERO, leftWrist: ZERO,
      rightShoulder: ZERO, rightElbow: ZERO, rightWrist: ZERO,
      leftHip: ZERO, leftKnee: ZERO, leftAnkle: ZERO,
      rightHip: ZERO, rightKnee: ZERO, rightAnkle: ZERO,
    },
  };
}

export function validWorkerPose(pose: WorkerPose): boolean {
  return WORKER_HEIGHTS_MM.includes(pose.heightMm) && pose.position.every(Number.isFinite)
    && pose.rotation.every(Number.isFinite)
    && [pose.upperBody.bend, pose.upperBody.twist, pose.lowerBody.bend, pose.lowerBody.twist].every(Number.isFinite)
    && WORKER_JOINTS.every((joint) => pose.joints[joint].every(Number.isFinite));
}

/** Extrinsic X, Y, Z rotations in the parent frame. */
function rotationOf([x, y, z]: Vec3): Quaternion {
  return multiplyQuaternion(quaternionFromAxisAngle([0, 0, 1], z),
    multiplyQuaternion(quaternionFromAxisAngle([0, 1, 0], y), quaternionFromAxisAngle([1, 0, 0], x)));
}

interface WorkerSide {
  readonly sign: number;
  readonly shoulder: WorkerJoint;
  readonly elbow: WorkerJoint;
  readonly wrist: WorkerJoint;
  readonly hip: WorkerJoint;
  readonly knee: WorkerJoint;
  readonly ankle: WorkerJoint;
}

const SIDES: readonly WorkerSide[] = [
  { sign: -1, shoulder: 'leftShoulder', elbow: 'leftElbow', wrist: 'leftWrist', hip: 'leftHip', knee: 'leftKnee', ankle: 'leftAnkle' },
  { sign: 1, shoulder: 'rightShoulder', elbow: 'rightElbow', wrist: 'rightWrist', hip: 'rightHip', knee: 'rightKnee', ankle: 'rightAnkle' },
];

/** A joint changes its own segment and descendants only. Upper and lower body pivot at the waist. */
export function workerSegmentPlacements(pose: WorkerPose): ReadonlyMap<WorkerSegment, RigidPlacement> | null {
  if (!validWorkerPose(pose)) return null;
  const h = pose.heightMm;
  const root = { position: pose.position, rotation: rotationOf(pose.rotation) };
  const waist = composePlacement(root, { position: [0, 0, 0.55 * h], rotation: IDENTITY_QUATERNION });
  const upper = composePlacement(waist, { position: ZERO, rotation: rotationOf([pose.upperBody.bend, 0, pose.upperBody.twist]) });
  const lower = composePlacement(waist, { position: ZERO, rotation: rotationOf([pose.lowerBody.bend, 0, pose.lowerBody.twist]) });
  const segments = new Map<WorkerSegment, RigidPlacement>([['upperBody', upper], ['lowerBody', lower]]);

  const add = (joint: WorkerJoint, parent: RigidPlacement, position: Vec3): RigidPlacement => {
    const next = composePlacement(parent, { position, rotation: rotationOf(pose.joints[joint]) });
    segments.set(joint, next);
    return next;
  };

  add('neck', upper, [0, 0, 0.32 * h]);
  for (const side of SIDES) {
    const shoulder = add(side.shoulder, upper, [side.sign * 0.122 * h, 0, 0.253 * h]);
    const elbow = add(side.elbow, shoulder, [side.sign * 0.015 * h, 0, -0.17 * h]);
    add(side.wrist, elbow, [side.sign * 0.009 * h, 0, -0.144 * h]);
    const hip = add(side.hip, lower, [side.sign * 0.056 * h, 0, -0.052 * h]);
    const knee = add(side.knee, hip, [0, 0, -0.236 * h]);
    add(side.ankle, knee, [0, 0, -0.224 * h]);
  }
  return segments;
}
