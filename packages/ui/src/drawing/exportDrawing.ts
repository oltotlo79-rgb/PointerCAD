import { drawingDimensionContext } from '@pointercad/model';
import { renderDrawing, UnknownDrawingPaperError, toPdf, toSvg, type DrawingDocument, type RenderDocument } from '@pointercad/drawing';
import { resolveDrawingDimensions, resolveDrawingGdt, resolveDrawingWelds } from '@pointercad/model';
import { writeDrawingDxf } from '@pointercad/io';
import { dxfFailureMessage } from '../file/exchangeFailureMessage.js';
import { saveFileAsThrough } from '../file/fileGateway.js';
import { hasSaveRecoveryCopy } from '../file/saveFailure.js';
import { t } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import { displayDrawingDimension } from './dimensionDisplay.js';
import { drawingFont } from './drawingFont.js';
import { drawingDxfOutputFailure, drawingOutputFailure, drawingOutputFailureText, isDrawingOutputCancelled } from './drawingOutputFailure.js';
import { drawingNoteFields } from './drawingNoteFields.js';
import { displayDrawingAnnotations } from './annotationDisplay.js';
import { rasterDrawing, type DrawingDpi } from './rasterDrawing.js';
import { displayDrawingTables } from './tableDisplay.js';
import { drawingProjectionRenderViews } from './projectionDisplay.js';
import { displayDrawingGdt } from './gdtDisplay.js';
import { displayDrawingWelds } from './weldDisplay.js';

export type DrawingOutputFormat = 'pdf' | 'svg' | 'png' | 'jpg' | 'dxf';
export interface PreparedDrawingOutput {
  readonly drawing: DrawingDocument;
  readonly render: RenderDocument;
  readonly isCurrent: () => boolean;
}

/** 出力と印刷は同じ確定済みの描画を使う。字体の待機中に文書が替わったら保存しない。 */
export async function prepareDrawingOutput(): Promise<PreparedDrawingOutput | null> {
  const state = useAppStore.getState();
  const drawing = state.drawing, source = state.drawingSourceResolution, resolution = state.drawingResolution;
  if (drawing === null || source === null || resolution?.ok !== true || state.drawingBusy) {
    state.setDrawingMessage(t('drawing.error.noPrintDrawing')); return null;
  }
  const isCurrent = (): boolean => {
    const latest = useAppStore.getState();
    return latest.drawing === drawing && latest.drawingSourceResolution === source
      && latest.drawingSources === state.drawingSources && latest.drawingResolution === resolution && !latest.drawingBusy;
  };
  const font = await drawingFont.load().catch((error: unknown) => {
    if (!isCurrent()) return null;
    throw error;
  });
  if (!isCurrent() || font === null) return null;
  if (font !== 'ready') throw drawingOutputFailure('font');
  const dimensions = resolveDrawingDimensions(drawing, drawingDimensionContext(source));
  const displayContext = { viewFrames: source.viewFrames, resolveFields: drawingNoteFields(drawing, state.drawingSources) };
  const displays = dimensions.map((dimension) => displayDrawingDimension(drawing, dimension, drawingFont.outline, displayContext));
  if (displays.some((display, index) => display.unresolved && dimensions[index].status === 'resolved')) {
    throw drawingOutputFailure('dimension');
  }
  const annotations = displayDrawingAnnotations(drawing, source, state.drawingSources, drawingFont.outline);
  const tables = displayDrawingTables(drawing, source, state.drawingSources, drawingFont.outline);
  if (tables.unresolved.length > 0) throw drawingOutputFailure('table');
  const manufacturing = [...displayDrawingGdt(drawing, resolveDrawingGdt(drawing, drawingDimensionContext(source)), displays, drawingFont.outline),
    ...displayDrawingWelds(drawing, resolveDrawingWelds(drawing, drawingDimensionContext(source)), drawingFont.outline, state.drawingSources)];
  const unresolved = manufacturing.filter((item) => item.unresolved);
  if (unresolved.length > 0) throw drawingOutputFailure('manufacturing', unresolved.map((item) => `${item.id}: ${item.messages.join(' ')}`));
  const rendered = renderDrawing({ document: drawing, views: drawingProjectionRenderViews(resolution.projection.views),
    elements: [...displays.map((display) => display.element), ...annotations, ...tables.elements, ...manufacturing.map((item) => item.element)] }, { forPrint: true, outlineText: drawingFont.outline });
  if (rendered.issues.length > 0) throw drawingOutputFailure(rendered.issues.some((issue) => issue.kind === 'font') ? 'font' : 'render');
  return { drawing, render: rendered.document, isCurrent };
}

function exportFailureText(error: unknown, saving: boolean): string {
  if (hasSaveRecoveryCopy(error)) return t('file.saveRecoveryCopyRetained');
  if (error instanceof UnknownDrawingPaperError) return t('drawing.error.unsupportedPaper');
  if (saving) return error instanceof Error ? error.message : t('drawing.error.outputFailed');
  return drawingOutputFailureText(error);
}

function encodeDrawingDxf(...input: Parameters<typeof writeDrawingDxf>): ReturnType<typeof writeDrawingDxf> {
  try { return writeDrawingDxf(...input); }
  catch (error) { throw drawingDxfOutputFailure(dxfFailureMessage(error), error); }
}

const exporting = new Set<string>();

export async function exportDrawing(options: { readonly format: DrawingOutputFormat; readonly dpi?: DrawingDpi }): Promise<boolean> {
  const state = useAppStore.getState();
  const drawing = state.drawing;
  if (drawing === null || exporting.has(drawing.id)) {
    state.setDrawingMessage(t('drawing.error.noPrintDrawing')); return false;
  }
  exporting.add(drawing.id);
  let saving = false;
  try {
    const prepared = await prepareDrawingOutput();
    if (prepared === null) return false;
    let bytes: Uint8Array;
    let notice: string | null = null;
    if (options.format === 'dxf') {
      const outlineTextOwnerIds = new Set<string>([...drawing.datums, ...drawing.gdtFrames, ...drawing.weldSymbols].map((item) => item.id));
      for (const item of [...drawing.datums, ...drawing.gdtFrames]) if (item.sizeDimensionId !== undefined) outlineTextOwnerIds.add(item.sizeDimensionId);
      for (const frame of drawing.gdtFrames) for (const segment of frame.segments) for (const id of segment.basicDimensionIds) outlineTextOwnerIds.add(id);
      const result = encodeDrawingDxf(prepared.render, drawing.layers, 0.001, { outlineTextOwnerIds });
      bytes = new TextEncoder().encode(result.text);
      notice = t('drawing.export.dxfDetails').replace('{omitted}', String(result.skippedPrimitiveCount))
        .replace('{colors}', String(result.approximatedColorCount)).replace('{curves}', String(result.flattenedCurveCount))
        .replace('{outlines}', String(result.outlinedTextCount));
    } else if (options.format === 'pdf') {
      const result = toPdf(prepared.render, { title: drawing.sheet.titleBlock.title || drawing.name });
      if (!result.ok) throw drawingOutputFailure('render');
      bytes = result.bytes;
    } else {
      const svg = toSvg(prepared.render);
      if (svg === null) throw drawingOutputFailure('render');
      if (options.format === 'svg') bytes = new TextEncoder().encode(svg);
      else {
        const raster = await rasterDrawing(svg, prepared.render.widthMm, prepared.render.heightMm, options.format, options.dpi ?? 300)
          .catch((error: unknown) => {
            if (!prepared.isCurrent()) return null;
            throw error;
          });
        if (raster === null || !prepared.isCurrent()) return false;
        if (!raster.ok) throw drawingOutputFailure(raster.reason === 'tooLarge' ? 'rasterLimit' : 'render');
        bytes = raster.bytes;
      }
    }
    if (!prepared.isCurrent()) return false;
    saving = true;
    const saved = await saveFileAsThrough(state.fileGateway, `${drawing.name}.${options.format}`, options.format, bytes);
    if (saved && notice !== null && prepared.isCurrent()) state.setDrawingMessage(notice);
    return saved;
  } catch (error) {
    if (!isDrawingOutputCancelled(error) && useAppStore.getState().drawing === drawing) {
      state.setDrawingMessage(exportFailureText(error, saving));
    }
    return false;
  } finally { exporting.delete(drawing.id); }
}
