import { withinMagnitude } from '../numericTolerance.js';
import { exactExpressionValueFromNumber, expressionValueFromNumber } from '@pointercad/expression';
import type { SubShapeRef } from '../geometry/subShapeRef.js';
import type { MateSubShapeGeometry, SolidBody } from '../kernelBridge.js';
import type { PartDocument } from '../part/types.js';
import { addComponent, createComponentFor } from './assemblyEdit.js';
import { ASSEMBLY_SCHEMA_VERSION, createAssemblyDocument } from './createAssemblyDocument.js';
import type { FaceResolution, ModeledThreadGroupPick, ModeledThreadResolution } from './fastening/bindHoleSelection.js';
import { PLACEMENT_QUATERNION_TOLERANCE, rigidPlacementOf, validPlacement } from './fastening/frames.js';
import { FASTENING_LENGTH_TOLERANCE_MM } from './fastening/types.js';
import { resolveJointOccurrence, type JointOccurrenceInputs, type JointOccurrencePath,
  type JointOccurrenceView, type ResolvedJointOccurrence } from './jointOccurrence.js';
import { canonicalTextOf } from './partLibrary.js';
import { removeWeldBeadsForReplacement } from './welding/weldReplacementRemoval.js';
import { applyWeldConstraintSuspension, planWeldConstraintSuspension, preservesWeldConstraints,
  type WeldConstraintSuspensionChoice, type WeldConstraintSuspensionPlan, type WeldConstraintRef,
} from './welding/weldConstraintSuspension.js';
import { composePlacement, normalizeQuaternion, type RigidPlacement } from './placementMath.js';
import { joinRigidGroup, relativePlacement, rigidGroupAnchor, rigidGroupMemberIds, rigidGroupsOf } from './rigidGroups.js';
import type { AssemblyComponent, AssemblyDocument, JointOccurrenceConnection, Placement } from './types.js';

/** All geometry callbacks use the actual leaf, never the transient planner ID. */
export interface JointOccurrenceCommandContext {
  readonly inputs: JointOccurrenceInputs;
  readonly view: JointOccurrenceView;
  readonly partDocument: (occurrence: ResolvedJointOccurrence) => PartDocument | null;
  readonly resolveFace: (occurrence: ResolvedJointOccurrence, ref: SubShapeRef) => FaceResolution;
  readonly resolveWeldGeometry: (occurrence: ResolvedJointOccurrence, ref: SubShapeRef) => MateSubShapeGeometry | null;
  readonly bodiesOf: (occurrence: ResolvedJointOccurrence) => readonly SolidBody[] | null;
  readonly resolveModeledThread?: (occurrence: ResolvedJointOccurrence, group: ModeledThreadGroupPick) => ModeledThreadResolution;
  readonly weldConstraintChoice?: WeldConstraintSuspensionChoice;
}

export interface JointOccurrencePair {
  readonly first: ResolvedJointOccurrence;
  readonly second: ResolvedJointOccurrence;
  /** Ephemeral planner inputs only. Never install this document into the store. */
  readonly geometryDocument: AssemblyDocument;
  readonly revisions: ReadonlyMap<string, string>;
  /**
   * W-05: root owners (and their rigid-group members) whose saved placement differs from the solved one. The commit
   * writes these solved placements in the same document as the inserted parts, so the new rigid union keeps the
   * solved pose on the next solve and one undo removes both. Empty when every saved placement already matches.
   */
  readonly ownerPlacements: ReadonlyMap<string, Placement>;
  readonly weldSuspension?: { readonly document: AssemblyDocument; readonly suspended: readonly WeldConstraintRef[] };
}

export type JointOccurrenceCommandFailure =
  | 'occurrence-unavailable' | 'same-occurrence' | 'same-owner-unsupported'
  | 'owner-unavailable' | 'owner-constrained'
  | 'preview-changed' | 'invalid-generated-components';

export type JointOccurrencePairResult = { readonly ok: true; readonly pair: JointOccurrencePair }
  | { readonly ok: false; readonly reason: JointOccurrenceCommandFailure; readonly conflictPlan?: WeldConstraintSuspensionPlan };

export interface JointOccurrencePreviewStamp {
  readonly source: JointOccurrenceInputs;
  readonly identity: string;
}

function storedWorld(occurrence: ResolvedJointOccurrence): Placement {
  const { position, rotation } = occurrence.worldPlacement;
  return { position: [expressionValueFromNumber(position[0]), expressionValueFromNumber(position[1]),
    expressionValueFromNumber(position[2])], rotation };
}

/**
 * The saved placement to write so it equals the solved one (W-05), or null when they already agree within the
 * placement tolerances. Axes and the rotation that already agree keep their saved expressions.
 */
function solvedPlacementToStore(placement: Placement, solved: RigidPlacement): Placement | null {
  const stored = rigidPlacementOf(placement);
  const rotationDifference = Math.min(...[1, -1].map(sign => Math.max(...stored.rotation
    .map((value, index) => Math.abs(value - sign * (solved.rotation[index] ?? NaN))))));
  const positionAgrees = stored.position.map((value, index) =>
    withinMagnitude(value - (solved.position[index] ?? NaN), FASTENING_LENGTH_TOLERANCE_MM));
  const rotationAgrees = Number.isFinite(rotationDifference) && rotationDifference <= PLACEMENT_QUATERNION_TOLERANCE;
  if (positionAgrees.every(Boolean) && rotationAgrees) return null;
  const axis = (index: 0 | 1 | 2) => positionAgrees[index] === true ? placement.position[index]
    : exactExpressionValueFromNumber(solved.position[index]);
  return { position: [axis(0), axis(1), axis(2)], rotation: rotationAgrees ? placement.rotation : normalizeQuaternion(solved.rotation) };
}

function geometryComponent(occurrence: ResolvedJointOccurrence): AssemblyComponent {
  return { id: occurrence.occurrenceKey, name: occurrence.leafComponent.name,
    source: occurrence.leafComponent.source, placement: storedWorld(occurrence),
    fixed: true, visible: true, suppressed: false };
}

/** Zero-motion insertion only. Existing flat commands retain their alignment route. */
export function prepareJointOccurrencePair(context: JointOccurrenceCommandContext,
  firstPath: JointOccurrencePath, secondPath: JointOccurrencePath): JointOccurrencePairResult {
  return prepareOccurrencePair(context, firstPath, secondPath, 'insert');
}

/** Creation of a weld may use an explicitly selected set of current constraint rows. */
export function prepareWeldOccurrencePair(context: JointOccurrenceCommandContext,
  firstPath: JointOccurrencePath, secondPath: JointOccurrencePath): JointOccurrencePairResult {
  return prepareOccurrencePair(context, firstPath, secondPath, 'weld');
}

/** Geometry for an existing weld. Its validated group is reused, so this cannot join separate owners. */
export function prepareExistingWeldPair(context: JointOccurrenceCommandContext,
  firstPath: JointOccurrencePath, secondPath: JointOccurrencePath): JointOccurrencePairResult {
  return prepareOccurrencePair(context, firstPath, secondPath, 'replace');
}

function prepareOccurrencePair(context: JointOccurrenceCommandContext, firstPath: JointOccurrencePath,
  secondPath: JointOccurrencePath, operation: 'insert' | 'replace' | 'weld'): JointOccurrencePairResult {
  const first = resolveJointOccurrence(context.inputs, firstPath, context.view);
  const second = resolveJointOccurrence(context.inputs, secondPath, context.view);
  if (!first.ok || !second.ok) return { ok: false, reason: 'occurrence-unavailable' };
  const a = first.occurrence, b = second.occurrence;
  if (a.occurrenceKey === b.occurrenceKey) return { ok: false, reason: 'same-occurrence' };
  if (a.motionOwnerId === b.motionOwnerId) return { ok: false, reason: 'same-owner-unsupported' };
  const document = context.inputs.document;
  const owners = new Set([a.motionOwnerId, b.motionOwnerId]
    .flatMap(id => rigidGroupMemberIds(document, id)));
  const ownerPlacements = new Map<string, Placement>();
  for (const id of owners) {
    const matches = document.components.filter(component => component.id === id);
    const component = matches[0], solved = context.view.resolved.placements.get(id);
    if (matches.length !== 1 || component === undefined || component.suppressed || solved === undefined
        || !validPlacement(component.placement)) {
      return { ok: false, reason: 'owner-unavailable' };
    }
    // Rigid-group offsets are derived from saved root placements. Inserting at a different solved root pose would jump
    // on the next solve, so the commit writes the solved pose into the saved placement first (W-05. It was refused).
    const written = operation === 'replace' ? null : solvedPlacementToStore(component.placement, solved);
    if (written !== null) ownerPlacements.set(id, written);
  }
  // A new rigid union can remove a mechanism degree of freedom even without movement.
  // This bounded route refuses affected constraints instead of dropping them.
  if (operation === 'insert' && [...document.mates, ...document.joints].some(entry => !entry.suppressed
      && (owners.has(entry.a.componentId) || owners.has(entry.b.componentId)))) {
    return { ok: false, reason: 'owner-constrained' };
  }
  const weld = operation === 'weld' ? checkedWeldSuspension(context, [a.motionOwnerId, b.motionOwnerId]) : null;
  if (weld !== null && !weld.ok) return weld;
  const revisions = new Map(context.inputs.library.partFiles.map(file => [file.ref,
    `${file.contentHash}:${file.attachmentsDigest}`]));
  const geometryDocument = { ...createAssemblyDocument('joint geometry evaluation'),
    components: [geometryComponent(a), geometryComponent(b)] };
  return { ok: true, pair: { first: a, second: b, geometryDocument, revisions, ownerPlacements,
    ...(weld === null || weld.suspended.length === 0 ? {} : { weldSuspension: weld }) } };
}

function checkedWeldSuspension(context: JointOccurrenceCommandContext, owners: readonly [string, string]) {
  const document = context.inputs.document;
  const conflictPlan = planWeldConstraintSuspension(document, owners);
  const approved = applyWeldConstraintSuspension(document, owners, context.weldConstraintChoice);
  if (approved.ok) return approved;
  if (conflictPlan === null) return { ok: false as const, reason: 'owner-unavailable' as const };
  return { ok: false as const, reason: 'owner-constrained' as const, conflictPlan };
}

/** The document with the pair's owners at their solved placements (W-05). The same document when none differ. */
function withOwnerPlacements(document: AssemblyDocument, pair: JointOccurrencePair): AssemblyDocument {
  if (pair.ownerPlacements.size === 0) return document;
  return { ...document, components: document.components.map(component => {
    const placement = pair.ownerPlacements.get(component.id);
    return placement === undefined ? component : { ...component, placement };
  }) };
}

export function occurrenceForGeometryComponent(pair: JointOccurrencePair, component: AssemblyComponent): ResolvedJointOccurrence | null {
  return component.id === pair.first.occurrenceKey ? pair.first
    : component.id === pair.second.occurrenceKey ? pair.second : null;
}

export function jointOccurrenceStamp(context: JointOccurrenceCommandContext,
  pair: JointOccurrencePair, plan: unknown): JointOccurrencePreviewStamp {
  return { source: context.inputs, identity: canonicalTextOf({ paths: [pair.first.path, pair.second.path],
    sources: [pair.first.sourceKey, pair.second.sourceKey],
    placements: [pair.first.worldPlacement, pair.second.worldPlacement], plan,
    ...(pair.weldSuspension === undefined ? {} : { suspended: pair.weldSuspension.suspended }) }) };
}

export function sameJointOccurrencePreview(a: JointOccurrencePreviewStamp, b: JointOccurrencePreviewStamp): boolean {
  return a.source.document === b.source.document && a.source.library === b.source.library
    && a.source.subAssemblies === b.source.subAssemblies && a.identity === b.identity;
}

export type CommitJointOccurrenceResult =
  | { readonly ok: true; readonly document: AssemblyDocument; readonly componentIds: readonly string[];
      readonly connection: JointOccurrenceConnection }
  | { readonly ok: false; readonly document: AssemblyDocument; readonly reason: JointOccurrenceCommandFailure };

/** Copy only validated generated components into the real owner; transient IDs
 * and the evaluation document never become assembly ownership or endpoint IDs.
 */
export function appendJointOccurrenceComponents(context: JointOccurrenceCommandContext, pair: JointOccurrencePair,
  staged: AssemblyDocument, generatedIds: readonly string[], kind: 'bolt' | 'weld'): CommitJointOccurrenceResult {
  const document = context.inputs.document;
  const checked = (kind === 'weld' ? prepareWeldOccurrencePair : prepareJointOccurrencePair)(context, pair.first.path, pair.second.path);
  if (!checked.ok) return { ok: false, document, reason: checked.reason };
  if (!sameJointOccurrencePreview(jointOccurrenceStamp(context, pair, null),
    jointOccurrenceStamp(context, checked.pair, null))) return { ok: false, document, reason: 'preview-changed' };
  if (generatedIds.length === 0 || new Set(generatedIds).size !== generatedIds.length) {
    return { ok: false, document, reason: 'invalid-generated-components' };
  }
  // The checked pair's solved owner placements go into the same document (W-05), before the generated parts join them.
  const afterSuspension = checked.pair.weldSuspension?.document ?? document;
  let next = withOwnerPlacements(afterSuspension, checked.pair);
  const componentIds: string[] = [];
  for (const id of generatedIds) {
    const matches = staged.components.filter(component => component.id === id);
    const component = matches[0];
    if (matches.length !== 1 || component === undefined || component.source.kind !== 'standardPart'
        || id === pair.first.occurrenceKey || id === pair.second.occurrenceKey) {
      return { ok: false, document, reason: 'invalid-generated-components' };
    }
    const created = createComponentFor(next, component.source,
      { partName: component.name, placement: component.placement });
    const actual = component.materialId === undefined ? created : { ...created, materialId: component.materialId };
    next = addComponent(next, actual);
    componentIds.push(actual.id);
  }
  const connection: JointOccurrenceConnection = { kind, firstPath: [...pair.first.path],
    secondPath: [...pair.second.path], componentIds };
  next = joinRigidGroup(next, [pair.first.motionOwnerId, pair.second.motionOwnerId, ...componentIds]);
  if (kind === 'weld' && !preservesWeldConstraints(afterSuspension, next)) {
    return { ok: false, document, reason: 'invalid-generated-components' };
  }
  return { ok: true, document: { ...next,
    schemaVersion: Math.max(document.schemaVersion, ASSEMBLY_SCHEMA_VERSION),
    jointOccurrenceConnections: [...(document.jointOccurrenceConnections ?? []), connection] }, componentIds, connection };
}

/** The exact numeric pose of a computed bead or rigid-group basis, with no change to other objects. */
export function storedWeldPose({ position, rotation }: RigidPlacement): Placement {
  return { position: [exactExpressionValueFromNumber(position[0]), exactExpressionValueFromNumber(position[1]),
    exactExpressionValueFromNumber(position[2])], rotation };
}

function replacementWeldBasis(context: JointOccurrenceCommandContext, pair: JointOccurrencePair, previous: JointOccurrenceConnection) {
  const document = context.inputs.document;
  const old = new Set(previous.componentIds);
  const first = document.components.find(component => component.id === pair.first.motionOwnerId);
  const second = document.components.find(component => component.id === pair.second.motionOwnerId);
  const group = first?.rigidGroupId;
  if (group === undefined || group === '' || second?.rigidGroupId !== group || old.size === 0 || old.size !== previous.componentIds.length) return null;
  const members = rigidGroupsOf(document).get(group);
  if (members === undefined || [...old].some(id => !members.some(member => member.id === id && !member.fixed))) return null;
  const anchor = rigidGroupAnchor(members);
  const current = anchor === undefined ? undefined : context.view.resolved.placements.get(anchor.id);
  if (anchor === undefined || current === undefined || old.has(anchor.id) || !validPlacement(anchor.placement)
    || ![...current.position, ...current.rotation].every(Number.isFinite)
    || !validPlacement(storedWeldPose(current))) return null;
  const stored = rigidPlacementOf(anchor.placement);
  const unchanged = stored.position.every((value, axis) => value === current.position[axis])
    && [1, -1].some(sign => stored.rotation.every((value, axis) => value === sign * current.rotation[axis]));
  const fromSolved = (placement: Placement): Placement => unchanged ? placement
    : storedWeldPose(composePlacement(stored, relativePlacement(current, rigidPlacementOf(placement))));
  return { group, old, fromSolved, previous };
}

function installReplacementBeads(document: AssemblyDocument, basis: NonNullable<ReturnType<typeof replacementWeldBasis>>,
  staged: AssemblyDocument, generatedIds: readonly string[]) {
  if (generatedIds.length === 0 || new Set(generatedIds).size !== generatedIds.length) return null;
  let next = document;
  const componentIds: string[] = [];
  for (const id of generatedIds) {
    const matches = staged.components.filter(component => component.id === id);
    const candidate = matches[0];
    if (matches.length !== 1 || candidate.source.kind !== 'standardPart' || !validPlacement(candidate.placement)) return null;
    const placement = basis.fromSolved(candidate.placement);
    if (!validPlacement(placement)) return null;
    const created = createComponentFor(next, candidate.source, { partName: candidate.name, placement });
    next = addComponent(next, { ...created, rigidGroupId: basis.group,
      ...(candidate.materialId === undefined ? {} : { materialId: candidate.materialId }) });
    componentIds.push(created.id);
  }
  const edited = removeWeldBeadsForReplacement(next, [...basis.old], basis.previous);
  return edited === null ? null : { next: edited, componentIds };
}

/** Replace only the generated pieces of an already proved weld. The owner and its constraints stay untouched. */
export function replaceJointOccurrenceWeld(context: JointOccurrenceCommandContext, pair: JointOccurrencePair,
  staged: AssemblyDocument, generatedIds: readonly string[], connectionIndex: number): CommitJointOccurrenceResult {
  const document = context.inputs.document;
  const previous = document.jointOccurrenceConnections?.[connectionIndex];
  const checked = prepareExistingWeldPair(context, pair.first.path, pair.second.path);
  if (!checked.ok) return { ok: false, document, reason: checked.reason };
  if (previous?.kind !== 'weld' || canonicalTextOf([previous.firstPath, previous.secondPath]) !== canonicalTextOf([pair.first.path, pair.second.path])
    || !sameJointOccurrencePreview(jointOccurrenceStamp(context, pair, null), jointOccurrenceStamp(context, checked.pair, null))) {
    return { ok: false, document, reason: 'preview-changed' };
  }
  const basis = replacementWeldBasis(context, pair, previous);
  const result = basis === null ? null : installReplacementBeads(document, basis, staged, generatedIds);
  if (result === null) return { ok: false, document, reason: 'owner-unavailable' };
  const { next, componentIds } = result;
  const connection = { ...previous, componentIds };
  return { ok: true, connection, componentIds, document: { ...next,
    mates: document.mates, joints: document.joints, schemaVersion: Math.max(document.schemaVersion, ASSEMBLY_SCHEMA_VERSION),
    jointOccurrenceConnections: (document.jointOccurrenceConnections ?? []).map((row, index) => index === connectionIndex ? connection : row) } };
}
