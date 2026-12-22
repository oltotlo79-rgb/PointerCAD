/**
 * ボルト締結の操作の入口。画面の予告と確定はどちらもここを通す。
 *
 * - 予告: 選んだ穴と合わせ面を現在の形へ結び付け、整列・規格部品・長さを計画する。文書は変えない。
 * - 確定: 同じ選択をもう一度結び直して計画し直し、予告した計画と完全に同じ時だけ 1 つの新しい
 *   文書を返す(Undo 1段)。形・版・配置・選択のどれかが予告の後に変わっていれば足さずに断る。
 */

import { occurrenceEditScope } from '../welding/isolatedWeldScope.js';
import type { WeldConstraintSuspensionPlan } from '../welding/weldConstraintSuspension.js';
import { applyBoltedJoint, type ApplyBoltedJointResult } from './applyBoltedJoint.js';
import { bindHoleSelection, type FasteningHolePick } from './bindHoleSelection.js';
import { withBoltedJointRecord } from './boltedJointRecord.js';
import { existingConstraintRejections, type FasteningConstraintContext } from './existingConstraints.js';
import { planBoltedJoint } from './planBoltedJoint.js';
import { isRejection } from './selectFastener.js';
import type { BoltedJointPlan, BoltedJointPlanResult, BoltedJointRequest } from './types.js';
import type { JointOccurrencePath } from '../jointOccurrence.js';
import { rigidGroupMemberIds } from '../rigidGroups.js';
import type { AssemblyDocument } from '../types.js';
import { appendJointOccurrenceComponents, jointOccurrenceStamp, occurrenceForGeometryComponent,
  prepareJointOccurrencePair, sameJointOccurrencePreview, type CommitJointOccurrenceResult,
  type JointOccurrenceCommandContext, type JointOccurrenceCommandFailure,
  type JointOccurrencePreviewStamp } from '../jointOccurrenceSelection.js';
import type { BoltedJointRejection as TypeBoltedJointRejection } from './types.js';


/** 穴の選択以外の指定(呼び・座金・ねじ込み長さ・底のすきま・突き出し・長さの候補)。 */
export type BoltedJointChoices = Omit<BoltedJointRequest, 'first' | 'second'>;

export function previewBoltedJoint(
  context: FasteningConstraintContext, first: FasteningHolePick, second: FasteningHolePick, choices: BoltedJointChoices,
): BoltedJointPlanResult {
  const a = bindHoleSelection(context, first);
  const b = bindHoleSelection(context, second);
  if (isRejection(a) || isRejection(b)) {
    return { ok: false, rejections: [a, b].flatMap((entry) => (isRejection(entry) ? [entry] : [])) };
  }
  const result = planBoltedJoint(context.document, { ...choices, first: a, second: b }, context.partRevisions);
  if (!result.ok) return result;
  const rejections = existingConstraintRejections(context, result.plan);
  return rejections.length === 0 ? result : { ok: false, rejections };
}

/** 予告と同じ計画になる時だけ足す。断った時は渡された文書をそのまま返す。 */
export function commitBoltedJoint(
  context: FasteningConstraintContext, first: FasteningHolePick, second: FasteningHolePick,
  choices: BoltedJointChoices, previewed: BoltedJointPlan,
): ApplyBoltedJointResult {
  const current = previewBoltedJoint(context, first, second, choices);
  if (!current.ok) return { ok: false, document: context.document, rejections: current.rejections };
  if (JSON.stringify(current.plan) !== JSON.stringify(previewed)) {
    return { ok: false, document: context.document, rejections: [{ code: 'staleSource', detail: { reason: 'previewChanged' } }] };
  }
  return applyBoltedJoint(context.document, current.plan, context.partRevisions);
}

export interface OccurrenceHolePick {
  readonly path: JointOccurrencePath;
  /** Existing local hole identity; componentId must be the path's last element. */
  readonly pick: FasteningHolePick;
}

export type OccurrenceBoltedJointPreview =
  | { readonly ok: true; readonly plan: BoltedJointPlan; readonly stamp: JointOccurrencePreviewStamp }
  | { readonly ok: false; readonly reason: JointOccurrenceCommandFailure | 'invalid-pick' | 'geometry-rejected';
      readonly rejections: readonly TypeBoltedJointRejection[];
      /** X-07: the constraints the user may select to suspend, as for a new weld (owner-constrained only). */
      readonly conflictPlan?: WeldConstraintSuspensionPlan };

/**
 * 入れ子の道は、動かさない計算のために 2 つの部品をどちらも固定で置くので、穴がずれていれば必ず alignmentBlocked になる。
 * 利用者が両方の持ち主(その組)を固定しているのでなければ、入れ子が理由の印を付ける。選んだ部品がどちらも
 * この組立の直下の部品(入れ子でない)時は付けない。
 */
function nestedAlignmentRejections(document: AssemblyDocument, owners: readonly [string, string],
  rejections: readonly TypeBoltedJointRejection[]): readonly TypeBoltedJointRejection[] {
  const bothFixed = owners.every(owner => rigidGroupMemberIds(document, owner)
    .some(id => document.components.find(component => component.id === id)?.fixed === true));
  return bothFixed ? rejections : rejections.map(rejection => rejection.code === 'alignmentBlocked'
    ? { ...rejection, alignmentBlockedBy: 'nestedComponent' } : rejection);
}

/** Nested zero-motion route. The existing flat alignment command above is unchanged. */
function previewOccurrenceBoltInOwner(context: JointOccurrenceCommandContext,
  first: OccurrenceHolePick, second: OccurrenceHolePick, choices: BoltedJointChoices, nestedPick = false): OccurrenceBoltedJointPreview {
  if (first.pick.componentId !== first.path[first.path.length - 1]
      || second.pick.componentId !== second.path[second.path.length - 1]) {
    return { ok: false, reason: 'invalid-pick', rejections: [] };
  }
  const prepared = prepareJointOccurrencePair(context, first.path, second.path);
  if (!prepared.ok) return { ...prepared, rejections: [] };
  const pair = prepared.pair;
  const geometry: FasteningConstraintContext = { document: pair.geometryDocument, partRevisions: pair.revisions,
    partDocument: component => {
      const occurrence = occurrenceForGeometryComponent(pair, component);
      return occurrence === null ? null : context.partDocument(occurrence);
    },
    resolveFace: (component, ref) => {
      const occurrence = occurrenceForGeometryComponent(pair, component);
      return occurrence === null ? { status: 'missing' } : context.resolveFace(occurrence, ref);
    },
    resolveModeledThread: (component, group) => {
      const occurrence = occurrenceForGeometryComponent(pair, component);
      return occurrence === null ? { status: 'missing' }
        : context.resolveModeledThread?.(occurrence, group) ?? { status: 'missing' };
    } };
  const result = previewBoltedJoint(geometry, { ...first.pick, componentId: pair.first.occurrenceKey },
    { ...second.pick, componentId: pair.second.occurrenceKey }, choices);
  if (!result.ok) {
    const nested = nestedPick || first.path.length > 1 || second.path.length > 1;
    return { ok: false, reason: 'geometry-rejected', rejections: nested ? nestedAlignmentRejections(context.inputs.document,
      [pair.first.motionOwnerId, pair.second.motionOwnerId], result.rejections) : result.rejections };
  }
  if (result.plan.alignment.movedComponentIds.length !== 0) {
    return { ok: false, reason: 'geometry-rejected', rejections: [{ code: 'alignmentBlocked', detail: { reason: 'nestedZeroMotionOnly' } }] };
  }
  return { ok: true, plan: result.plan, stamp: jointOccurrenceStamp(context, pair, result.plan) };
}

function scopedBolt(context: JointOccurrenceCommandContext, first: OccurrenceHolePick, second: OccurrenceHolePick) {
  const scope = occurrenceEditScope(context, first.path, second.path);
  if (scope === null) return null;
  const a = scope.localPath(first.path), b = scope.localPath(second.path);
  return a === null || b === null ? null : { scope, first: { ...first, path: a }, second: { ...second, path: b } };
}

export function previewOccurrenceBoltedJoint(context: JointOccurrenceCommandContext,
  first: OccurrenceHolePick, second: OccurrenceHolePick, choices: BoltedJointChoices): OccurrenceBoltedJointPreview {
  const scoped = scopedBolt(context, first, second);
  if (scoped === null) return previewOccurrenceBoltInOwner(context, first, second, choices);
  // 同じ部分組立の中の 2 部品。道はその部分組立からの物に縮むので、入れ子の印はここで渡す。
  const local = previewOccurrenceBoltInOwner(scoped.scope.context, scoped.first, scoped.second, choices, true);
  if (!local.ok) return local;
  return { ...local, stamp: { source: context.inputs,
    identity: JSON.stringify([first.path, second.path, scoped.scope.worldAnchor, local.stamp.identity]) } };
}

export function commitOccurrenceBoltedJoint(context: JointOccurrenceCommandContext,
  first: OccurrenceHolePick, second: OccurrenceHolePick, choices: BoltedJointChoices,
  previewed: Extract<OccurrenceBoltedJointPreview, { readonly ok: true }>): Extract<CommitJointOccurrenceResult, { readonly ok: false }>
    | (Extract<CommitJointOccurrenceResult, { readonly ok: true }> & {
      readonly library?: JointOccurrenceCommandContext['inputs']['library'];
    }) {
  const current = previewOccurrenceBoltedJoint(context, first, second, choices);
  const document = context.inputs.document;
  if (!current.ok || !sameJointOccurrencePreview(current.stamp, previewed.stamp)) {
    return { ok: false, document, reason: 'preview-changed' };
  }
  const scoped = scopedBolt(context, first, second);
  if (scoped === null) return commitOccurrenceBoltInOwner(context, first, second, current.plan);
  const local = commitOccurrenceBoltInOwner(scoped.scope.context, scoped.first, scoped.second, current.plan);
  if (!local.ok) return { ...local, document };
  const localDocument = scoped.first.path.length === 1 && scoped.second.path.length === 1
    ? withBoltedJointRecord(local.document, scoped.first.pick, scoped.second.pick, choices, local.componentIds) : local.document;
  // A direct child pair uses the existing editable record as its only saved ownership record.
  const updated = localDocument === local.document ? localDocument : { ...localDocument,
    jointOccurrenceConnections: localDocument.jointOccurrenceConnections?.filter(connection => connection !== local.connection) ?? [] };
  const applied = scoped.scope.commit(updated);
  return applied === null ? { ok: false, document, reason: 'owner-unavailable' } : { ...local, ...applied };
}

function commitOccurrenceBoltInOwner(context: JointOccurrenceCommandContext,
  first: OccurrenceHolePick, second: OccurrenceHolePick, plan: BoltedJointPlan): CommitJointOccurrenceResult {
  const document = context.inputs.document;
  const prepared = prepareJointOccurrencePair(context, first.path, second.path);
  if (!prepared.ok) return { ok: false, document, reason: prepared.reason };
  const pair = prepared.pair;
  const staged = applyBoltedJoint(pair.geometryDocument, plan, pair.revisions);
  return staged.ok ? appendJointOccurrenceComponents(context, pair, staged.document, staged.componentIds, 'bolt')
    : { ok: false, document, reason: 'invalid-generated-components' };
}
