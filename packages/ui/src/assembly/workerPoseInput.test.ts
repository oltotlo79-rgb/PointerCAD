import { describe, expect, it } from 'vitest';
import { WORKER_JOINTS, type WorkerJoint } from '@pointercad/model';

import { readWorkerPoseInput, validWorkerPoseNumber, workerPoseInput, type WorkerPoseInput } from './workerPoseInput.js';

/** 欄の度を姿勢のラジアンへ直す係数(workerPoseInput.ts:15 と同じ定義)。 */
const RAD = Math.PI / 180;
type Degrees = readonly [number, number, number];
const triple = ([x, y, z]: Degrees): readonly [string, string, string] => [String(x), String(y), String(z)];
const radians = ([x, y, z]: Degrees): Degrees => [x * RAD, y * RAD, z * RAD];

/** 関節ごとに違う度を入れ、関節や軸の取り違えを見分ける。 */
const JOINT_DEGREES: Readonly<Record<WorkerJoint, Degrees>> = {
  neck: [5, -5, 10], leftShoulder: [15, -20, 25], leftElbow: [30, 0, -35], leftWrist: [40, 45, -50],
  leftHip: [-55, 60, 0], leftKnee: [65, -70, 75], leftAnkle: [-80, 85, -90],
  rightShoulder: [-15, 20, -25], rightElbow: [-30, 0, 35], rightWrist: [-40, -45, 50],
  rightHip: [55, -60, 0], rightKnee: [-65, 70, -75], rightAnkle: [80, -85, 90],
};
const joint = (id: WorkerJoint): readonly [string, string, string] => triple(JOINT_DEGREES[id]);

const input: WorkerPoseInput = {
  heightMm: 1750, position: ['１２．５', ' -40 ', '0'], rotation: triple([90, -45, 180]), upperBody: ['30', '-15'], lowerBody: ['-20', '10'],
  joints: {
    neck: joint('neck'),
    leftShoulder: joint('leftShoulder'), leftElbow: joint('leftElbow'), leftWrist: joint('leftWrist'),
    leftHip: joint('leftHip'), leftKnee: joint('leftKnee'), leftAnkle: joint('leftAnkle'),
    rightShoulder: joint('rightShoulder'), rightElbow: joint('rightElbow'), rightWrist: joint('rightWrist'),
    rightHip: joint('rightHip'), rightKnee: joint('rightKnee'), rightAnkle: joint('rightAnkle'),
  },
};

describe('作業員の角度の欄は度で入れ、描く姿勢はラジアンで持つ(X-12)', () => {
  it('向き・上半身と下半身の曲げとひねり・全関節の3軸で入れた度を、ラジアンの姿勢にする', () => {
    const pose = readWorkerPoseInput(input);
    expect(pose?.heightMm).toBe(1750);
    expect(pose?.position).toEqual([12.5, -40, 0]);
    expect(pose?.rotation).toEqual(radians([90, -45, 180]));
    expect(pose?.upperBody).toEqual({ bend: 30 * RAD, twist: -15 * RAD });
    expect(pose?.lowerBody).toEqual({ bend: -20 * RAD, twist: 10 * RAD });
    for (const id of WORKER_JOINTS) expect(pose?.joints[id], id).toEqual(radians(JOINT_DEGREES[id]));
  });
  it('欄には姿勢のラジアンを度で出し、変えない欄は読み直しても元のラジアンを丸めずに保つ', () => {
    const pose = readWorkerPoseInput(input)!;
    const shown = workerPoseInput(pose);
    expect(Number(shown.upperBody[0])).toBeCloseTo(30, 9);
    expect(Number(shown.joints.leftWrist[1])).toBeCloseTo(45, 9);
    expect(readWorkerPoseInput(shown, pose)).toEqual(pose);
    // 1つの欄だけを変えると、その値だけを度から直し、ほかはそのまま。
    const elbow = shown.joints.leftElbow;
    expect(readWorkerPoseInput({ ...shown, joints: { ...shown.joints, leftElbow: ['45', elbow[1], elbow[2]] } }, pose))
      .toEqual({ ...pose, joints: { ...pose.joints, leftElbow: [45 * RAD, pose.joints.leftElbow[1], pose.joints.leftElbow[2]] } });
  });
  it('数でない欄・有限でない数・21通りに無い身長は姿勢にしない', () => {
    expect(validWorkerPoseNumber('１２．５')).toBe(true);
    expect(readWorkerPoseInput({ ...input, upperBody: ['abc', '0'] })).toBeNull();
    expect(readWorkerPoseInput({ ...input, joints: { ...input.joints, rightKnee: ['1e400', '0', '0'] } })).toBeNull();
    expect(readWorkerPoseInput({ ...input, heightMm: 1010 })).toBeNull();
  });
});
