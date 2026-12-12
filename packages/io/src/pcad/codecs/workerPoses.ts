import {
  WORKER_HEIGHTS_MM, WORKER_JOINTS, validWorkerPose, type WorkerJoint, type WorkerPose, type WorkerPoseRecord,
} from '@pointercad/model';

import { pcadWriteInputError } from '../writeDiagnostic.js';
import { checkRecord, fieldProblem, indexPath, isUnknownArray, joinPath, readNumber, readString, readVec3Item, type Checked } from '../guards.js';

const WORKER_ID = /^worker-[1-9]\d*$/u;

function readBody(value: unknown, path: string): Checked<WorkerPose['upperBody']> {
  const record = checkRecord(value, path);
  if (!record.ok) return record;
  const bend = readNumber(record.value, 'bend', path);
  if (!bend.ok) return bend;
  const twist = readNumber(record.value, 'twist', path);
  return twist.ok ? { ok: true, value: { bend: bend.value, twist: twist.value } } : twist;
}

function workerJointsInOrder(joints: WorkerPose['joints']): WorkerPose['joints'] {
  return {
    neck: joints.neck,
    leftShoulder: joints.leftShoulder, leftElbow: joints.leftElbow, leftWrist: joints.leftWrist,
    rightShoulder: joints.rightShoulder, rightElbow: joints.rightElbow, rightWrist: joints.rightWrist,
    leftHip: joints.leftHip, leftKnee: joints.leftKnee, leftAnkle: joints.leftAnkle,
    rightHip: joints.rightHip, rightKnee: joints.rightKnee, rightAnkle: joints.rightAnkle,
  };
}

function completeJoints(joints: Partial<WorkerPose['joints']>): joints is WorkerPose['joints'] {
  return WORKER_JOINTS.every((joint) => joints[joint] !== undefined);
}

function readJoints(value: unknown, path: string): Checked<WorkerPose['joints']> {
  const record = checkRecord(value, path);
  if (!record.ok) return record;
  const joints: Partial<Record<WorkerJoint, WorkerPose['rotation']>> = {};
  for (const joint of WORKER_JOINTS) {
    const read = readVec3Item(record.value[joint], joinPath(path, joint));
    if (!read.ok) return read;
    joints[joint] = read.value;
  }
  return completeJoints(joints) ? { ok: true, value: joints } : fieldProblem(path, 'type');
}

function readPose(value: unknown, path: string): Checked<WorkerPose> {
  const record = checkRecord(value, path);
  if (!record.ok) return record;
  const height = readNumber(record.value, 'heightMm', path);
  if (!height.ok) return height;
  if (!WORKER_HEIGHTS_MM.includes(height.value)) return fieldProblem(joinPath(path, 'heightMm'), 'type');
  const position = readVec3Item(record.value['position'], joinPath(path, 'position'));
  if (!position.ok) return position;
  const rotation = readVec3Item(record.value['rotation'], joinPath(path, 'rotation'));
  if (!rotation.ok) return rotation;
  const upper = readBody(record.value['upperBody'], joinPath(path, 'upperBody'));
  if (!upper.ok) return upper;
  const lower = readBody(record.value['lowerBody'], joinPath(path, 'lowerBody'));
  if (!lower.ok) return lower;
  const joints = readJoints(record.value['joints'], joinPath(path, 'joints'));
  if (!joints.ok) return joints;
  return { ok: true, value: { heightMm: height.value, position: position.value, rotation: rotation.value,
    upperBody: upper.value, lowerBody: lower.value, joints: joints.value } };
}

export function readWorkerPoses(value: unknown, path: string): Checked<readonly WorkerPoseRecord[]> {
  if (!isUnknownArray(value) || value.length === 0) return fieldProblem(path, 'type');
  const ids = new Set<string>();
  const records: WorkerPoseRecord[] = [];
  for (const [index, item] of value.entries()) {
    const itemPath = indexPath(path, index);
    const record = checkRecord(item, itemPath);
    if (!record.ok) return record;
    const id = readString(record.value, 'id', itemPath);
    if (!id.ok) return id;
    if (!WORKER_ID.test(id.value) || ids.has(id.value)) return fieldProblem(joinPath(itemPath, 'id'), 'type');
    const pose = readPose(record.value['pose'], joinPath(itemPath, 'pose'));
    if (!pose.ok) return pose;
    ids.add(id.value);
    records.push({ id: id.value, pose: pose.value });
  }
  return { ok: true, value: records };
}

export function writeWorkerPoses(records: readonly WorkerPoseRecord[], componentIds: readonly string[]): readonly WorkerPoseRecord[] {
  const ids = new Set(componentIds);
  const canonical: WorkerPoseRecord[] = [];
  for (const { id, pose } of records) {
    if (!WORKER_ID.test(id) || ids.has(id) || !validWorkerPose(pose)) {
      throw pcadWriteInputError('workerPoses', new Error('Invalid worker poses'));
    }
    ids.add(id);
    const { heightMm, position, rotation, upperBody, lowerBody, joints } = pose;
    canonical.push({ id, pose: { heightMm, position, rotation,
      upperBody: { bend: upperBody.bend, twist: upperBody.twist }, lowerBody: { bend: lowerBody.bend, twist: lowerBody.twist },
      joints: workerJointsInOrder(joints),
    } });
  }
  return canonical;
}
