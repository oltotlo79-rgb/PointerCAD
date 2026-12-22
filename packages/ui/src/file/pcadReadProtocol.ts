import { isObject as record } from '../valueGuards.js';
import type { ReadDocumentBundleResult, ReadPcadFileError, ReadPcadFileErrorCode, ReadPcadFileResult, ReadPcaddFileResult } from '@pointercad/io';

/** UI内の読込操作だけの識別子。保存形式のkindは増やさない。 */
export interface PcadReadResults {
  readonly part: ReadPcadFileResult;
  readonly assembly: ReadDocumentBundleResult;
  readonly drawing: ReadPcaddFileResult;
}
export type PcadReadKind = keyof PcadReadResults;
export interface PcadReadRequest {
  readonly id: string;
  readonly kind: PcadReadKind;
  readonly bytes: Uint8Array;
}
export interface PcadRangeReadRequest {
  readonly id: string;
  readonly kind: PcadReadKind;
  readonly size: number;
  readonly port: MessagePort;
  readonly digest: boolean;
}

export function isPcadRangeReadRequest(value: unknown): value is PcadRangeReadRequest {
  return record(value) && typeof value.id === 'string' && value.id.length > 0 && readKind(value.kind)
    && typeof value.size === 'number' && Number.isSafeInteger(value.size) && value.size >= 0
    && typeof value.digest === 'boolean' && value.port instanceof MessagePort;
}

export type PcadReadReply = {
  [K in PcadReadKind]: { readonly id: string; readonly kind: K; readonly result: PcadReadResults[K]; readonly savedSha256?: string }
}[PcadReadKind] | {
  readonly id: string;
  readonly kind: 'failure';
  readonly reason: 'range' | 'rejected';
  readonly message: string;
};

function readKind(value: unknown): value is PcadReadKind {
  return value === 'part' || value === 'assembly' || value === 'drawing';
}
export function isPcadReadRequest(value: unknown): value is PcadReadRequest {
  return record(value) && typeof value.id === 'string' && value.id.length > 0
    && readKind(value.kind) && value.bytes instanceof Uint8Array
    && value.bytes.buffer instanceof ArrayBuffer;
}

const ERROR_CODES = {
  archiveExpansionLimit: true, notZip: true, missingDocument: true, invalidJson: true, notPcad: true, unsupportedKind: true,
  unsupportedOldVersion: true, unsupportedNewVersion: true, versionMismatch: true, missingField: true, invalidField: true,
  subAssemblyCycle: true, subAssemblyDepth: true,
} satisfies Readonly<Record<ReadPcadFileErrorCode, true>>;

const DIAGNOSTICS: Readonly<Record<NonNullable<ReadPcadFileError['diagnostic']>, true>> = {
  embeddedDocument: true, drawingSourceMissing: true, drawingSourceReference: true,
  drawingSourceFlatReference: true, drawingSourceInternal: true, partAttachmentInvalid: true, partAttachmentMissing: true,
  partAttachmentDigestMissing: true, partAttachmentDigestMismatch: true,
  drawingReadDirection: true,
  drawingReadDetailRadius: true,
  drawingReadDetailScale: true,
  drawingReadTextHeight: true,
  drawingReadLineWidth: true,
  drawingReadNonFinite: true,
  drawingReadStockVersion: true,
  drawingReadParameterVersion: true,
};

/** 読み手の断りの理由の全部。理由が増えた時は、型検査がこの表の抜けを知らせる。 */
const READ_REASONS = {
  duplicateConstraintId: true, duplicateAppearanceId: true, duplicateSelectionSetId: true, duplicateCanvasId: true,
  malformedPartJson: true, notPartEnvelope: true, partRestorationMismatch: true,
  edgeDistanceHoleNeedsVersion24: true, sweepShapeNeedsVersion24: true, surfaceBlendNeedsVersion24: true,
  thickenNeedsVersion24: true, sheetConvertNeedsVersion24: true, surfaceOffsetNeedsVersion24: true,
  wrongPartKind: true, partVersionMismatch: true, partVersionTooNew: true, partVersionTooOld: true,
  extendedSketchNeedsVersion22: true, sketchFaceHolesNeedsVersion23: true, missingField: true, invalidField: true,
  selectionMarksNeedVersion30: true, archiveTooLarge: true, archiveUnreadable: true, documentEntryMissing: true,
  notAssembly: true, notDrawing: true, wrongDrawingKind: true, invalidAssemblyJson: true, invalidDrawingJson: true,
  drawingFeatureVersion: true, drawingThreadReferenceVersion: true, drawingThreadBaseVersion: true,
  drawingThreadEnvelopeVersion: true, mateOrientationVersion: true, orthogonalJointVersion: true,
  frameConnectionsVersion: true, accessorySetsVersion: true, wrongAssemblyKind: true, assemblyDuplicateId: true,
  assemblyReferenceMissing: true, versionMismatch: true, unsupportedOldVersion: true, newAssemblyVersion: true,
  newDrawingVersion: true, assemblyWorkersVersion: true, assemblyDriveVersion: true, embeddedDocument: true,
  partAttachmentInvalid: true, partAttachmentMissing: true, partAttachmentDigestMissing: true,
  partAttachmentDigestMismatch: true, drawingReadDirection: true, drawingReadDetailRadius: true,
  drawingReadDetailScale: true, drawingReadTextHeight: true, drawingReadLineWidth: true, drawingReadNonFinite: true,
  drawingReadStockVersion: true, drawingReadParameterVersion: true, drawingSourceMissing: true,
  drawingSourceReference: true, drawingSourceFlatReference: true, drawingSourceInternal: true, archiveBroken: true,
  assemblyDimensionsVersion: true, assemblySelectionMarksVersion: true, subAssemblyCycle: true,
  subAssemblyDepth: true, crossLevelCoupling: true, embeddedPartMissing: true,
} satisfies Readonly<Record<ReadPcadFileError['reason'], true>>;

/** 断りの理由は知っている符号で、差し込む値は文字だけ。 */
function readReason(value: unknown): boolean {
  return record(value) && typeof value.reason === 'string' && Object.hasOwn(READ_REASONS, value.reason)
    && record(value.parameters) && Object.values(value.parameters).every(parameter => typeof parameter === 'string');
}

function attachments(value: unknown): boolean {
  return record(value) && value.shapes instanceof Map && value.meshes instanceof Map && value.canvases instanceof Map;
}

const DRAWING_NUMBER_DIAGNOSTICS = new Set([
  'drawingReadDirection', 'drawingReadDetailRadius', 'drawingReadDetailScale', 'drawingReadTextHeight', 'drawingReadLineWidth',
]);
function validDrawingContentFailure(kind: PcadReadKind, error: Record<string, unknown>): boolean {
  const code = typeof error.diagnostic === 'string' ? error.diagnostic : '';
  if (code === 'drawingReadNonFinite' || code === 'drawingReadStockVersion' || code === 'drawingReadParameterVersion') {
    return kind === 'drawing' && error.drawingField === undefined;
  }
  if (!DRAWING_NUMBER_DIAGNOSTICS.has(code)) return error.drawingField === undefined;
  return kind === 'drawing' && typeof error.drawingField === 'string'
    && /^(?:views|dimensions|annotations|tables|balloons|datums|gdtFrames|weldSymbols|layers)\[[0-9]{1,10}\]\.(?:direction\/xDir|detail\.(?:radius|scale)|height|(?:style\.)?lineWidth)$/u.test(error.drawingField);
}

/** The strict IO reader owns document validation; the host checks the transport envelope, never parses ZIP/JSON again. */
export function isPcadReadReplyFor<K extends PcadReadKind>(
  value: unknown, kind: K,
): value is { readonly id: string; readonly kind: K; readonly result: PcadReadResults[K]; readonly savedSha256?: string } {
  if (!record(value) || typeof value.id !== 'string' || value.kind !== kind || !record(value.result)) return false;
  if (value.savedSha256 !== undefined && (typeof value.savedSha256 !== 'string'
    || !/^[a-f0-9]{64}$/u.test(value.savedSha256))) return false;
  const result = value.result;
  if (result.ok === false) return record(result.error) && typeof result.error.code === 'string'
    && Object.hasOwn(ERROR_CODES, result.error.code) && readReason(result.error)
    && typeof result.error.message === 'string' && (result.error.cause === undefined || readReason(result.error.cause))
    && validDrawingContentFailure(kind, result.error)
    && (result.error.diagnostic === undefined || (typeof result.error.diagnostic === 'string'
      && Object.hasOwn(DIAGNOSTICS, result.error.diagnostic)));
  if (result.ok !== true || typeof result.savedAt !== 'string'
    || (result.thumbnailPng !== undefined && !(result.thumbnailPng instanceof Uint8Array))) return false;
  if (kind === 'assembly') return record(result.bundle) && result.bundle.kind === 'assembly'
    && record(result.bundle.document) && attachments(result.bundle.attachments)
    && result.bundle.embeddedDocuments instanceof Map && result.bundle.embeddedAssemblies instanceof Map
    && Array.isArray(result.bundle.partFiles);
  if (!record(result.document)) return false;
  if (kind === 'part') return (result.kind === 'part' || result.kind === 'partTemplate') && attachments(result.attachments);
  if (!record(result.source) || !record(result.source.document)) return false;
  return result.source.sourceKind === 'part'
    ? result.source.attachments === undefined || attachments(result.source.attachments)
    : result.source.sourceKind === 'assembly' && record(result.source.library)
      && result.source.library.parts instanceof Map && result.source.library.attachments instanceof Map
      && Array.isArray(result.source.library.partFiles);
}

/** Only Worker-owned result buffers reach this function. Preserve shared views with one transfer per buffer. */
export function pcadReadTransferables(value: unknown): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>(), visited = new Set<object>();
  const add = (buffer: ArrayBufferLike): void => {
    if (!(buffer instanceof ArrayBuffer)) throw new Error('Shared read buffer cannot be transferred');
    buffers.add(buffer);
  };
  const visit = (item: unknown): void => {
    if (typeof item === 'function' || typeof item === 'symbol') throw new Error('Read result cannot be cloned');
    if (typeof item !== 'object' || item === null || visited.has(item)) return;
    visited.add(item);
    if (ArrayBuffer.isView(item)) { add(item.buffer); return; }
    if (item instanceof ArrayBuffer) { add(item); return; }
    if (item instanceof Map) { for (const [key, entry] of item) { visit(key); visit(entry); } return; }
    if (Array.isArray(item)) { for (const entry of item) visit(entry); return; }
    if (Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null) {
      throw new Error('Unsupported read result object');
    }
    for (const entry of Object.values(item)) visit(entry);
  };
  visit(value);
  return [...buffers];
}
