/**
 * ファイル入出力(要件 FR-8xx)。.pcad の document.json の読み書きを実装する。
 * STEP / STL / 3MF / OBJ / glTF は後から足した。
 */

// 圧縮入力・展開後・メッシュ配列・DXF 本文の読み込み上限（単一正本）。
export { encodeOwnedSaveDocumentParts, encodeSaveDocument, encodeSaveDocumentParts, type OwnedSaveEncodingControl,
  type SaveDocumentInput, type SaveDocumentEncoder,
  type SaveDocumentPartsEncoder, type SaveEncodingControl, type SaveEncodingStage } from './pcad/saveDocumentEncoding.js';
export { PcadWriteError, isPcadWriteDiagnostic, pcadWriteDiagnosticOf, pcadWriteErrorFromDiagnostic,
  type PcadDrawingWriteCode, type PcadWriteDiagnostic, type PcadVersionField } from './pcad/writeDiagnostic.js';
export { concatZipParts } from './pcad/zipSteps.js';
export {
  IO_LIMITS,
  isMeshAllocationWithinLimit,
  meshAllocationByteLength,
  type IoLimits,
} from './limits.js';

// .pcad / .pcada の書式の版と封筒(要件§8)。
export {
  PCAD_APP_NAME,
  PCAD_ASSEMBLY_KIND,
  PCAD_ASSEMBLY_KINDS,
  PCAD_DOCUMENT_KIND,
  PCAD_DOCUMENT_KINDS,
  PCAD_DRAWING_KIND,
  PCAD_DRAWING_KINDS,
  PCAD_DRAWING_TEMPLATE_KIND,
  PCAD_SCHEMA_VERSION,
  PCAD_TEMPLATE_KIND,
  SCHEMA_MIGRATIONS,
  type PcadAssemblyKind,
  type PcadDocumentKind,
  type PcadDrawingKind,
  type PcadEnvelope,
  type PcadPartFile,
  type SchemaMigration,
} from './pcad/schema.js';
// 図面文書と document.json の相互変換。
export {
  parseDrawing,
  serializeDrawing,
  type ParseDrawingResult,
  type SerializeDrawingOptions,
} from './pcad/drawingJson.js';
// アセンブリ文書と document.json の相互変換(FR-601、FR-801)。
export {
  readAssemblyDocument,
  writeAssemblyDocument,
  type ReadAssemblyDocumentResult,
  type WriteAssemblyDocumentOptions,
} from './pcad/assemblyJson.js';
// 部品文書と document.json の相互変換(FR-801、FR-202)。
export {
  parseDocument,
  serializeDocument,
  type ParseDocumentResult,
  type ParseError,
  type ParseErrorCode,
  type SerializeOptions,
} from './pcad/documentJson.js';
// 通常保存ZIPの項目を検証して共有・再構築する保存点repository用。
export { readArchive, type ArchiveReadLimits, type ReadArchiveResult } from './pcad/readArchive.js';
// .pcad(ZIP コンテナ)の読み書き(FR-801、要件§8)。
export {
  canPersistPartAttachments,
  canPersistAssemblyPartEdit,
  decodeImportedMeshBytes,
  emptyPcadAttachments,
  encodeImportedMeshBytes,
  // 読んだファイルがひな形か(FR-814)。**画面が
  // 種別の文字列を写さずに判断できるよう、述語のまま出す。**
  isTemplateKind,
  PCAD_CANVAS_ENTRY_PREFIX,
  PCAD_CANVAS_ENTRY_SUFFIX,
  PCAD_DOCUMENT_ENTRY,
  PCAD_MESH_ENTRY_PREFIX,
  PCAD_MESH_ENTRY_SUFFIX,
  // アセンブリが抱き込む部品文書のエントリ(`parts/<ref>.json`)。
  PCAD_PART_ATTACHMENTS_DIGEST_ENTRY,
  PCAD_PART_ENTRY_PREFIX,
  PCAD_PART_ENTRY_SUFFIX,
  PCAD_SOURCE_ENTRY_PREFIX,
  PCAD_SOURCE_ENTRY_SUFFIX,
  PCAD_SHAPE_ENTRY_PREFIX,
  PCAD_SHAPE_ENTRY_SUFFIX,
  PCAD_THUMBNAIL_ENTRY,
  FIXED_ENTRY_MTIME,
  zipPcadEntries,
  assemblyEnvelopeStoredPrefixLength,
  type PcadZipEntry,
  type PcadZipEntries,
  readPcadFromSource,
  readAssemblyFromSource,
  readPcadaFile,
  readPcaddFile,
  readPcadFile,
  readPcadEntries,
  readDocumentBundle,
  writeDocumentBundle,
  type ReadDocumentBundleResult,
  type WriteDocumentBundleOptions,
  writePcadaFile,
  writePcaddFile,
  writePcadFile,
  type ImportedMeshBytes,
  type PcadAttachments,
  type ReadPcadaFileResult,
  type ReadPcaddFileResult,
  type ReadPcadaFileOptions,
  type ReadPcadFileError,
  type ReadPcadFileErrorCode,
  type ReadPcadFileResult,
  type ReadPcadFileOptions,
  type WritePcadaFileOptions,
  type WritePcaddFileOptions,
  type WritePcadFileOptions,
} from './pcad/pcadFile.js';
// 自動保存の保管庫と制御(FR-805、NFR-RE-2)。
export {
  AUTO_SAVE_INTERVAL_MS,
  DEFAULT_AUTO_SAVE_IDENTITY,
  autoSaveRecordIdentity,
  autoSaveRecordKey,
  type AutoSaveIdentity,
  type AutoSaveDocument,
  type DrawingAutoSaveBundle,
  type DocumentAutoSaveStorage,
  type DocumentAutoSaver,
  createAutoSaver,
  createIndexedDbAutoSaveStorage,
  createMemoryAutoSaveStorage,
  type AutoSaveRecord,
  type AutoSaver,
  type AutoSaverOptions,
  type AutoSaveStorage,
  type AutoSaveTimerHandle,
} from './autoSave.js';

// 分解図・ジョイントの共通時間軸を、固定日時の31枚PNG ZIPへまとめる。
export {
  createPngSequenceZip,
  PNG_SEQUENCE_FRAME_COUNT,
  type PngSequenceLimits,
  type PngSequenceZipResult,
} from './pngSequenceZip.js';

// 書き出し・読み込みの形式(FR-803、FR-802)。**正本は `@pointercad/model` の
// `exchange/types.ts` と `exchange/exportPart.ts`**へ移したので、ここは
// 同じ名前を再輸出するだけにしてある(二重定義にしない。io は model に依存している)。
export {
  canRoundTrip, EXPORT_FORMATS, IMPORT_FORMATS, type ExportFormat, type ImportFormat,
} from '@pointercad/model';

// DXF の読み書き(FR-813)。字句(タグ)→ 曲線の換算 → 実体の読み取り、の 3 段を
// この順で並べる。**座標の単位は換算していない**(`DxfReadResult.unit` を見て上の段が決める)。
export {
  DxfDataError,
  type DxfDataErrorCode,
  DXF_TOO_LARGE_MESSAGE,
  DXF_UNSUPPORTED_FORMAT_MESSAGE,
  formatDxfTags,
  parseDxfTags,
  type DxfTag,
} from './dxf/dxfTags.js';
export {
  // `arcToBulge` は `bulgeToArc` の逆(円弧 → 多角形のふくらみ)。書き出しが
  // 折れ線の区間へ円弧を戻すのに使う。
  arcToBulge,
  bulgeToArc,
  DXF_SPLINE_WEIGHT_IGNORED_MESSAGE,
  ellipseFromDxf,
  parseDxfInteger,
  parseDxfNumber,
  splineFromDxf,
  type DxfArcGeometry,
  type DxfEllipseGeometry,
  type DxfPoint2d,
  type DxfSplineGeometry,
  type DxfSplineInput,
} from './dxf/dxfCurves.js';
export {
  DXF_BLOCK_NESTING_MESSAGE,
  DXF_MAX_BLOCK_NESTING_DEPTH,
  DXF_MAX_ENTITY_COUNT,
  DXF_NON_UNIFORM_SCALE_MESSAGE,
  DXF_TOO_MANY_ENTITIES_MESSAGE,
  readDxf,
  type DxfEntity,
  type DxfEntityBase,
  type DxfArcEntity,
  type DxfEllipseEntity,
  type DxfLengthUnit,
  type DxfLineEntity,
  type DxfPointEntity,
  type DxfReadResult,
  type DxfSplineEntity,
} from './dxf/readDxf.js';
// DXF の書き出し。**R12(AC1009)・`$INSUNITS = 4`(mm)固定**で、R12 に無い
// `ELLIPSE` / `SPLINE` は折れ線へ落とす(落とした本数は `DxfWriteResult.flattenedCurveCount`)。
// `writeDxf` はテキストだけ、`writeDxfDocument` は案内の材料つきの結果を返す。
export {
  DXF_WRITE_ACAD_VERSION,
  DXF_WRITE_INSUNITS,
  DXF_WRITE_INVALID_VALUE_MESSAGE,
  dxfFlattenedCurveMessage,
  formatDxfNumber,
  writeDxf,
  writeDxfDocument,
  type DxfWriteResult,
} from './dxf/writeDxf.js';

// 3MF の読み書き(FR-803、FR-809)。3MF は ZIP の中の XML なので、OCCT を
// 使わずに `packages/io` が自前で組み立て・読み取りをする。
// **kernel の型を輸入しない**(依存方向。`rules/04-設計の規律.md`)ので、書き出しは平らな
// 配列を受け(`ThreeMfMeshInput`)、読み込みは kernel の `ImportedMeshData` と同じ並びを返す。
export {
  escapeXmlAttribute,
  escapeXmlText,
  formatXmlNumber,
  XML_INVALID_NUMBER_MESSAGE,
  ThreeMfDataError,
  type ThreeMfDataErrorCode,
} from './threemf/xmlText.js';
export {
  DEFAULT_THREE_MF_COLOR,
  THREE_MF_CONTENT_TYPES_ENTRY,
  THREE_MF_INVALID_COLOR_MESSAGE,
  THREE_MF_INVALID_INDICES_MESSAGE,
  THREE_MF_INVALID_POSITIONS_MESSAGE,
  THREE_MF_MODEL_ENTRY,
  THREE_MF_RELS_ENTRY,
  writeThreeMf,
  type ThreeMfColor,
  type ThreeMfMeshInput,
  type WriteThreeMfOptions,
} from './threemf/writeThreeMf.js';
export {
  admitThreeMf,
  checkThreeMfDeadline,
  threeMfDeadline,
  ThreeMfExportLimitError,
  THREE_MF_EXPORT_BYTE_LIMIT,
  THREE_MF_EXPORT_TIME_LIMIT_MS,
  THREE_MF_EXPORT_TRIANGLE_LIMIT,
  type ThreeMfAdmission,
  type ThreeMfAdmissionOptions,
} from './threemf/threeMfAdmission.js';
export {
  readAttributes,
  readThreeMf,
  threeMfReadDiagnosticOf,
  THREE_MF_MAX_TRIANGLE_COUNT,
  THREE_MF_NO_FACE_MESSAGE,
  THREE_MF_READ_FAILED_MESSAGE,
  threeMfTooLargeMessage,
  type ThreeMfLengthUnit,
  type ThreeMfMesh,
  type ThreeMfReadResult,
  type ReadThreeMfOptions,
} from './threemf/readThreeMf.js';

export { writeDrawingDxf, type DrawingDxfResult } from './dxf/writeDrawingDxf.js';
export { type DxfWriteEntity, type DxfWriteOptions } from './dxf/dxfDrawingTypes.js';

export * from './pcad/drawingTemplateJson.js';
export * from './pcad/drawingTemplateFile.js';
export { readDrawingBundle, readDrawingFromSource, writeDrawingBundle } from './pcad/drawingBundle.js';
export { decodeScriptFile, encodeScriptFile, ScriptFileWriteError } from './script/scriptFile.js';

export { ARCHIVE_READ_CHUNK_BYTES, validArchiveReadRange } from './limits.js';
export { ArchiveReadSourceError, readArchiveRange, type ArchiveReadSource } from './pcad/archiveReadSource.js';
