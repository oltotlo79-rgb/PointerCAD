import { resolveStyle, type DimensionTarget, type DrawingDocument } from '@pointercad/drawing';
import { resolveViewConstructions, type DrawingSourceResolution, type ResolvedDrawing } from '@pointercad/model';
import { beginDocumentRequest } from '../store/documentRequest.js';
import { useAppStore } from '../store/useAppStore.js';
import { replaceDerivedThreadReferences, type DerivedThreadRepairOffer, type DerivedThreadRepairPreview } from './derivedThreadReferenceEdit.js';

type DrawingIdentity = Pick<DerivedThreadRepairOffer, 'document' | 'documentId' | 'documentVersion'>;
type RepairPlan = DerivedThreadRepairOffer['plan'];
type RepairProjection = (document: DrawingDocument, source: DrawingSourceResolution, current: () => boolean) => Promise<ResolvedDrawing | null>;

type DerivedRepairAdvance =
  | { readonly status: 'next'; readonly preview: DerivedThreadRepairPreview }
  | { readonly status: 'committed' | 'refused' };

interface RepairEditor {
  read(): DerivedThreadRepairOffer | null;
  preview(offer: DerivedThreadRepairOffer, current: () => boolean): Promise<DerivedThreadRepairPreview | null>;
  commit(preview: DerivedThreadRepairPreview, choices: readonly DimensionTarget[], current: () => boolean): Promise<DerivedRepairAdvance>;
  cancel(preview: DerivedThreadRepairPreview): void;
}

let editor: RepairEditor | null = null;

export function readDerivedThreadRepair(): DerivedThreadRepairOffer | null {
  return editor?.read() ?? null;
}
export function previewDerivedThreadRepair(offer: DerivedThreadRepairOffer, current: () => boolean): Promise<DerivedThreadRepairPreview | null> {
  return editor?.preview(offer, current) ?? Promise.resolve(null);
}
export function commitDerivedThreadRepair(preview: DerivedThreadRepairPreview, choices: readonly DimensionTarget[],
  current: () => boolean): Promise<DerivedRepairAdvance> {
  return editor?.commit(preview, choices, current) ?? Promise.resolve({ status: 'refused' });
}
export function cancelDerivedThreadRepair(preview: DerivedThreadRepairPreview): void {
  editor?.cancel(preview);
}

function parentIsVisible(document: DrawingDocument, plan: RepairPlan): boolean {
  const parent = document.views.find(view => view.id === plan.parentViewId);
  return parent !== undefined && resolveStyle(parent, document.layers)?.visible === true;
}

function repairOffer(identity: DrawingIdentity, plan: RepairPlan): DerivedThreadRepairOffer | null {
  const { document, documentId, documentVersion } = identity;
  if (document.source.sourceKind !== 'assembly') return null;
  return parentIsVisible(document, plan) ? { document, documentId, documentVersion, plan } : null;
}

/** Keep an editor-only projection outside the saved drawing and the normal drawing resolution. */
export function attachDerivedThreadRepair(project: RepairProjection): {
  readonly capture: (identity: DrawingIdentity, source: DrawingSourceResolution, plan: RepairPlan) => void;
  readonly reset: () => void;
  readonly detach: () => void;
} {
  let active: { readonly offer: DerivedThreadRepairOffer; readonly source: DrawingSourceResolution } | null = null;
  let previewOwner: DerivedThreadRepairPreview | null = null;
  const reset = (): void => { active = null; previewOwner = null; };
  const isCurrent = (offer: DerivedThreadRepairOffer): boolean => {
    const state = useAppStore.getState();
    return active?.offer === offer && state.drawing === offer.document && state.activeDocumentId === offer.documentId
      && state.documentVersion === offer.documentVersion && state.drawingResolution?.ok === false && !state.drawingBusy;
  };
  async function projectParent(offer: DerivedThreadRepairOffer, plan: RepairPlan, working: DrawingDocument,
    source: DrawingSourceResolution, current: () => boolean): Promise<DerivedThreadRepairPreview | null> {
    if (!parentIsVisible(working, plan) || !current()) return null;
    const document = { ...working, views: working.views.filter(view => plan.parentViewIds.includes(view.id)) };
    const projection = await project(document, source, current);
    if (!projection?.ok || projection.cancelled || !current()
      || projection.views.filter(view => view.viewId === plan.parentViewId).length !== 1) return null;
    return { offer, plan, document, working, source: { ...source, viewFrames: projection.viewFrames }, projection };
  }
  const host: RepairEditor = {
    read: () => active !== null && isCurrent(active.offer) ? active.offer : null,
    preview: async (offer, stillCurrent) => {
      const repair = active;
      if (repair?.offer !== offer) return null;
      const current = (): boolean => isCurrent(offer) && stillCurrent();
      const preview = await projectParent(offer, offer.plan, offer.document, repair.source, current);
      if (preview === null || !current()) return null;
      previewOwner = preview;
      return preview;
    },
    commit: async (preview, choices, stillCurrent) => {
      const refused = { status: 'refused' } as const;
      const repair = active;
      if (repair?.offer !== preview.offer || previewOwner !== preview) return refused;
      const request = beginDocumentRequest('drawing-thread-reference-repair');
      const current = (): boolean => request.isCurrent() && previewOwner === preview && isCurrent(preview.offer) && stillCurrent();
      const working = replaceDerivedThreadReferences(preview, choices);
      if (working === null || !current()) return refused;
      const remaining = preview.plan.remainingCount - choices.length;
      const construction = resolveViewConstructions(working, repair.source);
      if (!construction.ok) {
        const plan = construction.threadReferenceRepair;
        if (remaining <= 0 || plan === undefined || plan.viewId === preview.plan.viewId || plan.remainingCount !== remaining) return refused;
        const next = await projectParent(preview.offer, plan, working, repair.source, current);
        if (next === null || !current()) return refused;
        previewOwner = next;
        return { status: 'next', preview: next };
      }
      if (remaining !== 0) return refused;
      const result = await project(working, repair.source, current);
      if (!result?.ok || result.cancelled || !current()) return refused;
      const projected = new Set(result.views.map(view => view.viewId));
      if (result.views.length !== working.views.length || projected.size !== working.views.length
        || working.views.some(view => !projected.has(view.id))) return refused;
      const state = useAppStore.getState();
      if (state.drawingUndoStack === null) return refused;
      state.applyDrawing(working);
      state.selectDrawingIds([preview.plan.viewId]);
      return { status: 'committed' };
    },
    cancel: (preview) => { if (previewOwner === preview) previewOwner = null; },
  };
  editor = host;
  return {
    capture: (identity, source, plan) => {
      reset();
      const offer = repairOffer(identity, plan);
      if (offer !== null) active = { offer, source };
    },
    reset,
    detach: () => {
      reset();
      if (editor === host) editor = null;
    },
  };
}
