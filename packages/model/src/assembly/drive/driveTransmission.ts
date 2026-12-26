import { addScaled, isFiniteVec3 } from '../../sketch/vec3.js';
import type { Vec3 } from '../../sketch/vec3.js';
import type { RigidPlacement } from '../placementMath.js';
import type { AssemblyDocument } from '../types.js';
import { planRecordedDrive } from './applyDrive.js';
import { PRODUCT_DRIVE_CATALOG } from './driveCatalog.js';
import type { DriveRecord } from './driveRecord.js';
import type { DriveFrame, DrivePlan, DrivePoint, DriveWheel } from './driveTypes.js';
import type { DriveSubAssemblies } from './driveWheels.js';

type WheelIndex = 0 | 1;
export interface DriveTransmissionInput {
  readonly driver: WheelIndex;
  readonly driverRpm: number;
  readonly shaft: WheelIndex;
  readonly powerKw: number | null;
  readonly slackTensionN: number | null;
  readonly tightSpan: WheelIndex | null;
}

interface DriveSpan {
  readonly contact: Vec3;
  readonly otherContact: Vec3;
  readonly direction: Vec3;
}

function contactInAssembly(frame: DriveFrame, point: DrivePoint): Vec3 {
  return addScaled(addScaled(frame.origin, frame.xAxis, point[0]), frame.yAxis, point[1]);
}

function driveSpan(plan: DrivePlan, shaft: WheelIndex, span: WheelIndex): DriveSpan | null {
  const segment = plan.path.segments[span === 0 ? 1 : 3];
  if (segment?.type !== 'line') return null;
  const [start, finish] = shaft === span ? [segment.from, segment.to] : [segment.to, segment.from];
  const deltaX = finish[0] - start[0];
  const deltaY = finish[1] - start[1];
  const length = Math.hypot(deltaX, deltaY);
  if (!Number.isFinite(length) || length <= 0) return null;
  const x = deltaX / length;
  const y = deltaY / length;
  const direction: Vec3 = [
    x * plan.frame.xAxis[0] + y * plan.frame.yAxis[0],
    x * plan.frame.xAxis[1] + y * plan.frame.yAxis[1],
    x * plan.frame.xAxis[2] + y * plan.frame.yAxis[2],
  ];
  const contact = contactInAssembly(plan.frame, start);
  const otherContact = contactInAssembly(plan.frame, finish);
  return isFiniteVec3(contact) && isFiniteVec3(otherContact) ? { contact, otherContact, direction } : null;
}

function shaftForce(input: DriveTransmissionInput, effectiveTensionN: number | null,
  spans: readonly [DriveSpan | null, DriveSpan | null]): Vec3 | null {
  const { slackTensionN, tightSpan } = input;
  if (effectiveTensionN === null || slackTensionN === null || !Number.isFinite(slackTensionN)
    || slackTensionN < 0 || tightSpan === null) return null;
  const tight = spans[tightSpan];
  const slack = spans[tightSpan === 0 ? 1 : 0];
  if (tight === null || slack === null) return null;
  const tightDirection = tight.direction;
  const slackDirection = slack.direction;
  const tightTension = slackTensionN + effectiveTensionN;
  const force: Vec3 = [
    tightDirection[0] * tightTension + slackDirection[0] * slackTensionN,
    tightDirection[1] * tightTension + slackDirection[1] * slackTensionN,
    tightDirection[2] * tightTension + slackDirection[2] * slackTensionN,
  ];
  return force.every(Number.isFinite) ? force : null;
}

export function measureDriveTransmission(plan: DrivePlan, wheels: readonly [DriveWheel, DriveWheel], input: DriveTransmissionInput) {
  if (!Number.isFinite(input.driverRpm) || input.driverRpm <= 0) return null;
  const driven = input.driver === 0 ? 1 : 0;
  const driverSize = wheels[input.driver].size;
  const drivenSize = wheels[driven].size;
  const chain = driverSize.type === 'sprocket';
  const ratio = driverSize.type === 'referenceDiameter' || drivenSize.type === 'referenceDiameter'
    ? plan.radii[input.driver] / plan.radii[driven] : driverSize.toothCount / drivenSize.toothCount;
  const travelMm = chain ? driverSize.pitch * driverSize.toothCount : 2 * Math.PI * plan.radii[input.driver];
  const speedMps = (travelMm / 1000) * (input.driverRpm / 60);
  const drivenRpm = ratio * input.driverRpm;
  if (![ratio, speedMps, drivenRpm].every(value => Number.isFinite(value) && value > 0)) return null;
  const power = input.powerKw;
  const tension = chain || power === null || power < 0 ? NaN : (power / speedMps) * 1000;
  const effectiveTensionN = Number.isFinite(tension) ? tension : null;
  const spans = [driveSpan(plan, input.shaft, 0), driveSpan(plan, input.shaft, 1)] as const;
  return { ratio, drivenRpm, speedMps, effectiveTensionN, spans, force: shaftForce(input, effectiveTensionN, spans) };
}

/** 掛けたベルト・チェーンの伝動の値。`assemblies` は、部分組立の中の輪に掛けた記録で読む。 */
export function driveTransmission(document: AssemblyDocument, placements: ReadonlyMap<string, RigidPlacement>,
  record: DriveRecord, input: DriveTransmissionInput, assemblies?: DriveSubAssemblies) {
  const recorded = planRecordedDrive(document, placements, PRODUCT_DRIVE_CATALOG, record, assemblies);
  return recorded === null ? null : measureDriveTransmission(recorded.plan, recorded.wheels, input);
}
