import { createSubShapeReference, drawingDimensionContext, resolvedDimensionView, resolveDrawingAnnotationTarget, unfoldDrawingPick, drawingSectionRetainsPoint } from '@pointercad/model';
import { autoDimension, resolveStyle, type Annotation, type AutoDimensionCircle, type AutoDimensionPoint, type DrawingDocument } from '@pointercad/drawing';
import { drawingShapeTarget, drawingTargetFromProjection, resolveDimensionTarget, resolveDrawingDimensions, type DrawingSourceLibrary, type DrawingSourceResolution, type ResolvedDrawingView } from '@pointercad/model';
import { t } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import { drawingFont } from './drawingFont.js';
import { drawingNoteFields } from './drawingNoteFields.js';
import { displayDrawingDimension, type OutlineDrawingText } from './dimensionDisplay.js';
import { drawingCreationLayer } from './drawingCreationLayer.js';
import { distanceToDrawingCurve } from './drawingPick.js';
import { drawingRepairViewInstances } from './drawingRepairViewInstances.js';
import { resolveMachiningAnnotation } from './annotationDisplay.js';

const machiningAutoPrefix = 'auto-machining:';

function machiningIdentity(annotation: Annotation): string | null {
  const target = annotation.sourceTarget;
  if (annotation.machiningNoteKind === undefined || annotation.machiningFeatureId === undefined
    || target?.kind !== 'subShape') return null;
  return JSON.stringify([target.viewId, target.sourceRef, target.componentId ?? null, annotation.machiningFeatureId, annotation.machiningNoteKind]);
}

/** 画面で見えて由来が確定した円と、モデルの頂点を自動寸法の純関数へ渡す。 */
export function generateDrawingAutoDimensions(document: DrawingDocument, source: DrawingSourceResolution,
  projections: readonly ResolvedDrawingView[], outline: OutlineDrawingText, viewIds?: readonly string[]): DrawingDocument | null {
  return generateAutoDimensionsResult(document, source, projections, outline, { viewIds })?.document ?? null;
}

function generateAutoDimensionsResult(document: DrawingDocument, source: DrawingSourceResolution,
  projections: readonly ResolvedDrawingView[], outline: OutlineDrawingText,
  { viewIds, resolveFields, library }: { readonly viewIds?: readonly string[]; readonly resolveFields?: (text: string) => string;
    readonly library?: DrawingSourceLibrary }): {
    readonly document: DrawingDocument; readonly unresolvedOverlapIds: readonly string[];
  } | null {
  const context = drawingDimensionContext(source);
  const displayContext = { viewFrames: context.viewFrames, resolveFields };
  const layerId = drawingCreationLayer(document, 'layer-4');
  if (layerId === null) return null;
  let dimensions = document.dimensions;
  let annotations = document.annotations;
  const machiningLayer = drawingCreationLayer(document, 'layer-5');
  const unresolvedOverlapIds: string[] = [];
  for (const view of document.views) {
    if (viewIds !== undefined && !viewIds.includes(view.id)) continue;
    if (resolveStyle(view, document.layers)?.visible !== true) continue;
    const frame = context.viewFrames?.get(view.id);
    const resolvedView = resolvedDimensionView(view.id, document, context);
    if (resolvedView === undefined) return null;
    const projection = projections.find((item) => item.viewId === view.id);
    if (projection === undefined) return null;
    const instances = drawingRepairViewInstances(document, source, { views: projections, viewFrames: context.viewFrames }, view.id);
    const boundary: AutoDimensionPoint[] = [];
    for (const instance of instances) {
      if (instance.sourceRef !== document.source.sourceRef || instances.filter((other) => other.sourceRef === instance.sourceRef
        && other.body.featureId === instance.body.featureId && other.componentId === instance.componentId).length !== 1) continue;
      for (const vertex of instance.body.vertices) {
        const ref = instance.body.origins?.state === 'tracked' ? createSubShapeReference(instance.body, 'vertex', vertex.index)
          : { bodyFeatureId: instance.body.featureId, index: vertex.index, fingerprint: { kind: 'vertex' as const, position: vertex.position } };
        if (ref === null) continue;
        const target = drawingShapeTarget(instance, view.id, ref);
        const resolved = resolveDimensionTarget(target, document, context);
        if (resolved?.kind !== 'point') continue;
        if (frame !== undefined && ((frame.clips?.length ?? 0) > 0 || frame.section !== undefined || frame.breakSpec !== undefined)
          && (unfoldDrawingPick(resolved.paperPoint, view.id, document, context) === null
            || !drawingSectionRetainsPoint(resolved.point, frame.section)
            || !projection.visible.some((item) => distanceToDrawingCurve(resolved.paperPoint, item.curve) < 1e-7))) continue;
        boundary.push({ id: `${instance.componentId ?? ''}:${instance.body.featureId}:vertex:${vertex.index}`,
          target, modelPoint: resolved.point, paperPoint: resolved.paperPoint });
      }
    }
    const circles: AutoDimensionCircle[] = [];
    const machiningNotes = new Map<string, Annotation>();
    const occupiedNotes = new Set(annotations.filter((note) => !note.id.startsWith(machiningAutoPrefix)).flatMap((note) => {
      const key = machiningIdentity(note);
      return key === null ? [] : [key];
    }));
    const top = boundary.reduce((coordinate, point) => Math.max(coordinate, point.paperPoint[1]), -Infinity);
    const right = boundary.reduce((coordinate, point) => Math.max(coordinate, point.paperPoint[0]), -Infinity);
    const seen = new Set<string>();
    const includeMachiningNotes = library !== undefined && machiningLayer !== null;
    for (const curve of projection.visible) {
      // The same unique typed face used by the manual machining note can survive a missing edge origin.
      const target = drawingTargetFromProjection(curve, view.id, document.source.sourceRef, instances, includeMachiningNotes);
      if (target === null) continue;
      const key = JSON.stringify(target);
      if (seen.has(key)) continue;
      seen.add(key);
      const resolved = resolveDimensionTarget(target, document, context);
      const note = includeMachiningNotes && target.kind === 'subShape' && Number.isFinite(top) && Number.isFinite(right)
        ? resolveMachiningAnnotation(document, library, target, source, { requireTypedOrigin: true }) : null;
      let noted = false;
      if (note?.machiningNoteKind !== undefined && machiningLayer !== null
        && resolveDrawingAnnotationTarget(target, document, context) !== null) {
        const annotation: Annotation = { id: '', kind: 'leaderNote', position: [right + 10, top - machiningNotes.size * 7],
          text: '', height: document.sheet.textHeight ?? 3.5, layerId: machiningLayer, sourceTarget: target,
          machiningFeatureId: note.featureId, machiningNoteKind: note.machiningNoteKind };
        const identity = machiningIdentity(annotation);
        if (identity !== null && !occupiedNotes.has(identity) && !machiningNotes.has(identity)) {
          machiningNotes.set(identity, { ...annotation, id: `${machiningAutoPrefix}${identity}` });
        }
        noted = identity !== null && (occupiedNotes.has(identity) || machiningNotes.has(identity));
      }
      if (resolved?.kind !== 'circle' && resolved?.kind !== 'arc') continue;
      circles.push({ id: key, target, modelPoint: resolved.center, paperPoint: resolved.paperCenter,
        radius: resolved.radius, full: resolved.kind === 'circle',
        ...(noted && note?.machiningNoteKind === 'hole' ? { machining: true as const } : {}) });
    }
    const preserved = { ...document, dimensions: dimensions.filter((dimension) => dimension.origin === 'manual'
      || !dimension.targets.some((target) => target.viewId === view.id)) };
    const existingTextBoxes = resolveDrawingDimensions(preserved, context).flatMap((dimension) => {
      const display = displayDrawingDimension(preserved, dimension, outline, displayContext);
      return display.bounds === null || resolveStyle(display.element, document.layers)?.visible !== true ? []
        : [{ ownerId: dimension.dimension.id, bounds: display.bounds }];
    });
    const result = autoDimension({ viewId: view.id, direction: resolvedView.direction, xDir: resolvedView.xDir, boundary, circles,
      existing: dimensions, existingTextBoxes, layerId, measureText: (text) => outline(text, document.sheet.textHeight ?? 3.5).metrics ?? null });
    if (result === null) return null;
    dimensions = result.dimensions;
    if (library !== undefined && machiningLayer !== null) annotations = [
      ...annotations.filter((note) => !note.id.startsWith(machiningAutoPrefix) || note.sourceTarget?.viewId !== view.id),
      ...machiningNotes.values(),
    ];
    unresolvedOverlapIds.push(...result.unresolvedOverlapIds);
  }
  return { document: { ...document, dimensions, annotations }, unresolvedOverlapIds };
}

export async function runDrawingAutoDimensions(viewIds?: readonly string[]): Promise<boolean> {
  const state = useAppStore.getState();
  const drawing = state.drawing, source = state.drawingSourceResolution, resolved = state.drawingResolution;
  if (drawing === null || source === null || resolved?.ok !== true || state.drawingBusy) {
    state.setDrawingMessage(t('drawing.error.dimensionSourceMissing'));
    return false;
  }
  if (await drawingFont.load() !== 'ready') {
    if (useAppStore.getState().drawing === drawing) state.setDrawingMessage(t('drawing.error.fontFailed'));
    return false;
  }
  const current = useAppStore.getState();
  if (current.drawing !== drawing || current.drawingSourceResolution !== source || current.drawingResolution !== resolved
    || current.drawingSources !== state.drawingSources || current.drawingBusy) return false;
  const result = generateAutoDimensionsResult(drawing, source, resolved.projection.views, drawingFont.outline,
    { viewIds, resolveFields: drawingNoteFields(drawing, current.drawingSources), library: current.drawingSources });
  if (result === null) { state.setDrawingMessage(t('drawing.error.dimensionUnsupported')); return false; }
  const next = result.document;
  state.applyDrawing(next);
  state.setDrawingTool('select');
  state.selectDrawingIds([
    ...next.dimensions.filter((dimension) => dimension.origin === 'auto').map((dimension) => dimension.id),
    ...next.annotations.filter((note) => note.id.startsWith(machiningAutoPrefix)).map((note) => note.id),
  ]);
  state.setDrawingMessage(result.unresolvedOverlapIds.length === 0 ? null
    : t('drawing.arrange.overlap').replace('{count}', String(result.unresolvedOverlapIds.length)));
  return true;
}
