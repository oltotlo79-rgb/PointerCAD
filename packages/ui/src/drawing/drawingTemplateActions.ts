import { expressionErrorMessage } from '../sketch/expressionErrorText.js';
import { createDrawingTemplate, DRAWING_SCHEMA_VERSION, evaluateDrawingSheetExpression, validateDrawingTemplate } from '@pointercad/model';
import { exactExpressionValueFromNumber } from '@pointercad/expression';
import { pcadWriteDiagnosticOf, readDrawingTemplateFile } from '@pointercad/io';
import { TITLE_BLOCK_PROJECTION_FIELD_KEY, type DrawingDocument, type DrawingSheet, type Point2 } from '@pointercad/drawing';
import { openFileThrough, saveFileAsThrough } from '../file/fileGateway.js';
import { queueDocumentSave } from '../file/documentSaveQueue.js';
import { documentSaveFailure } from '../file/saveWriteFailure.js';
import { PcadSaveWorkerError } from '../file/pcadSaveWorker.js';
import { messageText } from '../i18n/failureMessage.js';
import { beginDocumentRequest, captureDocumentIdentity, compareDocumentIdentity, type DocumentIdentity } from '../store/documentRequest.js';
import { useAppStore } from '../store/useAppStore.js';
import { t, type MessageKey } from '../i18n/t.js';
import { drawingFont } from './drawingFont.js';
import { displayDrawingDimension } from './dimensionDisplay.js';
import { projectDrawingSheetCandidate } from './attachDrawing.js';
import { applyDrawingProjectionMethod, projectionFitsAfterLayout } from './drawingProjectionMethod.js';
import { createDrawingFromCurrentPart } from './createDrawingCommands.js';

interface DrawingSheetDraft {
  readonly scale: string;
  readonly scaleOptions: string;
  readonly textHeight: string;
  readonly fields: NonNullable<DrawingSheet['titleBlockFields']>;
}

export interface DrawingSheetDraftErrors {
  readonly scale?: string;
  readonly scaleOptions?: string;
  readonly textHeight?: string;
  readonly fields: readonly { readonly label?: string; readonly width?: string }[];
}

/** 関数の引数のカンマは候補の区切りにしない(root(8, 3)等)。 */
function scaleSources(source: string): readonly string[] {
  const values: string[] = [];
  let start = 0, depth = 0;
  for (let index = 0; index < source.length; index++) {
    if (source[index] === '(') depth++;
    else if (source[index] === ')') depth = Math.max(0, depth - 1);
    else if (source[index] === ',' && depth === 0) { values.push(source.slice(start, index).trim()); start = index + 1; }
  }
  values.push(source.slice(start).trim());
  return values;
}

/** 表示単位に依らず紙面のmmと無次元の倍率を評価する。エラー時には部分適用しない。 */
export function parseDrawingSheetDraft(sheet: DrawingSheet, draft: DrawingSheetDraft):
  | { readonly ok: true; readonly sheet: DrawingSheet }
  | { readonly ok: false; readonly errors: DrawingSheetDraftErrors } {
  const evaluate = (source: string, quantity: 'length' | 'ratio'): { value: number; error?: string } => {
    const result = evaluateDrawingSheetExpression(source, quantity, (cause) => {
      console.error('PointerCAD drawing sheet expression', cause);
    });
    if (result.ok) return { value: result.value.value };
    return { value: 0, error: result.reason === 'expression'
      ? result.expressionError === undefined ? result.message : expressionErrorMessage(result.expressionError)
      : t(result.reason === 'positive' ? 'drawing.sheet.positive' : 'drawing.sheet.unitless') };
  };
  const scale = evaluate(draft.scale, 'ratio'), height = evaluate(draft.textHeight, 'length');
  const sources = scaleSources(draft.scaleOptions), values = sources.map((source) => evaluate(source, 'ratio'));
  const invalidOption = values.findIndex((value) => value.error !== undefined);
  const optionError = invalidOption >= 0 ? t('drawing.sheet.candidateError')
    .replace('{index}', String(invalidOption + 1)).replace('{reason}', values[invalidOption].error ?? '')
    : new Set(values.map((value) => value.value)).size !== values.length ? t('drawing.sheet.duplicateScales') : undefined;
  const widths = draft.fields.map((field) => evaluate(field.widthExpression ?? exactExpressionValueFromNumber(field.widthWeight ?? 1).source, 'ratio'));
  const fieldErrors = draft.fields.map((field, index) => ({
    ...(field.label.trim() === '' ? { label: t('drawing.sheet.emptyFieldLabel') } : {}),
    ...(widths[index].error === undefined ? {} : { width: widths[index].error }),
  }));
  if (scale.error !== undefined || height.error !== undefined || optionError !== undefined
    || fieldErrors.some((field) => field.label !== undefined || field.width !== undefined)) {
    return { ok: false, errors: { scale: scale.error, textHeight: height.error, scaleOptions: optionError, fields: fieldErrors } };
  }
  return { ok: true, sheet: { ...sheet, scale: scale.value, scaleExpression: draft.scale,
    scaleOptions: values.map((value) => value.value), scaleOptionExpressions: sources,
    textHeight: height.value, textHeightExpression: draft.textHeight,
    titleBlockFields: draft.fields.map(({ fixedText, ...field }, index) => ({ ...field,
      widthWeight: widths[index].value,
      widthExpression: field.widthExpression ?? exactExpressionValueFromNumber(field.widthWeight ?? 1).source,
      // 投影法の欄は文字を描かず記号を描くので、固定の文字を残さない(古い版が保存した「第三角法」もここで外す)。
      ...(fixedText === undefined || fixedText === '' || field.key === TITLE_BLOCK_PROJECTION_FIELD_KEY ? {} : { fixedText }),
    })),
  } };
}

export function commitDrawingSheet(sheet: DrawingSheet): boolean {
  return applyCurrentDrawingSheet(sheet, useAppStore.getState()) !== null;
}

function applyCurrentDrawingSheet(sheet: DrawingSheet, state: ReturnType<typeof useAppStore.getState>): DrawingDocument | null {
  const document = state.drawing;
  if (document === null || state.drawingBusy) return null;
  const checked = validateDrawingTemplate({ name: document.name, sheet, layers: document.layers });
  if (!checked.ok) { state.setDrawingMessage(t('drawing.template.invalid')); return null; }
  if (JSON.stringify(document.sheet) === JSON.stringify(sheet)) return document;
  if (sheet.projectionMethod !== document.sheet.projectionMethod) return null;
  const next = { ...document, sheet };
  state.applyDrawing(next, undefined, sheet.scale !== document.sheet.scale ? 'sheet' : null);
  return next;
}

/** Project the edited sheet without changing the active drawing or its undo history. */
export async function commitDrawingSheetEdit(sheet: DrawingSheet, signal: AbortSignal): Promise<DocumentIdentity | null> {
  const state = useAppStore.getState(), document = state.drawing;
  if (document === null || state.drawingBusy || signal.aborted) return null;
  const committedIdentity = (expected: DrawingDocument | null): DocumentIdentity | null => {
    const committed = useAppStore.getState();
    return expected !== null && !signal.aborted && committed.drawing === expected
      && committed.activeDocumentId === state.activeDocumentId && committed.fileGateway === state.fileGateway
      && committed.drawingSources === state.drawingSources ? captureDocumentIdentity(committed) : null;
  };
  if (sheet.projectionMethod === document.sheet.projectionMethod) {
    return committedIdentity(applyCurrentDrawingSheet(sheet, state));
  }
  if (!validateDrawingTemplate({ name: document.name, sheet, layers: document.layers }).ok) return null;
  const request = beginDocumentRequest('drawing-sheet-projection', state);
  const current = (): boolean => !signal.aborted && request.isCurrent();
  const blocked = (): null => {
    if (current()) useAppStore.getState().setDrawingMessage(t('drawing.sheet.projectionBlocked'));
    return null;
  };
  const resolved = state.drawingResolution;
  if (resolved?.ok !== true || resolved.document !== document) return blocked();
  const candidate = await projectDrawingSheetCandidate({ ...document, sheet }, current);
  if (!current()) return null;
  if (candidate?.ok !== true || candidate.cancelled || candidate.failures.length > 0) return blocked();
  const normals = new Map<string, Point2>();
  for (const dimension of resolved.dimensions) {
    if (dimension.status !== 'resolved') continue;
    normals.set(dimension.dimension.id, displayDrawingDimension(document, dimension, drawingFont.outline,
      { viewFrames: state.drawingSourceResolution?.viewFrames }).normal);
  }
  const next = applyDrawingProjectionMethod(document, sheet, normals, DRAWING_SCHEMA_VERSION, candidate);
  if (next === null) return blocked();
  const projection = next.views === document.views ? candidate : await projectDrawingSheetCandidate(next, current);
  if (!current()) return null;
  if (projection?.ok !== true || !projectionFitsAfterLayout(document, resolved.projection, next, projection)) return blocked();
  useAppStore.getState().applyDrawing(next, undefined, sheet.scale !== document.sheet.scale ? 'sheet' : null);
  return committedIdentity(next);
}

export async function saveCurrentDrawingTemplate(name: string, expected?: {
  readonly identity: DocumentIdentity;
  readonly signal: AbortSignal;
}): Promise<boolean> {
  const state = useAppStore.getState(), document = state.drawing;
  if (expected !== undefined && (expected.signal.aborted || compareDocumentIdentity(expected.identity, state) !== 'current')) return false;
  // ひな形は設定だけなので投影計算を待たずに保存できる。
  if (document === null) return false;
  const created = createDrawingTemplate(document, name);
  if (!created.ok) { state.setDrawingMessage(t('drawing.template.invalid')); return false; }
  const identity = expected?.identity ?? captureDocumentIdentity(state), savedAt = new Date().toISOString();
  let saved = false;
  await queueDocumentSave(state, async (isCurrent, control) => {
    const stillCurrent = (): boolean => isCurrent() && expected?.signal.aborted !== true
      && compareDocumentIdentity(identity, useAppStore.getState()) === 'current';
    let writing = false;
    try {
      if (!stillCurrent()) return;
      const bytes = await state.saveDocumentEncoder({ kind: 'drawingTemplate', template: created.template, savedAt }, control);
      if (!stillCurrent() || !control.beginWriting()) return;
      writing = true;
      const safeName = Array.from(created.template.name, (character) =>
        character.charCodeAt(0) < 32 || /[<>:"/\\|?*]/u.test(character) ? '_' : character).join('');
      saved = await saveFileAsThrough(state.fileGateway, `${safeName}.pcadt`, 'pcadt', bytes,
        expected === undefined ? undefined : { signal: expected.signal, isCurrent: stillCurrent });
      if (stillCurrent()) state.setDrawingMessage(t(saved ? 'drawing.template.saved' : 'drawing.template.cancelled'));
    } catch (error) {
      if (!stillCurrent()) return;
      if (!writing && !(error instanceof PcadSaveWorkerError) && pcadWriteDiagnosticOf(error) === undefined) {
        console.error('PointerCAD drawing template encoding', error);
        state.setDrawingMessage(t('assembly.error.internal'));
        return;
      }
      const failure = documentSaveFailure(error, 'drawing');
      switch (failure.key) {
        case 'file.saveDrawingNonFinite':
        case 'drawing.template.invalid':
        case 'file.saveRequiresVersion':
        case 'assembly.error.internal':
        case 'file.saveRecoveryCopyRetained':
          state.setDrawingMessage(messageText(failure));
          break;
        default:
          state.setDrawingMessage(t('drawing.template.saveFailed'));
          break;
      }
      if (failure.key !== 'file.saveFailed') state.setFileMessage(failure);
    }
  });
  return saved;
}

export async function createDrawingFromTemplateFile(): Promise<boolean> {
  const state = useAppStore.getState();
  if (state.drawing !== null || state.isComputing) return false;
  const stillCurrent = (): boolean => {
    const current = useAppStore.getState();
    return current.document === state.document && current.assembly === state.assembly && current.drawing === null
      && current.assemblyLibrary === state.assemblyLibrary && current.activeDocumentId === state.activeDocumentId;
  };
  const report = (key: MessageKey): false => {
    if (stillCurrent()) useAppStore.getState().setFileMessage({ key, failed: true });
    return false;
  };
  const picked = await openFileThrough(state.fileGateway, ['pcadt']).catch((error: unknown) => {
    if (import.meta.env.DEV) console.error('PointerCAD drawing template open', error);
    report('file.openFailed');
    return null;
  });
  if (picked === null || !stillCurrent()) return false;
  try {
    const result = readDrawingTemplateFile(picked.bytes);
    if (result.ok) return await createDrawingFromCurrentPart(result.template);
    const error = result.error;
    if (import.meta.env.DEV) console.error('PointerCAD drawing template read', error);
    if (error.code === 'missingDocument') return report('drawing.template.missingSettings');
    if ('diagnostic' in error && error.diagnostic === 'invalidUtf8') return report('drawing.template.invalidUtf8');
    return report('drawing.template.invalidFile');
  } catch (error) {
    if (import.meta.env.DEV) console.error('PointerCAD drawing template read', error);
    return report('assembly.error.internal');
  }
}
