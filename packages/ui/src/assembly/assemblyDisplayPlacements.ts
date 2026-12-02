import type { RigidPlacement } from '@pointercad/model';
import type { AppState } from '../store/appState.js';
import type { AssemblyDragOverlay } from './dragComponentActions.js';

export function currentAssemblyDragOverlay(state: AppState): AssemblyDragOverlay | null {
  const overlay = state.assemblyDragOverlay;
  return overlay !== null && overlay.document === state.assembly && overlay.library === state.assemblyLibrary && overlay.documentId === state.activeDocumentId
    && overlay.version === state.documentVersion && overlay.generation === state.requestedGeneration ? overlay : null;
}

export function componentDragPlacements(state: AppState): ReadonlyMap<string, RigidPlacement> | undefined {
  return currentAssemblyDragOverlay(state)?.placements ?? state.assemblyView?.resolved.placements;
}

/** ビューポートと干渉チェックは表示中の配置を同じ優先順で読む。 */
export function displayedAssemblyPlacements(state: AppState): ReadonlyMap<string, RigidPlacement> | undefined {
  return currentAssemblyDragOverlay(state)?.placements
    ?? (state.assemblyMotionSourceDocument === state.assembly ? state.assemblyMotionPlacements : null)
    ?? state.assemblyView?.resolved.placements;
}
