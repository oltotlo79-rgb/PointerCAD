import { evaluateExpression, expressionValueFromNumber } from '@pointercad/expression';
import {
  addVec3, assemblyExpressionContext, applyPlacementToDirection, applyPlacementToPoint, componentReferenceCount, createCatalogItemSource, crossVec3,
  dotVec3, findComponent, joinRigidGroup, lengthVec3, planMemberBulkEdit, planReplacement, placedFrameMembers,
  PRODUCT_CATALOG_REGISTRY, quaternionFromBasis, scaleVec3, subVec3, withinMagnitude,
  type AccessorySetRecord, type AssemblyComponent, type AssemblyDocument, type MateTarget, type ReplacementPlan, type RigidPlacement, type Vec3,
} from '@pointercad/model';

import type { AssemblyView } from '../store/assemblySlice.js';

const CAP = { family: 'pipe-frame-cap', item: 'p28-insert-cap-q28x28x3-mix' };
const FRAME = { family: 'pipe-frame', item: 'pipe-28-standard' };
const CASTER = { family: 't-slot-caster', item: 'insert-swivel-d75-w21-h101-e29-l47-steel-resin-rubber' };
const UP: Vec3 = [0, 0, 1];
const TOLERANCE = 1e-6;

function isChoice(component: AssemblyComponent, item: typeof CAP): boolean {
  return component.source.kind === 'standardPart' && component.source.catalog === 'catalogItem'
    && component.source.options.family === item.family && component.source.options.item === item.item;
}

export function isReplaceablePipeCap(component: AssemblyComponent): boolean {
  return component.visible && !component.suppressed && !component.fixed && isChoice(component, CAP);
}

function loaded(item: typeof CAP) {
  const family = PRODUCT_CATALOG_REGISTRY.loaded(item.family);
  const row = family?.rows.find(candidate => candidate.key === item.item);
  return family === undefined || row === undefined ? null : { family, row };
}

function hasPlainEnds(source: AssemblyComponent['source']): boolean {
  return source.kind === 'standardPart' && [source.options.startMiter, source.options.endMiter]
    .every(value => value === undefined || value === 'none');
}

function unchangedAuthoredPose(component: AssemblyComponent, pose: RigidPlacement): boolean {
  const [x, y, z] = component.placement.position;
  return withinMagnitude(lengthVec3(subVec3(pose.position, [x.value, y.value, z.value])), TOLERANCE)
    && pose.rotation.every((value, axis) => withinMagnitude(value - component.placement.rotation[axis], TOLERANCE));
}

function unaffectedOriginConstraint(targets: readonly MateTarget[], cap: string, host: string): boolean {
  return targets.some(target => target.componentId === host) && targets.every(target => target.componentId !== cap
    && (target.componentId !== host || target.kind === 'origin'));
}

function protectedFoot(document: AssemblyDocument, cap: AssemblyComponent, host: AssemblyComponent, bottom: 'start' | 'end'): boolean {
  const remaining = bottom === 'start' ? document : { ...document,
    mates: document.mates.filter(mate => !unaffectedOriginConstraint([mate.a, mate.b], cap.id, host.id)),
    joints: document.joints.filter(joint => !unaffectedOriginConstraint([joint.a, joint.b], cap.id, host.id)),
  };
  if (componentReferenceCount(remaining, [host.id, cap.id]) !== 0) return true;
  if (cap.rigidGroupId !== undefined && cap.rigidGroupId !== host.rigidGroupId) return true;
  return document.frameJoints?.some(record => record.members.some(member => member.componentId === cap.id
    || (member.componentId === host.id && (member.part === bottom || member.part === 'side')))
    || record.bracket.componentId === cap.id || record.fastenerIds.includes(cap.id)) === true;
}

function retainedCapSets(document: AssemblyDocument, capId: string, hostId: string, bottom: 'start' | 'end'):
  readonly AccessorySetRecord[] | null {
  const affectedRole = bottom === 'start' ? 'startCap' : 'endCap';
  const remaining = [];
  let removed = false;
  for (const record of document.accessorySets ?? []) {
    const containsCap = record.accessories.some(entry => entry.componentId === capId);
    if (record.hostComponentId === capId || record.accessories.some(entry => entry.componentId === hostId)) return null;
    if (record.hostComponentId !== hostId) {
      if (containsCap) return null;
      remaining.push(record);
      continue;
    }
    if (record.setId !== 'frame-end-caps' || record.accessories.length === 0 || record.accessories.length > 2
      || new Set(record.accessories.map(entry => entry.role)).size !== record.accessories.length
      || new Set(record.accessories.map(entry => entry.componentId)).size !== record.accessories.length
      || record.accessories.some(entry => entry.role !== 'startCap' && entry.role !== 'endCap')) return null;
    const recordedEnds = record.accessories.length === 2 ? 'both' : record.accessories[0].role === 'startCap' ? 'start' : 'end';
    if (record.choices.ends !== recordedEnds) return null;
    const affected = record.accessories.find(entry => entry.role === affectedRole);
    if (affected === undefined) {
      if (containsCap) return null;
      remaining.push(record);
      continue;
    }
    if (removed || affected.componentId !== capId || record.choices.itemKey !== CAP.item
      || ![bottom, 'both'].includes(record.choices.ends)) return null;
    removed = true;
    const accessories = record.accessories.filter(entry => entry !== affected);
    if (accessories.length > 0) remaining.push({ ...record, accessories,
      choices: { ...record.choices, ends: bottom === 'start' ? 'end' as const : 'start' as const } });
  }
  return remaining;
}

interface CapSeat {
  readonly center: Vec3;
  readonly outer: Vec3;
  readonly horizontal: Vec3;
}

function capSeat(pose: RigidPlacement, cover: number): CapSeat | null {
  const vertical = dotVec3(applyPlacementToDirection(pose, UP), UP);
  if (!withinMagnitude(Math.abs(vertical) - 1, TOLERANCE)) return null;
  const far = applyPlacementToPoint(pose, [0, 0, cover]);
  const endpoints = vertical > 0 ? [far, pose.position] : [pose.position, far];
  return { center: endpoints[0], outer: endpoints[1], horizontal: applyPlacementToDirection(pose, [1, 0, 0]) };
}

function mountedFrame(document: AssemblyDocument, view: AssemblyView, cap: AssemblyComponent, seat: CapSeat) {
  const matches = placedFrameMembers(document, view.resolved.placements).flatMap(member => {
    const host = findComponent(document, member.componentId);
    const pose = view.resolved.placements.get(member.componentId);
    const axis = subVec3(member.end, member.start);
    const length = lengthVec3(axis);
    if (host === undefined || pose === undefined || !isChoice(host, FRAME) || !Number.isFinite(length) || length <= 0) return [];
    const aligned = axis[2] / length;
    if (!withinMagnitude(Math.abs(aligned) - 1, TOLERANCE)) return [];
    const bottom: 'start' | 'end' = aligned > 0 ? 'start' : 'end';
    if (!withinMagnitude(lengthVec3(subVec3(member[bottom], seat.center)), TOLERANCE)) return [];
    return [{ host, pose, bottom, length, aligned: [member.xAxis, member.yAxis].some(vector => withinMagnitude(Math.abs(dotVec3(vector, seat.horizontal)) - 1, TOLERANCE)) }];
  });
  if (matches.length !== 1) return null;
  const match = matches[0];
  if (!match.aligned || (match.host.fixed && match.bottom === 'start')
    || !hasPlainEnds(match.host.source) || !unchangedAuthoredPose(match.host, match.pose)
    || protectedFoot(document, cap, match.host, match.bottom)) return null;
  return match;
}

function xyz(point: Vec3): AssemblyComponent['placement']['position'] {
  return [expressionValueFromNumber(point[0]), expressionValueFromNumber(point[1]), expressionValueFromNumber(point[2])];
}

export interface EndCapCasterPlan {
  readonly replacement: ReplacementPlan;
  readonly previousLength: number;
  readonly nextLength: number;
}

export async function ensureEndCapCasterInputs(): Promise<void> {
  await PRODUCT_CATALOG_REGISTRY.ensure([CAP.family, FRAME.family, CASTER.family]);
}

/** Keep the old cap's outside at the new frame end; the caster seat starts at that end. */
export function planEndCapCasterReplacement(document: AssemblyDocument, view: AssemblyView, capId: string): EndCapCasterPlan | null {
  const cap = findComponent(document, capId);
  const capPose = view.resolved.placements.get(capId);
  if (view.sourceDocument !== document || cap === undefined || capPose === undefined || !isReplaceablePipeCap(cap)
    || !unchangedAuthoredPose(cap, capPose)) return null;
  const capData = loaded(CAP), caster = loaded(CASTER);
  const cover = capData?.row.dims.height ?? NaN, seatHeight = caster?.row.dims.height ?? NaN;
  if (capData === null || caster === null || !Number.isFinite(cover) || !(cover > 0)
    || !Number.isFinite(seatHeight) || !(seatHeight > 0)) return null;
  const seat = capSeat(capPose, cover);
  if (seat === null) return null;
  const mount = mountedFrame(document, view, cap, seat);
  if (mount === null) return null;
  const { host, bottom, length } = mount;
  const accessorySets = retainedCapSets(document, capId, host.id, bottom);
  if (accessorySets === null || host.source.kind !== 'standardPart') return null;
  const sourceLength = host.source.options.length;
  if (sourceLength === undefined) return null;
  const adjustment = expressionValueFromNumber(cover).source;
  const lengthSource = `(${sourceLength}) + ${adjustment}`;
  const evaluatedLength = evaluateExpression(lengthSource);
  if (!evaluatedLength.ok || !withinMagnitude(evaluatedLength.value.value - length - cover, TOLERANCE)) return null;
  const nextLength = evaluatedLength.value.value;
  const resized = planMemberBulkEdit(document, [host.id], { length: lengthSource });
  if (!resized.ok || resized.entries.length !== 1) return null;
  const source = createCatalogItemSource(caster.family, caster.row, {});
  const rotation = quaternionFromBasis(seat.horizontal, crossVec3(UP, seat.horizontal), UP, TOLERANCE);
  if (rotation === null || caster.family.build(caster.row, {}) === null) return null;
  const replacement = planReplacement(document, capId, source, { bodies: [] },
    { before: capData.family.partName(capData.row, {}), after: caster.family.partName(caster.row, {}) });
  if (replacement === null || replacement.affectedCount !== 0) return null;
  const entry = resized.entries[0];
  const z = evaluateExpression(`(${host.placement.position[2].source}) - ${adjustment}`, assemblyExpressionContext(document));
  if (bottom === 'start' && (!z.ok || !withinMagnitude(z.value.value - seat.outer[2], TOLERANCE))) return null;
  const components = replacement.after.components.map(component => {
    if (component.id === capId) return { ...component, materialId: caster.row.densityMaterialId,
      placement: { position: xyz(addVec3(seat.outer, scaleVec3(UP, -seatHeight))), rotation } };
    if (component.id !== host.id) return component;
    const position = bottom === 'end' || !z.ok ? host.placement.position
      : [host.placement.position[0], host.placement.position[1], z.value] as const;
    return { ...component, source: entry.nextSource, name: entry.nextName, placement: { ...host.placement, position } };
  });
  // affectedCount 0: no mate or joint refers to the cap, so the document keeps its own arrays (planReplacement maps them).
  const after = joinRigidGroup({ ...replacement.after, mates: document.mates, joints: document.joints, components,
    ...(document.accessorySets === undefined ? {} : { accessorySets }) }, [host.id, capId]);
  return { replacement: { ...replacement, after }, previousLength: length, nextLength };
}
