/**
 * 利用者が画面で選んだ面・辺を、いまの形へ結び付けて溶接の選択を作る。
 *
 * 選んだ時の参照(指紋)は「どの面・辺か」を指すだけで、位置・向き・長さの正本にしない。重心・法線・辺の
 * 中点・向き・長さは、現在のボディで選び直した部分形状から読む(締結の `bindHoleSelection` と同じ考え)。
 * 選び直せない・平面でない・直線でない・辺が1つ目の部品のものでない選択は、理由を添えて断る。
 */

import type { SubShapeRef } from '../../geometry/subShapeRef.js';
import type { MateSubShapeGeometry } from '../../kernelBridge.js';
import { findComponent } from '../assemblyEdit.js';
import type { AssemblyComponent, AssemblyDocument, JointOccurrenceConnection } from '../types.js';
import { componentSourceKey, validPlacement } from '../fastening/frames.js';
import type { FilletWeldRejection, WeldEdgeSelection, WeldFaceSelection } from './types.js';
import type { FilletWeldPlan, FilletWeldRequest } from './types.js';
import type { JointOccurrencePath } from '../jointOccurrence.js';
import { canonicalTextOf, type PartLibrary } from '../partLibrary.js';
import { withinMagnitude } from '../../numericTolerance.js';
import { bodyWeldOccurrenceScope, occurrenceEditScope } from './isolatedWeldScope.js';
import { installOccurrenceBodyWeld, prepareOccurrenceBodyWeld, sameWeldOccurrence } from './occurrenceBodyWeld.js';
import { appendJointOccurrenceComponents, jointOccurrenceStamp, occurrenceForGeometryComponent,
  prepareExistingWeldPair, prepareWeldOccurrencePair, replaceJointOccurrenceWeld, sameJointOccurrencePreview,
  storedWeldPose, type CommitJointOccurrenceResult,
  type JointOccurrenceCommandContext, type JointOccurrenceCommandFailure,
  type JointOccurrencePreviewStamp } from '../jointOccurrenceSelection.js';
import { nextWeldId, planFilletWeld, planFilletWeldEdit, weldSegmentsOf, type FilletWeldEditRequest } from './planFilletWeld.js';
import { applyFilletWeld, weldSegmentPlacement } from './applyFilletWeld.js';
import { buildFilletWeldPart, createFilletWeldSource, filletWeldLegs, filletWeldSegmentOptions } from './filletWeldPart.js';
import { WELD_DIRECTION_TOLERANCE, WELD_LENGTH_TOLERANCE_MM } from './types.js';
import type { WeldConstraintSuspensionPlan } from './weldConstraintSuspension.js';

/** 画面で選んだ部分形状(部品と参照)。 */
export interface FilletWeldPick {
  readonly componentId: string;
  readonly ref: SubShapeRef;
}

/** 置いた部品のいまの形で参照を選び直す口。見つからない・曖昧なら `null`。 */
export type WeldGeometryResolver = (component: AssemblyComponent, reference: SubShapeRef) => MateSubShapeGeometry | null;

interface FilletWeldPicks {
  readonly first: FilletWeldPick;
  readonly edge: FilletWeldPick;
  readonly second: FilletWeldPick;
}

export type BoundFilletWeldSelection =
  | { readonly ok: true; readonly first: WeldFaceSelection; readonly edge: WeldEdgeSelection; readonly second: WeldFaceSelection }
  | { readonly ok: false; readonly rejections: readonly FilletWeldRejection[] };

function current(
  document: AssemblyDocument, pick: FilletWeldPick, resolve: WeldGeometryResolver,
): { readonly component: AssemblyComponent; readonly geometry: MateSubShapeGeometry } | FilletWeldRejection {
  const component = findComponent(document, pick.componentId);
  if (component === undefined) return { code: 'componentMissing', detail: { componentId: pick.componentId } };
  const geometry = resolve(component, pick.ref);
  return geometry === null ? { code: 'selectionNotFound', detail: { componentId: pick.componentId } } : { component, geometry };
}

function face(
  document: AssemblyDocument, pick: FilletWeldPick, resolve: WeldGeometryResolver, partRevisions: ReadonlyMap<string, string>,
  allowCylinder = false,
): WeldFaceSelection | FilletWeldRejection {
  const found = current(document, pick, resolve);
  if ('code' in found) return found;
  const { component, geometry } = found;
  if (allowCylinder && geometry.kind === 'face' && geometry.surfaceKind === 'cylinder' && geometry.axis !== null
    && geometry.axisOrigin != null && geometry.cylinderSpan != null && typeof geometry.cylinderExterior === 'boolean'
    && geometry.radius !== null && Number.isFinite(geometry.radius) && geometry.radius > 0) {
    return {
      componentId: component.id, sourceKey: componentSourceKey(component, partRevisions) ?? '',
      face: { ...pick.ref, fingerprint: { kind: 'face', surfaceKind: 'cylinder', area: geometry.area,
        position: geometry.position, axis: geometry.axis, radius: geometry.radius } },
      centroid: geometry.position, normal: null,
    };
  }
  if (geometry.kind !== 'face' || geometry.surfaceKind !== 'plane' || geometry.axis === null) {
    return { code: 'faceNotPlanar', detail: { componentId: component.id } };
  }
  return {
    componentId: component.id, sourceKey: componentSourceKey(component, partRevisions) ?? '',
    face: { ...pick.ref, fingerprint: { kind: 'face', surfaceKind: 'plane', area: geometry.area, position: geometry.position,
      axis: geometry.axis, radius: null } },
    centroid: geometry.position, normal: geometry.axis,
  };
}

/** 選んだ3つ(1つ目の面・その部品の辺・2つ目の面)を、いまの形の値で溶接の選択にする。 */
export function bindFilletWeldSelection(
  document: AssemblyDocument, picks: FilletWeldPicks, resolve: WeldGeometryResolver,
  partRevisions: ReadonlyMap<string, string>,
): BoundFilletWeldSelection {
  const rejections: FilletWeldRejection[] = [];
  const first = face(document, picks.first, resolve, partRevisions);
  const second = face(document, picks.second, resolve, partRevisions, true);
  if ('code' in first) rejections.push(first);
  if ('code' in second) rejections.push(second);
  let edge: WeldEdgeSelection | null = null;
  // 辺が1つ目の部品のものかは、1つ目の部品が今もある時だけ比べる(無い部品との比較は理由にならない。
  // その時は componentMissing だけを返し、辺そのものは別の理由が無いかを確かめる)。
  const firstExists = findComponent(document, picks.first.componentId) !== undefined;
  if (firstExists && picks.edge.componentId !== picks.first.componentId) {
    rejections.push({ code: 'edgeNotOnFirstComponent', detail: { componentId: picks.edge.componentId } });
  } else {
    const found = current(document, picks.edge, resolve);
    // 同じ束縛を確かめてから使う(別名へ写すと向きの null が絞り込まれない)。
    const geometry = 'code' in found ? null : found.geometry;
    if ('code' in found) rejections.push(found);
    else if (geometry === null || geometry.kind !== 'edge' || geometry.curveKind !== 'line' || geometry.axis === null) {
      rejections.push({ code: 'edgeNotStraight', detail: { componentId: picks.edge.componentId } });
    } else {
      edge = {
        edge: { ...picks.edge.ref, fingerprint: { kind: 'edge', curveKind: 'line', length: geometry.length,
          position: geometry.position, axis: geometry.axis, radius: null } },
        midpoint: geometry.position, direction: geometry.axis, length: geometry.length,
      };
    }
  }
  if (rejections.length > 0 || 'code' in first || 'code' in second || edge === null) return { ok: false, rejections };
  return { ok: true, first, edge, second };
}

export interface OccurrenceWeldPick { readonly path: JointOccurrencePath; readonly ref: SubShapeRef }
export interface OccurrenceWeldPicks {
  readonly first: OccurrenceWeldPick;
  readonly edge: OccurrenceWeldPick;
  readonly second: OccurrenceWeldPick;
}
export type OccurrenceWeldChoices = Omit<FilletWeldRequest, 'first' | 'second' | 'edge'>;
export type OccurrenceWeldPreview =
  | { readonly ok: true; readonly plan: FilletWeldPlan; readonly stamp: JointOccurrencePreviewStamp; readonly bodyWeldStamp?: string }
  | { readonly ok: false; readonly reason: JointOccurrenceCommandFailure | 'invalid-pick' | 'geometry-rejected';
      readonly rejections: readonly FilletWeldRejection[]; readonly conflictPlan?: WeldConstraintSuspensionPlan };

function straightWeldBodyScene(context: JointOccurrenceCommandContext,
  prepared: NonNullable<ReturnType<typeof prepareOccurrenceBodyWeld>>, replace: JointOccurrenceConnection | null) {
  const { pair, occurrence } = prepared;
  const document = context.inputs.document;
  const existing = (document.jointOccurrenceConnections ?? []).flatMap(connection =>
    connection !== replace && connection.bodyWeld?.shape === 'straight'
      && sameWeldOccurrence(connection.firstPath, occurrence.path) ? connection.componentIds : []);
  const ids = new Set(existing);
  const beads = document.components.flatMap(component => {
    if (!ids.has(component.id) || component.suppressed) return [];
    const live = context.view.resolved.placements.get(component.id);
    return live === undefined ? [] : [{ ...component, placement: storedWeldPose(live) }];
  });
  return { ...pair.geometryDocument, components: [...pair.geometryDocument.components, ...beads] };
}

function matchesSavedBodyWeldFrame(context: JointOccurrenceCommandContext, plan: FilletWeldPlan,
  connection: JointOccurrenceConnection): boolean {
  return connection.componentIds.every(id => {
    const component = findComponent(context.inputs.document, id);
    const placement = context.view.resolved.placements.get(id);
    const options = component?.source.kind === 'standardPart' ? filletWeldSegmentOptions(component.source.options) : null;
    if (options === null || placement === undefined || options.parts[0] !== plan.firstComponentId
      || options.parts[1] !== plan.secondComponentId || options.weldId !== plan.weldId) return false;
    const expected = weldSegmentPlacement(plan.frame, options.station);
    if (expected === null) return false;
    return expected.position.every((axis, index) => withinMagnitude(axis.value - placement.position[index], WELD_LENGTH_TOLERANCE_MM))
      && [1, -1].some(sign => expected.rotation.every((axis, index) =>
        withinMagnitude(axis - sign * placement.rotation[index], WELD_DIRECTION_TOLERANCE)));
  });
}

function planStraightBodyWeld(context: JointOccurrenceCommandContext, picks: OccurrenceWeldPicks,
  choices: OccurrenceWeldChoices, replace: JointOccurrenceConnection | null = null, weldId?: string, reselect = false) {
  const invalid: OccurrenceWeldPreview = { ok: false, reason: 'invalid-pick', rejections: [] };
  if (!sameWeldOccurrence(picks.first.path, picks.edge.path) || !sameWeldOccurrence(picks.edge.path, picks.second.path)) {
    return { preview: invalid };
  }
  const prepared = prepareOccurrenceBodyWeld(context, picks.first.path, { shape: 'straight',
    firstFace: picks.first.ref, edge: picks.edge.ref, secondFace: picks.second.ref });
  if (prepared === null) return { preview: invalid };
  const { pair, selection } = prepared;
  const scene = straightWeldBodyScene(context, prepared, replace);
  const bound = bindFilletWeldSelection(scene, {
    first: { componentId: pair.first.occurrenceKey, ref: selection.firstFace },
    edge: { componentId: pair.first.occurrenceKey, ref: selection.edge },
    second: { componentId: pair.second.occurrenceKey, ref: selection.secondFace },
  }, (component, ref) => {
    if (component.id === pair.first.occurrenceKey) {
      return ref.fingerprint.kind === 'edge' ? prepared.edge.match.geometry : prepared.first.match.geometry;
    }
    return component.id === pair.second.occurrenceKey ? prepared.second.match.geometry : null;
  }, pair.revisions);
  if (!bound.ok) return { preview: { ok: false, reason: 'geometry-rejected', rejections: bound.rejections } satisfies OccurrenceWeldPreview };
  const planResult = planFilletWeld(scene, { ...choices, first: bound.first, edge: bound.edge, second: bound.second },
    pair.revisions, prepared.bodiesOf);
  if (!planResult.ok) return { preview: { ok: false, reason: 'geometry-rejected', rejections: planResult.rejections } satisfies OccurrenceWeldPreview };
  const plan = { ...planResult.plan, weldId: weldId ?? nextWeldId(context.inputs.document) };
  if (replace !== null && !reselect && !matchesSavedBodyWeldFrame(context, plan, replace)) {
    return { preview: { ok: false, reason: 'geometry-rejected', rejections: [{ code: 'weldDamaged', detail: { weldId: plan.weldId } }] } satisfies OccurrenceWeldPreview };
  }
  const preview: OccurrenceWeldPreview = { ok: true, plan, bodyWeldStamp: prepared.stamp,
    stamp: jointOccurrenceStamp(context, pair, [plan, prepared.stamp, replace]) };
  return { preview, prepared, scene };
}

function commitStraightBodyWeld(context: JointOccurrenceCommandContext, picks: OccurrenceWeldPicks,
  choices: OccurrenceWeldChoices, current: Extract<OccurrenceWeldPreview, { readonly ok: true }>,
  replace: JointOccurrenceConnection | null = null, reselect = false): CommitJointOccurrenceResult {
  const refuse = (): CommitJointOccurrenceResult => ({ ok: false, document: context.inputs.document, reason: 'preview-changed' });
  const result = planStraightBodyWeld(context, picks, choices, replace, current.plan.weldId, reselect);
  if (!result.preview.ok || result.prepared === undefined || result.scene === undefined
    || result.preview.bodyWeldStamp !== current.bodyWeldStamp
    || canonicalTextOf(result.preview.plan) !== canonicalTextOf(current.plan)) return refuse();
  const applied = applyFilletWeld(result.scene, result.preview.plan, result.prepared.pair.revisions);
  if (!applied.ok) return refuse();
  const ids = new Set(applied.componentIds);
  return installOccurrenceBodyWeld(context, result.prepared,
    applied.document.components.filter(component => ids.has(component.id)), replace);
}

function previewInWeldOwner(context: JointOccurrenceCommandContext,
  picks: OccurrenceWeldPicks, choices: OccurrenceWeldChoices): OccurrenceWeldPreview {
  if (JSON.stringify(picks.edge.path) !== JSON.stringify(picks.first.path)) {
    return { ok: false, reason: 'invalid-pick', rejections: [] };
  }
  const prepared = prepareWeldOccurrencePair(context, picks.first.path, picks.second.path);
  if (!prepared.ok) return { ...prepared, rejections: [] };
  const pair = prepared.pair;
  const bound = bindFilletWeldSelection(pair.geometryDocument, {
    first: { componentId: pair.first.occurrenceKey, ref: picks.first.ref },
    edge: { componentId: pair.first.occurrenceKey, ref: picks.edge.ref },
    second: { componentId: pair.second.occurrenceKey, ref: picks.second.ref },
  }, (component, ref) => {
    const occurrence = occurrenceForGeometryComponent(pair, component);
    return occurrence === null ? null : context.resolveWeldGeometry(occurrence, ref);
  }, pair.revisions);
  if (!bound.ok) return { ok: false, reason: 'geometry-rejected', rejections: bound.rejections };
  const planned = planFilletWeld(pair.geometryDocument, { ...choices, first: bound.first,
    second: bound.second, edge: bound.edge }, pair.revisions, component => {
    const occurrence = occurrenceForGeometryComponent(pair, component);
    return occurrence === null ? null : context.bodiesOf(occurrence);
  });
  if (!planned.ok) return { ok: false, reason: 'geometry-rejected', rejections: planned.rejections };
  const plan = { ...planned.plan, weldId: nextWeldId(context.inputs.document) };
  return { ok: true, plan, stamp: jointOccurrenceStamp(context, pair, plan) };
}

function scopedWeld(context: JointOccurrenceCommandContext, picks: OccurrenceWeldPicks) {
  if (JSON.stringify(picks.edge.path) !== JSON.stringify(picks.first.path)) return null;
  const scope = sameWeldOccurrence(picks.first.path, picks.second.path)
    ? bodyWeldOccurrenceScope(context, picks.first.path) : occurrenceEditScope(context, picks.first.path, picks.second.path);
  if (scope === null) return null;
  const first = scope.localPath(picks.first.path);
  const second = scope.localPath(picks.second.path);
  if (first === null || second === null) return null;
  return { scope, picks: { first: { ...picks.first, path: first }, edge: { ...picks.edge, path: first },
    second: { ...picks.second, path: second } } };
}

function previewStraightWeld(context: JointOccurrenceCommandContext, picks: OccurrenceWeldPicks,
  choices: OccurrenceWeldChoices): OccurrenceWeldPreview {
  if (!sameWeldOccurrence(picks.first.path, picks.second.path)) return previewInWeldOwner(context, picks, choices);
  if (picks.first.path.length !== 1) return { ok: false, reason: 'owner-unavailable', rejections: [] };
  return planStraightBodyWeld(context, picks, choices).preview;
}

export function previewOccurrenceFilletWeld(context: JointOccurrenceCommandContext,
  picks: OccurrenceWeldPicks, choices: OccurrenceWeldChoices): OccurrenceWeldPreview {
  const scoped = scopedWeld(context, picks);
  const preview = scoped === null
    ? previewStraightWeld(context, picks, choices) : previewStraightWeld(scoped.scope.context, scoped.picks, choices);
  if (scoped === null) return preview;
  if (!preview.ok) return preview;
  return { ...preview, stamp: { source: context.inputs,
    identity: JSON.stringify([picks.first.path, picks.second.path, scoped.scope.worldAnchor, preview.stamp.identity]) } };
}

type CommitOccurrenceWeldResult = Extract<CommitJointOccurrenceResult, { readonly ok: false }>
  | (Extract<CommitJointOccurrenceResult, { readonly ok: true }> & { readonly library?: PartLibrary });

export function commitOccurrenceFilletWeld(context: JointOccurrenceCommandContext,
  picks: OccurrenceWeldPicks, choices: OccurrenceWeldChoices,
  previewed: Extract<OccurrenceWeldPreview, { readonly ok: true }>): CommitOccurrenceWeldResult {
  const current = previewOccurrenceFilletWeld(context, picks, choices);
  if (!current.ok || !sameJointOccurrencePreview(current.stamp, previewed.stamp)) {
    return { ok: false, document: context.inputs.document, reason: 'preview-changed' };
  }
  const scoped = scopedWeld(context, picks);
  if (scoped === null) return commitInWeldOwner(context, picks, choices, current);
  const local = commitInWeldOwner(scoped.scope.context, scoped.picks, choices, current);
  if (!local.ok) return { ...local, document: context.inputs.document };
  const applied = scoped.scope.commit(local.document);
  return applied === null ? { ok: false, document: context.inputs.document, reason: 'owner-unavailable' }
    : { ...local, ...applied };
}

function commitInWeldOwner(context: JointOccurrenceCommandContext,
  picks: OccurrenceWeldPicks, choices: OccurrenceWeldChoices,
  current: Extract<OccurrenceWeldPreview, { readonly ok: true }>): CommitJointOccurrenceResult {
  if (sameWeldOccurrence(picks.first.path, picks.second.path)) return commitStraightBodyWeld(context, picks, choices, current);
  const document = context.inputs.document;
  const prepared = prepareWeldOccurrencePair(context, picks.first.path, picks.second.path);
  if (!prepared.ok) return { ok: false, document, reason: prepared.reason };
  const pair = prepared.pair;
  // Source checks refer to the geometry scene, but saved weldParts must name the
  // actual root owners. No transient occurrence key enters generated options.
  const staged = applyFilletWeld(pair.geometryDocument, { ...current.plan,
    firstComponentId: pair.first.motionOwnerId, secondComponentId: pair.second.motionOwnerId }, pair.revisions);
  return staged.ok ? appendJointOccurrenceComponents(context, pair, staged.document, staged.componentIds, 'weld')
    : { ok: false, document, reason: 'invalid-generated-components' };
}

export type OccurrenceWeldEditFailure = JointOccurrenceCommandFailure
  | 'weld-association-missing' | 'weld-association-ambiguous' | 'weld-association-damaged' | 'geometry-rejected';
export type OccurrenceWeldEditPreview =
  | Extract<OccurrenceWeldPreview, { readonly ok: true }>
  | { readonly ok: false; readonly reason: OccurrenceWeldEditFailure; readonly rejections: readonly FilletWeldRejection[] };
export type CommitOccurrenceWeldEditResult = Extract<CommitJointOccurrenceResult, { readonly ok: true }>
  | (Extract<OccurrenceWeldEditPreview, { readonly ok: false }> & { readonly document: AssemblyDocument });

function editFailure(reason: OccurrenceWeldEditFailure,
  rejections: readonly FilletWeldRejection[] = []): Extract<OccurrenceWeldEditPreview, { readonly ok: false }> {
  return { ok: false, reason, rejections };
}

function straightWeldAssociation(document: AssemblyDocument, weldId: string) {
  const beads = weldSegmentsOf(document).get(weldId);
  if (beads === undefined || beads.length === 0) return editFailure('weld-association-missing');
  const ids = new Set(beads.map(component => component.id));
  const connections = document.jointOccurrenceConnections ?? [];
  const matching = connections.flatMap((connection, index) => connection.componentIds.some(id => ids.has(id)) ? [index] : []);
  const index = matching[0];
  if (index === undefined) return editFailure('weld-association-missing');
  if (matching.length !== 1) return editFailure('weld-association-ambiguous');
  const connection = connections[index];
  if (connection === undefined || connection.kind !== 'weld' || ids.size !== beads.length
      || connection.componentIds.length !== ids.size || new Set(connection.componentIds).size !== ids.size
      || !connection.componentIds.every(id => ids.has(id))) return editFailure('weld-association-damaged');
  // Replacing a bead used as another connection's source would require explicit
  // path reassociation; this edit must not cascade into that other connection.
  if (connections.some(entry => ids.has(entry.firstPath[0]) || ids.has(entry.secondPath[0]))) {
    return editFailure('weld-association-damaged');
  }
  return { ok: true as const, beads, connection, index };
}

/** A saved straight weld authorizes a particular placement and, for body welds, a particular body. */
export interface StraightWeldPickOwner {
  readonly path: readonly string[];
  readonly bodyFeatureId?: string;
}

export function straightWeldPickOwnerMatches(owner: StraightWeldPickOwner, path: readonly string[] | undefined,
  bodyFeatureId: string): boolean {
  return path !== undefined && sameWeldOccurrence(owner.path, path)
    && (owner.bodyFeatureId === undefined || owner.bodyFeatureId === bodyFeatureId);
}

export function straightWeldReselectionOwners(document: AssemblyDocument, weldId: string):
  readonly [StraightWeldPickOwner, StraightWeldPickOwner, StraightWeldPickOwner] | null {
  const association = straightWeldAssociation(document, weldId);
  if (!association.ok) return null;
  const { connection } = association;
  if (connection.bodyWeld === undefined) {
    return [{ path: connection.firstPath }, { path: connection.firstPath }, { path: connection.secondPath }];
  }
  const saved = savedStraightBodyWeld(document, weldId);
  if (saved === null || saved.connection !== connection || saved.picks === null) return null;
  const { first, second } = saved.picks;
  const firstOwner = { path: first.path, bodyFeatureId: first.ref.bodyFeatureId };
  return [firstOwner, firstOwner, { path: second.path, bodyFeatureId: second.ref.bodyFeatureId }];
}

type OccurrenceWeldEditSceneResult =
  | ReturnType<typeof editFailure>
  | { readonly body: NonNullable<ReturnType<typeof savedStraightBodyWeld>> }
  | {
      readonly ok: true;
      readonly pair: Extract<ReturnType<typeof prepareExistingWeldPair>, { readonly ok: true }>['pair'];
      readonly scene: AssemblyDocument;
      readonly connection: JointOccurrenceConnection;
      readonly connectionIndex: number;
      readonly beads: readonly AssemblyComponent[];
    };

/** Restore the existing edit scene from actual leaves and the entire saved bead
 * association. Root aggregate bodies never substitute for child geometry.
 */
function occurrenceWeldEditScene(context: JointOccurrenceCommandContext,
  request: FilletWeldEditRequest): OccurrenceWeldEditSceneResult {
  const document = context.inputs.document;
  const body = savedStraightBodyWeld(document, request.weldId);
  if (body !== null) return { body };
  const association = straightWeldAssociation(document, request.weldId);
  if (!association.ok) return association;
  const { beads, connection, index } = association;
  const prepared = prepareExistingWeldPair(context, connection.firstPath, connection.secondPath);
  if (!prepared.ok) return editFailure(prepared.reason);
  const pair = prepared.pair;
  const firstOwner = findComponent(document, pair.first.motionOwnerId);
  const secondOwner = findComponent(document, pair.second.motionOwnerId);
  const group = firstOwner?.rigidGroupId;
  if (group === undefined || group === '' || secondOwner?.rigidGroupId !== group) return editFailure('weld-association-damaged');
  const stagedBeads: AssemblyComponent[] = [];
  const segmentIndices = new Set<number>();
  for (const bead of beads) {
    if (bead.suppressed || bead.rigidGroupId !== group || bead.source.kind !== 'standardPart'
        || bead.source.catalog !== 'filletWeld' || buildFilletWeldPart(bead.source) === null
        || document.components.filter(component => component.id === bead.id).length !== 1
        || bead.id === pair.first.occurrenceKey || bead.id === pair.second.occurrenceKey) return editFailure('weld-association-damaged');
    const options = filletWeldSegmentOptions(bead.source.options), legs = filletWeldLegs(bead.source.size);
    if (options === null || legs === null || options.parts[0] !== pair.first.motionOwnerId
        || options.parts[1] !== pair.second.motionOwnerId || options.segment >= beads.length
        || segmentIndices.has(options.segment)) return editFailure('weld-association-damaged');
    segmentIndices.add(options.segment);
    const solved = context.view.resolved.placements.get(bead.id);
    if (solved === undefined || ![...solved.position, ...solved.rotation].every(Number.isFinite)) return editFailure('weld-association-damaged');
    const placement = storedWeldPose(solved);
    if (!validPlacement(placement)) return editFailure('weld-association-damaged');
    stagedBeads.push({ ...bead, placement, source: createFilletWeldSource(legs.legOnSecond, legs.legOnFirst,
      { ...options, parts: [pair.first.occurrenceKey, pair.second.occurrenceKey] }) });
  }
  const scene: AssemblyDocument = { ...pair.geometryDocument, components: [
    ...pair.geometryDocument.components.map(component => ({ ...component, rigidGroupId: group })), ...stagedBeads,
  ] };
  return { ok: true as const, pair, scene, connection, connectionIndex: index, beads };
}

function savedStraightBodyWeld(document: AssemblyDocument, weldId: string) {
  const beads = weldSegmentsOf(document).get(weldId);
  if (beads === undefined) return null;
  const ids = new Set(beads.map(bead => bead.id));
  const matches = (document.jointOccurrenceConnections ?? []).filter(connection =>
    connection.bodyWeld !== undefined && connection.componentIds.some(id => ids.has(id)));
  const connection = matches[0];
  if (connection === undefined) return null;
  const weld = connection.bodyWeld;
  const valid = matches.length === 1 && weld?.shape === 'straight' && connection.firstPath.length === 1
    && sameWeldOccurrence(connection.firstPath, connection.secondPath) && connection.componentIds.length === ids.size
    && connection.componentIds.every(id => ids.has(id));
  if (!valid || weld === undefined) return { connection, picks: null };
  const path = connection.firstPath;
  return { connection, picks: { first: { path, ref: weld.firstFace }, edge: { path, ref: weld.edge },
    second: { path, ref: weld.secondFace } } };
}

type OccurrenceWeldEditRequest = Omit<FilletWeldEditRequest, 'selection'> & { readonly occurrenceSelection?: OccurrenceWeldPicks };

function bodyEditPicks(saved: OccurrenceWeldPicks | null, selected: OccurrenceWeldPicks | undefined) {
  if (saved === null || selected === undefined) return saved;
  if (!sameWeldOccurrence(selected.first.path, saved.first.path) || !sameWeldOccurrence(selected.edge.path, saved.edge.path)
    || !sameWeldOccurrence(selected.second.path, saved.second.path)
    || selected.first.ref.bodyFeatureId !== saved.first.ref.bodyFeatureId
    || selected.edge.ref.bodyFeatureId !== saved.first.ref.bodyFeatureId
    || selected.second.ref.bodyFeatureId !== saved.second.ref.bodyFeatureId) return null;
  return selected;
}

function bindOccurrenceEditPicks(context: JointOccurrenceCommandContext,
  scene: Extract<ReturnType<typeof occurrenceWeldEditScene>, { readonly ok: true }>, picks: OccurrenceWeldPicks) {
  const { pair, connection } = scene;
  if (!sameWeldOccurrence(picks.first.path, connection.firstPath) || !sameWeldOccurrence(picks.edge.path, connection.firstPath)
    || !sameWeldOccurrence(picks.second.path, connection.secondPath)) return null;
  return bindFilletWeldSelection(scene.scene, {
    first: { componentId: pair.first.occurrenceKey, ref: picks.first.ref },
    edge: { componentId: pair.first.occurrenceKey, ref: picks.edge.ref },
    second: { componentId: pair.second.occurrenceKey, ref: picks.second.ref },
  }, (component, ref) => {
    const occurrence = occurrenceForGeometryComponent(pair, component);
    return occurrence === null ? null : context.resolveWeldGeometry(occurrence, ref);
  }, pair.revisions);
}

/** Edit parameters or explicitly reselect the three references on the same saved pair. */
export function previewOccurrenceFilletWeldEdit(context: JointOccurrenceCommandContext,
  request: OccurrenceWeldEditRequest): OccurrenceWeldEditPreview {
  const prepared = occurrenceWeldEditScene(context, request);
  if ('body' in prepared) {
    const { body } = prepared;
    const picks = bodyEditPicks(body.picks, request.occurrenceSelection);
    if (picks === null) return editFailure('weld-association-damaged');
    const { preview } = planStraightBodyWeld(context, picks, request, body.connection, request.weldId,
      request.occurrenceSelection !== undefined);
    return preview.ok ? preview : editFailure('geometry-rejected', preview.rejections);
  }
  if (!prepared.ok) return prepared;
  const selected = request.occurrenceSelection === undefined ? undefined : bindOccurrenceEditPicks(context, prepared, request.occurrenceSelection);
  if (selected === null) return editFailure('weld-association-damaged');
  if (selected?.ok === false) return editFailure('geometry-rejected', selected.rejections);
  const values = selected === undefined ? request : { ...request,
    selection: { first: selected.first, edge: selected.edge, second: selected.second } };
  const planned = planFilletWeldEdit(prepared.scene, values, prepared.pair.revisions, component => {
    const occurrence = occurrenceForGeometryComponent(prepared.pair, component);
    return occurrence === null ? null : context.bodiesOf(occurrence);
  });
  if (!planned.ok) return editFailure('geometry-rejected', planned.rejections);
  return { ok: true, plan: planned.plan, stamp: jointOccurrenceStamp(context, prepared.pair,
    { plan: planned.plan, connection: prepared.connection, beads: prepared.beads }) };
}

export function commitOccurrenceFilletWeldEdit(context: JointOccurrenceCommandContext,
  request: OccurrenceWeldEditRequest,
  previewed: Extract<OccurrenceWeldEditPreview, { readonly ok: true }>): CommitOccurrenceWeldEditResult {
  const document = context.inputs.document;
  const current = previewOccurrenceFilletWeldEdit(context, request);
  if (!current.ok) return { ...current, document };
  if (!sameJointOccurrencePreview(current.stamp, previewed.stamp)) return { ...editFailure('preview-changed'), document };
  const prepared = occurrenceWeldEditScene(context, request);
  if ('body' in prepared) {
    const { body } = prepared;
    const picks = bodyEditPicks(body.picks, request.occurrenceSelection);
    if (picks === null) return { ...editFailure('weld-association-damaged'), document };
    const result = commitStraightBodyWeld(context, picks, request, current, body.connection, request.occurrenceSelection !== undefined);
    return result.ok ? result : { ...result, rejections: [] };
  }
  if (!prepared.ok) return { ...prepared, document };
  // Keep the validated scene identities for apply's stale checks, but generate
  // durable source options using real root owners, never transient leaf IDs.
  const staged = applyFilletWeld(prepared.scene, { ...current.plan,
    firstComponentId: prepared.pair.first.motionOwnerId, secondComponentId: prepared.pair.second.motionOwnerId }, prepared.pair.revisions);
  if (!staged.ok) return { ...editFailure('geometry-rejected', staged.rejections), document };
  const replacement = replaceJointOccurrenceWeld(context, prepared.pair, staged.document, staged.componentIds, prepared.connectionIndex);
  return replacement.ok ? replacement : { ...editFailure(replacement.reason), document };
}
