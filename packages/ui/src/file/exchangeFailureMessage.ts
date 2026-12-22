import { DxfDataError, ThreeMfDataError, ThreeMfExportLimitError,
  THREE_MF_EXPORT_BYTE_LIMIT, THREE_MF_EXPORT_TIME_LIMIT_MS, THREE_MF_EXPORT_TRIANGLE_LIMIT,
  type DxfDataErrorCode, type ThreeMfDataErrorCode, type ThreeMfReadDiagnostic, type ThreeMfReadResult } from '@pointercad/io';
import { DrawingDxfInputError, failureDisplayText, type FailureText, type ShapeExportOutcome, type ShapeImportOutcome, type SketchToDxfRefusal } from '@pointercad/model';
import { failureMessage, messageText } from '../i18n/failureMessage.js';
import { t, type MessageKey } from '../i18n/t.js';
import { PcadSaveWorkerError } from './pcadSaveWorker.js';

const DXF_KEYS: Readonly<Record<DxfDataErrorCode, MessageKey>> = {
  unsupported: 'exchangeError.dxf.unsupported',
  tooLarge: 'exchangeError.dxf.tooLarge',
  nonUniformScale: 'exchangeError.dxf.nonUniformScale',
  tooManyEntities: 'exchangeError.dxf.tooManyEntities',
  blockNesting: 'exchangeError.dxf.blockNesting',
  invalidWriteValue: 'exchangeError.dxf.invalidWriteValue',
  controlCharacter: 'exchangeError.dxf.controlCharacter',
  invalidString: 'exchangeError.dxf.invalidString',
};
/** 図面の DXF の入力の断り。用紙とレイヤーの誤りは同じ 1 文で見せる。 */
const DRAWING_DXF_INPUT_KEYS: Readonly<Record<DrawingDxfInputError['code'], MessageKey>> = {
  invalidPaper: 'exchangeError.dxf.invalidPaperOrLayer',
  duplicateLayer: 'exchangeError.dxf.invalidPaperOrLayer',
};
const SKETCH_DXF_REFUSAL_KEYS: Readonly<Record<SketchToDxfRefusal, MessageKey>> = {
  notPlanar: 'exchangeError.dxf.notPlanar',
};
const THREE_MF_KEYS: Readonly<Record<ThreeMfDataErrorCode, MessageKey>> = {
  number: 'exchangeError.threeMf.number',
  positions: 'exchangeError.threeMf.positions',
  indices: 'exchangeError.threeMf.indices',
  color: 'exchangeError.threeMf.color',
};
/** 3MF の読み込みの断り。STL・OBJ・glTF の読み込みと同じ文を引く(書庫の大きすぎは .pcad と同じ文)。 */
const THREE_MF_READ_KEYS: Readonly<Record<Exclude<ThreeMfReadDiagnostic['code'], 'internal' | 'triangleLimit'>, MessageKey>> = {
  unreadable: 'exchangeError.import.unreadable',
  tooLarge: 'exchangeError.import.archiveTooLarge',
  noFace: 'exchangeError.import.noFace',
};

function unexpectedExchangeFailure(format: string, error: unknown): string {
  console.error('PointerCAD exchange', format, error);
  return t('assembly.error.internal');
}

type ExportDiagnostic = NonNullable<Extract<ShapeExportOutcome, { kind: 'failed' }>['diagnostic']>;

const EXPORT_KEYS: Readonly<Record<Exclude<ExportDiagnostic['code'], 'deadline' | 'triangleLimit' | 'memoryLimit'>, MessageKey>> = {
  noShape: 'exchangeError.nothingToExport',
  missingShape: 'exchangeError.export.missingShape',
  noTriangle: 'exchangeError.export.noTriangle',
  workerBroken: 'exchangeError.export.workerBroken',
  igesUnavailable: 'exchangeError.igesUnavailable',
  internal: 'assembly.error.internal',
};

export class ExchangeExportError extends Error {
  constructor(message: string, readonly diagnostic?: ExportDiagnostic, options?: ErrorOptions) {
    super(message, options);
  }
}

const exportDisplayFailures = new WeakMap<ExchangeExportError, FailureText>();

export function shapeExportErrorOf(outcome: Extract<ShapeExportOutcome, { kind: 'failed' }>): ExchangeExportError {
  const error = new ExchangeExportError(outcome.message, outcome.diagnostic);
  const display = failureDisplayText(outcome) ?? outcome.text;
  if (display !== undefined) exportDisplayFailures.set(error, display);
  return error;
}

export function shapeExportFailureMessage(format: 'step' | 'iges' | 'stl' | '3mf' | 'obj' | 'gltf', error: ExchangeExportError): string {
  const diagnostic = error.diagnostic;
  if (diagnostic === undefined) {
    const display = exportDisplayFailures.get(error);
    return display === undefined ? error.message : failureMessage(display);
  }
  switch (diagnostic.code) {
    case 'internal':
      return 'cause' in error ? unexpectedExchangeFailure(format.toUpperCase(), error.cause) : t(EXPORT_KEYS.internal);
    case 'deadline':
      return messageText({ key: 'exchangeError.export.deadline', parameters: { seconds: String(diagnostic.limit / 1_000) } });
    case 'triangleLimit':
      return messageText({ key: 'exchangeError.export.triangleLimit', parameters: { limit: String(diagnostic.limit) } });
    case 'memoryLimit':
      return messageText({ key: 'exchangeError.export.memoryLimit', parameters: { mib: String(diagnostic.limit / 1_048_576) } });
    default:
      return t(EXPORT_KEYS[diagnostic.code]);
  }
}

type ImportDiagnostic = NonNullable<Extract<ShapeImportOutcome, { kind: 'failed' }>['diagnostic']>;

const IMPORT_KEYS: Readonly<Record<Exclude<ImportDiagnostic['code'], 'internal' | 'triangleLimit'>, MessageKey>> = {
  unreadable: 'exchangeError.import.unreadable',
  noShape: 'exchangeError.import.noShape',
  noSolid: 'exchangeError.import.noSolid',
  missingComponent: 'exchangeError.import.missingComponent',
  assemblyCycle: 'exchangeError.import.assemblyCycle',
  noFace: 'exchangeError.import.noFace',
  igesUnavailable: 'exchangeError.igesUnavailable',
};

export class ExchangeImportError extends Error {
  constructor(readonly diagnostic: ImportDiagnostic, message: string) {
    super(message);
  }
}

export function shapeImportFailureMessage(format: 'step' | 'iges' | 'stl' | 'obj' | 'gltf', error: ExchangeImportError): string {
  const diagnostic = error.diagnostic;
  if (diagnostic.code === 'internal') {
    if ((format === 'iges' || format === 'obj' || format === 'gltf')
      && diagnostic.detail === '' && error.message === '') return t('assembly.error.internal');
    return unexpectedExchangeFailure(format.toUpperCase(), { message: error.message, detail: diagnostic.detail });
  }
  if (diagnostic.code === 'triangleLimit') {
    return messageText({ key: 'exchangeError.import.triangleLimit', parameters: { count: String(diagnostic.count) } });
  }
  return t(IMPORT_KEYS[diagnostic.code]);
}

export function dxfFailureMessage(error: unknown): string {
  if (error instanceof DrawingDxfInputError) return t(DRAWING_DXF_INPUT_KEYS[error.code]);
  if (error instanceof DxfDataError) return t(DXF_KEYS[error.code]);
  return unexpectedExchangeFailure('DXF', error);
}

/** スケッチを DXF へ写せない理由の符号から、画面の文を引く(model は符号だけを返す)。 */
export function sketchDxfRefusalMessage(reason: SketchToDxfRefusal): string {
  return t(SKETCH_DXF_REFUSAL_KEYS[reason]);
}

/** 3MF を読めなかった理由の符号から、画面の文を引く(io は符号だけを返す)。 */
export function threeMfImportFailureMessage(failure: Extract<ThreeMfReadResult, { readonly ok: false }>): string {
  const diagnostic = failure.diagnostic;
  if (diagnostic.code === 'internal') return unexpectedExchangeFailure('3MF', diagnostic.cause);
  if (diagnostic.code === 'triangleLimit') {
    return messageText({ key: 'exchangeError.import.triangleLimit', parameters: { count: String(diagnostic.count) } });
  }
  return t(THREE_MF_READ_KEYS[diagnostic.code]);
}

function threeMfExportLimitMessage(reason: ThreeMfExportLimitError['reason']): string {
  switch (reason) {
    case 'triangles':
      return messageText({ key: 'exchangeError.threeMf.triangleLimit', parameters: { limit: String(THREE_MF_EXPORT_TRIANGLE_LIMIT / 10_000) } });
    case 'bytes':
      return messageText({ key: 'exchangeError.threeMf.memoryLimit', parameters: { mib: String(THREE_MF_EXPORT_BYTE_LIMIT / 1_048_576) } });
    case 'deadline':
      return messageText({ key: 'exchangeError.threeMf.deadline', parameters: { seconds: String(THREE_MF_EXPORT_TIME_LIMIT_MS / 1_000) } });
  }
}

export function threeMfFailureMessage(error: unknown): string {
  if (error instanceof PcadSaveWorkerError && error.internal) return t('assembly.error.internal');
  const cause = error instanceof PcadSaveWorkerError && error.cause !== undefined ? error.cause : error;
  if (cause instanceof ThreeMfDataError) return t(THREE_MF_KEYS[cause.code]);
  if (cause instanceof ThreeMfExportLimitError) return threeMfExportLimitMessage(cause.reason);
  return unexpectedExchangeFailure('3MF', error);
}
