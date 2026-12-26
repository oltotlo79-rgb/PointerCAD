import type { DrawingDocument } from '@pointercad/drawing';
import { drawingDimensionContext, drawingShapeInstance, drawingShapeTarget, mateTargetForOccurrence, resolveDimensionTarget, resolveDrawingAnnotationTarget, type JointOccurrencePath, type SolidBody, type SubShapeRef } from '@pointercad/model';
import type { MessageKey } from '../i18n/t.js';
import type { AppState } from '../store/appState.js';
import { activeDocument, activePartDocument } from '../store/documentKind.js';
import { assemblyTargetId } from '../assembly/mateCommands.js';
import { assemblyOccurrenceAt } from '../assembly/mateTargetOccurrence.js';
import { assemblyRepairSlots } from './referenceRepairAssembly.js';
import { drawingRepairSlots } from './referenceRepairDrawing.js';
import { partRepairSlots, type RepairSlot } from './referenceRepairSlots.js';
import { subShapeElementId } from './subShapeSelection.js';
import { drawingRepairHoverId } from '../drawing/referenceRepairProjection.js';

export interface CurrentRepairSlot extends Omit<RepairSlot<never>, 'replace'> {
  readonly bodies: readonly SolidBody[];
  readonly available: boolean;
  readonly requiresReselection?: boolean;
  /** 選び直しを求める理由の文(requiresReselection の時だけ)。 */
  readonly reselectionNotice?: MessageKey;
  readonly canSelect?: (reference: SubShapeRef) => boolean;
  readonly apply: (state: AppState, reference: SubShapeRef) => void;
  readonly hoverId: (reference: SubShapeRef, sessionOwner: object) => string | null;
}

export function repairContextTokens(state: AppState): readonly unknown[] {
  const active = activeDocument(state);
  return [active.kind, active.document, state.activeDocumentId, state.documentVersion, state.bodies,
    state.requestedGeneration, state.completedGeneration, state.cancelRequestCount, state.isComputing,
    state.lastOutcome, state.recomputeCancelled, state.timelineIndex, state.assemblyLibrary, state.assemblyView,
    state.drawingSources, state.drawingResolution, state.drawingSourceResolution, state.drawingBusy, state.partErrors, state.mathGeometryResult, state.referenceRepairBodies];
}

export function repairContextReady(state: AppState): boolean {
  const active = activeDocument(state);
  if (active.kind === 'drawing') return !state.drawingBusy && state.drawingSourceResolution !== null
    && state.drawingResolution?.ok === true && state.drawingResolution.document === active.document;
  if (active.kind === 'assembly') return !state.isComputing && state.assemblyView?.sourceDocument === active.document;
  return !state.isComputing && !state.recomputeCancelled && state.timelineIndex === null
    && state.completedGeneration > 0 && state.requestedGeneration === state.completedGeneration
    && (state.lastOutcome === 'success' || state.lastOutcome === 'failed');
}

/** 現文書・同世代の表示bodyと、実scopeが所有する中間bodyだけを借りる。保存参照は変更しない。 */
export function currentPartReferenceBodies(state: AppState): readonly SolidBody[] {
  const document = activePartDocument(state);
  if (document === null) return [];
  const snapshot = state.referenceRepairBodies;
  const upstream = snapshot !== null && snapshot.scope.current && snapshot.document === document
    && snapshot.scope.document === document && snapshot.scope.context.generation === snapshot.generation
    && snapshot.activeDocumentId === state.activeDocumentId && snapshot.generation === state.completedGeneration
    && snapshot.generation === state.requestedGeneration && snapshot.displayBodies === state.bodies
    ? snapshot.bodies.filter(body => state.bodies.includes(body) || snapshot.scope.referenceBodyCurrent(body)) : [];
  return [...new Set([...state.bodies, ...upstream])];
}

export function currentRepairSlots(state: AppState): readonly CurrentRepairSlot[] {
  const active = activeDocument(state);
  const hoverId = (ref: SubShapeRef): string => subShapeElementId(ref.bodyFeatureId, ref.fingerprint.kind, ref.index);
  if (active.kind === 'part') {
    const currentBodies = currentPartReferenceBodies(state);
    return partRepairSlots(active.document).map(slot => ({ ...slot,
    bodies: currentBodies.filter(body => !state.partErrors.some(error => error.featureId === body.featureId)), hoverId,
    available: currentBodies.some(body => body.featureId === slot.reference.bodyFeatureId)
      || !active.document.solids.some(feature => feature.id === slot.reference.bodyFeatureId && !feature.suppressed)
      || state.partErrors.some(error => error.featureId === slot.reference.bodyFeatureId),
    apply: (state, ref) => { state.applyDocument(slot.replace(ref)); } }));
  }
  if (active.kind === 'assembly') return assemblyRepairSlots(active.document).map(slot => {
    const view = state.assemblyView, ownership = view?.meshOwnership;
    const path: JointOccurrencePath = slot.occurrencePath ?? [slot.componentId ?? ''];
    const occurrence = assemblyOccurrenceAt(active.document, view?.resolved, path);
    const partKey = occurrence?.partKey;
    const source = partKey === undefined ? undefined : ownership?.sources.get(partKey);
    // Borrow only the exact current source result. The display path and its admission stay separate.
    const upstream = source !== undefined && ownership !== undefined && view?.sourceDocument === active.document
      && ownership.document === active.document && ownership.library === state.assemblyLibrary
      && ownership.activeDocumentId === state.activeDocumentId && ownership.documentVersion === state.documentVersion
      && ownership.generation === state.completedGeneration && ownership.generation === state.requestedGeneration
      && ownership.publicationCurrent() && source.current() && !source.result.cancelled
      && source.result.referenceMeshScope?.current === true
      && source.result.referenceMeshScope.document === source.document
      && source.result.referenceMeshScope.context.generation === source.result.generation
      && source.result.referenceBodies !== undefined ? source.result.referenceBodies.filter(body =>
        !source.result.errors.some(error => error.featureId === body.featureId)
        && source.result.referenceMeshScope?.referenceBodyCurrent?.(body) === true) : [];
    const currentBodies = [...new Set([...(partKey === undefined ? [] : view?.bodies.get(partKey) ?? []), ...upstream])];
    return { ...slot, available: true,
      bodies: occurrence === null || occurrence.component.suppressed || partKey === undefined || occurrence.failed ? [] : currentBodies,
      hoverId: ref => assemblyTargetId(mateTargetForOccurrence(path, ref)),
      apply: (state, ref) => { state.applyAssembly(slot.replace(ref)); } };
  });
  return currentDrawingRepairSlots(state, active.document);
}

function currentDrawingRepairSlots(state: AppState, document: DrawingDocument): readonly CurrentRepairSlot[] {
  const source = state.drawingSourceResolution, resolution = state.drawingResolution;
  const projection = resolution?.ok === true && resolution.document === document
    && !resolution.projection.cancelled ? resolution.projection : null;
  const frames = projection?.viewFrames;
  const dimensionContext = source === null ? null : drawingDimensionContext(frames === undefined ? source : { ...source, viewFrames: frames });
  return drawingRepairSlots(document).map(({ target, replaceTarget, usesAnnotationAnchor, usesAngleDirection, replace: _replace, ...slot }) => {
    void _replace;
    const instances = (source?.dimensionInstances ?? []).filter(instance =>
      instance.sourceRef === slot.sourceRef && instance.componentId === slot.componentId);
    const candidates = instances.filter(instance => instance.body.featureId === target.ref.bodyFeatureId && instance.body.isValid);
    const instance = candidates.length === 1 ? candidates[0] : undefined;
    const bodies = instances.map(instance => instance.body);
    // 表し方を替えると立体の段の名も替わる部品が在るので、参照のボディではなく、同じ部品の全部のボディの表し方と比べる。
    const shown = instances.filter(({ body }) => body.isValid);
    const changed = target.threadRepresentation !== undefined && shown.length > 0
      && new Set(shown.map(({ body }) => body.featureId)).size === shown.length
      && shown.every(item => drawingShapeInstance({ ...target, ref: { ...target.ref, bodyFeatureId: item.body.featureId } }, [item]) === null);
    // 選び直しを求めるのは、選んだ時と表し方が違う参照だけ。ほかの参照の修復は形の照合に任せる。
    if (!changed) return { ...slot, available: true, bodies,
      hoverId: (ref, sessionOwner) => drawingRepairHoverId(state, slot, ref, sessionOwner),
      apply: (state, ref) => { state.applyDrawing(replaceTarget(instance === undefined ? { ...target, ref }
        : drawingShapeTarget(instance, target.viewId, ref))); } };
    const resolveTarget = usesAnnotationAnchor ? resolveDrawingAnnotationTarget : resolveDimensionTarget;
    const selectedTarget = (reference: SubShapeRef) => {
      const owner = shown.find(({ body }) => body.featureId === reference.bodyFeatureId);
      if (dimensionContext === null || owner === undefined) return null;
      const next = drawingShapeTarget(owner, target.viewId, reference);
      if (usesAngleDirection) {
        const direction = resolveDimensionTarget(next, document, dimensionContext);
        return direction?.kind === 'line' || direction?.kind === 'plane' ? next : null;
      }
      return resolveTarget(next, document, dimensionContext) === null ? null : next;
    };
    return { ...slot, available: true, bodies, requiresReselection: true,
      reselectionNotice: shown.some(({ representationSwitch }) => representationSwitch?.().externalThread === true)
        ? 'propertyPanel.repair.threadReferenceMissing' : 'propertyPanel.repair.representationReferenceMissing',
      canSelect: reference => selectedTarget(reference) !== null,
      hoverId: (ref, sessionOwner) => drawingRepairHoverId(state, { ...slot, viewId: target.viewId }, ref, sessionOwner),
      apply: (state, ref) => {
        const next = selectedTarget(ref);
        if (next !== null) state.applyDrawing(replaceTarget(next));
      } };
  });
}
