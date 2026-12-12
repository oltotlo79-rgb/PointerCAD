import { assemblySchemaWithoutWorkerPoses, neutralWorkerPose, type AssemblyDocument, type WorkerPose, type WorkerPoseRecord } from '@pointercad/model';

import { isCompositionKey } from '../commands/compositionKey.js';
import type { AppState } from '../store/appState.js';
import { editingDocumentKind } from '../store/documentKind.js';
import { useAppStore } from '../store/useAppStore.js';
import { readWorkerPoseInput, workerPoseInput, type WorkerPoseInput } from './workerPoseInput.js';

export interface WorkerPoseDraft {
  readonly assembly: AssemblyDocument;
  readonly sessionId: number;
  readonly record: WorkerPoseRecord | null;
  readonly input: WorkerPoseInput;
}

export function currentWorkerPoseDraft(state: AppState): WorkerPoseDraft | null {
  const draft = state.workerPoseDraft;
  return draft !== null && draft.assembly === state.assembly && editingDocumentKind(state) === 'assembly' ? draft : null;
}

let workerPoseSession = 0;

export function openWorkerPose(): void {
  const state = useAppStore.getState();
  if (state.assembly === null || editingDocumentKind(state) !== 'assembly') return;
  const record = state.assembly.workerPoses?.find((candidate) => state.selection.includes(candidate.id)) ?? null;
  useAppStore.setState({ workerPoseDraft: makeDraft(state.assembly, record, ++workerPoseSession) });
}

function makeDraft(assembly: AssemblyDocument, record: WorkerPoseRecord | null, sessionId: number): WorkerPoseDraft {
  return { assembly, sessionId, record, input: workerPoseInput(record?.pose ?? neutralWorkerPose()) };
}

export function selectWorkerPose(id: string): void {
  const draft = currentWorkerPoseDraft(useAppStore.getState());
  if (draft === null) return;
  const record = draft.assembly.workerPoses?.find((candidate) => candidate.id === id) ?? null;
  useAppStore.setState({ workerPoseDraft: makeDraft(draft.assembly, record, draft.sessionId) });
}

export function updateWorkerPose(input: WorkerPoseInput): void {
  const draft = currentWorkerPoseDraft(useAppStore.getState());
  if (draft !== null) useAppStore.setState({ workerPoseDraft: { ...draft, input } });
}

export function cancelWorkerPose(): void {
  useAppStore.setState({ workerPoseDraft: null });
}

export function workerPoseOfDraft(draft: WorkerPoseDraft): WorkerPose | null {
  return readWorkerPoseInput(draft.input, draft.record?.pose);
}

export function commitWorkerPose(): boolean {
  const state = useAppStore.getState();
  const draft = currentWorkerPoseDraft(state);
  if (draft === null) return false;
  const pose = workerPoseOfDraft(draft);
  if (pose === null) return false;
  const records = draft.assembly.workerPoses ?? [];
  const edited = draft.record;
  let workerPoses: readonly WorkerPoseRecord[];
  if (edited === null) {
    const ids = new Set([...records.map(({ id }) => id), ...draft.assembly.components.map(({ id }) => id)]);
    let serial = records.length + 1;
    while (ids.has(`worker-${serial}`)) serial++;
    workerPoses = [...records, { id: `worker-${serial}`, pose }];
  } else {
    workerPoses = records.map((record) => record === edited ? { id: record.id, pose } : record);
  }
  state.applyAssembly({ ...draft.assembly, workerPoses });
  return true;
}

export function removeWorkerPose(): void {
  const state = useAppStore.getState();
  const draft = currentWorkerPoseDraft(state);
  if (draft === null || draft.record === null) return;
  const workerPoses = draft.assembly.workerPoses?.filter((record) => record !== draft.record) ?? [];
  const next = { ...draft.assembly, workerPoses };
  state.applyAssembly({ ...next, schemaVersion: assemblySchemaWithoutWorkerPoses(next) });
}

export function cancelWorkerPoseOnCanvasKey(state: AppState, event: KeyboardEvent): boolean {
  if (event.defaultPrevented || isCompositionKey(event) || currentWorkerPoseDraft(state) === null) return false;
  const undo = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'z';
  if (event.key !== 'Escape' && !undo) return false;
  event.preventDefault();
  event.stopImmediatePropagation();
  cancelWorkerPose();
  return true;
}
