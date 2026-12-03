import { createPaperFrame, paperSizeOf, type DrawingDocument, type Point2 } from '@pointercad/drawing';
import type { ResolvedDrawing, ResolvedDrawingCurve } from '@pointercad/model';

function curveExceedsFrame(curve: ResolvedDrawingCurve, outside: (point: Point2) => boolean): boolean {
  if (curve.kind === 'segment') return outside(curve.from) || outside(curve.to);
  if (curve.kind === 'polyline') return curve.points.some(outside);
  const turn = 2 * Math.PI;
  const sweep = curve.endAngle - curve.startAngle;
  const sign = Math.sign(sweep);
  const span = sign * sweep;
  const point = (angle: number): Point2 => [
    curve.center[0] + curve.radius * Math.cos(angle),
    curve.center[1] + curve.radius * Math.sin(angle),
  ];
  return outside(point(curve.startAngle)) || outside(point(curve.endAngle))
    || [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2].some((angle) => {
      const offset = ((sign * (angle - curve.startAngle) % turn) + turn) % turn;
      return sweep !== 0 && offset <= span && outside(point(angle));
    });
}

/** The resolved outline is already clipped, placed around its view centre and measured in paper mm. */
export function drawingScaleExceedsFrame(document: DrawingDocument, projection: Extract<ResolvedDrawing, { ok: true }>,
  edit: 'sheet' | { readonly viewId: string }): boolean {
  const paper = paperSizeOf(document.sheet.paperSizeId);
  if (paper === undefined) return false;
  const frame = createPaperFrame(paper).inner;
  const epsilon = 1e-8;
  const outside = ([x, y]: Point2): boolean => x < frame.left - epsilon || x > frame.right + epsilon
    || y < frame.bottom - epsilon || y > frame.top + epsilon;
  const views = new Map(document.views.map((view) => [view.id, view]));
  return projection.views.some((result) => {
    const view = projection.viewFrames?.get(result.viewId)?.view ?? views.get(result.viewId);
    if (view === undefined || (edit === 'sheet' ? view.scale != null : edit.viewId !== view.id)) return false;
    return result.visible.some((item) => curveExceedsFrame(item.curve, outside))
      || result.hidden.some((item) => curveExceedsFrame(item.curve, outside))
      || result.cuttingCurves.some((curve) => curveExceedsFrame(curve, outside));
  });
}

