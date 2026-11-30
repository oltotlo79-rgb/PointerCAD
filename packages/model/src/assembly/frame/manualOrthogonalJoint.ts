import { addExpression, evaluateExpression, expressionValueFromNumber } from '@pointercad/expression';

import { addVec3, isFiniteVec3, scaleVec3, subVec3, type Vec3 } from '../../sketch/vec3.js';
import { PRODUCT_CATALOG_REGISTRY } from '../catalog/registry.js';
import { buildCatalogItemPart, catalogItemRejection } from '../catalog/source.js';
import { nextComponentNameFor, placedPartName } from '../componentNames.js';
import { buildStandardPartFromSource } from '../standard/buildStandardPart.js';
import { rotateVector } from '../placementMath.js';
import type { AssemblyComponent, AssemblyDocument, Placement } from '../types.js';
import { componentReferenceCount } from './memberSplitMerge.js';
import { planOrthogonalJointPrecedence, type JointCutChange } from './orthogonalJointPrecedence.js';

export const MANUAL_ORTHOGONAL_JOINT_SCHEMA = 27;

export interface ManualOrthogonalEnd {
  readonly componentId: string;
  readonly end: 'start' | 'end';
  /** Distance from the axis intersection toward the far end when this member is inserted. */
  readonly setback: number;
}

export interface ManualOrthogonalJoint {
  readonly through: ManualOrthogonalEnd;
  readonly inserted: ManualOrthogonalEnd;
}

type EndGeometry = Parameters<typeof planOrthogonalJointPrecedence>[1];

function memberGeometry(document: AssemblyDocument, end: ManualOrthogonalEnd) {
  const component = document.components.find(({ id }) => id === end.componentId);
  if (!component || component.fixed || component.suppressed || component.rigidGroupId !== undefined || component.source.kind !== 'standardPart'
    || component.source.catalog !== 'catalogItem' || component.source.options.family !== 'aluminum-square-pipe'
    || [component.source.options.startMiter, component.source.options.endMiter].some((m) => m !== undefined && m !== 'none')
    || !Number.isFinite(end.setback) || end.setback <= 0) return null;
  const source = component.source;
  if (catalogItemRejection(source) !== null || buildCatalogItemPart(source) === null) return null;
  const savedLength = source.options.length;
  const length = savedLength === undefined ? null : evaluateExpression(savedLength);
  if (!length?.ok || !Number.isFinite(length.value.value) || length.value.value <= 0) return null;
  const start: Vec3 = [component.placement.position[0].value, component.placement.position[1].value,
    component.placement.position[2].value];
  if (component.placement.position.some((coordinate) => {
    const evaluated = evaluateExpression(coordinate.source);
    return !evaluated.ok || evaluated.value.value !== coordinate.value;
  })) return null;
  const direction = rotateVector(component.placement.rotation, [0, 0, 1]);
  const finish = addVec3(start, scaleVec3(direction, length.value.value));
  if (!isFiniteVec3(start) || !isFiniteVec3(finish)) return null;
  return { component, start, finish, direction, length: length.value };
}

function seatGeometry(end: ManualOrthogonalEnd, member: NonNullable<ReturnType<typeof memberGeometry>>,
  corner: Vec3): EndGeometry {
  const towardCorner = end.end === 'start' ? scaleVec3(member.direction, -1) : member.direction;
  return { componentId: end.componentId, start: member.start, end: member.finish, jointEnd: end.end,
    throughSeat: { point: corner, normal: towardCorner },
    insertedSeat: { point: addVec3(corner, scaleVec3(towardCorner, -end.setback)), normal: towardCorner },
    minimumLength: 0, maximumLength: Number.MAX_SAFE_INTEGER };
}

function nextComponent(member: NonNullable<ReturnType<typeof memberGeometry>>, length: number, origin: Vec3, names: Set<string>): AssemblyComponent | null {
  const { component } = member;
  if (component.source.kind !== 'standardPart') return null;
  const nextLength = addExpression(member.length, expressionValueFromNumber(length - member.length.value));
  const source = { ...component.source, options: { ...component.source.options, length: nextLength.source } };
  if (catalogItemRejection(source) !== null || buildCatalogItemPart(source) === null) return null;
  const delta = subVec3(origin, member.start);
  const old = component.placement.position;
  const position: Placement['position'] = [
    addExpression(old[0], expressionValueFromNumber(delta[0])),
    addExpression(old[1], expressionValueFromNumber(delta[1])),
    addExpression(old[2], expressionValueFromNumber(delta[2])),
  ];
  const nameSources = { registry: PRODUCT_CATALOG_REGISTRY, buildStandardPartFromSource };
  const name = nextComponentNameFor(component.name, {
    before: placedPartName(component.source, nameSources), after: placedPartName(source, nameSources),
  }, names);
  names.add(name);
  return { ...component, name, source, placement: { ...component.placement, position } };
}

function referencesPermit(document: AssemblyDocument, ids: readonly string[]): boolean {
  const touches = (value: unknown) => ids.some((id) => (JSON.stringify(value) ?? '').includes(JSON.stringify(id)));
  return componentReferenceCount({ ...document, manualOrthogonalJoints: [] }, ids) === 0
    && !(document.frameJoints ?? []).some(touches)
    && !(document.accessorySets ?? []).some(touches);
}

export interface ManualOrthogonalJointPlan {
  readonly cuts: readonly [JointCutChange, JointCutChange];
  readonly components: readonly [AssemblyComponent, AssemblyComponent];
}

/** Resolve and validate both builders, including when previewing without editing the document. */
export function planManualOrthogonalJoint(document: AssemblyDocument, joint: ManualOrthogonalJoint): ManualOrthogonalJointPlan | null {
  const ids = [joint.through.componentId, joint.inserted.componentId];
  if (!referencesPermit(document, ids)) return null;
  const through = memberGeometry(document, joint.through);
  const inserted = memberGeometry(document, joint.inserted);
  if (!through || !inserted) return null;
  const corner = joint.through.end === 'start' ? through.start : through.finish;
  const cuts = planOrthogonalJointPrecedence(corner, seatGeometry(joint.through, through, corner),
    seatGeometry(joint.inserted, inserted, corner));
  if (!cuts) return null;
  const names = new Set(document.components.map(({ name }) => name));
  const a = nextComponent(through, cuts[0].length, cuts[0].nextOrigin, names);
  const b = nextComponent(inserted, cuts[1].length, cuts[1].nextOrigin, names);
  return a && b ? { cuts, components: [a, b] } : null;
}

export function registerManualOrthogonalJoint(document: AssemblyDocument, joint: ManualOrthogonalJoint): AssemblyDocument | null {
  const joints = document.manualOrthogonalJoints ?? [];
  const ids = [joint.through.componentId, joint.inserted.componentId];
  if (joints.some((entry) => ids.includes(entry.through.componentId) || ids.includes(entry.inserted.componentId))
    || !planManualOrthogonalJoint(document, joint)) return null;
  return { ...document, schemaVersion: Math.max(document.schemaVersion, MANUAL_ORTHOGONAL_JOINT_SCHEMA),
    manualOrthogonalJoints: [...joints, joint] };
}

export function swapManualOrthogonalJoint(document: AssemblyDocument, joint: ManualOrthogonalJoint): AssemblyDocument | null {
  const joints = document.manualOrthogonalJoints ?? [];
  if (!joints.includes(joint)) return null;
  const plan = planManualOrthogonalJoint(document, joint);
  if (!plan) return null;
  const byId = new Map(plan.components.map((component) => [component.id, component]));
  return { ...document, components: document.components.map((component) => byId.get(component.id) ?? component),
    manualOrthogonalJoints: joints.map((entry) => entry === joint
      ? { through: joint.inserted, inserted: joint.through } : entry) };
}
