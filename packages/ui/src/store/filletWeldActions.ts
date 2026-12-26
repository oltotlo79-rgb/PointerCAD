import {
  contextLinksLostBy, partKeyOf, planWeldConstraintSuspension, removeFilletWeld, weldSegmentsOf, type AssemblyComponent, type MateTarget,
  type OccurrenceWeldPick, type PartLibrary, type SolidBody,
} from '@pointercad/model';
import {
  childWeldDefinitionTarget, commitChildWeldDefinitionEdit, type ChildWeldDefinitionScope, type ChildWeldDefinitionTarget,
} from '../assembly/childWeldDefinitionEdit.js';
import {
  appendFilletWeldPick, commitFilletWeldDraft, createFilletWeldDraft, createFilletWeldEditDraft, filletWeldDraftContext,
  previewFilletWeldDraft, selectedWeldId, straightWeldReselectionOwner,
  type AssemblyFilletWeldDraft, type FilletWeldDraftContext, type FilletWeldDraftPatch, type FilletWeldDraftPreview,
} from '../assembly/filletWeldDraft.js';
import {
  appendNestedWeldPick, commitNestedWeld, commitNestedWeldEdit, createNestedWeldDraft, isOccurrenceWeld, nestedJointCommandContext,
  currentNestedEditRequest, nestedWeldChoices, nestedWeldEditDisplayPreview, nestedWeldEditPreviewFor,
  nestedWeldDisplayPreview, nestedWeldPreviewFor, weldCommitKeepsOtherConstraints, type NestedWeldDraft,
} from '../assembly/nestedWeldDraft.js';
import { lostReferenceMessage } from '../file/lostReferenceNotice.js';
import { selectedCircularWeldId } from './circularWeldActions.js';
import { bodyWeldOccurrenceScope, commitOccurrenceFilletWeldEdit, occurrenceEditScope,
  previewOccurrenceFilletWeldEdit, resolveJointOccurrence, sameWeldOccurrence,
  straightWeldPickOwnerMatches, straightWeldReselectionOwners } from '@pointercad/model';
import type { AppState } from './appState.js';

export interface FilletWeldSlice {
  readonly beginFilletWeld: (selection?: readonly string[]) => boolean;
  readonly pickFilletWeldTarget: (target: MateTarget) => boolean;
  readonly updateFilletWeldDraft: (patch: FilletWeldDraftPatch) => void;
  readonly reselectFilletWeld: (expected: AssemblyFilletWeldDraft) => boolean;
  readonly cancelFilletWeld: () => void;
  readonly commitFilletWeld: () => boolean;
  readonly pickNestedFilletWeldTarget: (pick: OccurrenceWeldPick) => boolean;
  readonly commitNestedFilletWeld: () => boolean;
  /** 保存した入れ子の溶接を直す確定(`commitOccurrenceFilletWeldEdit`、成功で applyAssembly を 1 回)。 */
  readonly commitNestedFilletWeldEdit: () => boolean;
  readonly removeFilletWeldDraft: () => boolean;
  readonly beginChildFilletWeldEdit: (path: readonly string[]) => boolean;
  readonly commitChildFilletWeldEdit: (confirmed: ChildWeldDefinitionScope | null) => boolean;
  readonly commitLegacyWeldInSelectedOccurrence: () => boolean;
}

/** いまの文書・表示の形・部品の一式で溶接を予告する。表示が古ければ予告しない。 */
function filletWeldPreviewFor(state: AppState, draft: AssemblyFilletWeldDraft): FilletWeldDraftPreview {
  const view = state.assemblyView;
  if (state.assembly === null || view === null || view.sourceDocument !== state.assembly) {
    return { kind: 'issue', issue: { kind: 'stale' } };
  }
  const context = filletWeldDraftContext(state.assembly, view, state.assemblyLibrary);
  return 'kind' in context ? { kind: 'issue', issue: context } : previewFilletWeldDraft(context, draft);
}

/** 平らの溶接と同じ版の作り方(filletWeldDraft.ts の partRevisions)。 */
function libraryPartRevisions(library: PartLibrary): Map<string, string> {
  return new Map(library.partFiles.map((file) => [file.ref, `${file.contentHash}:${file.attachmentsDigest}`]));
}

function legacyChildDraftContext(document: FilletWeldDraftContext['document'], library: PartLibrary,
  view: NonNullable<AppState['assemblyView']>): FilletWeldDraftContext {
  return { document, partRevisions: libraryPartRevisions(library), resolve: () => null,
    bodiesOf: (component: AssemblyComponent): readonly SolidBody[] | null => view.bodies.get(partKeyOf(component.source)) ?? null };
}

function scopedChildWeld(state: AppState, target: ChildWeldDefinitionTarget) {
  if (state.assembly === null || state.assembly !== target.occurrenceRoot || state.assemblyView === null
    || state.assemblyDrag !== null || state.assemblyMotionPlaying || state.assemblyMotionPlacements !== null) return null;
  const endpoints = target.occurrenceEndpoints ?? target.legacyEndpoints;
  const context = nestedJointCommandContext(state.assembly, state.assemblyLibrary, state.assemblyView);
  if (endpoints === undefined || context === null) return null;
  const [first, second] = endpoints;
  const scope = sameWeldOccurrence(first, second) ? bodyWeldOccurrenceScope(context, first)
    : occurrenceEditScope(context, first, second);
  return scope !== null && scope.context.inputs.document === target.child
    && sameWeldOccurrence(scope.ownerPath, target.path.slice(0, -1)) ? scope : null;
}

function localChildWeldSelection(target: ChildWeldDefinitionTarget, scope: NonNullable<ReturnType<typeof scopedChildWeld>>,
  selected: NestedWeldDraft | null): NestedWeldDraft | null {
  const endpoints = target.occurrenceEndpoints ?? target.legacyEndpoints;
  if (endpoints === undefined || selected === null) return null;
  const picks: OccurrenceWeldPick[] = [];
  for (const [index, pick] of selected.picks.entries()) {
    if (!sameWeldOccurrence(pick.path, endpoints[index === 2 ? 1 : 0])) return null;
    const path = scope.localPath(pick.path);
    if (path === null) return null;
    picks.push({ ...pick, path });
  }
  return { ...selected, picks };
}

function childDefinitionReselection(state: AppState, target: ChildWeldDefinitionTarget, draft: AssemblyFilletWeldDraft,
  selected: NestedWeldDraft | null) {
  if (draft.reselectFrom === undefined || draft.reselectFrom !== state.assembly || state.assemblyView === null) return null;
  const scope = scopedChildWeld(state, target);
  if (scope === null) return null;
  const local = localChildWeldSelection(target, scope, selected);
  if (local === null) return null;
  const picks = local.picks.flatMap(pick => {
    const [componentId, ...descendants] = pick.path;
    return componentId === undefined || descendants.length !== 0 ? []
      : [{ kind: 'subShape' as const, componentId, ref: pick.ref }];
  });
  if (picks.length !== local.picks.length) return null;
  const context: FilletWeldDraftContext = {
    ...legacyChildDraftContext(target.child, state.assemblyLibrary, state.assemblyView),
    resolve: (component, reference) => {
      const occurrence = resolveJointOccurrence(scope.context.inputs, [component.id], scope.context.view);
      return occurrence.ok ? scope.context.resolveWeldGeometry(occurrence.occurrence, reference) : null;
    },
  };
  return { context, draft: { ...draft, reselectFrom: target.child, picks } };
}

function childDefinitionEditGeometry(state: AppState, target: ChildWeldDefinitionTarget, draft: AssemblyFilletWeldDraft,
  view: NonNullable<AppState['assemblyView']>) {
  const parts = libraryPartRevisions(state.assemblyLibrary);
  if (draft.reselectFrom === undefined) return { draft, parts, resolve: (component: AssemblyComponent) =>
    view.bodies.get(partKeyOf(component.source)) ?? null };
  const input = childDefinitionReselection(state, target, draft, state.assemblyNestedWeldDraft);
  if (input === null) return null;
  const before = state.assemblyFilletWeldPreview;
  const current = previewFilletWeldDraft(input.context, input.draft);
  if (before?.kind !== 'plan' || !before.result.ok || current.kind !== 'plan' || !current.result.ok
    || JSON.stringify(before.result.plan) !== JSON.stringify(current.result.plan)) return null;
  return { draft: input.draft, parts, resolve: input.context };
}

/** 子の定義の溶接を、その定義の文書と今の表示のボディで予告する(既存の previewFilletWeldDraft)。 */
function childWeldPreviewFor(
  state: AppState, target: ChildWeldDefinitionTarget, draft: AssemblyFilletWeldDraft, selected = state.assemblyNestedWeldDraft,
): FilletWeldDraftPreview {
  const view = state.assemblyView;
  if (state.assembly === null || view === null || view.sourceDocument !== state.assembly) {
    return { kind: 'issue', issue: { kind: 'stale' } };
  }
  const current = childWeldDefinitionTarget(state.assembly, state.assemblyLibrary, target.path);
  if ('refusal' in current || current.child !== target.child) return { kind: 'issue', issue: { kind: 'stale' } };
  if (draft.reselectFrom !== undefined) {
    const reselected = childDefinitionReselection(state, current, draft, selected);
    return reselected === null ? { kind: 'issue', issue: { kind: 'stale' } }
      : previewFilletWeldDraft(reselected.context, reselected.draft);
  }
  return previewFilletWeldDraft(legacyChildDraftContext(current.child, state.assemblyLibrary, view), draft);
}

function childOccurrenceEdit(state: AppState, target: ChildWeldDefinitionTarget, draft: AssemblyFilletWeldDraft,
  selected = state.assemblyNestedWeldDraft) {
  if (target.occurrenceEndpoints === undefined) return null;
  const scope = scopedChildWeld(state, target);
  if (scope === null) return null;
  const reselecting = draft.reselectFrom !== undefined;
  if (reselecting && draft.reselectFrom !== state.assembly) return null;
  const local = reselecting ? localChildWeldSelection(target, scope, selected) : null;
  const localDraft = reselecting ? { ...draft, reselectFrom: target.child } : draft;
  const request = currentNestedEditRequest(target.child, localDraft, local ?? undefined);
  return request === null ? null : { scope, request };
}

function childWeldPreviews(state: AppState, target: ChildWeldDefinitionTarget, draft: AssemblyFilletWeldDraft,
  selected = state.assemblyNestedWeldDraft):
Pick<AppState, 'assemblyFilletWeldPreview' | 'assemblyNestedWeldPreview'> {
  if (draft.reselectFrom !== undefined && (selected?.picks.length ?? 0) < 3) return {
    assemblyFilletWeldPreview: { kind: 'issue', issue: { kind: 'needPicks', count: selected?.picks.length ?? 0 } },
    assemblyNestedWeldPreview: null,
  };
  if (target.occurrenceEndpoints === undefined) return {
    assemblyFilletWeldPreview: childWeldPreviewFor(state, target, draft, selected), assemblyNestedWeldPreview: null,
  };
  const input = childOccurrenceEdit(state, target, draft, selected);
  const preview = input === null ? null : { kind: 'edit' as const,
    result: previewOccurrenceFilletWeldEdit(input.scope.context, input.request) };
  return { assemblyNestedWeldPreview: preview, assemblyFilletWeldPreview: nestedWeldEditDisplayPreview(preview, draft, target.child) };
}

function commitLegacyChildOccurrence(state: AppState) {
  const { assembly, assemblyLibrary, assemblyView: view, assemblyChildWeldEdit: target,
    assemblyFilletWeldDraft: draft, assemblyFilletWeldPreview: preview } = state;
  if (assembly === null || target === null || target.legacyEndpoints === undefined || target.occurrenceRoot !== assembly
    || view === null || view.sourceDocument !== assembly || draft === null || draft.documentId !== state.activeDocumentId
    || state.isComputing || state.assemblyDrag !== null || state.assemblyMotionPlaying || state.assemblyMotionPlacements !== null
    || preview?.kind !== 'plan' || !preview.result.ok) return null;
  const current = childWeldDefinitionTarget(assembly, assemblyLibrary, target.path);
  if ('refusal' in current || current.child !== target.child || current.weldId !== target.weldId
    || current.assemblyRef !== target.assemblyRef || current.legacyEndpoints === undefined
    || JSON.stringify(current.legacyEndpoints) !== JSON.stringify(target.legacyEndpoints)) return null;
  const context = nestedJointCommandContext(assembly, assemblyLibrary, view);
  const scope = context === null ? null : occurrenceEditScope(context, ...current.legacyEndpoints);
  if (scope === null || scope.context.inputs.document !== current.child
    || JSON.stringify(scope.ownerPath) !== JSON.stringify(target.path.slice(0, -1))) return null;
  const selected = draft.reselectFrom === undefined ? null
    : childDefinitionReselection(state, current, draft, state.assemblyNestedWeldDraft);
  if (draft.reselectFrom !== undefined && selected === null) return null;
  const edited = commitFilletWeldDraft(selected?.context ?? legacyChildDraftContext(current.child, assemblyLibrary, view),
    selected?.draft ?? draft, preview.result.plan);
  if (!edited.ok) return null;
  // Reject a legacy result that would alter a previous real part or group. Preserve its object identity too.
  const removed = new Set(preview.result.plan.replacedComponentIds);
  const originals = new Map(current.child.components.filter(component => !removed.has(component.id)).map(component => [component.id, component]));
  const updated = new Map(edited.document.components.map(component => [component.id, component]));
  if ([...originals].some(([id, component]) => JSON.stringify(updated.get(id)) !== JSON.stringify(component))) return null;
  return scope.commit({ ...edited.document, components: edited.document.components.map(component => originals.get(component.id) ?? component) });
}

function needsWeldOccurrenceRoute(state: AppState, draft: AssemblyFilletWeldDraft, target: MateTarget): boolean {
  const first = draft.picks[0];
  if (state.assembly === null || draft.picks.length !== 2 || first === undefined || target.kind !== 'subShape'
    || target.ref.fingerprint.kind !== 'face') return false;
  if (first.componentId === target.componentId) return true;
  const planned = planWeldConstraintSuspension(state.assembly, [first.componentId, target.componentId]);
  return planned !== null && planned.conflicts.length > 0;
}

function beginFilletWeldFor(state: AppState, set: (patch: Partial<AppState>) => void,
  selection = state.selection): boolean {
  if (state.assembly === null || state.assemblyPlacement !== null || state.assemblyMateDraft !== null
    || state.assemblyDrag !== null || state.isComputing) return false;
  if (selectedCircularWeldId(state.assembly, selection) !== null) return state.beginCircularWeld(selection);
  const weldId = selectedWeldId(state.assembly, selection);
  const draft = weldId === null ? createFilletWeldDraft(state.activeDocumentId)
    : createFilletWeldEditDraft(state.activeDocumentId, state.assembly, weldId);
  if (draft === null) return false;
  // 動かしている部品は無い(上で確かめた)ので、前に押した時の動かせない等の知らせは古い。状態欄の断りとして
  // 溶接の案内より先に出続けないよう、打ちかけを始める時に消す(ビードを押して選ぶと、その押下で知らせが残る)。
  const nestedEdit = weldId !== null && isOccurrenceWeld(state.assembly, weldId) && state.assemblyView !== null
    ? nestedWeldEditPreviewFor(state.assembly, state.assemblyLibrary, state.assemblyView, draft) : null;
  const nestedEditRoute = weldId !== null && isOccurrenceWeld(state.assembly, weldId);
  set({ assemblyWeldConstraintChoice: null, assemblyCircularWeldDraft: null, assemblyCircularWeldPreview: null, assemblyFilletWeldDraft: draft, assemblyChildWeldEdit: null, assemblyNestedWeldDraft: null, assemblyNestedWeldPreview: nestedEdit,
    assemblyFilletWeldPreview: weldId === null ? null : nestedEditRoute
      ? nestedWeldEditDisplayPreview(nestedEdit, draft, state.assembly) : filletWeldPreviewFor(state, draft),
    assemblyDragNotice: null,
    assemblyBoltedJointDraft: null, assemblyBoltedJointPreview: null, assemblyNestedBoltDraft: null, assemblyNestedBoltPreview: null,
    standardPartPickerOpen: false, assemblyExplodeDraft: null, assemblyExplodeError: null });
  return true;
}

function reselectFilletWeldFor(state: AppState, expected: AssemblyFilletWeldDraft): Partial<AppState> | null {
  const { assembly, assemblyView, assemblyChildWeldEdit, assemblyFilletWeldDraft } = state;
  if (assemblyFilletWeldDraft !== expected || expected.weldId === null || expected.documentId !== state.activeDocumentId
    || assembly === null || assemblyView?.sourceDocument !== assembly
    || state.assemblyWeldMeshGuide !== null || state.isComputing
    || (expected.reselectFrom !== undefined && expected.reselectFrom !== assembly)) return null;
  if (assemblyChildWeldEdit !== null && scopedChildWeld(state, assemblyChildWeldEdit) === null) return null;
  const nested = assemblyChildWeldEdit !== null || isOccurrenceWeld(assembly, expected.weldId);
  const saved = nested && assemblyChildWeldEdit === null ? straightWeldReselectionOwners(assembly, expected.weldId) : undefined;
  if (saved === null) return null;
  const draft = { ...expected, picks: [], reselectFrom: assembly, ...(saved === undefined ? {} : { reselectOwners: saved }) };
  return {
    assemblyFilletWeldDraft: draft, assemblyFilletWeldPreview: { kind: 'issue', issue: { kind: 'needPicks', count: 0 } },
    assemblyNestedWeldDraft: nested
      ? createNestedWeldDraft(expected.documentId) : null,
    assemblyNestedWeldPreview: null,
  };
}

function pickNestedWeldFor(state: AppState, pick: OccurrenceWeldPick): Partial<AppState> | null {
  const { assembly, assemblyView: view, assemblyFilletWeldDraft: weld, assemblyChildWeldEdit: child } = state;
  if (weld === null || weld.documentId !== state.activeDocumentId || assembly === null || view === null || state.isComputing) return null;
  if (weld.weldId !== null && (weld.reselectFrom !== assembly || state.assemblyNestedWeldDraft === null)) return null;
  const current = state.assemblyNestedWeldDraft ?? weld.picks.reduce<NestedWeldDraft | null>((draft, flat) => (draft === null
    || flat.kind !== 'subShape' ? null : appendNestedWeldPick(draft, { path: [flat.componentId], ref: flat.ref })),
  createNestedWeldDraft(state.activeDocumentId));
  if (current === null || current.documentId !== state.activeDocumentId) return null;
  const owner = straightWeldReselectionOwner(weld, assembly, current.picks.length);
  if (owner === null) return null;
  if (owner !== undefined && (view.source?.document !== assembly || view.source.library !== state.assemblyLibrary
    || !straightWeldPickOwnerMatches(owner, pick.path, pick.ref.bodyFeatureId))) return null;
  if (child !== null) {
    const endpoints = child.occurrenceEndpoints ?? child.legacyEndpoints;
    if (endpoints === undefined || !sameWeldOccurrence(pick.path, endpoints[current.picks.length === 2 ? 1 : 0])) return null;
  }
  const next = appendNestedWeldPick(current, pick);
  if (next === null) return null;
  if (child !== null) return { assemblyNestedWeldDraft: next, ...childWeldPreviews(state, child, weld, next) };
  if (weld.weldId !== null) {
    const edit = nestedWeldEditPreviewFor(assembly, state.assemblyLibrary, view, weld, next);
    return { assemblyNestedWeldDraft: next, assemblyNestedWeldPreview: edit,
      assemblyFilletWeldPreview: nestedWeldEditDisplayPreview(edit, weld, assembly) };
  }
  const preview = nestedWeldPreviewFor(assembly, state.assemblyLibrary, view, weld, next);
  return { assemblyWeldConstraintChoice: null, assemblyFilletWeldDraft: { ...weld, picks: [] },
    assemblyNestedWeldDraft: next, assemblyNestedWeldPreview: preview,
    assemblyFilletWeldPreview: nestedWeldDisplayPreview(preview, next, weld) };
}

export function createFilletWeldActions(set: (patch: Partial<AppState>) => void, get: () => AppState): FilletWeldSlice {
  return {
    beginFilletWeld: (selection) => beginFilletWeldFor(get(), set, selection),
    reselectFilletWeld: (expected) => {
      const next = reselectFilletWeldFor(get(), expected);
      if (next === null) return false;
      set(next);
      return true;
    },
    pickFilletWeldTarget: (target) => {
      const state = get();
      const draft = state.assemblyFilletWeldDraft;
      if (draft === null || draft.documentId !== state.activeDocumentId || state.assembly === null) return false;
      if (draft.reselectFrom !== undefined && draft.reselectFrom !== state.assembly) return false;
      if (target.kind === 'subShape' && (state.assemblyNestedWeldDraft !== null
        || (draft.weldId === null && needsWeldOccurrenceRoute(state, draft, target)))) {
        return get().pickNestedFilletWeldTarget({ path: [target.componentId], ref: target.ref });
      }
      if (state.assemblyNestedWeldDraft !== null) return false;
      const next = appendFilletWeldPick(draft, target);
      if (next === null) return false;
      set({ assemblyFilletWeldDraft: next, assemblyFilletWeldPreview: filletWeldPreviewFor(state, next) });
      return true;
    },
    updateFilletWeldDraft: (patch) => {
      const state = get();
      const draft = state.assemblyFilletWeldDraft;
      if (draft === null || draft.documentId !== state.activeDocumentId) return;
      const next = { ...draft, ...patch };
      const childEdit = state.assemblyChildWeldEdit;
      if (childEdit !== null) {
        // 子の定義の溶接を直している: 予告はその定義の文書で作り直す(根の文書の溶接へ落とさない)。
        set({ assemblyFilletWeldDraft: next, ...childWeldPreviews(state, childEdit, next) });
        return;
      }
      if (next.weldId !== null && state.assembly !== null && isOccurrenceWeld(state.assembly, next.weldId)) {
        // 保存した入れ子の溶接を直す: 欄の変更のたびに直しの予告を作り直す(平らの予告へ落とさない)。
        const edit = state.assemblyView === null ? null
          : nestedWeldEditPreviewFor(state.assembly, state.assemblyLibrary, state.assemblyView, next, state.assemblyNestedWeldDraft ?? undefined);
        set({ assemblyFilletWeldDraft: next, assemblyNestedWeldPreview: edit, assemblyFilletWeldPreview: nestedWeldEditDisplayPreview(edit, next, state.assembly) });
        return;
      }
      const nested = state.assemblyNestedWeldDraft;
      if (nested !== null && state.assembly !== null && state.assemblyView !== null) {
        const preview = nestedWeldPreviewFor(state.assembly, state.assemblyLibrary, state.assemblyView, next, nested, state.assemblyWeldConstraintChoice);
        set({ assemblyFilletWeldDraft: next, assemblyNestedWeldPreview: preview, assemblyFilletWeldPreview: nestedWeldDisplayPreview(preview, nested, next) });
        return;
      }
      set({ assemblyFilletWeldDraft: next, assemblyFilletWeldPreview: filletWeldPreviewFor(state, next) });
    },
    cancelFilletWeld: () => {
      // 取消は文書も履歴も変えない。下書きと予告だけを消す。
      set({ assemblyWeldConstraintChoice: null, assemblyWeldMeshGuide: null, assemblyFilletWeldDraft: null, assemblyFilletWeldPreview: null, assemblyCircularWeldDraft: null, assemblyCircularWeldPreview: null, assemblyNestedWeldDraft: null, assemblyNestedWeldPreview: null, assemblyChildWeldEdit: null });
    },
    pickNestedFilletWeldTarget: (pick) => {
      const next = pickNestedWeldFor(get(), pick);
      if (next === null) return false;
      set(next);
      return true;
    },
    commitNestedFilletWeldEdit: () => {
      if (get().assemblyWeldMeshGuide !== null) return false;
      const state = get();
      const weld = state.assemblyFilletWeldDraft;
      const preview = state.assemblyNestedWeldPreview;
      if (weld === null || weld.weldId === null || weld.documentId !== state.activeDocumentId || state.assembly === null
        || state.assemblyView === null || state.isComputing || preview?.kind !== 'edit' || !preview.result.ok) return false;
      const selected = state.assemblyNestedWeldDraft ?? undefined;
      const result = commitNestedWeldEdit(state.assembly, state.assemblyLibrary, state.assemblyView, weld, preview.result, selected);
      if (result === null || !result.ok) {
        // 予告の後に表示・文書・結び付けが変わった。文書は変えず、いまの状態で予告し直して理由を見せる。
        const again = nestedWeldEditPreviewFor(state.assembly, state.assemblyLibrary, state.assemblyView, weld, selected);
        set({ assemblyNestedWeldPreview: again, assemblyFilletWeldPreview: nestedWeldEditDisplayPreview(again, weld, state.assembly) });
        return false;
      }
      get().applyAssembly(result.document);
      set({ assemblyNestedWeldDraft: null, assemblyNestedWeldPreview: null, assemblyFilletWeldPreview: null });
      return true;
    },
    commitNestedFilletWeld: () => {
      if (get().assemblyWeldMeshGuide !== null) return false;
      const state = get();
      const weld = state.assemblyFilletWeldDraft;
      const draft = state.assemblyNestedWeldDraft;
      const preview = state.assemblyNestedWeldPreview;
      if (weld === null || draft === null || draft.documentId !== state.activeDocumentId || state.assembly === null
        || state.assemblyView === null || state.isComputing || preview?.kind !== 'plan' || !preview.result.ok) return false;
      const choices = nestedWeldChoices(weld, draft);
      const context = nestedJointCommandContext(state.assembly, state.assemblyLibrary, state.assemblyView, state.assemblyWeldConstraintChoice);
      const result = choices === null ? null : commitNestedWeld(context, draft, choices, preview.result);
      if (result === null || !result.ok || !weldCommitKeepsOtherConstraints(state, result.document,
        result.library ?? state.assemblyLibrary, draft.picks[0]?.path.slice(0, -1))) {
        // 予告の後に表示・文書・持ち主が変わった。文書は変えず、いまの状態で予告し直して理由を見せる。
        const again = nestedWeldPreviewFor(state.assembly, state.assemblyLibrary, state.assemblyView, weld, draft, state.assemblyWeldConstraintChoice);
        set({ assemblyNestedWeldPreview: again, assemblyFilletWeldPreview: nestedWeldDisplayPreview(again, draft, weld) });
        return false;
      }
      get().applyAssembly(result.document, result.library);
      set({ assemblyNestedWeldDraft: null, assemblyNestedWeldPreview: null, assemblyChildWeldEdit: null, assemblyFilletWeldPreview: null });
      return true;
    },
    commitFilletWeld: () => {
      if (get().assemblyWeldMeshGuide !== null) return false;
      // 子の定義の直しは、影響する配置の数を確かめる commitChildFilletWeldEdit だけで確定する。
      if (get().assemblyChildWeldEdit !== null) return false;
      const routed = get();
      const routedWeldId = routed.assemblyFilletWeldDraft?.weldId;
      // 保存した入れ子の溶接を直している時は、入れ子の直しの確定へ(平らの確定へ落とさない)。
      if (routedWeldId !== undefined && routedWeldId !== null && routed.assembly !== null
        && isOccurrenceWeld(routed.assembly, routedWeldId)) return get().commitNestedFilletWeldEdit();
      if (get().assemblyNestedWeldDraft !== null) return get().commitNestedFilletWeld();
      const state = get();
      const draft = state.assemblyFilletWeldDraft;
      const preview = state.assemblyFilletWeldPreview;
      const view = state.assemblyView;
      if (draft === null || draft.documentId !== state.activeDocumentId || state.assembly === null || view === null
        || preview?.kind !== 'plan' || !preview.result.ok || state.isComputing) return false;
      const context = filletWeldDraftContext(state.assembly, view, state.assemblyLibrary);
      const result = 'kind' in context ? { ok: false as const } : commitFilletWeldDraft(context, draft, preview.result.plan);
      if (!result.ok) {
        // 予告の後に形・版・配置が変わった。文書は変えず、いまの状態で予告し直して理由を見せる。
        set({ assemblyFilletWeldPreview: filletWeldPreviewFor(state, draft) });
        return false;
      }
      get().applyAssembly(result.document);
      return true;
    },
    beginChildFilletWeldEdit: (path) => {
      const state = get();
      if (state.assembly === null || state.assemblyView === null || state.assemblyPlacement !== null
        || state.assemblyMateDraft !== null || state.assemblyDrag !== null || state.isComputing) return false;
      const target = childWeldDefinitionTarget(state.assembly, state.assemblyLibrary, path);
      if ('refusal' in target) return false;
      const draft = createFilletWeldEditDraft(state.activeDocumentId, target.child, target.weldId);
      if (draft === null) return false;
      set({ assemblyFilletWeldDraft: draft, assemblyChildWeldEdit: target,
        ...childWeldPreviews(state, target, draft),
        assemblyNestedWeldDraft: null, assemblyDragNotice: null,
        assemblyBoltedJointDraft: null, assemblyBoltedJointPreview: null, assemblyNestedBoltDraft: null, assemblyNestedBoltPreview: null,
        standardPartPickerOpen: false, assemblyExplodeDraft: null, assemblyExplodeError: null });
      return true;
    },
    commitChildFilletWeldEdit: (confirmed) => {
      if (get().assemblyWeldMeshGuide !== null) return false;
      const state = get();
      const target = state.assemblyChildWeldEdit;
      const draft = state.assemblyFilletWeldDraft;
      const view = state.assemblyView;
      if (target === null || draft === null || draft.documentId !== state.activeDocumentId || state.assembly === null
        || view === null || view.sourceDocument !== state.assembly || state.isComputing) return false;
      if (target.occurrenceEndpoints !== undefined) {
        const input = childOccurrenceEdit(state, target, draft), preview = state.assemblyNestedWeldPreview;
        if (input === null || preview?.kind !== 'edit' || !preview.result.ok) return false;
        const edited = commitOccurrenceFilletWeldEdit(input.scope.context, input.request, preview.result);
        const result = edited.ok ? input.scope.commit(edited.document) : null;
        if (result === null) { set(childWeldPreviews(state, target, draft)); return false; }
        state.applyAssembly(result.document, result.library);
        return true;
      }
      const geometry = childDefinitionEditGeometry(state, target, draft, view);
      if (geometry === null) {
        set(childWeldPreviews(state, target, draft));
        return false;
      }
      const result = commitChildWeldDefinitionEdit(state.assembly, state.assemblyLibrary, target, geometry.draft, confirmed,
        geometry.resolve, geometry.parts);
      if (!result.ok) {
        // 確かめが無い・数が違う・古い・計画が断られた: 文書も履歴も変えず、今の定義で予告し直す。
        set({ assemblyFilletWeldPreview: childWeldPreviewFor(state, target, draft) });
        return false;
      }
      get().applyAssembly(result.document, result.library);
      return true;
    },
    commitLegacyWeldInSelectedOccurrence: () => {
      if (get().assemblyWeldMeshGuide !== null) return false;
      const state = get();
      const result = commitLegacyChildOccurrence(state);
      if (result === null || get() !== state) return false;
      state.applyAssembly(result.document, result.library);
      return true;
    },
    removeFilletWeldDraft: () => {
      const state = get();
      const draft = state.assemblyFilletWeldDraft;
      if (draft === null || draft.weldId === null || draft.documentId !== state.activeDocumentId
        || state.assembly === null || state.isComputing) return false;
      const segments = weldSegmentsOf(state.assembly).get(draft.weldId) ?? [];
      if (segments.length === 0) return false;
      // ビードだけを消す。溶接した部品の組は残す(組を解くのは「締結を外す」)。1 回が Undo の 1 段。
      const removed = removeFilletWeld(state.assembly, segments.map((component) => component.id));
      get().applyAssembly(removed);
      // ビードの面を元にしていたアセンブリの中の参照は外れるので、名を知らせる。
      set({ fileMessage: lostReferenceMessage(contextLinksLostBy(state.assembly, removed, state.assemblyLibrary)) });
      return true;
    },
  };
}
