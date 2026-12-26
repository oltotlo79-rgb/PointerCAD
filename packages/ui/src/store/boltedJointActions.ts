/**
 * ボルト締結(追加要件6・J-02)の打ちかけで面を選ぶ操作と、確定の操作。状態の欄と操作の宣言は `AssemblySlice` のまま、
 * 動作だけを `createAssemblySlice` から取り出した(円の溶接・フレームの辺を選ぶ途中と同じ形)。
 *
 * 新しい締結は穴が 1 組でも一括の口で予告・確定し、4 面の後に Shift で選んだ穴と、当たり(同じ穴フィーチャーのほかの穴。J-02c)の穴は
 * 2 組目からの穴として足し外しする。
 * 確定は全部の組を 1 つの新しい文書にして `applyAssembly` を 1 回だけ呼ぶ(元に戻す 1 回で全部が消える)。
 */
import {
  boltedJointRecordForComponent, contextLinksLostBy, findBoltedJointRecord, isSameSubShape, occurrenceEditScope, resolveJointOccurrence,
  withKeptFastenerRepresentations, type BoltedJointRecord,
} from '@pointercad/model';

import { boltedJointHoleHints } from '../assembly/boltedJointHoleHints.js';
import {
  appendBoltedJointPick, BOLTED_JOINT_PICK_COUNT, boltedJointPreviewReady, commitBoltedJointDraft, commitBoltedJointSetDraft,
  previewBoltedJointDraft, toggleBoltedJointExtraHole, type AssemblyBoltedJointDraft, type BoltedJointDraftPreview,
} from '../assembly/boltedJointDraft.js';
import { pendingBoltedJointRebuilds, withoutRebuiltRecord } from '../assembly/boltedJointRebuild.js';
import { nestedBoltedJointDisplayPreview, rootBoltedJointPicks } from '../assembly/nestedBoltedJointDisplay.js';
import { commitNestedBoltedJoint, nestedBoltedJointCommandContext, previewNestedBoltedJoint } from '../assembly/nestedBoltedJointDraft.js';
import { weldCommitKeepsOtherConstraints } from '../assembly/nestedWeldDraft.js';
import { lostReferenceMessage, lostReferenceMessageAlong } from '../file/lostReferenceNotice.js';
import type { AppState } from './appState.js';

type SetState = (patch: Partial<AppState>) => void;

/** 入れ子の葉の締結を直す時の記録・編集の範囲・葉の組の表示の形(戻り値の型は書く。推し量らせると宣言を書き出せない)。 */
export function childBoltEditContext(state: AppState, path: readonly string[]): {
  readonly record: BoltedJointRecord; readonly scope: NonNullable<ReturnType<typeof occurrenceEditScope>>;
  readonly view: NonNullable<AppState['assemblyView']>;
} | null {
  const { assembly, assemblyView } = state;
  if (assembly === null || assemblyView === null || assemblyView.sourceDocument !== assembly
    || state.isComputing || state.assemblyDrag !== null || state.assemblyMotionPlaying || state.assemblyMotionPlacements !== null
    || path.length < 2) return null;
  const context = nestedBoltedJointCommandContext(assembly, state.assemblyLibrary, assemblyView);
  if (context === null) return null;
  const found = resolveJointOccurrence(context.inputs, path, context.view);
  if (!found.ok) return null;
  const { leafComponent, leafDocument } = found.occurrence;
  const record = boltedJointRecordForComponent(leafDocument, leafComponent.id);
  if (record === undefined || !record.componentIds.includes(leafComponent.id)) return null;
  const prefix = path.slice(0, -1);
  const scope = occurrenceEditScope(context, [...prefix, record.first.componentId], [...prefix, record.second.componentId]);
  if (scope === null || scope.context.inputs.document !== leafDocument
    || JSON.stringify(scope.ownerPath) !== JSON.stringify(prefix)) return null;
  return { record, scope, view: { ...assemblyView, sourceDocument: leafDocument,
    resolved: scope.context.view.resolved, source: scope.context.inputs } };
}

/**
 * 締結を直した確定の文書で、前に在った部品は同じ役・同じ番の前の部品の表し方を保ち、新しく出来た部品だけ置く時の設定(下書きの
 * representation)のままにする(根の締結も入れ子の締結と同じ決まり。2026-12-19 の統括の決定。X-15e)。新しい締結(`record` が無い)と
 * 断った確定はそのまま返す。
 */
function withKeptRepresentations(before: NonNullable<AppState['assembly']>, record: BoltedJointRecord | undefined,
  result: ReturnType<typeof commitBoltedJointDraft>): ReturnType<typeof commitBoltedJointDraft> {
  return record === undefined || !result.ok ? result
    : { ...result, document: withKeptFastenerRepresentations(before, record.componentIds, result.document, result.componentIds) };
}

/** いまの文書・表示の形・部品の一式で締結を予告する。表示が古ければ予告しない。 */
export function boltedJointPreviewFor(state: AppState, draft: AssemblyBoltedJointDraft): BoltedJointDraftPreview {
  const view = state.assemblyView;
  if (state.assembly === null || view === null || view.sourceDocument !== state.assembly) {
    return { kind: 'issue', issue: { kind: 'stale' } };
  }
  if (draft.editOccurrence === undefined) return previewBoltedJointDraft(state.assembly, view, state.assemblyLibrary, draft);
  const local = state.assembly === draft.editOccurrence.root ? childBoltEditContext(state, draft.editOccurrence.path) : null;
  return local === null || local.record.id !== draft.editRecordId ? { kind: 'issue', issue: { kind: 'stale' } }
    : previewBoltedJointDraft(local.scope.context.inputs.document, local.view, state.assemblyLibrary, draft);
}

/**
 * 入れ子の葉の穴を選んだ締結: 予告どおりの時だけ model の入れ子の締結で確定する。失敗は文書を変えずに理由を見せる。
 * 止める拘束を選んだ確定は、溶接と同じく、確定の後の自動の付け直しがほかの拘束を変えない時だけ入れる(X-07)。
 */
function commitNestedBoltedJointDraft(set: SetState, get: () => AppState): boolean {
  const nested = get();
  const nestedDraft = nested.assemblyNestedBoltDraft, fields = nested.assemblyBoltedJointDraft, preview = nested.assemblyNestedBoltPreview;
  if (nestedDraft === null || fields === null || nested.assembly === null || nested.assemblyView === null || nested.isComputing
    || preview?.kind !== 'plan' || !preview.result.ok) return false;
  const context = nestedBoltedJointCommandContext(nested.assembly, nested.assemblyLibrary, nested.assemblyView,
    nested.assemblyWeldConstraintChoice);
  const result = context === null ? null : commitNestedBoltedJoint(context, nestedDraft, fields, preview.result);
  if (result === null || !result.ok
    || !weldCommitKeepsOtherConstraints(nested, result.document, result.library ?? nested.assemblyLibrary,
      nestedDraft.picks[0]?.path.slice(0, -1))) {
    const again = previewNestedBoltedJoint(context, nestedDraft, fields);
    set({ assemblyNestedBoltPreview: again, assemblyBoltedJointPreview: nestedBoltedJointDisplayPreview(again) });
    return false;
  }
  get().applyAssembly(result.document, result.library);
  set({ assemblyNestedBoltDraft: null, assemblyNestedBoltPreview: null });
  return true;
}

/** 作り直しを待つ締結の 1 つ目を、今ある「直す」の窓で開く(その締結のボルトなどを選んで開くのと同じ)。 */
function beginNextRebuild(set: SetState, get: () => AppState): boolean {
  const state = get();
  const [recordId] = pendingBoltedJointRebuilds(state.assemblyBoltedJointRebuild, state.activeDocumentId, state.assembly,
    state.assemblyLibrary);
  const record = recordId === undefined || state.assembly === null ? undefined : findBoltedJointRecord(state.assembly, recordId);
  const [part] = record?.componentIds ?? [];
  if (part === undefined) {
    set({ assemblyBoltedJointRebuild: null });
    return false;
  }
  return state.beginBoltedJoint([part]);
}

export function createBoltedJointActions(set: SetState, get: () => AppState):
Pick<AppState, 'pickBoltedJointFace' | 'commitBoltedJoint' | 'beginBoltedJointRebuild' | 'dismissBoltedJointRebuild'> {
  return {
    beginBoltedJointRebuild: () => beginNextRebuild(set, get),
    dismissBoltedJointRebuild: () => { set({ assemblyBoltedJointRebuild: null }); },
    pickBoltedJointFace: (target, add = false) => {
      const state = get();
      const draft = state.assemblyBoltedJointDraft;
      if (draft === null || draft.documentId !== state.activeDocumentId || state.assembly === null) return false;
      // 入れ子の葉を選び始めた締結(W-09): 平らな道から来た根の葉も、根からの経路 [部品] の選択として同じ入れ子の下書きへ渡す
      // (溶接の pickFilletWeldTarget と同じ。平らな下書きへ混ぜると、入れ子の計画にならず部分組立の部品で断る)。
      if (state.assemblyNestedBoltDraft !== null) {
        const [pick] = (state.assemblyView === null ? null : rootBoltedJointPicks([target], state.assemblyView.resolved.partKeys)) ?? [];
        return pick !== undefined && get().pickNestedBoltedJointTarget(pick);
      }
      // 4 面の後は、Shift で選んだ穴か、当たり(同じ穴フィーチャーのほかの穴。J-02c)の穴を 2 組目からの穴として足し外しする。
      const full = draft.picks.length >= BOLTED_JOINT_PICK_COUNT;
      const view = state.assemblyView;
      const hinted = full && !add && view !== null && target.kind === 'subShape' && boltedJointHoleHints(state.assembly, view, draft)
        .some((hint) => hint.target.componentId === target.componentId && isSameSubShape(hint.target.ref, target.ref));
      const next = full && (add || hinted) ? toggleBoltedJointExtraHole(draft, target) : appendBoltedJointPick(draft, target);
      if (next === null) return false;
      set({ assemblyBoltedJointDraft: next, assemblyBoltedJointPreview: boltedJointPreviewFor(state, next) });
      return true;
    },
    commitBoltedJoint: () => {
      if (get().assemblyNestedBoltDraft !== null) return commitNestedBoltedJointDraft(set, get);
      const state = get();
      const draft = state.assemblyBoltedJointDraft;
      const preview = state.assemblyBoltedJointPreview;
      const view = state.assemblyView;
      if (draft === null || draft.documentId !== state.activeDocumentId || state.assembly === null || view === null
        || !boltedJointPreviewReady(preview) || state.isComputing) return false;
      if (draft.editOccurrence !== undefined) {
        const local = state.assembly === draft.editOccurrence.root ? childBoltEditContext(state, draft.editOccurrence.path) : null;
        if (local === null || preview.kind !== 'plan' || local.record.id !== draft.editRecordId) return false;
        const before = local.scope.context.inputs.document;
        const edited = commitBoltedJointDraft(before, local.view, state.assemblyLibrary, draft, preview.result.plan);
        // 前に在った部品は前の表し方を保ち、新しく出来た部品だけ置く時の設定(下書きの representation)のまま(X-15e)。
        const next = edited.ok
          ? withKeptFastenerRepresentations(before, local.record.componentIds, edited.document, edited.componentIds) : null;
        const applied = next === null ? null : local.scope.commit(next);
        if (next === null || applied === null) { set({ assemblyBoltedJointPreview: boltedJointPreviewFor(state, draft) }); return false; }
        state.applyAssembly(applied.document, applied.library);
        set({ fileMessage: lostReferenceMessageAlong({ document: state.assembly, library: state.assemblyLibrary }, applied,
          draft.editOccurrence.path) });
        return true;
      }
      const editedRecord = draft.editRecordId === undefined ? undefined : findBoltedJointRecord(state.assembly, draft.editRecordId);
      const result = preview.kind === 'set'
        ? commitBoltedJointSetDraft(state.assembly, view, state.assemblyLibrary, draft, preview.result.plan)
        : withKeptRepresentations(state.assembly, editedRecord,
          commitBoltedJointDraft(state.assembly, view, state.assemblyLibrary, draft, preview.result.plan));
      if (!result.ok) {
        // 予告の後に形・版・配置が変わった。文書は変えず、いまの状態で予告し直して理由を見せる。
        set({ assemblyBoltedJointPreview: boltedJointPreviewFor(state, draft) });
        return false;
      }
      get().applyAssembly(result.document);
      // 入れ替わったボルトなどの面を元にしていたアセンブリの中の参照は外れるので、名を知らせる。
      set({ fileMessage: lostReferenceMessage(contextLinksLostBy(state.assembly, result.document, state.assemblyLibrary)) });
      // 作り直しを待っていた締結を直したら、待つ一覧から外す(元に戻しても一覧へは戻さない)。
      const notice = get().assemblyBoltedJointRebuild;
      if (notice !== null && draft.editRecordId !== undefined) set({ assemblyBoltedJointRebuild: withoutRebuiltRecord(notice, draft.editRecordId) });
      return true;
    },
  };
}
