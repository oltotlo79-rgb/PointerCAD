import {
  composePlacement, relativePlacement, type AssemblyDocument, type ResolvedAssembly, type RigidPlacement,
} from '@pointercad/model';

import { displayedAssemblyPlacements } from '../assembly/assemblyDisplayPlacements.js';
import { currentWorkerPoseDraft, workerPoseOfDraft } from '../assembly/workerPoseActions.js';
import type { AppState } from '../store/appState.js';
import { editingDocumentKind } from '../store/documentKind.js';
import type { WorkerFigureView } from './createWorkerLayer.js';

interface WorkerOccurrence {
  readonly world: RigidPlacement;
  readonly reference: RigidPlacement;
  readonly path: readonly string[];
}

function appendChildWorkers(assemblyDocument: AssemblyDocument, resolved: ResolvedAssembly,
  output: WorkerFigureView[], occurrence: WorkerOccurrence | undefined, rootPlacements?: ReadonlyMap<string, RigidPlacement>): void {
  for (const component of assemblyDocument.components) {
    if (component.source.kind !== 'subAssembly' || !component.visible || component.suppressed) continue;
    const nested = resolved.subAssemblies?.get(component.id);
    if (nested === undefined) continue;
    const path = [...(occurrence?.path ?? []), component.id];
    const placement = rootPlacements?.get(component.id) ?? nested.placement;
    const world = occurrence === undefined ? placement
      : composePlacement(occurrence.world, relativePlacement(occurrence.reference, placement));
    for (const { id, pose } of nested.assembly.workerPoses ?? []) {
      output.push({ id: JSON.stringify([...path, id]), pose, frame: world });
    }
    appendChildWorkers(nested.assembly, nested.resolved, output, { path, world, reference: nested.placement });
  }
}

export function workerFigureViews(state: AppState): readonly WorkerFigureView[] {
  const document = state.assembly;
  if (document === null || editingDocumentKind(state) !== 'assembly') return [];
  const draft = currentWorkerPoseDraft(state);
  const preview = draft === null ? null : workerPoseOfDraft(draft);
  const figures: WorkerFigureView[] = (document.workerPoses ?? []).filter((record) => preview === null || record !== draft?.record);
  if (draft !== null && preview !== null) figures.push({ id: draft.record?.id ?? 'worker-preview', pose: preview, preview: true });
  if (state.assemblyView?.sourceDocument === document) {
    appendChildWorkers(document, state.assemblyView.resolved, figures, undefined, displayedAssemblyPlacements(state));
  }
  return figures;
}
