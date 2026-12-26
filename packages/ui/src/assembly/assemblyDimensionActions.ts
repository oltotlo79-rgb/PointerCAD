import { findComponent, type AssemblyDimension, type AssemblyDocument, type MateTarget, type OriginElement, type RigidPlacement } from '@pointercad/model';
import { t, type MessageKey } from '../i18n/t.js';
import type { SelectionKind } from '../solid/subShapeSelection.js';
import type { AppState } from '../store/appState.js';
import { shownOccurrencePlacements } from '../store/assemblyOccurrenceDriveSlice.js';
import type { AssemblyView } from '../store/assemblySlice.js';
import { activeAssemblyDocument } from '../store/documentKind.js';
import { useAppStore } from '../store/useAppStore.js';
import type { MeasureLayerInput } from '../viewport/createMeasureLayer.js';
import {
  addAssemblyDimension, assemblyDimensionMarks, assemblyDimensionTargetCount, assemblyDimensionTargetFits, assemblyDimensionValue,
  moveAssemblyDimensionLeader, removeAssemblyDimension, renameAssemblyDimension, resolveAssemblyDimensionTarget,
  type AssemblyDimensionDraft, type AssemblyDimensionIssue,
} from './assemblyDimensionCommands.js';
import { displayedAssemblyPlacements } from './assemblyDisplayPlacements.js';
import { drivenAssembly } from './drivenAssembly.js';
import { assemblyTargetId } from './mateCommands.js';

export const ASSEMBLY_DIMENSION_ISSUE_KEYS: Readonly<Record<AssemblyDimensionIssue, MessageKey>> = {
  missingComponent: 'measure.dimension3d.reason.missingComponent',
  missingSubShape: 'measure.dimension3d.reason.missingSubShape',
  unusableFace: 'measure.dimension3d.reason.unusableFace',
  missingAxis: 'measure.dimension3d.reason.missingAxis',
  kind: 'measure.dimension3d.reason.kind',
  notParallel: 'measure.dimension3d.reason.notParallel',
  duplicate: 'measure.dimension3d.reason.duplicate',
  invalidGeometry: 'measure.dimension3d.reason.invalidGeometry',
};

export const ASSEMBLY_DIMENSION_PICK_KINDS: Readonly<Record<AssemblyDimension['kind'], Exclude<SelectionKind, 'body'>>> = {
  pointDistance: 'vertex', planeDistance: 'face', planeAngle: 'face', lineAngle: 'edge', radius: 'edge',
};

const posedViews = new WeakMap<AssemblyView, WeakMap<ReadonlyMap<string, RigidPlacement>, AssemblyView>>();
/** 部分組立の中の動きが在る時の、直前に作った表示(中の動きの一覧ごと)。 */
const drivenViews = new WeakMap<AppState['assemblyOccurrenceDrives'],
  { readonly view: AssemblyView; readonly placements: ReadonlyMap<string, RigidPlacement>; readonly posed: AssemblyView }>();

/** 部分組立の中の部品と、中の部品へ固定した部品も、動きの表示の所に置いた表示。 */
function drivenViewOf(state: AppState, document: AssemblyDocument, view: AssemblyView,
  placements: ReadonlyMap<string, RigidPlacement>): AssemblyView | null {
  const occurrences = shownOccurrencePlacements(state);
  if (occurrences.size === 0) return null;
  const last = drivenViews.get(state.assemblyOccurrenceDrives);
  if (last?.view === view && last.placements === placements) return last.posed;
  const posed = { ...view, resolved: drivenAssembly(document, view.resolved, placements, occurrences) };
  drivenViews.set(state.assemblyOccurrenceDrives, { view, placements, posed });
  return posed;
}

/** 寸法の値と線は、画面に出ているドラッグ・機構の配置でも同じ参照から解く。 */
export function assemblyDimensionViewOf(state: AppState): AssemblyView | null {
  const document = activeAssemblyDocument(state);
  const view = state.assemblyView;
  if (document === null || view === null || state.partEdit !== null || state.isComputing || state.recomputeCancelled
    || state.requestedGeneration !== state.completedGeneration
    || (view.sourceDocument !== undefined && view.sourceDocument !== document)) return null;
  const placements = displayedAssemblyPlacements(state);
  const driven = placements === undefined ? null : drivenViewOf(state, document, view, placements);
  if (driven !== null) return driven;
  if (placements === undefined || placements === view.resolved.placements) return view;
  let byPlacement = posedViews.get(view);
  if (byPlacement === undefined) {
    byPlacement = new WeakMap<ReadonlyMap<string, RigidPlacement>, AssemblyView>();
    posedViews.set(view, byPlacement);
  }
  const current = byPlacement.get(placements);
  if (current !== undefined) return current;
  const posed = { ...view, resolved: { ...view.resolved, placements } };
  byPlacement.set(placements, posed);
  return posed;
}

function putDimensionDraft(draft: AssemblyDimensionDraft): void {
  useAppStore.setState({ assemblyMateDraft: draft, selection: draft.targets.map(assemblyTargetId), hoveredElementId: null });
}

export function startAssemblyDimension(): void {
  const state = useAppStore.getState();
  if (assemblyDimensionViewOf(state) === null || state.assemblyPlacement !== null) return;
  const kind = state.selectionKind === 'face' ? 'planeDistance' : state.selectionKind === 'edge' ? 'lineAngle' : 'pointDistance';
  putDimensionDraft({ mode: 'dimension', documentId: state.activeDocumentId, kind, targets: [] });
}

export function changeDimensionKind(kind: AssemblyDimension['kind']): void {
  const draft = useAppStore.getState().assemblyMateDraft;
  if (draft?.mode === 'dimension' && draft.kind !== kind) putDimensionDraft({ ...draft, kind, targets: [], issue: null });
}

export function removeDimensionTarget(index: number): void {
  const draft = useAppStore.getState().assemblyMateDraft;
  if (draft?.mode === 'dimension') putDimensionDraft({ ...draft, targets: draft.targets.filter((_, i) => i !== index), issue: null });
}

export function addDimensionTarget(target: MateTarget): boolean {
  const state = useAppStore.getState();
  const { assembly, assemblyMateDraft: draft } = state;
  const view = assemblyDimensionViewOf(state);
  if (assembly === null || draft?.mode !== 'dimension' || draft.documentId !== state.activeDocumentId
    || state.assemblyPlacement !== null || view === null) return false;
  const refuse = (key: MessageKey): false => {
    useAppStore.setState({ assemblyMateDraft: { ...draft, issue: t(key) } });
    return false;
  };
  const candidate = resolveAssemblyDimensionTarget(assembly, view, target);
  if (!candidate.ok) return refuse(ASSEMBLY_DIMENSION_ISSUE_KEYS[candidate.code]);
  if (!assemblyDimensionTargetFits(draft.kind, candidate)) return refuse(ASSEMBLY_DIMENSION_ISSUE_KEYS.kind);
  if (draft.targets.some((previous) => resolveAssemblyDimensionTarget(assembly, view, previous).id === candidate.id)) {
    return refuse(ASSEMBLY_DIMENSION_ISSUE_KEYS.duplicate);
  }
  if (draft.targets.length >= assemblyDimensionTargetCount(draft.kind)) return refuse('measure.dimension3d.tooMany');
  putDimensionDraft({ ...draft, targets: [...draft.targets, target], issue: null });
  return true;
}

export function addSelectedDimensionOrigin(element: OriginElement): boolean {
  const state = useAppStore.getState();
  const assembly = state.assembly;
  if (assembly === null) return false;
  const components = state.selection.filter((id) => findComponent(assembly, id)?.suppressed === false);
  return components.length === 1 && addDimensionTarget({ kind: 'origin', componentId: components[0], element });
}

type DimensionDraftCheck =
  | { readonly ok: true; readonly kind: AssemblyDimension['kind']; readonly targets: readonly MateTarget[] }
  | { readonly ok: false; readonly reasonKey: MessageKey };

export function dimensionDraftCheck(state: AppState): DimensionDraftCheck | null {
  const { assembly, assemblyMateDraft: draft } = state;
  if (assembly === null || draft?.mode !== 'dimension' || draft.documentId !== state.activeDocumentId
    || draft.targets.length !== assemblyDimensionTargetCount(draft.kind)) return null;
  const view = assemblyDimensionViewOf(state);
  if (state.assemblyPlacement !== null || view === null) return { ok: false, reasonKey: 'assembly.mate.waitForGeometry' };
  const [a, b] = draft.targets;
  const value = assemblyDimensionValue(draft.kind, resolveAssemblyDimensionTarget(assembly, view, a),
    b === undefined ? undefined : resolveAssemblyDimensionTarget(assembly, view, b));
  return value.ok ? { ok: true, kind: draft.kind, targets: draft.targets }
    : { ok: false, reasonKey: ASSEMBLY_DIMENSION_ISSUE_KEYS[value.reason] };
}

const NO_MARKS: readonly MeasureLayerInput[] = [];

export function assemblyDimensionMarksOf(state: AppState): readonly MeasureLayerInput[] {
  const assembly = activeAssemblyDocument(state);
  if (assembly === null || (assembly.assemblyDimensions?.length ?? 0) === 0) return NO_MARKS;
  const view = assemblyDimensionViewOf(state);
  return view === null ? NO_MARKS : assemblyDimensionMarks(assembly, view);
}

export function cancelDimensionDraft(): void {
  if (useAppStore.getState().assemblyMateDraft?.mode === 'dimension') {
    useAppStore.setState({ assemblyMateDraft: null, selection: [], hoveredElementId: null });
  }
}

export function handleDimensionDraftKey(key: string): boolean {
  if (useAppStore.getState().assemblyMateDraft?.mode !== 'dimension') return false;
  if (key === 'Escape') { cancelDimensionDraft(); return true; }
  if (key === 'Enter') { commitDimensionDraft(); return true; }
  return false;
}

export function commitDimensionDraft(): boolean {
  const state = useAppStore.getState();
  const check = dimensionDraftCheck(state);
  if (check === null || !check.ok || state.assembly === null) return false;
  const added = addAssemblyDimension(state.assembly, check.kind, check.targets);
  if (added === null) return false;
  state.applyAssembly(added.document);
  useAppStore.setState({ selection: [added.dimension.id], hoveredElementId: null });
  return true;
}

/** 文書が変わった時だけ 1 回入れる(同じ文書なら元に戻すに空の段を作らない)。 */
function applyDimensionChange(change: (document: AssemblyDocument) => AssemblyDocument): void {
  const state = useAppStore.getState();
  if (state.assembly === null) return;
  const next = change(state.assembly);
  if (next !== state.assembly) state.applyAssembly(next);
}

export function renameAssemblyDimensionById(id: string, name: string): void {
  applyDimensionChange((document) => renameAssemblyDimension(document, id, name));
}

/** 札の置き場所の 1 つの成分(0〜2 = X・Y・Z、mm)を変える。数として読めない文字・空は受けない。 */
export function moveAssemblyDimensionLeaderById(id: string, axis: 0 | 1 | 2, text: string): void {
  const value = text.trim() === '' ? Number.NaN : Number(text);
  applyDimensionChange((document) => {
    const current = document.assemblyDimensions?.find((item) => item.id === id);
    if (current === undefined) return document;
    const leader: [number, number, number] = [current.leader[0], current.leader[1], current.leader[2]];
    leader[axis] = value;
    return moveAssemblyDimensionLeader(document, id, leader);
  });
}

export function deleteAssemblyDimensionById(id: string): void {
  applyDimensionChange((document) => removeAssemblyDimension(document, id));
  const after = useAppStore.getState();
  if (after.selection.includes(id)) after.setSelection(after.selection.filter((item) => item !== id));
}
