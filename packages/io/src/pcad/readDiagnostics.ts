import type { AssemblyDrawingReadReason } from './assemblyDrawingReadFailure.js';
import type { PartEnvelopeReason } from './partEnvelopeFailure.js';

type FormattedArchiveDocumentDiagnostic =
  | 'embeddedDocument'
  | 'partAttachmentInvalid'
  | 'partAttachmentMissing'
  | 'partAttachmentDigestMissing'
  | 'partAttachmentDigestMismatch';

export type DrawingContentDiagnostic =
  | 'drawingReadDirection'
  | 'drawingReadDetailRadius'
  | 'drawingReadDetailScale'
  | 'drawingReadTextHeight'
  | 'drawingReadLineWidth'
  | 'drawingReadNonFinite'
  | 'drawingReadStockVersion'
  | 'drawingReadParameterVersion';

export type ArchiveDocumentDiagnostic = FormattedArchiveDocumentDiagnostic | DrawingContentDiagnostic
  | 'drawingSourceMissing'
  | 'drawingSourceReference'
  | 'drawingSourceFlatReference'
  | 'drawingSourceInternal';

/** 部品の読み込みを断る理由。画面の文は、この型の全部を並べた画面の側の表が選ぶ。 */
export type PartReadReason = PartEnvelopeReason
  | 'missingField'
  | 'invalidField'
  | 'selectionMarksNeedVersion30'
  | 'archiveTooLarge'
  | 'archiveUnreadable'
  | 'documentEntryMissing';

/** 部品・組立・図面の読み込みを断る理由の全部。 */
export type ReadFailureReason = PartReadReason | AssemblyDrawingReadReason | ArchiveDocumentDiagnostic
  | 'archiveBroken'
  | 'assemblyDimensionsVersion'
  | 'assemblySelectionMarksVersion'
  | 'subAssemblyCycle'
  | 'subAssemblyDepth'
  | 'crossLevelCoupling'
  | 'embeddedPartMissing';

/** 断りの理由と、文に差し込む値(場所・版・id)。計算部は文を持たない。 */
export interface ReadFailureDetail<Reason extends ReadFailureReason = ReadFailureReason> {
  readonly reason: Reason;
  readonly parameters: Readonly<Record<string, string>>;
}
