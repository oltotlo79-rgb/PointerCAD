import { drawingDimensionContext, moveDrawingManufacturing, resolveDrawingGdt, resolveDrawingWelds } from '@pointercad/model';
import { paperSizeOf, renderDrawing, renderDrawingElements, resolveStyle, toSvg, type DrawingDocument, type DrawingRenderElement, type Point2 } from '@pointercad/drawing';
import { resolveDimensionTarget, resolveDrawingDimensions } from '@pointercad/model';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { t } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import { drawingFont } from './drawingFont.js';
import { displayDrawingGdt } from './gdtDisplay.js';
import { displayDrawingWelds } from './weldDisplay.js';
import { displayDrawingDimension } from './dimensionDisplay.js';
import { beginDrawingDimensionDrag, finishDrawingDimensionDrag, pickDrawingTarget, previewDrawingDimensionsDrag,
  type DrawingDimensionDrag } from './dimensionCommands.js';
import { distanceToDrawingCurve, pickDrawingGeometry } from './drawingPick.js';
import { DrawingAnnotationPopover } from './DrawingAnnotationPopover.js';
import { displayDrawingAnnotations } from './annotationDisplay.js';
import { DrawingNotePopover } from './DrawingNotePopover.js';
import { drawingNoteBounds } from './noteDisplay.js';
import { drawingNoteFields } from './drawingNoteFields.js';
import { displayDrawingTables, drawingTableNotices } from './tableDisplay.js';
import { drawingProjectionRenderViews, selectedDrawingProjectionOwners } from './projectionDisplay.js';
import { selectedDrawingComponents, selectedDrawingTableRows } from './drawingSelection.js';
import { selectedDrawingElementIds } from './selectedDrawingElementIds.js';
import { beginDrawingTableDrag, commitDrawingBalloon, finishDrawingTableDrag, previewDrawingTableDrag, type DrawingTableDrag } from './tableCommands.js';
import { beginDrawingAnnotationDrag, finishDrawingAnnotationDrag, previewDrawingAnnotationDrag, type DrawingAnnotationDrag } from './noteCommands.js';
import { createDrawingSvgPreview, createDrawingTranslationPreview } from './drawingSvgPreview.js';
import { beginDrawingViewDrag, finishDrawingViewDrag, previewDrawingViewDrag, type DrawingViewDrag } from './viewDragCommands.js';
import { drawingRepairProjection } from './referenceRepairProjection.js';
import { currentViewControls } from '../settings/viewControlSettings.js';
import { addsToSelection, LOCAL_SELECTION_MODIFIERS } from '../settings/selectionModifierSetting.js';
import { drawingEditPointerMatches, drawingPaperPoint, INITIAL_DRAWING_NAVIGATION,
  type DrawingNavigationTransform } from './drawingNavigation.js';
import { attachDrawingSurfaceInputs } from './drawingSurfaceInputs.js';

/** 図面で選んだ物と、寸法の対象の印の色(紙は白でテーマによらない。白い紙に 5.17:1)。 */
const SELECTION_COLOR = '#2563eb';

function useDrawingCanvas() {
  const drawing = useAppStore((state) => state.drawing);
  const resolution = useAppStore((state) => state.drawingResolution);
  const selectedIds = useAppStore((state) => state.drawingSelectedIds);
  const source = useAppStore((state) => state.drawingSourceResolution);
  const targets = useAppStore((state) => state.drawingTargets);
  const busy = useAppStore((state) => state.drawingBusy);
  const tool = useAppStore((state) => state.drawingTool);
  const library = useAppStore((state) => state.drawingSources);
  const repairHoverId = useAppStore((state) => state.hoveredElementId);
  const repairDocumentId = useAppStore((state) => state.activeDocumentId);
  const repairDocumentVersion = useAppStore((state) => state.documentVersion);
  const repairProjection = useMemo(() => drawingRepairProjection({ ...useAppStore.getState(), drawing,
    drawingResolution: resolution, drawingSourceResolution: source, drawingBusy: busy,
    activeDocumentId: repairDocumentId, documentVersion: repairDocumentVersion }, repairHoverId),
    [repairHoverId, drawing, resolution, source, busy, repairDocumentId, repairDocumentVersion]);
  const viewport = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const [navigation, setNavigation] = useState(INITIAL_DRAWING_NAVIGATION);
  const navigationTransform = useRef(navigation);
  const navigationControls = useRef<ReturnType<typeof attachDrawingSurfaceInputs> | null>(null);
  const changeNavigation = useCallback((next: DrawingNavigationTransform): void => {
    navigationTransform.current = next;
    // Native wheel events can arrive before React commits the preceding one.
    // Update the matrix immediately so every anchor uses the current DOM geometry.
    if (container.current !== null) container.current.style.transform = `translate(${next.x}px, ${next.y}px) scale(${next.scale})`;
    setNavigation(next);
  }, []);
  const drag = useRef<DrawingDimensionDrag | null>(null);
  const dimensionSvgPreview = useRef<ReturnType<typeof createDrawingSvgPreview> | null>(null);
  const viewDrag = useRef<DrawingViewDrag | null>(null);
  const viewSvgPreview = useRef<ReturnType<typeof createDrawingTranslationPreview> | null>(null);
  const noteDrag = useRef<DrawingAnnotationDrag | null>(null);
  const tableDrag = useRef<DrawingTableDrag | null>(null);
  const gdtDrag = useRef<{ readonly document: DrawingDocument; readonly ids: ReadonlySet<string>; readonly start: Point2 } | null>(null);
  const [notePlacement, setNotePlacement] = useState<{ readonly point: Point2; readonly anchor: Point2 } | null>(null);
  useEffect(() => useAppStore.subscribe((next, previous) => {
    if (next.activeDocumentId !== previous.activeDocumentId || next.drawing?.id !== previous.drawing?.id) {
      navigationControls.current?.cancel(); changeNavigation(INITIAL_DRAWING_NAVIGATION);
    }
    if (next.activeDocumentId !== previous.activeDocumentId || next.drawing !== previous.drawing || next.drawingTool !== previous.drawingTool) {
      navigationControls.current?.cancel();
      dimensionSvgPreview.current?.restore(); dimensionSvgPreview.current = null;
      viewSvgPreview.current?.restore(); viewSvgPreview.current = null; viewDrag.current = null;
      setNotePlacement(null); noteDrag.current = null; drag.current = null; tableDrag.current = null; gdtDrag.current = null;
    }
  }), [changeNavigation]);
  useEffect(() => () => { dimensionSvgPreview.current?.restore(); viewSvgPreview.current?.restore(); }, []);
  const [fontStatus, setFontStatus] = useState(drawingFont.status);
  const [fontAttempt, setFontAttempt] = useState(0);
  // ポインター中の表示だけ。離すまで保存文書・Undo履歴は変えない。
  const [dragPoint, setDragPoint] = useState<Point2 | null>(null);
  const [dimensionDragStart, setDimensionDragStart] = useState(0);
  useLayoutEffect(() => {
    const surface = viewport.current, sheet = container.current;
    if (surface === null || sheet === null) return;
    const controls = attachDrawingSurfaceInputs(surface, {
      view: surface.ownerDocument.defaultView,
      readSettings: () => currentViewControls(useAppStore.getState().displaySettings),
      canStart: (event) => useAppStore.getState().drawing !== null && sheet.querySelector('svg') !== null
        && !(event.target instanceof Element && event.target.closest('input, textarea, select, button, [contenteditable="true"]') !== null)
        && drag.current === null && viewDrag.current === null && noteDrag.current === null
        && tableDrag.current === null && gdtDrag.current === null,
      sheetBounds: () => sheet.getBoundingClientRect(),
      getTransform: () => navigationTransform.current,
      setTransform: changeNavigation,
      focus: () => sheet.focus({ preventScroll: true }),
    });
    navigationControls.current = controls;
    return () => { controls.detach(); navigationControls.current = null; };
  }, [changeNavigation]);
  useEffect(() => {
    let detached = false;
    void drawingFont.load().then((status) => { if (!detached) setFontStatus(status); });
    return () => { detached = true; };
  }, [fontAttempt]);
  // 保存参照の照合は再評価結果を共有する。選択やドラッグの毎フレームには持ち込まない。
  const dimensions = useMemo(() => {
    if (drawing === null || source === null) return [];
    return resolution?.ok === true && resolution.document === drawing ? resolution.dimensions
      : resolveDrawingDimensions(drawing, drawingDimensionContext(source));
  }, [drawing, source, resolution]);
  const gdt = useMemo(() => drawing === null || source === null ? { datums: [], frames: [], unresolvedCount: 0 }
    : resolveDrawingGdt(drawing, drawingDimensionContext(source)), [drawing, source]);
  const welds = useMemo(() => drawing === null || source === null ? [] : resolveDrawingWelds(drawing, drawingDimensionContext(source)), [drawing, source]);
  const resolveFields = useMemo(() => drawing === null ? undefined : drawingNoteFields(drawing, library), [drawing, library]);
  const annotations = useMemo(() => drawing === null || fontStatus !== 'ready' ? []
    : displayDrawingAnnotations(drawing, source ?? { bodyIds: [], center: [0, 0, 0] }, library, drawingFont.outline), [drawing, source, library, fontStatus]);
  const supportedPaper = drawing === null || paperSizeOf(drawing.sheet.paperSizeId) !== undefined;
  const shown = useMemo(() => {
    if (drawing === null || !supportedPaper || fontStatus !== 'ready') return null;
    const previews = drag.current !== null && drag.current.document === drawing && dragPoint !== null
      ? previewDrawingDimensionsDrag(drag.current, dragPoint) : null;
    const preview = new Map(previews?.map((item) => [item.id, item]));
    const annotationPreview = noteDrag.current !== null && noteDrag.current.document === drawing && dragPoint !== null
      ? previewDrawingAnnotationDrag(noteDrag.current, dragPoint) : null;
    const tablePreview = tableDrag.current !== null && tableDrag.current.document === drawing && dragPoint !== null
      ? previewDrawingTableDrag(tableDrag.current, dragPoint) : drawing;
    const manufacturingPreview = gdtDrag.current !== null && gdtDrag.current.document === drawing && dragPoint !== null
      ? moveDrawingManufacturing(tablePreview, gdtDrag.current.ids, [dragPoint[0] - gdtDrag.current.start[0], dragPoint[1] - gdtDrag.current.start[1]]) : tablePreview;
    const document = { ...manufacturingPreview,
      dimensions: previews === null ? drawing.dimensions : drawing.dimensions.map((item) => preview.get(item.id) ?? item),
      annotations: annotationPreview === null ? drawing.annotations : drawing.annotations.map((item) => item.id === annotationPreview.id ? annotationPreview : item) };
    const shownAnnotations = annotationPreview === null ? annotations : displayDrawingAnnotations(document,
      source ?? { bodyIds: [], center: [0, 0, 0] }, library, drawingFont.outline);
    const displays = dimensions.map((dimension) => {
      const changed = preview.get(dimension.dimension.id);
      return displayDrawingDimension(document, changed === undefined ? dimension : { ...dimension, dimension: changed },
        drawingFont.outline, { viewFrames: source?.viewFrames, resolveFields });
    });
    const views = resolution?.ok === true ? resolution.projection.views : [];
    const tables = displayDrawingTables(document, source, library, drawingFont.outline);
    const manufacturing = [...displayDrawingGdt(document, gdt, displays, drawingFont.outline), ...displayDrawingWelds(document, welds, drawingFont.outline, library)];
    const selectionLayer = document.layers.find((layer) => layer.visible);
    const targetMarkers: DrawingRenderElement[] = source === null || selectionLayer === undefined ? [] : targets.flatMap((target, index) => {
      const resolved = resolveDimensionTarget(target, document, drawingDimensionContext(source));
      if (resolved?.kind !== 'point') return [];
      return [{ ownerId: `drawing-target-${index}`, layerId: selectionLayer.id, style: { color: SELECTION_COLOR },
        curves: [{ kind: 'arc', center: resolved.paperPoint, radius: 0.8, startAngle: 0, endAngle: Math.PI * 2 }],
        texts: [{ text: String(index + 1), position: [resolved.paperPoint[0] + 2, resolved.paperPoint[1] + 2], sizeMm: 3.5 }] }];
    });
    const rendered = renderDrawing({ document, views: drawingProjectionRenderViews(views),
      elements: [...displays.map((display) => display.element), ...shownAnnotations, ...tables.elements,
        ...manufacturing.map((display) => display.element), ...targetMarkers, ...repairProjection.elements] }, { outlineText: drawingFont.outline });
    const displayedSelection = [...selectedDrawingElementIds(document, selectedIds)];
    const components = selectedDrawingComponents(document, displayedSelection, targets);
    const highlightedIds = new Set(selectedDrawingProjectionOwners(views, [...displayedSelection, ...[...components].map((id) => `component:${id}`)]));
    for (const item of document.balloons) if (item.componentIds.some((id) => components.has(id))) highlightedIds.add(item.id);
    for (const owner of selectedDrawingTableRows(tables.items, displayedSelection, components)) highlightedIds.add(owner);
    const primitives = rendered.document.primitives.map((primitive) => {
      if (!highlightedIds.has(primitive.ownerId)) return primitive;
      return primitive.kind === 'path' ? { ...primitive, stroke: primitive.stroke === null ? null : { ...primitive.stroke, color: SELECTION_COLOR },
        fill: primitive.fill === null ? null : SELECTION_COLOR } : { ...primitive, fill: SELECTION_COLOR };
    });
    return { svg: toSvg({ ...rendered.document, primitives }), height: rendered.document.heightMm, displays, views, tables, manufacturing };
  }, [drawing, dimensions, annotations, resolution, selectedIds, targets, dragPoint, fontStatus, source, library, gdt, welds, repairProjection, resolveFields, supportedPaper]);
  function paperPoint(event: React.PointerEvent): { readonly point: Point2; readonly tolerance: number } | null {
    const svg = container.current?.querySelector('svg');
    const matrix = svg?.getScreenCTM();
    if (matrix == null || shown === null) return null;
    return drawingPaperPoint(matrix, shown.height, event.clientX, event.clientY);
  }
  const previewDimension = useCallback((point: Point2): boolean => {
    const current = drag.current;
    if (current === null || drawing === null || current.document !== drawing || busy || shown === null) return false;
    const changed = previewDrawingDimensionsDrag(current, point);
    const svg = container.current?.querySelector('svg');
    if (changed === null || svg === null || svg === undefined) return false;
    const previews = [];
    for (const dimension of changed) {
      const resolved = dimensions.find((item) => item.dimension.id === dimension.id); if (resolved === undefined) return false;
      previews.push(displayDrawingDimension(drawing, { ...resolved, dimension }, drawingFont.outline, { viewFrames: source?.viewFrames, resolveFields }));
    }
    const changedIds = new Set(changed.map((item) => item.id));
    const attached = { ...gdt, datums: gdt.datums.filter((item) => changedIds.has(item.datum.sizeDimensionId ?? '')),
      frames: gdt.frames.filter((item) => changedIds.has(item.frame.sizeDimensionId ?? '')) };
    const manufacturing = displayDrawingGdt(drawing, attached, previews, drawingFont.outline);
    const elements = [...previews.map((item) => item.element), ...manufacturing.map((item) => item.element)]
      .map((element) => selectedIds.includes(element.ownerId) ? { ...element, style: { ...element.style, color: SELECTION_COLOR } } : element);
    const rendered = renderDrawingElements(drawing, elements, { outlineText: drawingFont.outline });
    dimensionSvgPreview.current ??= createDrawingSvgPreview(svg, new Set(elements.map((element) => element.ownerId)));
    return dimensionSvgPreview.current.update(rendered.document);
  }, [drawing, busy, shown, dimensions, gdt, source, selectedIds, resolveFields]);
  // 選択表示のDOMが確定した時点で差替え枠と最初の輪郭を用意する。
  // 最初のpointermoveへ全SVGの走査・退避・解析の初期費用を持ち込まない。
  useLayoutEffect(() => {
    const current = drag.current;
    if (current !== null && current.document === drawing) previewDimension(current.start);
    return () => { dimensionSvgPreview.current?.restore(); dimensionSvgPreview.current = null; };
  }, [dimensionDragStart, drawing, previewDimension]);
  return { viewport, container, drawing, busy, navigation, navigationControls, tool, source, targets, selectedIds,
    repairDocumentId, repairProjection, shown, paperPoint, previewDimension, drag, dimensionSvgPreview,
    noteDrag, tableDrag, gdtDrag, viewDrag, viewSvgPreview, setDragPoint, setDimensionDragStart,
    notePlacement, setNotePlacement, fontStatus, setFontStatus, setFontAttempt, library, supportedPaper };
}

export function DrawingCanvas(): React.JSX.Element {
  const { viewport, container, drawing, busy, navigation, navigationControls, tool, source, targets, selectedIds,
    repairDocumentId, repairProjection, shown, paperPoint, previewDimension, drag, dimensionSvgPreview,
    noteDrag, tableDrag, gdtDrag, viewDrag, viewSvgPreview, setDragPoint, setDimensionDragStart,
    notePlacement, setNotePlacement, fontStatus, setFontStatus, setFontAttempt, library, supportedPaper } = useDrawingCanvas();
  useAppStore((state) => state.displaySettings.selectionModifier); // 選択のキーの案内の文(B-08 2-5)を、設定を変えた時に描き直す
  return <div className="pcad-drawing-viewport" data-testid="drawing-viewport" ref={viewport}
    data-document-owner={repairDocumentId} data-reference-repair-hover-status={repairProjection.status}
    data-reference-repair-hover-reason={repairProjection.status === 'unavailable' ? repairProjection.reason : undefined}>
    <div className="pcad-drawing-sheet" aria-label={drawing?.name ?? t('drawing.mode')} aria-busy={busy}
      ref={container} tabIndex={0} style={{ transform: `translate(${navigation.x}px, ${navigation.y}px) scale(${navigation.scale})` }}
      onPointerDown={(event) => {
        // These three tools place or accumulate without a selection shortcut.
        const modifier = tool === 'note' || tool === 'balloon' || tool === 'dimensionSeries'
          ? undefined : useAppStore.getState().displaySettings.selectionModifier;
        const additive = addsToSelection(modifier, event, LOCAL_SELECTION_MODIFIERS.drawingCanvas);
        if (navigationControls.current?.isDragging() === true || busy || !drawingEditPointerMatches(event, modifier) || shown === null || drawing === null) return;
        const hit = paperPoint(event);
        if (hit === null) return;
        if (tool === 'datum' || tool === 'gdt' || tool === 'weld') {
          const picked = source === null ? null : pickDrawingGeometry(drawing, source, shown.views, hit.point, hit.tolerance);
          if (picked?.kind === 'subShape' && picked.ref.fingerprint.kind !== 'vertex') pickDrawingTarget(picked, additive);
          else useAppStore.getState().setDrawingMessage(t(tool === 'weld' ? 'drawing.weld.pick' : 'drawing.gdt.pick'));
          event.currentTarget.focus({ preventScroll: true }); event.preventDefault(); return;
        }
        const pickedGdt = shown.manufacturing.find((item) => resolveStyle(item.element, drawing.layers)?.visible === true
          && hit.point[0] >= item.bounds.left - hit.tolerance && hit.point[0] <= item.bounds.right + hit.tolerance
          && hit.point[1] >= item.bounds.bottom - hit.tolerance && hit.point[1] <= item.bounds.top + hit.tolerance);
        if (tool === 'select' && pickedGdt !== undefined) {
          const ids = additive ? selectedIds.includes(pickedGdt.id) ? selectedIds.filter((id) => id !== pickedGdt.id)
            : [...selectedIds, pickedGdt.id] : selectedIds.includes(pickedGdt.id) ? selectedIds : [pickedGdt.id];
          useAppStore.getState().selectDrawingIds(ids);
          if (ids.includes(pickedGdt.id)) gdtDrag.current = { document: drawing, ids: new Set(ids), start: hit.point };
          event.currentTarget.setPointerCapture(event.pointerId); event.currentTarget.focus({ preventScroll: true }); event.preventDefault(); return;
        }
        if (tool === 'dimensionSeries') {
          const picked = source === null ? null : pickDrawingGeometry(drawing, source, shown.views, hit.point, hit.tolerance);
          if (picked !== null) pickDrawingTarget(picked, true);
          event.currentTarget.focus({ preventScroll: true }); event.preventDefault(); return;
        }
        if (tool === 'balloon') {
          if (targets.length === 1) commitDrawingBalloon(hit.point);
          else if (source !== null) {
            const picked = pickDrawingGeometry(drawing, source, shown.views, hit.point, hit.tolerance);
            if (picked?.kind === 'subShape' && picked.componentId !== undefined) pickDrawingTarget(picked);
          }
          event.preventDefault(); return;
        }
        const pickedTable = shown.tables.items.find((item) => {
          const element = drawing.tables.find((table) => table.id === item.id) ?? drawing.balloons.find((entry) => entry.id === item.id);
          return element !== undefined && resolveStyle(element, drawing.layers)?.visible === true
            && hit.point[0] >= item.bounds.left - hit.tolerance && hit.point[0] <= item.bounds.right + hit.tolerance
            && hit.point[1] >= item.bounds.bottom - hit.tolerance && hit.point[1] <= item.bounds.top + hit.tolerance;
        });
        if (pickedTable !== undefined && tool === 'select') {
          let y = pickedTable.bounds.top;
          let componentIds = pickedTable.rowHeights.length === 0 ? pickedTable.rowComponentIds[0] ?? [] : [];
          for (let index = 0; index < pickedTable.rowHeights.length; index++) {
            const nextY = y - pickedTable.rowHeights[index];
            if (index > 0 && hit.point[1] <= y && hit.point[1] >= nextY) componentIds = pickedTable.rowComponentIds[index - 1] ?? [];
            y = nextY;
          }
          // 関連する風船は描画だけで強調する。削除の対象へ追加しない。
          const hitIds = [pickedTable.id, ...componentIds.map((id) => `component:${id}`)];
          const ids = additive ? selectedIds.includes(pickedTable.id)
            ? selectedIds.filter((id) => !hitIds.includes(id)) : [...new Set([...selectedIds, ...hitIds])]
            : selectedIds.includes(pickedTable.id) ? selectedIds : hitIds;
          useAppStore.getState().selectDrawingIds(ids);
          tableDrag.current = ids.includes(pickedTable.id) ? beginDrawingTableDrag(pickedTable.id, hit.point) : null;
          if (tableDrag.current !== null) event.currentTarget.setPointerCapture(event.pointerId);
          event.currentTarget.focus({ preventScroll: true }); event.preventDefault(); return;
        }
        if (tool === 'note') {
          setNotePlacement({ point: hit.point, anchor: [event.clientX, event.clientY] });
          useAppStore.getState().selectDrawingIds([]); event.preventDefault(); return;
        }
        const pickedNote = drawing.annotations.find((annotation) => {
          const bounds = drawingNoteBounds(annotation, drawingFont.outline, drawingNoteFields(drawing, library));
          return bounds !== null && resolveStyle(annotation, drawing.layers)?.visible === true
            && hit.point[0] >= bounds.left - hit.tolerance && hit.point[0] <= bounds.right + hit.tolerance
            && hit.point[1] >= bounds.bottom - hit.tolerance && hit.point[1] <= bounds.top + hit.tolerance;
        });
        if (pickedNote !== undefined) {
          useAppStore.getState().selectDrawingIds([pickedNote.id]);
          setNotePlacement({ point: pickedNote.position, anchor: [event.clientX, event.clientY] });
          noteDrag.current = beginDrawingAnnotationDrag(pickedNote.id, hit.point);
          event.currentTarget.setPointerCapture(event.pointerId); event.currentTarget.focus({ preventScroll: true }); event.preventDefault(); return;
        }
        const svgOwnerId = event.target instanceof SVGElement
          ? event.target.closest('[data-owner-id]')?.getAttribute('data-owner-id') : null;
        const svgDimensionId = drawing.dimensions.find((item) => item.id === svgOwnerId)?.id;
        const dimension = shown.displays.find((display) => {
          const bounds = display.bounds;
          return resolveStyle(display.element, drawing.layers)?.visible === true
            && (display.element.ownerId === svgDimensionId || (svgDimensionId === undefined && bounds !== null
              && hit.point[0] >= bounds.left - hit.tolerance && hit.point[0] <= bounds.right + hit.tolerance
              && hit.point[1] >= bounds.bottom - hit.tolerance && hit.point[1] <= bounds.top + hit.tolerance));
        }) ?? (svgDimensionId === undefined ? shown.displays.find((display) =>
          resolveStyle(display.element, drawing.layers)?.visible === true
          && display.element.curves?.some((curve) => distanceToDrawingCurve(hit.point, curve) <= hit.tolerance) === true) : undefined);
        if (dimension !== undefined) {
          const id = dimension.element.ownerId;
          const ids = additive ? selectedIds.includes(id) ? selectedIds.filter((item) => item !== id) : [...selectedIds, id]
            : selectedIds.includes(id) ? selectedIds : [id];
          useAppStore.getState().selectDrawingIds(ids);
          drag.current = ids.includes(id) ? beginDrawingDimensionDrag(id, dimension.normal, dimension.textPosition, hit.point,
            shown.displays.filter((item) => ids.includes(item.element.ownerId)).map((item) => ({ id: item.element.ownerId, normal: item.normal, textPosition: item.textPosition }))) : null;
          if (drag.current !== null) {
            setDimensionDragStart((value) => value + 1);
            event.currentTarget.setPointerCapture(event.pointerId);
          }
        } else {
          const picked = source === null ? null : pickDrawingGeometry(drawing, source, shown.views, hit.point, hit.tolerance, tool === 'annotation');
          if (picked !== null && tool === 'select' && selectedIds.includes(picked.viewId) && !additive) {
            const svg = container.current?.querySelector('svg');
            viewDrag.current = beginDrawingViewDrag(picked.viewId, hit.point,
              new Map(shown.displays.map((item) => [item.element.ownerId, item.normal])));
            if (viewDrag.current !== null && svg != null) {
              viewSvgPreview.current = createDrawingTranslationPreview(svg, picked.viewId, viewDrag.current.relatedIds);
              event.currentTarget.setPointerCapture(event.pointerId);
            }
          } else if (picked !== null) pickDrawingTarget(picked, additive || (useAppStore.getState().drawingTool === 'dimension' && targets.length > 0));
          else useAppStore.getState().selectDrawingIds([]);
        }
        event.currentTarget.focus({ preventScroll: true });
        event.preventDefault();
      }}
      onPointerMove={(event) => {
        if (viewDrag.current !== null) {
          const point = paperPoint(event), current = viewDrag.current;
          if (!busy && point !== null && previewDrawingViewDrag(current, point.point) !== null) {
            viewSvgPreview.current?.update([point.point[0] - current.start[0], point.point[1] - current.start[1]]);
          }
          return;
        }
        if (drag.current === null && noteDrag.current === null && tableDrag.current === null && gdtDrag.current === null) return;
        const point = paperPoint(event); if (point === null || previewDimension(point.point)) return;
        dimensionSvgPreview.current?.restore(); dimensionSvgPreview.current = null;
        setDragPoint(point.point);
      }}
      onPointerUp={(event) => {
        const point = paperPoint(event);
        dimensionSvgPreview.current?.restore(); dimensionSvgPreview.current = null;
        viewSvgPreview.current?.restore(); viewSvgPreview.current = null;
        if (viewDrag.current !== null && point !== null) finishDrawingViewDrag(viewDrag.current, point.point);
        if (drag.current !== null && point !== null) finishDrawingDimensionDrag(drag.current, point.point);
        if (noteDrag.current !== null && point !== null) finishDrawingAnnotationDrag(noteDrag.current, point.point);
        if (tableDrag.current !== null && point !== null) finishDrawingTableDrag(tableDrag.current, point.point);
        if (gdtDrag.current !== null && point !== null) {
          const state = useAppStore.getState(), current = gdtDrag.current;
          if (!state.drawingBusy && state.drawing === current.document && state.drawingTool === 'select') {
            const next = moveDrawingManufacturing(current.document, current.ids, [point.point[0] - current.start[0], point.point[1] - current.start[1]]);
            if (next !== current.document) state.applyDrawing(next);
          }
        }
        drag.current = null; noteDrag.current = null; tableDrag.current = null; gdtDrag.current = null; viewDrag.current = null; setDragPoint(null);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onPointerCancel={() => { dimensionSvgPreview.current?.restore(); dimensionSvgPreview.current = null;
        viewSvgPreview.current?.restore(); viewSvgPreview.current = null; viewDrag.current = null;
        drag.current = null; noteDrag.current = null; tableDrag.current = null; gdtDrag.current = null; setDragPoint(null); }}
      onKeyDown={(event) => { if (event.key === 'Escape') { dimensionSvgPreview.current?.restore(); dimensionSvgPreview.current = null;
        viewSvgPreview.current?.restore(); viewSvgPreview.current = null; viewDrag.current = null;
        drag.current = null; noteDrag.current = null; tableDrag.current = null; gdtDrag.current = null; setDragPoint(null); } }}>
      {!supportedPaper ? <p role="alert" className="pcad-viewport__empty-text">{t('drawing.error.unsupportedPaper')}</p>
        : shown?.svg == null ? <p className="pcad-viewport__empty-text">{t(fontStatus === 'failed' ? 'drawing.status.fontUnavailable'
        : fontStatus === 'ready' ? 'drawing.viewport.empty' : 'drawing.status.computing')}</p>
        : <div className="pcad-drawing-svg" dangerouslySetInnerHTML={{ __html: shown.svg }} />}
    </div>
    <div className="pcad-drawing-notices">
      {supportedPaper && fontStatus === 'failed' ? <div role="alert" className="pcad-drawing-notice"><p>{t('drawing.error.fontFailed')}</p>
        <button type="button" className="pcad-button" title={t('drawing.font.retryHelp')} onClick={() => {
          setFontStatus('loading'); setFontAttempt(attempt => attempt + 1);
        }}>{t('drawing.font.retry')}</button></div> : null}
      {!busy && shown !== null && tableDrag.current === null ? drawingTableNotices(shown.tables, source).map((notice) =>
        <p key={notice} role="alert" className="pcad-drawing-notice">{notice}</p>) : null}
      {shown?.manufacturing.some((item) => item.unresolved) === true ? <div role="alert" className="pcad-drawing-notice"><p>{t('drawing.manufacturing.outputUnresolved')}</p>
        <ul>{shown.manufacturing.filter((item) => item.unresolved).map((item) => <li key={item.id}><button title={t('controlGuide.button.unresolvedDrawing')} type="button" className="pcad-button"
          onClick={() => useAppStore.getState().selectDrawingIds([item.id])}>{item.id}: {item.messages.join(' ')}</button></li>)}</ul></div> : null}
      {targets.length > 0 ? <p className="pcad-drawing-notice">{t('drawing.dimension.selectHint')}</p> : null}
    </div>
    {tool === 'note' && notePlacement !== null ? <DrawingNotePopover key={`new:${JSON.stringify(notePlacement.point)}`} position={notePlacement.point} anchor={notePlacement.anchor} /> : null}
    {tool === 'annotation' && targets.length === 1 ? <DrawingAnnotationPopover key={JSON.stringify(targets[0])} target={targets[0]} /> : null}
  </div>;
}
