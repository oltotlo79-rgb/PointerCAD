import { outlineInkBounds, renderDrawing, type AffineTransform2, type DrawingDocument, type InkBounds,
  type Point2, type RenderPrimitive, type RenderSubpath } from '@pointercad/drawing';
import type { ResolvedDrawingView } from '@pointercad/model';

import { drawingFont } from './drawingFont.js';
import { drawingProjectionRenderViews } from './projectionDisplay.js';

export interface DrawingRenderedInk {
  readonly geometry: InkBounds;
  readonly strokeMargin: number;
}

function transformPoint([a, b, c, d, x, y]: AffineTransform2, [u, v]: Point2): Point2 {
  return [a * u + c * v + x, b * u + d * v + y];
}

function pathBounds(paths: readonly RenderSubpath[], project: (point: Point2) => Point2): InkBounds {
  return outlineInkBounds(paths.map(({ commands }) => ({ commands: commands.map((command) => {
    if (command.kind === 'Z') return command;
    const to = project(command.to);
    return command.kind === 'C'
      ? { ...command, to, control1: project(command.control1), control2: project(command.control2) }
      : { ...command, to };
  }) })));
}

function textInk(primitive: Extract<RenderPrimitive, { readonly kind: 'text' }>): InkBounds | null {
  if (primitive.outline === null || primitive.outline.length === 0) return null;
  const { advanceMm, inkBounds } = primitive.metrics;
  const dx = primitive.anchor === 'middle' ? -advanceMm / 2 : primitive.anchor === 'end' ? -advanceMm : 0;
  const dy = primitive.baseline === 'top' ? -inkBounds.top : primitive.baseline === 'bottom' ? -inkBounds.bottom
    : primitive.baseline === 'middle' ? -(inkBounds.top + inkBounds.bottom) / 2 : 0;
  const c = Math.cos(primitive.angle), s = Math.sin(primitive.angle);
  return pathBounds(primitive.outline, ([x, y]) => transformPoint(primitive.transform,
    [primitive.position[0] + c * (x + dx) - s * (y + dy), primitive.position[1] + s * (x + dx) + c * (y + dy)]));
}

function drawingInk(primitive: RenderPrimitive): DrawingRenderedInk | null {
  if (primitive.kind === 'text') {
    // Keep the full outline if clipped; it is a conservative bound.
    const geometry = textInk(primitive);
    return geometry === null ? null : { geometry, strokeMargin: 0 };
  }
  if (primitive.fill === null && primitive.stroke === null) return null;
  if (!primitive.subpaths.some(({ commands }) => commands.some(({ kind }) => kind === 'L' || kind === 'C'))) return null;
  const geometry = pathBounds(primitive.subpaths, (point) => transformPoint(primitive.transform, point));
  const width = primitive.stroke?.widthMm ?? 0;
  if (!Number.isFinite(width) || width < 0) return null;
  const [a, b, c, d] = primitive.transform;
  const stretching = Math.max(Math.hypot(a, c), Math.hypot(b, d));
  const joins = primitive.subpaths.some(({ commands }) => commands.some(({ kind }, index) => kind === 'Z'
    || (index > 1 && (kind === 'L' || commands[index - 1]?.kind === 'L'))));
  // PDF default miter limit is 10 half-widths. Butt endpoints and smooth curves need only one half-width.
  // PDF hairlines (width zero) still have center geometry; filled outlines have no added stroke.
  return { geometry, strokeMargin: width * stretching * (joins ? 5 : 0.5) };
}

export function renderedProjectionInk(document: DrawingDocument,
  views: readonly ResolvedDrawingView[]): ReadonlyMap<string, readonly DrawingRenderedInk[]> | null {
  const renderViews = drawingProjectionRenderViews(views);
  const owners = new Set(renderViews.flatMap(({ viewId, visible, hidden, decorations }) => [
    viewId, ...visible.map(({ ownerId }) => ownerId ?? viewId), ...hidden.map(({ ownerId }) => ownerId ?? viewId),
    ...(decorations ?? []).map(({ ownerId }) => ownerId),
  ]));
  const result = renderDrawing({ document, views: renderViews }, { outlineText: drawingFont.outline });
  if (result.issues.some(({ ownerId }) => owners.has(ownerId))) return null;
  const byView = new Map<string, DrawingRenderedInk[]>(views.map(({ viewId }) => [viewId, []]));
  for (const primitive of result.document.primitives) {
    if (primitive.viewId === undefined) continue;
    const ink = drawingInk(primitive);
    if (ink === null) continue;
    const entries = byView.get(primitive.viewId);
    if (entries === undefined) return null;
    entries.push(ink);
  }
  return byView;
}
