import { WORKER_HEIGHTS_MM, WORKER_JOINTS, type Vec3, type WorkerJoint, type WorkerPose } from '@pointercad/model';

type InputTriple = readonly [string, string, string];
type BodyInputs = readonly [string, string];

export interface WorkerPoseInput {
  readonly heightMm: number;
  readonly position: InputTriple;
  readonly rotation: InputTriple;
  readonly upperBody: BodyInputs;
  readonly lowerBody: BodyInputs;
  readonly joints: Readonly<Record<WorkerJoint, InputTriple>>;
}

const RAD_PER_DEGREE = Math.PI / 180;

export function workerPoseInput(pose: WorkerPose): WorkerPoseInput {
  const degrees = (value: number): string => String(value / RAD_PER_DEGREE);
  const rotationInput = ([x, y, z]: Vec3): InputTriple => [degrees(x), degrees(y), degrees(z)];
  return {
    heightMm: pose.heightMm, position: [String(pose.position[0]), String(pose.position[1]), String(pose.position[2])],
    rotation: rotationInput(pose.rotation), upperBody: [degrees(pose.upperBody.bend), degrees(pose.upperBody.twist)],
    lowerBody: [degrees(pose.lowerBody.bend), degrees(pose.lowerBody.twist)],
    joints: {
      neck: rotationInput(pose.joints.neck),
      leftShoulder: rotationInput(pose.joints.leftShoulder), leftElbow: rotationInput(pose.joints.leftElbow),
      leftWrist: rotationInput(pose.joints.leftWrist), leftHip: rotationInput(pose.joints.leftHip),
      leftKnee: rotationInput(pose.joints.leftKnee), leftAnkle: rotationInput(pose.joints.leftAnkle),
      rightShoulder: rotationInput(pose.joints.rightShoulder), rightElbow: rotationInput(pose.joints.rightElbow),
      rightWrist: rotationInput(pose.joints.rightWrist), rightHip: rotationInput(pose.joints.rightHip),
      rightKnee: rotationInput(pose.joints.rightKnee), rightAnkle: rotationInput(pose.joints.rightAnkle),
    },
  };
}

const numericText = (source: string): string => source.normalize('NFKC').trim();

export function validWorkerPoseNumber(source: string): boolean {
  const text = numericText(source);
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/iu.test(text) && Number.isFinite(Number(text));
}

export function readWorkerPoseInput(input: WorkerPoseInput, previous?: WorkerPose): WorkerPose | null {
  const sources = [input.position, input.rotation, input.upperBody, input.lowerBody, ...WORKER_JOINTS.map((joint) => input.joints[joint])];
  if (!WORKER_HEIGHTS_MM.includes(input.heightMm) || sources.some((fields) => !fields.every(validWorkerPoseNumber))) return null;
  const numberOf = (source: string): number => Number(numericText(source));
  const position: Vec3 = [numberOf(input.position[0]), numberOf(input.position[1]), numberOf(input.position[2])];
  const oldInput = previous === undefined ? undefined : workerPoseInput(previous);
  const radians = (value: string, prior: number | undefined, priorInput: string | undefined): number =>
    prior !== undefined && value === priorInput ? prior : numberOf(value) * RAD_PER_DEGREE;
  const angles = (fields: InputTriple, prior: Vec3 | undefined, priorInput: InputTriple | undefined): Vec3 => [
    radians(fields[0], prior?.[0], priorInput?.[0]),
    radians(fields[1], prior?.[1], priorInput?.[1]),
    radians(fields[2], prior?.[2], priorInput?.[2]),
  ];
  const joint = (id: WorkerJoint): Vec3 => angles(input.joints[id], previous?.joints[id], oldInput?.joints[id]);
  return {
    heightMm: input.heightMm, position, rotation: angles(input.rotation, previous?.rotation, oldInput?.rotation),
    upperBody: { bend: radians(input.upperBody[0], previous?.upperBody.bend, oldInput?.upperBody[0]),
      twist: radians(input.upperBody[1], previous?.upperBody.twist, oldInput?.upperBody[1]) },
    lowerBody: { bend: radians(input.lowerBody[0], previous?.lowerBody.bend, oldInput?.lowerBody[0]),
      twist: radians(input.lowerBody[1], previous?.lowerBody.twist, oldInput?.lowerBody[1]) },
    joints: {
      neck: joint('neck'),
      leftShoulder: joint('leftShoulder'), leftElbow: joint('leftElbow'), leftWrist: joint('leftWrist'),
      leftHip: joint('leftHip'), leftKnee: joint('leftKnee'), leftAnkle: joint('leftAnkle'),
      rightShoulder: joint('rightShoulder'), rightElbow: joint('rightElbow'), rightWrist: joint('rightWrist'),
      rightHip: joint('rightHip'), rightKnee: joint('rightKnee'), rightAnkle: joint('rightAnkle'),
    },
  };
}
