import type { AppState } from '../store/appState.js';
import { useAppStore } from '../store/useAppStore.js';

export interface FilletWeldWindowOwner {
  readonly documentId: AppState['activeDocumentId'];
  readonly documentVersion: AppState['documentVersion'];
  readonly draft: AppState['assemblyFilletWeldDraft'];
  readonly preview: AppState['assemblyFilletWeldPreview'];
  readonly nested: AppState['assemblyNestedWeldDraft'];
  readonly nestedPreview: AppState['assemblyNestedWeldPreview'];
  readonly childEdit: AppState['assemblyChildWeldEdit'];
  readonly meshGuide: AppState['assemblyWeldMeshGuide'];
}

export function useFilletWeldWindowOwner(): FilletWeldWindowOwner {
  return {
    documentId: useAppStore(state => state.activeDocumentId),
    documentVersion: useAppStore(state => state.documentVersion),
    draft: useAppStore(state => state.assemblyFilletWeldDraft),
    preview: useAppStore(state => state.assemblyFilletWeldPreview),
    nested: useAppStore(state => state.assemblyNestedWeldDraft),
    nestedPreview: useAppStore(state => state.assemblyNestedWeldPreview),
    childEdit: useAppStore(state => state.assemblyChildWeldEdit),
    meshGuide: useAppStore(state => state.assemblyWeldMeshGuide),
  };
}

export function currentFilletWeldWindow(owner: FilletWeldWindowOwner): AppState | undefined {
  const state = useAppStore.getState();
  return state.activeDocumentId === owner.documentId && state.documentVersion === owner.documentVersion
    && state.assemblyFilletWeldDraft === owner.draft && state.assemblyFilletWeldPreview === owner.preview
    && state.assemblyNestedWeldDraft === owner.nested && state.assemblyNestedWeldPreview === owner.nestedPreview
    && state.assemblyChildWeldEdit === owner.childEdit && state.assemblyWeldMeshGuide === owner.meshGuide ? state : undefined;
}
