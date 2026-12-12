import { autoScale, createPaperFrame, DEFAULT_TITLE_BLOCK_HEIGHT_MM, paperSizeOf, orthographicLayout, THIRD_ANGLE_DIRECTIONS, type DrawingView, type Vector3 } from '@pointercad/drawing';
import { applyPlacementToPoint, createDrawingDocument, drawingFromTemplate, embedDrawingSource, emptyDrawingSourceLibrary,
  IDENTITY_PLACEMENT, type DrawingTemplate, type DrawingSourceInput, type RigidPlacement, type SolidBody } from '@pointercad/model';
import { openedOrigin, rememberOrigin } from '../file/selectedOrigin.js';
import { t } from '../i18n/t.js';
import { DrawingCreationError } from './drawingCreationError.js';
import { useAppStore } from '../store/useAppStore.js';
import { currentPcadAttachments } from '../store/attachKernel.js';
import { flattenAssemblyGeometry } from '../viewport/createAssemblyLayer.js';
import type { SheetMetalPreview } from '../store/sheetMetalSlice.js';

/** The ordinary drawing switch increments documentVersion while preserving the embedded owner part. */
function retainParameterGuideOnDrawingOpen(beforeDocument: ReturnType<typeof useAppStore.getState>['document'],
  beforeVersion: number): void {
  const current = useAppStore.getState(), session = current.tutorialSession;
  if (session?.course === 'parameterToExport' && session.documentId === beforeDocument.id
      && session.documentVersion === beforeVersion && current.document === beforeDocument) {
    current.setTutorialSession({ ...session, documentVersion: current.documentVersion });
  }
}

/** 現在の部品または組立と原本一式を抱き込み、配置済みの形から三面図を作る。 */
export async function createDrawingFromCurrentPart(template?: DrawingTemplate, flatPreview?: SheetMetalPreview): Promise<boolean> {
  const state = useAppStore.getState();
  if (state.drawing !== null || state.isComputing) {
    useAppStore.setState({ fileMessage: { key: 'drawing.error.noSolid', failed: true } });
    return false;
  }
  if (flatPreview !== undefined && (state.assembly !== null || flatPreview.flat === undefined
    || state.sheetMetalPreview !== flatPreview || state.sheetMetalTool !== flatPreview.session || state.document !== flatPreview.session.document)) return false;
  try {
    const geometry: { body: SolidBody; placement: RigidPlacement }[] = [];
    const source: DrawingSourceInput = state.assembly === null
      ? { sourceKind: 'part', document: state.document, attachments: currentPcadAttachments(),
          ...(flatPreview?.flat === undefined ? {} : { flatSheet: { partId: state.document.id, ...flatPreview.flat.definition } }) }
      : { sourceKind: 'assembly', document: state.assembly, library: state.assemblyLibrary };
    if (state.assembly === null) geometry.push(...(flatPreview?.bodies ?? state.bodies).map((body) => ({ body, placement: IDENTITY_PLACEMENT })));
    else {
      const view = state.assemblyView;
      if (view === null || view.sourceDocument !== state.assembly || view.diagnosis?.converged === false
        || view.diagnosis?.complete === false) throw new DrawingCreationError('drawing.error.assemblyConstraints');
      const flat = flattenAssemblyGeometry(state.assembly, view.resolved);
      for (const component of flat.components) {
        if (!component.visible) continue;
        const ref = flat.partKeys.get(component.id), placement = flat.placements.get(component.id);
        if (ref === undefined || placement === undefined) throw new DrawingCreationError('drawing.error.selectSource');
        for (const body of view.bodies.get(ref) ?? []) geometry.push({ body, placement });
      }
    }
    if (geometry.length === 0) throw new DrawingCreationError('drawing.error.noSolid');
    const embedded = await embedDrawingSource(emptyDrawingSourceLibrary(), source,
      (state.assembly === null ? state.fileName : state.assemblyFileName) ?? `${source.document.name}.${source.sourceKind === 'part' ? 'pcad' : 'pcada'}`, '');
    const origin = openedOrigin(state);
    const baseline = origin?.origin == null ? undefined : await origin.baseline().catch(() => undefined);
    const current = useAppStore.getState();
    if (current.document !== state.document || current.assembly !== state.assembly || current.assemblyLibrary !== state.assemblyLibrary
      || current.activeDocumentId !== state.activeDocumentId || current.drawing !== null
      || (flatPreview !== undefined && current.sheetMetalPreview !== flatPreview)) return false;
    if (origin !== undefined && origin === openedOrigin(current)) {
      rememberOrigin(state.fileGateway, { kind: source.sourceKind, documentId: source.document.id, metadata: embedded.source },
        baseline === undefined ? null : origin.origin, baseline);
    }
    if (template !== undefined) {
      const created = drawingFromTemplate(template, `${source.document.name} - ${template.name}`, embedded.source);
      if (!created.ok) throw new Error(t('drawing.template.invalid'));
      state.openDrawing(created.document, { sources: embedded.library, importedShapes: state.importedShapes });
      retainParameterGuideOnDrawingOpen(state.document, state.documentVersion);
      return true;
    }
    const minimum = [Infinity, Infinity, Infinity], maximum = [-Infinity, -Infinity, -Infinity];
    for (const { body, placement } of geometry) for (let index = 0; index < body.mesh.positions.length; index += 3) {
      const positions = body.mesh.positions;
      const point = applyPlacementToPoint(placement, [positions[index], positions[index + 1], positions[index + 2]]);
      for (let axis = 0; axis < 3; axis++) {
        minimum[axis] = Math.min(minimum[axis], point[axis]);
        maximum[axis] = Math.max(maximum[axis], point[axis]);
      }
    }
    const extents: Vector3 = [maximum[0] - minimum[0], maximum[1] - minimum[1], maximum[2] - minimum[2]];
    if (!extents.every(Number.isFinite)) throw new DrawingCreationError('drawing.error.noSolid');
    const drawing = createDrawingDocument(`${source.document.name} - ${t('drawing.mode')}`, embedded.source);
    const paper = paperSizeOf(drawing.sheet.paperSizeId);
    if (paper === undefined) throw new Error(t('drawing.error.viewFailed'));
    const scale = autoScale({ paperSizeId: paper.id, orientation: paper.orientation,
      titleBlockHeight: DEFAULT_TITLE_BLOCK_HEIGHT_MM, extents: flatPreview === undefined ? extents : [extents[0], 0, extents[1]], gap: 30 });
    if (scale === null) throw new DrawingCreationError('drawing.error.partTooLarge');
    const frame = createPaperFrame(paper);
    if (flatPreview !== undefined) {
      const view: DrawingView = { id: 'view-1', name: t('sheetMetal.flatDrawing'), kind: 'top',
        position: [frame.inner.left + frame.inner.width / 2, frame.inner.bottom + (frame.inner.height + DEFAULT_TITLE_BLOCK_HEIGHT_MM) / 2],
        scale: null, direction: [0, 0, -1], xDir: [1, 0, 0], showHidden: false, showCenterLines: true, layerId: 'layer-1' };
      state.openDrawing({ ...drawing, name: `${source.document.name} - ${t('sheetMetal.flatDrawing')}`, sheet: { ...drawing.sheet, scale }, views: [view] }, {
        sources: embedded.library, importedShapes: state.importedShapes,
      });
      retainParameterGuideOnDrawingOpen(state.document, state.documentVersion);
      return true;
    }
    const layout = orthographicLayout({ extents, scale, gap: 30,
      sheet: { ...frame.inner, bottom: frame.inner.bottom + DEFAULT_TITLE_BLOCK_HEIGHT_MM } }, drawing.sheet.projectionMethod);
    const views = (['front', 'top', 'right'] as const).map((kind, index): DrawingView => ({
      id: `view-${index + 1}`, name: t(`drawing.view.${kind}`), kind, position: layout[kind], scale: null,
      direction: THIRD_ANGLE_DIRECTIONS[kind].normal, xDir: THIRD_ANGLE_DIRECTIONS[kind].xDir,
      showHidden: true, showCenterLines: true, layerId: 'layer-1',
    }));
    state.openDrawing({ ...drawing, sheet: { ...drawing.sheet, scale }, views }, {
      sources: embedded.library, importedShapes: state.importedShapes,
    });
    retainParameterGuideOnDrawingOpen(state.document, state.documentVersion);
    return true;
  } catch (error) {
    const current = useAppStore.getState();
    const reason = error instanceof DrawingCreationError ? error.reason : 'drawing.error.viewFailed';
    if (current.document === state.document && current.assembly === state.assembly
      && current.activeDocumentId === state.activeDocumentId && current.drawing === null) useAppStore.setState({ fileMessage: {
      key: reason, failed: true } });
    return false;
  }
}
