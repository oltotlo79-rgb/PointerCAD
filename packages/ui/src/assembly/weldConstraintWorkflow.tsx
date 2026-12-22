import type { WeldConstraintRef, WeldConstraintSuspensionPlan } from '@pointercad/model';
import { useAppStore } from '../store/useAppStore.js';
import type { AppState } from '../store/appState.js';
import { WeldConstraintConflictFields } from './WeldConstraintConflictFields.js';

/** 直線・円の溶接と、入れ子の締結(X-07。溶接と同じ止める拘束の選び方)。 */
type Mode = 'straight' | 'circle' | 'bolt';
type Draft = NonNullable<AppState['assemblyFilletWeldDraft'] | AppState['assemblyCircularWeldDraft']
  | AppState['assemblyNestedBoltDraft']>;
interface SelectionOwner {
  readonly draft: Draft;
  readonly documentVersion: number;
  readonly choice: AppState['assemblyWeldConstraintChoice'];
}

function currentDraft(state: AppState, mode: Mode) {
  return mode === 'straight' ? state.assemblyFilletWeldDraft
    : mode === 'circle' ? state.assemblyCircularWeldDraft : state.assemblyNestedBoltDraft;
}

function sameConstraintPlan(left: WeldConstraintSuspensionPlan | undefined, right: WeldConstraintSuspensionPlan) {
  return left?.document === right.document && left.owners[0] === right.owners[0] && left.owners[1] === right.owners[1]
    && left.conflicts.length === right.conflicts.length && left.conflicts.every((row, index) =>
      row.id === right.conflicts[index]?.id && row.kind === right.conflicts[index]?.kind);
}

function displayedPlan(state: AppState, mode: Mode): WeldConstraintSuspensionPlan | undefined {
  if (mode === 'bolt') {
    // 入れ子の締結の新しい置き方だけ(直す締結は入れ子の下書きを持たない)。
    const preview = state.assemblyNestedBoltPreview;
    if (state.assemblyNestedBoltDraft === null || preview?.kind !== 'plan') return undefined;
    return (preview.result.ok ? undefined : preview.result.conflictPlan) ?? state.assemblyWeldConstraintChoice?.plan;
  }
  if (state.assemblyWeldMeshGuide !== null) return undefined;
  if (mode === 'straight') {
    const preview = state.assemblyNestedWeldPreview;
    if (state.assemblyFilletWeldDraft?.weldId !== null || preview?.kind !== 'plan') return undefined;
    return (preview.result.ok ? undefined : preview.result.conflictPlan) ?? state.assemblyWeldConstraintChoice?.plan;
  }
  const preview = state.assemblyCircularWeldPreview;
  if (state.assemblyCircularWeldDraft?.operation !== 'create' || preview === null) return undefined;
  return (preview.ok ? undefined : preview.conflictPlan) ?? state.assemblyWeldConstraintChoice?.plan;
}

function changeConstraintSelection(mode: Mode, owner: SelectionOwner, plan: WeldConstraintSuspensionPlan,
  selected: readonly WeldConstraintRef[]): void {
  const state = useAppStore.getState();
  if (state.isComputing || state.documentVersion !== owner.documentVersion || currentDraft(state, mode) !== owner.draft
    || state.assemblyWeldConstraintChoice !== owner.choice
    || !sameConstraintPlan(displayedPlan(state, mode), plan)
    || selected.some(ref => !plan.conflicts.some(row => row.id === ref.id && row.kind === ref.kind))) return;
  useAppStore.setState({ assemblyWeldConstraintChoice: { plan, selected: selected.map(({ id, kind }) => ({ id, kind })) } });
  if (mode === 'straight') useAppStore.getState().updateFilletWeldDraft({});
  else if (mode === 'circle') useAppStore.getState().refreshCircularWeldConstraintPreview();
  else useAppStore.getState().updateBoltedJointDraft({});
}

export function WeldConstraintSelection({ mode }: { readonly mode: Mode }): React.JSX.Element | null {
  const plan = useAppStore(state => displayedPlan(state, mode));
  const draft = useAppStore(state => currentDraft(state, mode));
  const documentVersion = useAppStore(state => state.documentVersion);
  const selection = useAppStore(state => state.assemblyWeldConstraintChoice);
  const disabled = useAppStore(state => state.isComputing);
  if (plan === undefined || draft === null || plan.conflicts.length === 0) return null;
  const selected = sameConstraintPlan(selection?.plan, plan) ? selection?.selected ?? [] : [];
  return <WeldConstraintConflictFields plan={plan} selected={selected} disabled={disabled}
    joint={mode === 'bolt' ? 'bolt' : 'weld'}
    onSelectionChange={next => changeConstraintSelection(mode, { draft, documentVersion, choice: selection }, plan, next)} />;
}

