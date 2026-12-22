import type { DrawingDocument } from '@pointercad/drawing';
import type { DrawingSourceResolution, ResolvedDrawing } from '@pointercad/model';

/** Use the same per-view instances as the published dimension resolver. */
export function drawingRepairViewInstances(document: DrawingDocument, source: DrawingSourceResolution,
  projection: Pick<Extract<ResolvedDrawing, { readonly ok: true }>, 'views' | 'viewFrames'>, viewId?: string) {
  if (viewId === undefined) return source.dimensionInstances ?? [];
  if (document.views.filter(view => view.id === viewId).length !== 1
    || projection.views.filter(view => view.viewId === viewId).length !== 1) return [];
  return (projection.viewFrames ?? source.viewFrames)?.get(viewId)?.explosion?.dimensionInstances
    ?? source.dimensionInstances ?? [];
}
