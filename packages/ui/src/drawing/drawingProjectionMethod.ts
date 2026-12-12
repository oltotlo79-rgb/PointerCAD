import { createPaperFrame, DEFAULT_TITLE_BLOCK_HEIGHT_MM, paperSizeOf, withDrawingFeatureSchema,
  THIRD_ANGLE_DIRECTIONS, type DrawingDocument, type DrawingSheet, type DrawingView, type InkBounds, type Point2 } from '@pointercad/drawing';
import { withinMagnitude, type ResolvedDrawing } from '@pointercad/model';

import { renderedProjectionInk, type DrawingRenderedInk } from './drawingRenderedProjectionBounds.js';

import { planDrawingViewDrag, previewDrawingViewDrag } from './viewDragCommands.js';

function canonical(view: DrawingView, kind: 'front' | 'top' | 'bottom' | 'right' | 'left'): boolean {
  const direction = THIRD_ANGLE_DIRECTIONS[kind];
  return view.kind === kind && view.construction === undefined
    && view.direction.every((value, axis) => value === direction.normal[axis])
    && view.xDir.every((value, axis) => value === direction.xDir[axis]);
}

function arrangedPosition(view: DrawingView, front: Point2, first: boolean): Point2 | null {
  const sign = first ? -1 : 1;
  if (canonical(view, 'top') || canonical(view, 'bottom')) {
    return [view.position[0], front[1] + (view.kind === 'top' ? sign : -sign) * Math.abs(view.position[1] - front[1])];
  }
  if (canonical(view, 'right') || canonical(view, 'left')) {
    return [front[0] + (view.kind === 'right' ? sign : -sign) * Math.abs(view.position[0] - front[0]), view.position[1]];
  }
  return null;
}

function projectedBox(bounds: InkBounds, from: Point2, to: Point2, factor: number, padding: number): InkBounds {
  return {
    left: to[0] + (bounds.left - from[0]) * factor - padding,
    right: to[0] + (bounds.right - from[0]) * factor + padding,
    bottom: to[1] + (bounds.bottom - from[1]) * factor - padding,
    top: to[1] + (bounds.top - from[1]) * factor + padding,
  };
}

function fit(min: number, max: number, low: number, high: number): number | null {
  return max - min > high - low ? null : Math.max(low - min, Math.min(0, high - max));
}

function overlap(a: InkBounds, b: InkBounds): number {
  const width = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const height = Math.max(0, Math.min(a.top, b.top) - Math.max(a.bottom, b.bottom));
  return width * height;
}

interface ProjectionOutline {
  readonly view: DrawingView;
  readonly ink: readonly DrawingRenderedInk[];
}

function outlineBox(entry: ProjectionOutline, position: Point2, ratio: number): InkBounds {
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
  for (const { geometry, strokeMargin } of entry.ink) {
    const box = projectedBox(geometry, entry.view.position, position, ratio, strokeMargin);
    left = Math.min(left, box.left); right = Math.max(right, box.right);
    bottom = Math.min(bottom, box.bottom); top = Math.max(top, box.top);
  }
  return { left, right, bottom, top };
}

function outlinesFor(document: DrawingDocument, sheet: DrawingSheet,
  projection: Extract<ResolvedDrawing, { readonly ok: true }>): ReadonlyMap<string, ProjectionOutline> | null {
  const outlines = new Map(projection.views.map((view) => [view.viewId, view]));
  const rendered = renderedProjectionInk({ ...document, sheet }, projection.views);
  if (rendered === null) return null;
  const boxes = new Map<string, ProjectionOutline>();
  for (const view of document.views) {
    const outline = outlines.get(view.id), ink = rendered.get(view.id);
    if (outline === undefined || ink === undefined || outline.position[0] !== view.position[0] || outline.position[1] !== view.position[1]
      || outline.scale !== (view.scale ?? sheet.scale)) return null;
    boxes.set(view.id, { ink, view });
  }
  return boxes;
}

function fitDrawingProjection(document: DrawingDocument, sheet: DrawingSheet, positions: ReadonlyMap<string, Point2>,
  projection: Extract<ResolvedDrawing, { readonly ok: true }> | null, participatingFronts: number): ReadonlyMap<string, Point2> | null {
  if (!document.views.some(({ id, position, scale }) => {
    const next = positions.get(id);
    return (scale === null && sheet.scale !== document.sheet.scale)
      || (next !== undefined && (next[0] !== position[0] || next[1] !== position[1]));
  })) return new Map();
  if (projection === null || projection.cancelled || projection.failures.length > 0) return null;
  const boxes = outlinesFor(document, sheet, projection);
  const paper = paperSizeOf(sheet.paperSizeId);
  if (paper === undefined || boxes === null) return null;
  const frame = createPaperFrame(paper).inner;
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
  for (const [id, position] of positions) {
    const entry = boxes.get(id);
    if (entry === undefined) return null;
    if (entry.ink.length === 0) continue;
    const box = outlineBox(entry, position, 1);
    left = Math.min(left, box.left); right = Math.max(right, box.right);
    bottom = Math.min(bottom, box.bottom); top = Math.max(top, box.top);
  }
  const dx = Number.isFinite(left) ? fit(left, right, frame.left, frame.right) : 0;
  const dy = Number.isFinite(bottom) ? fit(bottom, top, frame.bottom + DEFAULT_TITLE_BLOCK_HEIGHT_MM, frame.top) : 0;
  if (dx === null || dy === null || (participatingFronts > 1 && (dx !== 0 || dy !== 0))) return null;
  const moved = new Map<string, Point2>();
  for (const [id, [x, y]] of positions) {
    const view = boxes.get(id)?.view;
    if (view === undefined) return null;
    if (x + dx !== view.position[0] || y + dy !== view.position[1]) moved.set(id, [x + dx, y + dy]);
  }
  return moved;
}

type CompleteProjection = Extract<ResolvedDrawing, { readonly ok: true }>;

export function projectionFitsAfterLayout(original: DrawingDocument, oldProjection: CompleteProjection,
  candidate: DrawingDocument, newProjection: CompleteProjection): boolean {
  if (newProjection.cancelled || newProjection.failures.length > 0) return false;
  const before = outlinesFor(original, original.sheet, oldProjection);
  const after = outlinesFor(candidate, candidate.sheet, newProjection);
  const paper = paperSizeOf(candidate.sheet.paperSizeId);
  if (before === null || after === null || paper === undefined) return false;
  const frame = createPaperFrame(paper).inner;
  const nextBoxes = new Map([...after].flatMap(([id, entry]) =>
    entry.ink.length === 0 ? [] : [[id, outlineBox(entry, entry.view.position, 1)] as const]));
  const oldBoxes = new Map([...before].flatMap(([id, entry]) =>
    entry.ink.length === 0 ? [] : [[id, outlineBox(entry, entry.view.position, 1)] as const]));
  for (const [id, box] of nextBoxes) {
    const old = oldBoxes.get(id);
    if (old?.left === box.left && old?.right === box.right && old?.top === box.top && old?.bottom === box.bottom
      && original.sheet.paperSizeId === candidate.sheet.paperSizeId) continue;
    if (![box.left, box.right, box.bottom, box.top].every(Number.isFinite)
      || box.left < frame.left - 1e-8 || box.right > frame.right + 1e-8
      || box.bottom < frame.bottom + DEFAULT_TITLE_BLOCK_HEIGHT_MM - 1e-8 || box.top > frame.top + 1e-8) return false;
    for (const [otherId, other] of nextBoxes) {
      if (otherId === id) continue;
      const previousOther = oldBoxes.get(otherId);
      const previousOverlap = old === undefined || previousOther === undefined ? 0 : overlap(old, previousOther);
      if (overlap(box, other) > previousOverlap + 1e-8) return false;
    }
  }
  return true;
}

export function applyDrawingProjectionMethod(document: DrawingDocument, sheet: DrawingSheet,
  normals: ReadonlyMap<string, Point2>, standardSchema: number,
  projection: Extract<ResolvedDrawing, { readonly ok: true }> | null): DrawingDocument | null {
  const first = sheet.projectionMethod === 'first';
  let next = withDrawingFeatureSchema({ ...document, sheet }, standardSchema);
  if (sheet.projectionMethod === document.sheet.projectionMethod || document.source.flatSheet !== undefined) return next;
  const fronts = document.views.filter((view) => canonical(view, 'front'));
  if (fronts.length === 0 || !document.views.some((view) => arrangedPosition(view, [0, 0], first) !== null)) return next;
  // Do not silently detach another view group or move paper-based construction definitions.
  // Plain orthographic views do not store a parent reference. One front is unambiguous.
  // With multiple fronts, only a unique aligned center gives a drawing-specific association.
  const positions = new Map<string, Point2>();
  const participatingFronts = new Set<string>();
  for (const view of document.views) {
    if (arrangedPosition(view, [0, 0], first) === null) continue;
    const axis = view.kind === 'top' || view.kind === 'bottom' ? 0 : 1;
    const matching = fronts.length === 1 ? fronts
      : fronts.filter((front) => withinMagnitude(front.position[axis] - view.position[axis], 1e-6));
    const front = matching[0];
    if (matching.length !== 1 || front === undefined) return null;
    const position = arrangedPosition(view, front.position, first);
    if (position !== null) positions.set(view.id, position);
    participatingFronts.add(front.id);
    positions.set(front.id, front.position);
  }
  const moved = fitDrawingProjection(document, sheet, positions, projection, participatingFronts.size);
  if (moved === null) return null;
  if (moved.size === 0) return next;
  const originalPositions = new Map(document.views.map((view) => [view.id, view.position]));
  // Mixed-view dimensions keep their paper anchor and saved targets; translate only point caches.
  // Projection itself resolves the model-backed targets at their new paper positions.
  const anchored = new Set([
    ...document.datums.filter(({ feature }) => feature.kind === 'medianPlane' && feature.targets[0].viewId !== feature.targets[1].viewId).map(({ id }) => id),
    ...document.gdtFrames.filter(({ feature }) => feature.kind === 'medianPlane' && feature.targets[0].viewId !== feature.targets[1].viewId).map(({ id }) => id),
  ]);
  for (const [id, position] of moved) {
    const view = next.views.find((candidate) => candidate.id === id);
    if (view === undefined) return null;
    const drag = planDrawingViewDrag(next, id, view.position, normals);
    if (drag === null) return null;
    const relatedIds = new Set([...drag.relatedIds].filter((relatedId) => !anchored.has(relatedId)));
    const updated = previewDrawingViewDrag({ ...drag, relatedIds }, position);
    if (updated === null) return null;
    next = updated;
  }
  return { ...next, dimensions: next.dimensions.map((dimension) => {
    if (new Set(dimension.targets.map(({ viewId }) => viewId)).size < 2) return dimension;
    return { ...dimension, targets: dimension.targets.map((target) => {
      if (target.kind !== 'point') return target;
      const old = originalPositions.get(target.viewId), position = moved.get(target.viewId);
      return old === undefined || position === undefined ? target : { ...target,
        paperPoint: [target.paperPoint[0] + position[0] - old[0], target.paperPoint[1] + position[1] - old[1]],
      };
    }) };
  }) };
}

/** The editable coordinate defaults only; a manually entered position is never rewritten. */
export function suggestedFirstAngleViewPosition(document: DrawingDocument, cameraId: string): Point2 | undefined {
  if (document.sheet.projectionMethod !== 'first' || document.source.flatSheet !== undefined) return undefined;
  const fronts = document.views.filter((view) => canonical(view, 'front'));
  const anchor = fronts[0];
  const paper = paperSizeOf(document.sheet.paperSizeId);
  if (fronts.length !== 1 || anchor === undefined || paper === undefined) return undefined;
  const frame = createPaperFrame(paper).inner;
  const [x, y] = anchor.position;
  if (cameraId === 'namedView-top') return [x, (y + frame.bottom + DEFAULT_TITLE_BLOCK_HEIGHT_MM) / 2];
  if (cameraId === 'namedView-right') return [(x + frame.left) / 2, y];
  return undefined;
}
