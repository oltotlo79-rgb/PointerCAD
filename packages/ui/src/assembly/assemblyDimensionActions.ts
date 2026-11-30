import type { AssemblyDimension, AssemblyDocument, MateTarget } from '@pointercad/model';
import type { MessageKey } from '../i18n/t.js';
import { activeAssemblyDocument } from '../store/documentKind.js';
import { useAppStore } from '../store/useAppStore.js';
import type { MeasurementState } from '../viewport/createMeasureLayer.js';
import {
  addAssemblyDimension,
  assemblyDimensionKindOf,
  assemblyDimensionMarks,
  assemblyDimensionValue,
  moveAssemblyDimensionLeader,
  removeAssemblyDimension,
  renameAssemblyDimension,
  type AssemblyDimensionIssue,
} from './assemblyDimensionCommands.js';
import { resolveCurrentMateTarget } from './mateCommands.js';

/**
 * 組立の 3D の寸法記入(N-30)の、ストアを読む操作。文書を変える操作は 1 回の確定で `applyAssembly` を 1 回だけ呼ぶ
 * (元に戻す 1 回で戻る)。入口は合致の打ちかけの窓の「寸法として残す」(メニューは変えない)。
 */

type DimensionState = ReturnType<typeof useAppStore.getState>;

/** 値を出せない理由の符号 → 画面の文の鍵(計算部は符号だけを返し、文はここで引く)。 */
export const ASSEMBLY_DIMENSION_ISSUE_KEYS: Readonly<Record<AssemblyDimensionIssue, MessageKey>> = {
  missingComponent: 'measure.dimension3d.reason.missingComponent',
  missingSubShape: 'measure.dimension3d.reason.missingSubShape',
  unusableFace: 'measure.dimension3d.reason.unusableFace',
  missingAxis: 'measure.dimension3d.reason.missingAxis',
  kind: 'measure.dimension3d.reason.kind',
  notParallel: 'measure.dimension3d.reason.notParallel',
};

type DimensionDraftCheck =
  | { readonly ok: true; readonly kind: AssemblyDimension['kind']; readonly targets: readonly [MateTarget, MateTarget] }
  | { readonly ok: false; readonly reasonKey: MessageKey };

/**
 * 合致の打ちかけの 2 つの対象を、寸法の記入として残せるか。打ちかけが無い・ジョイント・合致の編集・対象が 2 つでない時は
 * null(釦を出さない)。形の計算中や古い表示の時は断る(合致の確定と同じ待ち)。
 */
export function dimensionDraftCheck(state: DimensionState): DimensionDraftCheck | null {
  const { assembly, assemblyMateDraft: draft, assemblyView: view } = state;
  if (assembly === null || draft === null || draft.documentId !== state.activeDocumentId || draft.jointKind !== undefined
    || draft.editingMateId !== null) return null;
  const [a, b] = draft.targets;
  if (draft.targets.length !== 2 || a === undefined || b === undefined) return null;
  if (state.assemblyPlacement !== null || state.isComputing || view === null
    || (view.sourceDocument !== undefined && view.sourceDocument !== assembly)) {
    return { ok: false, reasonKey: 'assembly.mate.waitForGeometry' };
  }
  const first = resolveCurrentMateTarget(assembly, view, a);
  const second = resolveCurrentMateTarget(assembly, view, b);
  if (!first.ok) return { ok: false, reasonKey: ASSEMBLY_DIMENSION_ISSUE_KEYS[first.code] };
  if (!second.ok) return { ok: false, reasonKey: ASSEMBLY_DIMENSION_ISSUE_KEYS[second.code] };
  const kind = assemblyDimensionKindOf(first.target.kind, second.target.kind);
  if (kind === null) return { ok: false, reasonKey: ASSEMBLY_DIMENSION_ISSUE_KEYS.kind };
  const value = assemblyDimensionValue(kind, first, second);
  return value.ok ? { ok: true, kind, targets: [a, b] } : { ok: false, reasonKey: ASSEMBLY_DIMENSION_ISSUE_KEYS[value.reason] };
}

const NO_MARKS: readonly MeasurementState[] = [];

/**
 * 3D の画面に出す寸法の並び。組立を開いていない・記入が無い・形を解き直している間(表示が今の文書の物でない間)は
 * 空の同じ並び(古い配置で測らない。受け渡しの並びを変えない)。同じ文書と表示なら同じ並びを返す。
 */
export function assemblyDimensionMarksOf(state: DimensionState): readonly MeasurementState[] {
  const assembly = activeAssemblyDocument(state);
  const view = state.assemblyView;
  if (assembly === null || view === null || (assembly.assemblyDimensions?.length ?? 0) === 0
    || (view.sourceDocument !== undefined && view.sourceDocument !== assembly)) return NO_MARKS;
  return assemblyDimensionMarks(assembly, view);
}

/** 「寸法として残す」: 記入を 1 つ足し(文書 1 回)、打ちかけを閉じて足した記入を選ぶ。 */
export function commitDimensionDraft(): boolean {
  const state = useAppStore.getState();
  const check = dimensionDraftCheck(state);
  if (check === null || !check.ok || state.assembly === null) return false;
  const added = addAssemblyDimension(state.assembly, check.kind, check.targets);
  if (added === null) return false;
  state.applyAssembly(added.document);
  useAppStore.setState({ assemblyMateDraft: null, selection: [added.dimension.id], hoveredElementId: null });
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
