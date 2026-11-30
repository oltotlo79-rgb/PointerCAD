import { failureMessage } from '../i18n/failureMessage.js';
import { t } from '../i18n/t.js';
import { dxfFailureMessage, ExchangeExportError, shapeExportFailureMessage } from '../file/exchangeFailureMessage.js';
/** 書き出し中だけ実形状を専用所有先で保持する。プレビューのLRU残存には依存しない。 */
import { DxfDataError, writeDxfDocument } from '@pointercad/io';
import { createSheetFlatSteps, recomputeSheetFlat, resolveSheetFlatOutline, sheetFlatBendLines, sheetFlatDxfEntities,
  type AssemblyKernelBridge, type ImportedShapeBytes, type PartDocument, type ResolvedSheetBody,
  type ResolvedSolidStep, type SheetUnfoldDefinition } from '@pointercad/model';

import { recomputePartWithMath as recomputePart } from '../math/recomputePartWithMath.js';
import { partErrorMessage } from '../solid/surfaceBodyFailureText.js';

export type SheetOutputFormat = 'flatDxf' | 'flatStep' | 'foldedStep';
export interface SheetOutputRequest {
  readonly document: PartDocument; readonly sheet: ResolvedSheetBody; readonly definition: SheetUnfoldDefinition;
  readonly importedShapes: ImportedShapeBytes; readonly format: SheetOutputFormat; readonly requestId: string;
}
export interface SheetOutputFile { readonly fileName: string; readonly kind: 'dxf' | 'step'; readonly bytes: Uint8Array }
export type SheetOutputComputer = (request: SheetOutputRequest, shouldCancel: () => boolean) => Promise<SheetOutputFile>;

class SheetOutputRefusal extends Error {}

class SheetOutputReleaseError extends AggregateError {
  constructor(readonly primary: unknown, cleanup: unknown) {
    super([primary, cleanup], 'Sheet output and release failed', { cause: cleanup });
  }
}

function recognizedOutputFailure(error: unknown): Error | null {
  if (error instanceof SheetOutputRefusal || (error instanceof Error && error.name === 'AbortError')) return error;
  if (error instanceof DxfDataError) return new SheetOutputRefusal(dxfFailureMessage(error), { cause: error });
  return null;
}

function normalizeSheetOutputFailure(error: unknown): Error {
  const releaseFailed = error instanceof SheetOutputReleaseError;
  const known = recognizedOutputFailure(releaseFailed ? error.primary : error);
  if (releaseFailed || known === null) console.error('PointerCAD sheet output', error);
  return known ?? new Error(t('assembly.error.internal'), { cause: error });
}

export function createSheetOutputComputer(bridge: AssemblyKernelBridge, detached: () => boolean): SheetOutputComputer {
  const compute: SheetOutputComputer = async (request, shouldCancel) => {
    const partId = `sheet-export:${request.requestId}`, { document, definition, format } = request;
    const cancelled = () => detached() || shouldCancel();
    const cancellation = () => new DOMException(t('sheetMetal.exportCancelled'), 'AbortError');
    const ensureCurrent = () => { if (cancelled()) throw cancellation(); };
    const baseName = `${document.name}-${format === 'foldedStep' ? '折曲げ' : '展開'}`;
    const produce = async (): Promise<SheetOutputFile> => {
      ensureCurrent();
      let steps: readonly ResolvedSolidStep[] = [];
      if (format === 'foldedStep') {
        const result = await recomputePart(document, bridge, { partId, generation: 1, importedShapes: request.importedShapes,
          shouldCancel: cancelled, onResolved: (resolved) => { steps = resolved.steps; } });
        ensureCurrent();
        if (result.errors.length > 0) throw new SheetOutputRefusal(partErrorMessage(result.errors[0]));
        if (result.cancelled) throw cancellation();
        if (!result.bodies.some((body) => body.featureId === definition.sourceFeatureId))
          throw new SheetOutputRefusal(t('sheetMetal.exportNoFoldedShape'));
      } else {
        const flat = await recomputeSheetFlat(request.sheet, definition, bridge, { partId, generation: 1, shouldCancel: cancelled });
        ensureCurrent();
        if (!flat.ok) {
          if (flat.cancelled) throw cancellation();
          throw new SheetOutputRefusal(flat.text === undefined ? flat.message : failureMessage(flat.text));
        }
        if (format === 'flatDxf') {
          const outline = await resolveSheetFlatOutline(bridge, flat.bodyKey, flat.geometry.thickness, cancelled);
          ensureCurrent();
          if (!outline.ok) throw new SheetOutputRefusal(outline.text === undefined ? outline.message : failureMessage(outline.text));
          const bends = sheetFlatBendLines(flat.geometry); if (!bends.ok) throw new SheetOutputRefusal(bends.text === undefined ? bends.message : failureMessage(bends.text));
          const entities = sheetFlatDxfEntities(outline.value, bends.value); if (!entities.ok) throw new SheetOutputRefusal(entities.text === undefined ? entities.message : failureMessage(entities.text));
          const written = writeDxfDocument(entities.value);
          return { fileName: `${baseName}.dxf`, kind: 'dxf', bytes: new TextEncoder().encode(written.text) };
        }
        const flatSteps = createSheetFlatSteps(definition.sourceFeatureId, flat.geometry);
        if (!flatSteps.ok) throw new SheetOutputRefusal(flatSteps.text === undefined ? flatSteps.message : failureMessage(flatSteps.text));
        steps = flatSteps.value;
      }
      ensureCurrent();
      const output = await bridge.exportShapes(steps, { partId, format: 'step', reportDiagnostics: true, baseName, meshQuality: null, withColors: false, ascii: false,
        bodies: [{ featureId: definition.sourceFeatureId, name: document.name, color: null }] });
      ensureCurrent();
      if (output.kind === 'cancelled') throw cancellation();
      if (output.kind === 'failed') {
        const error = new ExchangeExportError(output.message, output.diagnostic);
        throw new SheetOutputRefusal(shapeExportFailureMessage('step', error), { cause: error });
      }
      if (output.kind !== 'files' || output.files.length !== 1) throw new Error('Unexpected sheet STEP output');
      return { ...output.files[0], kind: 'step' };
    };

    const outcome = await produce().then(
      (file) => ({ ok: true as const, file }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    try {
      await bridge.releasePart(partId);
    } catch (cleanup) {
      if (outcome.ok) throw cleanup;
      throw new SheetOutputReleaseError(outcome.error, cleanup);
    }
    if (!outcome.ok) throw outcome.error;
    return outcome.file;
  };
  return async (request, shouldCancel) => {
    try { return await compute(request, shouldCancel); }
    catch (error) { throw normalizeSheetOutputFailure(error); }
  };
}
