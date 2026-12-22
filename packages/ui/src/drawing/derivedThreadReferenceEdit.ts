import type { DimensionTarget, DrawingDocument, DrawingView } from '@pointercad/drawing';
import { drawingDimensionContext, resolveDimensionTarget, type resolveViewConstructions,
  type DrawingSourceResolution, type ResolvedDrawing } from '@pointercad/model';

type ConstructionFailure = Extract<ReturnType<typeof resolveViewConstructions>, { readonly ok: false }>;

export interface DerivedThreadRepairOffer {
  readonly plan: NonNullable<ConstructionFailure['threadReferenceRepair']>;
  readonly document: DrawingDocument;
  readonly documentId: string;
  readonly documentVersion: number;
}

export interface DerivedThreadRepairPreview {
  readonly offer: DerivedThreadRepairOffer;
  readonly plan: DerivedThreadRepairOffer['plan'];
  readonly working: DrawingDocument;
  readonly document: DrawingDocument;
  readonly source: DrawingSourceResolution;
  readonly projection: Extract<ResolvedDrawing, { readonly ok: true }>;
}

function repairView(preview: DerivedThreadRepairPreview): DrawingView | undefined {
  return preview.working.views.find(view => view.id === preview.plan.viewId);
}

export function derivedThreadRepairTargets(preview: DerivedThreadRepairPreview): readonly DimensionTarget[] {
  const construction = repairView(preview)?.construction;
  if (construction?.kind !== 'section' && construction?.kind !== 'auxiliary') return [];
  const plane = construction.plane;
  return plane.kind === 'face' ? [plane.target] : plane.kind === 'threePoints' ? plane.points : [];
}

export function isDerivedThreadRepairPick(preview: DerivedThreadRepairPreview, index: number, target: DimensionTarget): boolean {
  const original = derivedThreadRepairTargets(preview)[index];
  if (!preview.plan.targetIndices.includes(index) || original?.kind !== 'subShape' || target.kind !== 'subShape'
    || target.viewId !== preview.plan.parentViewId || target.sourceRef !== original.sourceRef
    || target.componentId !== original.componentId || target.ref.bodyFeatureId !== original.ref.bodyFeatureId
    || target.ref.fingerprint.kind !== original.ref.fingerprint.kind || target.threadRepresentation === undefined
    || target.threadRepresentation === original.threadRepresentation) return false;
  const resolved = resolveDimensionTarget(target, preview.document, drawingDimensionContext(preview.source));
  return resolved?.kind === (target.ref.fingerprint.kind === 'face' ? 'plane' : 'point');
}

/** Build the replacement without touching the drawing, selection or undo history. */
export function replaceDerivedThreadReferences(preview: DerivedThreadRepairPreview, choices: readonly DimensionTarget[]): DrawingDocument | null {
  const { plan, working } = preview;
  const { targetIndices } = plan;
  if (choices.length !== targetIndices.length || choices.some((target, index) => !isDerivedThreadRepairPick(preview, targetIndices[index], target))) return null;
  const view = repairView(preview);
  const construction = view?.construction;
  if (construction?.kind !== 'section' && construction?.kind !== 'auxiliary') return null;
  const plane = construction.plane;
  const replacements = new Map(targetIndices.map((index, at) => [index, choices[at]]));
  const next = plane.kind === 'face' ? { ...plane, target: replacements.get(0) ?? plane.target }
    : plane.kind === 'threePoints' ? { ...plane, points: [
      replacements.get(0) ?? plane.points[0], replacements.get(1) ?? plane.points[1], replacements.get(2) ?? plane.points[2],
    ] as const } : null;
  return next === null ? null : { ...working, views: working.views.map(item =>
    item === view ? { ...item, construction: { ...construction, plane: next } } : item) };
}
