import { expressionErrorMessage } from '../sketch/expressionErrorText.js';
import { findComponent, resolveMatePair, type JointKind, type MateKind, type MateTarget, type OriginElement } from '@pointercad/model';
import { t } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import { assemblyTargetId, availableMateKinds, chooseMateTarget, commitJoint, commitMate, createMateDraft, defaultMateSource,
  editMateDraft, hasRequiredMateTargets, mateTargetGuideKey, refreshMateDraft, removeMate, resolveCurrentMateTarget,
  toggleMateFlipped, usesGuidedMateSelection,
  type AssemblyMateDraft, type JointCommandOutcome, type MateCommandOutcome } from './mateCommands.js';

import { mateTargetMessage } from './mateTargetMessage.js';

type MateState = ReturnType<typeof useAppStore.getState>;

interface MateCheckInputs {
  readonly assembly: NonNullable<MateState['assembly']>;
  readonly view: MateState['assemblyView'];
  readonly blocked: boolean;
}

const mateChecks = new WeakMap<AssemblyMateDraft, MateCheckInputs & { readonly outcome: MateCommandOutcome }>();

/** Use one resolved result for an unchanged draft and geometry, including on commit. */
export function mateDraftCheck(state: MateState): MateCommandOutcome | null {
  const { assembly, assemblyMateDraft: draft, assemblyView: view } = state;
  if (assembly === null || draft === null || draft.mode === 'dimension' || draft.documentId !== state.activeDocumentId) return null;
  const blocked = state.assemblyPlacement !== null || state.isComputing;
  const cached = mateChecks.get(draft);
  if (cached?.assembly === assembly && cached.view === view && cached.blocked === blocked) return cached.outcome;
  const inputs = { assembly, view, blocked };
  const outcome = checkMateDraft(draft, inputs);
  mateChecks.set(draft, { ...inputs, outcome });
  return outcome;
}

function checkMateDraft(draft: AssemblyMateDraft, { assembly, view, blocked }: MateCheckInputs): MateCommandOutcome {
  if (blocked || view === null
    || (view.sourceDocument !== undefined && view.sourceDocument !== assembly)) {
    return { ok: false, reason: 'stale', message: t('assembly.mate.waitForGeometry') };
  }
  for (const target of draft.targets) {
    const resolved = resolveCurrentMateTarget(assembly, view, target);
    if (!resolved.ok) return { ok: false, reason: 'stale', message: mateTargetMessage(resolved) };
  }
  const refreshed = refreshMateDraft(assembly, view, draft);
  if (usesGuidedMateSelection(refreshed) && !hasRequiredMateTargets(refreshed)) {
    return { ok: false, reason: 'targets', message: t(mateTargetGuideKey(refreshed)) };
  }
  const result = commitMate(assembly, refreshed);
  if (!result.ok) return result;
  const { a, b } = resolveMatePair(result.mate, (target) => resolveCurrentMateTarget(assembly, view, target));
  return !a.ok ? { ok: false, reason: 'kind', message: mateTargetMessage(a) }
    : !b.ok ? { ok: false, reason: 'kind', message: mateTargetMessage(b) } : result;
}

export function mateFailureText(outcome: MateCommandOutcome | null): string | null {
  if (outcome === null || outcome.ok) return null;
  if (outcome.message !== undefined) return outcome.message;
  if (outcome.error !== undefined) return expressionErrorMessage(outcome.error);
  return t(outcome.reason === 'targets' ? 'assembly.mate.needTwo'
    : outcome.reason === 'sameComponent' ? 'assembly.mate.differentComponents'
      : outcome.reason === 'stale' ? 'assembly.mate.targetMissing' : 'assembly.mate.invalidTargets');
}

/** A normal next pick is guidance; a resolved refusal wins over a completion prompt. */
export function guidedMateStatus(draft: AssemblyMateDraft, check: MateCommandOutcome | null):
  { readonly text: string; readonly failed: boolean } | null {
  if (!usesGuidedMateSelection(draft)) return null;
  if (check === null) return { text: t('assembly.mate.waitForGeometry'), failed: false };
  if (check.ok) {
    return draft.issue == null
      ? { text: t(mateTargetGuideKey(draft)), failed: false }
      : { text: draft.issue, failed: draft.issue !== t('assembly.mate.guidedTargetLimit') };
  }
  const text = mateFailureText(check) ?? t('assembly.mate.invalidTargets');
  if (check.reason !== 'targets' || hasRequiredMateTargets(draft)) return { text, failed: true };
  if (draft.issue != null && draft.issue !== text) return { text: draft.issue, failed: true };
  return { text, failed: false };
}

function putDraft(draft: AssemblyMateDraft): void {
  const state = useAppStore.getState();
  const next = state.assembly !== null && state.assemblyView !== null
    ? refreshMateDraft(state.assembly, state.assemblyView, draft) : draft;
  useAppStore.setState({ assemblyMateDraft: next, selection: next.targets.map(assemblyTargetId),
    assemblyCircularWeldDraft: null, assemblyCircularWeldPreview: null });
}

/** 対象先行でもコマンド先行でも同じdraftを使う。種類変更では対象を捨てない。 */
export function startMate(kind: MateKind): void {
  const state = useAppStore.getState();
  if (state.assembly === null || state.assemblyPlacement !== null) return;
  const previous = state.assemblyMateDraft?.mode === 'dimension' ? null : state.assemblyMateDraft;
  if (previous === null && state.selectionKind === 'body') useAppStore.setState({ selectionKind: 'face' });
  const draft = previous?.documentId === state.activeDocumentId ? previous : createMateDraft(state.activeDocumentId, kind);
  putDraft({ ...draft, kind, jointKind: undefined, mode: 'command', source: draft.kind === kind ? draft.source : defaultMateSource(kind),
    minSource: draft.jointKind === undefined && draft.kind === kind ? draft.minSource : '',
    maxSource: draft.jointKind === undefined && draft.kind === kind ? draft.maxSource : '',
    alignmentChosen: draft.kind === kind ? draft.alignmentChosen : false, issue: null });
}

export function startJoint(kind: JointKind): void {
  const state = useAppStore.getState();
  if (state.assembly === null || state.assemblyPlacement !== null) return;
  const previous = state.assemblyMateDraft?.mode === 'dimension' ? null : state.assemblyMateDraft;
  if (previous === null && state.selectionKind === 'body') useAppStore.setState({ selectionKind: 'face' });
  const draft = previous?.documentId === state.activeDocumentId
    ? previous
    : createMateDraft(state.activeDocumentId, 'coincident');
  putDraft({ ...draft, jointKind: kind, mode: 'command', issue: null });
}

export function cancelMate(): void {
  useAppStore.setState({ assemblyMateDraft: null, selection: [], hoveredElementId: null });
}

export function updateMateSource(source: string): void {
  const draft = useAppStore.getState().assemblyMateDraft;
  if (draft !== null && draft.mode !== 'dimension') useAppStore.setState({ assemblyMateDraft: { ...draft, source, issue: null } });
}

export function toggleDraftFlipped(): void {
  const draft = useAppStore.getState().assemblyMateDraft;
  if (draft !== null && draft.mode !== 'dimension') useAppStore.setState({ assemblyMateDraft: { ...draft, flipped: !draft.flipped, alignmentChosen: true, issue: null } });
}

export function removeDraftTarget(index: number): void {
  const draft = useAppStore.getState().assemblyMateDraft;
  if (draft !== null && draft.mode !== 'dimension') putDraft({ ...draft, targets: draft.targets.filter((_, i) => i !== index),
    targetKinds: draft.targetKinds.filter((_, i) => i !== index), alignmentChosen: false, issue: null });
}

export function addMateTarget(target: MateTarget): boolean {
  const state = useAppStore.getState();
  if (state.assembly === null || state.assemblyPlacement !== null || state.assemblyView === null || state.isComputing) return false;
  let draft = state.assemblyMateDraft;
  if (draft !== null && (draft.mode === 'dimension' || draft.documentId !== state.activeDocumentId)) return false;
  const resolved = resolveCurrentMateTarget(state.assembly, state.assemblyView, target);
  if (!resolved.ok) {
    if (draft !== null) useAppStore.setState({ assemblyMateDraft: { ...draft, issue: mateTargetMessage(resolved) } });
    return false;
  }
  draft ??= { ...createMateDraft(state.activeDocumentId, 'coincident'), mode: 'selection' };
  const picked = chooseMateTarget(draft, target, resolved.target.kind);
  if (!picked.ok) {
    useAppStore.setState({ assemblyMateDraft: { ...draft, issue: t(picked.guide) } });
    return false;
  }
  putDraft({ ...picked.draft, issue: null });
  return true;
}

export function addSelectedOriginTarget(element: OriginElement): boolean {
  const state = useAppStore.getState();
  const assembly = state.assembly;
  if (assembly === null) return false;
  const components = state.selection.filter((id) => findComponent(assembly, id) !== undefined);
  return components.length === 1 && addMateTarget({ kind: 'origin', componentId: components[0], element });
}

export function commitMateDraft(): MateCommandOutcome | null {
  const state = useAppStore.getState();
  const outcome = mateDraftCheck(state);
  if (outcome?.ok === true) {
    state.applyAssembly(outcome.document);
    useAppStore.setState({ selection: [outcome.mate.id], hoveredElementId: null });
  } else if (outcome !== null && state.assemblyMateDraft !== null) {
    useAppStore.setState({ assemblyMateDraft: { ...state.assemblyMateDraft, issue: mateFailureText(outcome) } });
  }
  return outcome;
}

export function updateJointRangeSource(bound: 'min' | 'max', source: string): void {
  const draft = useAppStore.getState().assemblyMateDraft;
  if (draft === null || draft.mode === 'dimension') return;
  useAppStore.setState({ assemblyMateDraft: {
    ...draft,
    [bound === 'min' ? 'minSource' : 'maxSource']: source,
    issue: null,
  } });
}

export function jointDraftCheck(state: MateState, kind: JointKind): JointCommandOutcome | null {
  const draft = state.assemblyMateDraft;
  const assembly = state.assembly;
  const view = state.assemblyView;
  if (assembly === null || view === null || draft === null || draft.mode === 'dimension' || draft.jointKind !== kind
    || draft.documentId !== state.activeDocumentId || draft.targets.length !== 2
    || state.assemblyPlacement !== null || state.isComputing) return null;
  const resolved = draft.targets.map((target) => resolveCurrentMateTarget(assembly, view, target));
  const stale = resolved.find((result) => !result.ok);
  if (stale !== undefined && !stale.ok) return { ok: false, reason: 'stale', message: mateTargetMessage(stale) };
  if (kind !== 'ball' && !resolved.every((result) => result.ok && 'direction' in result.target)) {
    return { ok: false, reason: 'kind' };
  }
  return commitJoint(assembly, draft);
}

export function jointFailureText(outcome: JointCommandOutcome | null): string | null {
  if (outcome === null || outcome.ok) return null;
  if (outcome.message !== undefined) return outcome.message;
  if (outcome.error !== undefined) return expressionErrorMessage(outcome.error);
  return t(outcome.reason === 'targets' ? 'assembly.mate.needTwo'
    : outcome.reason === 'sameComponent' ? 'assembly.mate.differentComponents'
      : outcome.reason === 'stale' ? 'assembly.mate.targetMissing'
        : outcome.reason === 'range' ? 'assembly.joint.invalidRange' : 'assembly.joint.invalidTargets');
}

export function jointDraftReady(state: MateState, kind: JointKind): boolean {
  return jointDraftCheck(state, kind)?.ok === true;
}

export function jointKindReadiness(state: MateState, kind: JointKind): {
  readonly ready: boolean; readonly reasonKey: 'assembly.mate.notReady' | null;
} {
  const assembly = state.assembly;
  if (assembly === null || state.assemblyPlacement !== null
    || assembly.components.filter((component) => !component.suppressed).length < 2) {
    return { ready: false, reasonKey: 'assembly.mate.notReady' };
  }
  const draft = state.assemblyMateDraft;
  if (draft === null || draft.mode === 'dimension' || draft.targets.length < 2) return { ready: true, reasonKey: null };
  const view = state.assemblyView;
  if (draft.targets.length !== 2 || view === null) {
    return { ready: false, reasonKey: 'assembly.mate.notReady' };
  }
  const resolved = draft.targets.map((target) =>
    resolveCurrentMateTarget(assembly, view, target));
  const ready = resolved.every((result) => result.ok)
    && (kind === 'ball' || resolved.every((result) =>
      result.ok && 'direction' in result.target));
  return ready
    ? { ready: true, reasonKey: null }
    : { ready: false, reasonKey: 'assembly.mate.notReady' };
}

export function commitJointDraft(): boolean {
  const state = useAppStore.getState();
  const draft = state.assemblyMateDraft;
  if (draft === null || draft.mode === 'dimension' || draft.jointKind === undefined) return false;
  const outcome = jointDraftCheck(state, draft.jointKind);
  if (outcome?.ok !== true) {
    if (outcome !== null) useAppStore.setState({ assemblyMateDraft: { ...draft, issue: jointFailureText(outcome) } });
    return false;
  }
  state.applyAssembly(outcome.document);
  useAppStore.setState({ selection: [outcome.joint.id], hoveredElementId: null });
  return true;
}

export function handleMateKey(key: string, isComposing = false): boolean {
  const draft = useAppStore.getState().assemblyMateDraft;
  if (isComposing || draft === null || draft.mode === 'dimension') return false;
  if (key === 'Escape') { cancelMate(); return true; }
  if (key === 'Enter') {
    if (draft.jointKind === undefined) commitMateDraft();
    else commitJointDraft();
    return true;
  }
  return false;
}

interface MateKindChoices {
  readonly kinds: readonly MateKind[];
  /** 対象がまだ揃わず、どの種類からでも始められる時だけ null。 */
  readonly unavailableKey: 'assembly.mate.notReady' | 'assembly.mate.needTwo' | 'assembly.mate.invalidTargets' | null;
}

export function mateKindChoices(state: MateState): MateKindChoices {
  if (state.assembly === null || state.assemblyPlacement !== null || state.assembly.components.filter((c) => !c.suppressed).length < 2)
    return { kinds: [], unavailableKey: 'assembly.mate.notReady' };
  const draft = state.assemblyMateDraft;
  if (draft === null || draft.mode === 'dimension' || draft.targets.length < 2) return { kinds: [], unavailableKey: null };
  if (draft.targets.length !== 2) return { kinds: [], unavailableKey: 'assembly.mate.needTwo' };
  const current = state.assemblyView === null ? draft : refreshMateDraft(state.assembly, state.assemblyView, draft);
  const [a, b] = current.targetKinds;
  return { kinds: a !== undefined && b !== undefined ? availableMateKinds(a, b) : [], unavailableKey: 'assembly.mate.invalidTargets' };
}

export function mateKindReadiness(state: MateState, kind: MateKind, choices = mateKindChoices(state)): {
  readonly ready: boolean; readonly reasonKey: MateKindChoices['unavailableKey'];
} {
  const ready = kind === 'symmetric' || kind === 'width' || choices.unavailableKey === null || choices.kinds.includes(kind);
  return { ready, reasonKey: ready ? null : choices.unavailableKey };
}

export function editAssemblyMate(mateId: string): void {
  const state = useAppStore.getState();
  if (state.assemblyPlacement !== null) return;
  const mate = state.assembly?.mates.find((item) => item.id === mateId);
  if (mate !== undefined) putDraft(editMateDraft(state.activeDocumentId, mate));
}

export function deleteAssemblyMate(mateId: string): void {
  const state = useAppStore.getState();
  if (state.assembly === null) return;
  const next = removeMate(state.assembly, mateId);
  if (next !== state.assembly) state.applyAssembly(next);
}

export function flipAssemblyMate(mateId: string): void {
  const state = useAppStore.getState();
  if (state.assembly === null) return;
  const next = toggleMateFlipped(state.assembly, mateId);
  if (next !== state.assembly) state.applyAssembly(next);
}
