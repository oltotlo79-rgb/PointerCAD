import { exactExpressionValueFromNumber } from '@pointercad/expression';

import { withinMagnitude } from '../../numericTolerance.js';
import { addVec3, crossVec3, dotVec3, lengthVec3, scaleVec3, subVec3, type Vec3 } from '../../sketch/vec3.js';
import type { CatalogSpurMeshDimensions } from '../catalog/types.js';
import type { CatalogRegistry } from '../catalog/registry.js';
import { catalogItemRow } from '../catalog/source.js';
import { multiplyQuaternion, quaternionFromAxisAngle, quaternionFromBasis, rotateVector, type RigidPlacement } from '../placementMath.js';
import { nextJointId } from '../createAssemblyDocument.js';
import type { AssemblyComponent, AssemblyDocument, AssemblyJointDatum, Joint, MateTarget, MechanismGearCoupling } from '../types.js';
import { crossLevelCamDocumentFailure } from './crossLevelCamLifecycle.js';
import { crossLevelGearDocumentFailure } from './crossLevelGearDocument.js';
import { prepareJointDrive } from './driveJoint.js';
import { createJointFrame, fixedDatumJointFrames, transformJointFrame, validJointPlacement, type JointFramePair } from './jointFrames.js';
import { evaluateMechanismCouplings, prepareMechanismCouplings } from './mechanismCoupling.js';

export type SpurGearMeshIssue = 'source' | 'module' | 'supports' | 'axes' | 'centerDistance' | 'constraints';

type MeshResult =
  | { readonly ok: false; readonly issue: SpurGearMeshIssue }
  | { readonly ok: true; readonly document: AssemblyDocument; readonly centerDistance: number; readonly toothRatio: number };

interface SupportedGear {
  readonly component: AssemblyComponent;
  readonly joint: Joint;
  readonly placement: RigidPlacement;
  readonly frames: JointFramePair;
  readonly axis: Vec3;
  readonly chartSign: number;
}

const GEOMETRY_TOLERANCE = 1e-7;
const TAU = 2 * Math.PI;

function dimensions(component: AssemblyComponent, registry: CatalogRegistry): CatalogSpurMeshDimensions | null {
  const { source } = component;
  if (source.kind !== 'standardPart' || source.catalog !== 'catalogItem') return null;
  const row = catalogItemRow(source, registry);
  const familyId = source.options.family;
  return row === null || familyId === undefined ? null
    : registry.loaded(familyId)?.spurMeshDimensions?.(row, source.options) ?? null;
}

function isOriginAxis(target: MateTarget, id: string): boolean {
  return target.componentId === id && target.kind === 'origin' && target.element === 'z';
}

function support(document: AssemblyDocument, component: AssemblyComponent, placements: ReadonlyMap<string, RigidPlacement>,
  frames: ReadonlyMap<string, JointFramePair>): SupportedGear | null {
  const related = document.joints.filter((joint) => !joint.suppressed
    && (joint.a.componentId === component.id || joint.b.componentId === component.id));
  const joint = related[0], placement = placements.get(component.id);
  if (joint === undefined || related.length !== 1 || joint.kind !== 'revolute' || placement === undefined
    || joint.minValue !== null || joint.maxValue !== null) return null;
  const memberAtA = isOriginAxis(joint.a, component.id);
  if (!memberAtA && !isOriginAxis(joint.b, component.id)) return null;
  const supportId = (memberAtA ? joint.b : joint.a).componentId;
  if (supportId === component.id || !document.components.some((item) => item.id === supportId && item.fixed && !item.suppressed)) return null;
  const pair = frames.get(joint.id), bPlacement = placements.get(joint.b.componentId);
  if (pair === undefined || bPlacement === undefined) return null;
  const aPlacement = placements.get(joint.a.componentId);
  if (aPlacement === undefined) return null;
  const frameA = transformJointFrame(pair.a, aPlacement), frameB = transformJointFrame(pair.b, bPlacement);
  const axis = rotateVector(placement.rotation, [0, 0, 1]);
  if (frameA === null || frameB === null || !withinMagnitude(lengthVec3(subVec3(frameA.origin, frameB.origin)), GEOMETRY_TOLERANCE)
    || !withinMagnitude(Math.abs(dotVec3(frameA.z, frameB.z)) - 1, GEOMETRY_TOLERANCE)) return null;
  const orientation = dotVec3(frameB.z, axis);
  if (!withinMagnitude(Math.abs(orientation) - 1, GEOMETRY_TOLERANCE)) return null;
  return { component, joint, placement, frames: pair, axis, chartSign: (memberAtA ? -1 : 1) * Math.sign(orientation) };
}

function hasConflicts(document: AssemblyDocument, first: SupportedGear, second: SupportedGear): boolean {
  const members = [first.component.id, second.component.id], joints = [first.joint.id, second.joint.id];
  return document.mates.some((mate) => !mate.suppressed && (members.includes(mate.a.componentId) || members.includes(mate.b.componentId)))
    || first.component.rigidGroupId !== undefined || second.component.rigidGroupId !== undefined
    || (document.mechanismCouplings ?? []).some((link) => !link.suppressed && (joints.includes(link.jointAId) || joints.includes(link.jointBId)))
    || (document.camCouplings ?? []).some((link) => !link.suppressed && joints.includes(link.camJointId))
    || (document.crossLevelGearCouplings ?? []).some((link) => !link.suppressed && joints.includes(link.parentJointId))
    || (document.crossLevelCamCouplings ?? []).some((link) => !link.suppressed && joints.includes(link.camJointId));
}

function contactFraction(gear: Pick<SupportedGear, 'placement' | 'axis'>, toward: Vec3, dimensions: CatalogSpurMeshDimensions): number {
  const localX = rotateVector(gear.placement.rotation, [1, 0, 0]);
  const azimuth = Math.atan2(dotVec3(crossVec3(gear.axis, localX), toward), dotVec3(localX, toward));
  return (azimuth / TAU - dimensions.phase / 360) * dimensions.teeth;
}

function angleAt(gear: SupportedGear, placements: ReadonlyMap<string, RigidPlacement>): number | null {
  const prepared = prepareJointDrive({ joint: gear.joint, frames: gear.frames, placements,
    request: { jointId: gear.joint.id, coordinate: 'angle', value: 0, referenceAngle: 0 } });
  return prepared.ok ? prepared.drive.referenceAngle ?? null : null;
}

function coupling(document: AssemblyDocument, first: SupportedGear, second: SupportedGear,
  toothRatio: number, orientation: number, placements: ReadonlyMap<string, RigidPlacement>): MechanismGearCoupling | null {
  const from = angleAt(second, placements), to = angleAt(first, placements);
  if (from === null || to === null) return null;
  const ratio = -toothRatio * first.chartSign * second.chartSign * orientation;
  return { id: nextCouplingId(document), kind: 'gear', jointAId: second.joint.id, jointBId: first.joint.id,
    ratio: exactExpressionValueFromNumber(ratio), phaseDeg: exactExpressionValueFromNumber(to - ratio * from),
    referenceAngleA: from, suppressed: false };
}

function nextCouplingId(document: AssemblyDocument): string {
  let serial = 1;
  const previous = [...(document.mechanismCouplings ?? []), ...(document.camCouplings ?? []),
    ...(document.crossLevelGearCouplings ?? []), ...(document.crossLevelCamCouplings ?? [])];
  while (previous.some((entry) => entry.id === `gear-${String(serial)}`)) serial += 1;
  return `gear-${String(serial)}`;
}

function freeGear(document: AssemblyDocument, component: AssemblyComponent): boolean {
  const owns = ({ a, b, suppressed }: { readonly a: MateTarget; readonly b: MateTarget; readonly suppressed: boolean }) =>
    !suppressed && (a.componentId === component.id || b.componentId === component.id);
  return !component.fixed && component.rigidGroupId === undefined
    && !document.mates.some(owns) && !document.joints.some(owns);
}

function planFreeSpurGearMesh(document: AssemblyDocument, first: AssemblyComponent, second: AssemblyComponent,
  firstDims: CatalogSpurMeshDimensions, secondDims: CatalogSpurMeshDimensions,
  placements: ReadonlyMap<string, RigidPlacement>): MeshResult {
  const firstPose = placements.get(first.id), secondPose = placements.get(second.id);
  if (firstPose === undefined || secondPose === undefined || !validJointPlacement(firstPose)
    || !validJointPlacement(secondPose)) return { ok: false, issue: 'axes' };
  const axis = rotateVector(firstPose.rotation, [0, 0, 1]);
  const firstTangent = rotateVector(firstPose.rotation, [1, 0, 0]);
  const separation = subVec3(secondPose.position, firstPose.position);
  const planar = subVec3(separation, scaleVec3(axis, dotVec3(separation, axis)));
  const radialFrame = createJointFrame(firstPose.position, axis,
    lengthVec3(planar) > GEOMETRY_TOLERANCE ? planar : firstTangent);
  const centerDistance = firstDims.module * (firstDims.teeth + secondDims.teeth) / 2;
  if (radialFrame === null || !Number.isFinite(centerDistance) || centerDistance <= 0) {
    return { ok: false, issue: 'centerDistance' };
  }
  const center = addVec3(firstPose.position, scaleVec3(radialFrame.x, centerDistance));
  const secondFrame = createJointFrame(center, axis, rotateVector(secondPose.rotation, [1, 0, 0]))
    ?? createJointFrame(center, axis, firstTangent);
  if (secondFrame === null) return { ok: false, issue: 'axes' };
  const aligned = quaternionFromBasis(secondFrame.x, secondFrame.y, secondFrame.z, GEOMETRY_TOLERANCE);
  if (aligned === null) return { ok: false, issue: 'axes' };
  const firstContact = contactFraction({ axis, placement: firstPose }, radialFrame.x, firstDims);
  const secondContact = contactFraction({ axis, placement: { position: center, rotation: aligned } },
    scaleVec3(radialFrame.x, -1), secondDims);
  const phaseError = firstContact + secondContact - 0.5;
  const turn = (phaseError - Math.round(phaseError)) * TAU / secondDims.teeth;
  const rotation = multiplyQuaternion(quaternionFromAxisAngle(axis, turn), aligned);

  const datums = [...(document.jointDatums ?? [])], joints = [...document.joints];
  const allocate = (component: AssemblyComponent, placement: RigidPlacement): Joint => {
    const id = nextJointId({ ...document, joints });
    let serial = Number(id.slice('joint-'.length));
    const occupied = new Set([...datums, ...document.components].map(item => item.id));
    while (occupied.has(`joint-datum-${String(serial)}`)) serial += 1;
    const datum: AssemblyJointDatum = { id: `joint-datum-${String(serial)}`, origin: placement.position,
      axis, tangent: rotateVector(placement.rotation, [1, 0, 0]) };
    const joint: Joint = { id, name: component.name, kind: 'revolute',
      a: { kind: 'origin', componentId: component.id, element: 'z' },
      b: { kind: 'origin', componentId: datum.id, element: 'z' }, fixedDatumId: datum.id,
      minValue: null, maxValue: null, suppressed: false };
    datums.push(datum);
    joints.push(joint);
    return joint;
  };
  const firstJoint = allocate(first, firstPose), secondJoint = allocate(second, { position: center, rotation });
  const toothRatio = secondDims.teeth / firstDims.teeth;
  const relation: MechanismGearCoupling = {
    id: nextCouplingId(document), kind: 'gear', jointAId: firstJoint.id, jointBId: secondJoint.id,
    ratio: exactExpressionValueFromNumber(-1 / toothRatio), phaseDeg: exactExpressionValueFromNumber(0),
    referenceAngleA: 0, suppressed: false,
  };
  const position: AssemblyComponent['placement']['position'] = [
    exactExpressionValueFromNumber(center[0]), exactExpressionValueFromNumber(center[1]),
    exactExpressionValueFromNumber(center[2]),
  ];
  const next: AssemblyDocument = { ...document, jointDatums: datums, joints,
    components: document.components.map(component => component.id === second.id
      ? { ...component, placement: { ...component.placement, position, rotation } } : component),
    mechanismCouplings: [...(document.mechanismCouplings ?? []), relation] };
  const firstFrames = fixedDatumJointFrames(next, firstJoint), secondFrames = fixedDatumJointFrames(next, secondJoint);
  const evaluated = evaluateMechanismCouplings(next);
  if (firstFrames === null || secondFrames === null || !evaluated.ok) return { ok: false, issue: 'constraints' };
  const frames = new Map([[firstJoint.id, firstFrames], [secondJoint.id, secondFrames]]);
  const seeds = new Map(placements);
  seeds.set(second.id, { position: center, rotation });
  if (!prepareMechanismCouplings({ couplings: evaluated.couplings.filter(({ id }) => id === relation.id),
    joints, placements: seeds, frames }).ok) return { ok: false, issue: 'constraints' };
  return { ok: true, document: next, centerDistance, toothRatio };
}

/** Seed the mesh angle on existing fixed supports and commit via the existing joint solver and saved relation. */
export function planSupportedSpurGearMesh(document: AssemblyDocument, ids: readonly [string, string],
  registry: CatalogRegistry, placements: ReadonlyMap<string, RigidPlacement>,
  frames: ReadonlyMap<string, JointFramePair>): MeshResult {
  const [firstId, secondId] = ids;
  const first = document.components.find((item) => item.id === firstId && !item.suppressed && item.visible);
  const second = document.components.find((item) => item.id === secondId && !item.suppressed && item.visible);
  if (first === undefined || second === undefined || first === second) return { ok: false, issue: 'source' };
  const firstDims = dimensions(first, registry), secondDims = dimensions(second, registry);
  if (firstDims === null || secondDims === null) return { ok: false, issue: 'source' };
  if (firstDims.module !== secondDims.module || firstDims.pressureAngle !== secondDims.pressureAngle
    || firstDims.addendum > secondDims.dedendum || secondDims.addendum > firstDims.dedendum) {
    return { ok: false, issue: 'module' };
  }

  if (freeGear(document, first) && freeGear(document, second)) {
    return planFreeSpurGearMesh(document, first, second, firstDims, secondDims, placements);
  }

  const firstSupport = support(document, first, placements, frames), secondSupport = support(document, second, placements, frames);
  if (first.fixed || second.fixed || firstSupport === null || secondSupport === null) return { ok: false, issue: 'supports' };
  if (hasConflicts(document, firstSupport, secondSupport)) return { ok: false, issue: 'constraints' };

  const alignment = dotVec3(firstSupport.axis, secondSupport.axis);
  const axialSign = Math.sign(alignment);
  const offset = subVec3(secondSupport.placement.position, firstSupport.placement.position);
  const axialOffset = dotVec3(firstSupport.axis, offset), secondFarFace = axialOffset + axialSign * secondDims.width;
  if (!withinMagnitude(Math.abs(alignment) - 1, GEOMETRY_TOLERANCE)
    || Math.min(firstDims.width, Math.max(axialOffset, secondFarFace)) <= Math.max(0, Math.min(axialOffset, secondFarFace))) {
    return { ok: false, issue: 'axes' };
  }
  const radial = subVec3(offset, scaleVec3(firstSupport.axis, axialOffset)), radialLength = lengthVec3(radial);
  const centerDistance = firstDims.module * (firstDims.teeth + secondDims.teeth) / 2;
  if (!withinMagnitude(radialLength - centerDistance, GEOMETRY_TOLERANCE)) return { ok: false, issue: 'centerDistance' };

  const firstContact = contactFraction(firstSupport, radial, firstDims);
  const secondContact = contactFraction(secondSupport, scaleVec3(radial, -1), secondDims);
  const angleOffset = secondContact - axialSign * (0.5 - firstContact);
  const turn = (angleOffset - Math.round(angleOffset)) * TAU / secondDims.teeth;
  const rotation = multiplyQuaternion(quaternionFromAxisAngle(secondSupport.axis, turn), secondSupport.placement.rotation);
  const seeds = new Map(placements);
  seeds.set(second.id, { ...secondSupport.placement, rotation });

  const toothRatio = secondDims.teeth / firstDims.teeth;
  const relation = coupling(document, firstSupport, secondSupport, toothRatio, axialSign, seeds);
  if (relation === null) return { ok: false, issue: 'constraints' };
  const next: AssemblyDocument = { ...document, components: document.components.map((component) => component.id === second.id
    ? { ...component, placement: { ...component.placement, rotation } } : component),
    mechanismCouplings: [...(document.mechanismCouplings ?? []), relation] };
  const evaluated = evaluateMechanismCouplings(next);
  if (!evaluated.ok || crossLevelCamDocumentFailure(next) !== null || crossLevelGearDocumentFailure(next) !== null
    || !prepareMechanismCouplings({ couplings: evaluated.couplings, joints: next.joints, placements: seeds, frames }).ok) {
    return { ok: false, issue: 'constraints' };
  }
  return { ok: true, document: next, centerDistance, toothRatio };
}
