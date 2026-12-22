import { createDocumentElementId } from '@pointercad/model/document-identity';
import { readCircularFilletWeldSource, resolveJointOccurrence, type AssemblyDocument, type JointOccurrenceCommandContext, type PartLibrary } from '@pointercad/model';
import {
  appendCircularFilletWeldPick, commitCircularFilletWeldDraft, createCircularFilletWeldDraft,
  editCircularFilletWeldDraft, previewCircularFilletWeldDraft, restoreCircularFilletWeldDraft, restoreCircularWeldTargets,
  type CircularDraftFields, type CircularDraftPick, type CircularDraftPreview, type CircularFilletWeldDraft,
} from '../assembly/circularFilletWeldDraft.js';
import { selectedWeldGroupId } from '../assembly/filletWeldDraft.js';
import { nestedJointCommandContext, weldCommitKeepsOtherConstraints } from '../assembly/nestedWeldDraft.js';
import { jointOccurrenceInputsOf } from '../viewport/pickJointOccurrence.js';
import type { AppState } from './appState.js';
import type { WeldConstraintSuspensionChoice } from '@pointercad/model';
import type { AssemblyView } from './assemblySlice.js';

type ReadyPreview = Extract<CircularDraftPreview, { readonly ok: true }>;
export interface CircularWeldSlice {
  readonly assemblyCircularWeldDraft: CircularFilletWeldDraft | null;
  readonly assemblyCircularWeldPreview: CircularDraftPreview | null;
  readonly beginCircularWeld: (selection?: readonly string[]) => boolean;
  readonly beginChildCircularWeldEdit: (path: readonly string[]) => boolean;
  readonly pickCircularWeldTarget: (pick: CircularDraftPick) => boolean;
  readonly updateCircularWeldDraft: (draft: CircularFilletWeldDraft, fields: CircularDraftFields) => boolean;
  readonly refreshCircularWeldConstraintPreview: () => void;
  readonly reselectCircularWeld: (draft: CircularFilletWeldDraft) => boolean;
  readonly useSavedCircularWeldTargets: (draft: CircularFilletWeldDraft) => boolean;
  readonly cancelCircularWeld: (draft: CircularFilletWeldDraft | null) => boolean;
  readonly commitCircularWeld: (draft: CircularFilletWeldDraft, preview: ReadyPreview) => boolean;
}

/** Preserve the solved input object only after checking all of its current owners. */
export function circularWeldContext(document: AssemblyDocument, library: PartLibrary, view: AssemblyView): JointOccurrenceCommandContext | null {
  const current = jointOccurrenceInputsOf(document, library), source = view.source;
  if (source === undefined || source.document !== current.document || source.library !== current.library
    || source.subAssemblies !== current.subAssemblies) return null;
  const context = nestedJointCommandContext(document, library, view);
  return context === null ? null : { ...context, inputs: source };
}

function circularWeldContextWithChoice(document: AssemblyDocument, library: PartLibrary,
  view: AssemblyView, choice: WeldConstraintSuspensionChoice | null): JointOccurrenceCommandContext | null {
  const context = circularWeldContext(document, library, view);
  if (context === null || choice == null) return context;
  return { ...context, weldConstraintChoice: choice };
}

/** A selected circular bead edits its complete weld; straight sources are not reinterpreted. */
export function selectedCircularWeldId(document: AssemblyDocument, selection: readonly string[]): string | null {
  return selectedWeldGroupId(document, selection, source => readCircularFilletWeldSource(source)?.options.weldId);
}

function busy(state: AppState): boolean {
  return state.assembly === null || state.isComputing || state.assemblyPlacement !== null || state.assemblyMateDraft !== null
    || state.assemblyDrag !== null || state.assemblyReplacementBusy || state.assemblyReplacementPreview !== null
    || state.assemblyJointDrive !== null || state.assemblyMotionPlaying || state.assemblyMotionPlacements !== null;
}

export function createCircularWeldActions(set: (patch: Partial<AppState>) => void, get: () => AppState): Omit<CircularWeldSlice,
  'assemblyCircularWeldDraft' | 'assemblyCircularWeldPreview'> {
  // Weak keys release old geometry when its preview is cleared by open, Undo, or cancel.
  const owners = new WeakMap<ReadyPreview, { readonly view: AssemblyView; readonly session: string;
    readonly generation: number; readonly cancelCount: number; readonly drives: AppState['assemblyOccurrenceDrives'] }>();
  const currentContext = (state: AppState, choice = state.assemblyWeldConstraintChoice): JointOccurrenceCommandContext | null =>
    state.assembly === null || state.assemblyView === null || busy(state)
      ? null : circularWeldContextWithChoice(state.assembly, state.assemblyLibrary, state.assemblyView, choice);
  const show = (state: AppState, draft: CircularFilletWeldDraft, preview: CircularDraftPreview, clearChoice = false): void => {
    if (preview.ok && state.assemblyView !== null) owners.set(preview, { view: state.assemblyView, session: state.activeDocumentId,
      generation: state.requestedGeneration, cancelCount: state.cancelRequestCount, drives: state.assemblyOccurrenceDrives });
    set({ assemblyCircularWeldDraft: draft, assemblyCircularWeldPreview: preview,
      ...(clearChoice ? { assemblyWeldConstraintChoice: null } : {}) });
  };
  const publish = (state: AppState, draft: CircularFilletWeldDraft,
    { clearChoice = false, rejectOwnerMismatch = false }: { clearChoice?: boolean; rejectOwnerMismatch?: boolean } = {}): boolean => {
    const context = currentContext(state, clearChoice ? null : state.assemblyWeldConstraintChoice);
    const preview: CircularDraftPreview = context === null ? { ok: false, reason: 'stale' }
      : previewCircularFilletWeldDraft(context, draft);
    if (rejectOwnerMismatch && draft.editOwner !== undefined && !preview.ok && preview.reason === 'owner-unavailable') return false;
    show(state, draft, preview, clearChoice);
    return true;
  };
  const open = (draft: CircularFilletWeldDraft): boolean => {
      set({ assemblyWeldConstraintChoice: null, assemblyCircularWeldDraft: draft, assemblyCircularWeldPreview: null, assemblyDragNotice: null,
        assemblyFilletWeldDraft: null, assemblyFilletWeldPreview: null, assemblyNestedWeldDraft: null, assemblyNestedWeldPreview: null,
        assemblyChildWeldEdit: null, assemblyBoltedJointDraft: null, assemblyBoltedJointPreview: null,
        assemblyNestedBoltDraft: null, assemblyNestedBoltPreview: null, standardPartPickerOpen: false,
        assemblyExplodeDraft: null, assemblyExplodeError: null });
      return true;
  };
  return {
    beginCircularWeld: (selection) => {
      const state = get(), document = state.assembly;
      if (document === null || busy(state)) return false;
      const weldId = selectedCircularWeldId(document, selection ?? state.selection);
      const capturedGeneration = crypto.randomUUID();
      const draft = weldId === null ? createCircularFilletWeldDraft(document, createDocumentElementId(), capturedGeneration)
        : restoreCircularFilletWeldDraft(document, weldId, capturedGeneration);
      return draft !== null && open(draft);
    },
    beginChildCircularWeldEdit: path => {
      const state = get(), document = state.assembly, view = state.assemblyView;
      const active = state.assemblyCircularWeldDraft;
      if (document === null || view === null || busy(state) || path.length < 2
        || active?.operation !== 'create' || active.picks.length !== 0) return false;
      const context = circularWeldContext(document, state.assemblyLibrary, view);
      if (context === null) return false;
      const found = resolveJointOccurrence(context.inputs, path, context.view);
      if (!found.ok) return false;
      const { leafDocument, leafComponent } = found.occurrence;
      if (leafComponent.source.kind !== 'standardPart') return false;
      const weldId = readCircularFilletWeldSource(leafComponent.source)?.options.weldId;
      if (weldId === undefined) return false;
      const restored = restoreCircularFilletWeldDraft(leafDocument, weldId, crypto.randomUUID());
      return restored !== null && open(Object.freeze({ ...restored, sourceDocument: document, documentId: document.id,
        documentStamp: JSON.stringify(document), editOwner: Object.freeze(path.slice(0, -1)) }));
    },
    pickCircularWeldTarget: pick => {
      const state = get(), draft = state.assemblyCircularWeldDraft;
      if (draft === null || busy(state) || draft.sourceDocument !== state.assembly) return false;
      const next = appendCircularFilletWeldPick(draft, pick, crypto.randomUUID());
      if (next === null) return false;
      return publish(state, next, { clearChoice: true, rejectOwnerMismatch: true });
    },
    updateCircularWeldDraft: (draft, fields) => {
      const state = get();
      if (state.assemblyCircularWeldDraft !== draft) return false;
      const next = editCircularFilletWeldDraft(draft, fields, crypto.randomUUID());
      if (next === null || next === draft) return false;
      publish(state, next);
      return true;
    },
    useSavedCircularWeldTargets: current => {
      const state = get();
      if (state.assemblyCircularWeldDraft !== current || current.operation !== 'replace' || current.picks.length !== 0) return false;
      const context = currentContext(state);
      const restored = context === null ? null : restoreCircularWeldTargets(context, current, crypto.randomUUID());
      const preview = context === null || restored === null ? { ok: false, reason: 'saved-targets-unavailable' } as const
        : previewCircularFilletWeldDraft(context, restored);
      if (get() !== state) return false;
      show(state, preview.ok ? preview.draft : current, preview);
      return preview.ok;
    },
    refreshCircularWeldConstraintPreview: () => {
      const state = get(), draft = state.assemblyCircularWeldDraft;
      if (draft !== null) publish(state, draft);
    },
    reselectCircularWeld: draft => {
      const state = get();
      if (state.assemblyCircularWeldDraft !== draft) return false;
      // Keep exact typed values and all replacement identities; only the three picks expire.
      publish(state, Object.freeze({ ...draft, picks: Object.freeze([]), draftEpoch: crypto.randomUUID() }), { clearChoice: true });
      return true;
    },
    cancelCircularWeld: draft => {
      if (get().assemblyCircularWeldDraft !== draft) return false;
      set({ assemblyWeldConstraintChoice: null, assemblyWeldMeshGuide: null, assemblyCircularWeldDraft: null, assemblyCircularWeldPreview: null });
      return true;
    },
    commitCircularWeld: (draft, preview) => {
      const state = get(), owner = owners.get(preview), view = state.assemblyView;
      if (state.assemblyWeldMeshGuide !== null || state.assemblyCircularWeldDraft !== draft
        || state.assemblyCircularWeldPreview !== preview) return false;
      if (busy(state) || owner === undefined || state.assembly !== draft.sourceDocument
        || view !== owner.view || state.activeDocumentId !== owner.session || state.requestedGeneration !== owner.generation
        || state.cancelRequestCount !== owner.cancelCount || state.assemblyOccurrenceDrives !== owner.drives
        || state.assembly === null || view === null || circularWeldContext(state.assembly, state.assemblyLibrary, view) === null) {
        set({ assemblyCircularWeldPreview: { ok: false, reason: 'preview-changed' } });
        return false;
      }
      // Reuse exactly the preview context; the model rechecks current source/body/placement stamps.
      const result = commitCircularFilletWeldDraft(preview.context, draft, preview);
      if (!result.ok) {
        set({ assemblyCircularWeldPreview: { ok: false, reason: result.reason } });
        return false;
      }
      if (!weldCommitKeepsOtherConstraints(state, result.document, result.library ?? state.assemblyLibrary, preview.scope?.ownerPath)) {
        set({ assemblyCircularWeldPreview: { ok: false, reason: 'preview-changed' } });
        return false;
      }
      state.applyAssembly(result.document, result.library);
      return true;
    },
  };
}
