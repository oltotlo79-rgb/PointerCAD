/**
 * 図面の、10 巻を超えるらせんの選び直しの印と保存の版(部品・組立は helixSplitReselect.ts)。
 *
 * 図面の寸法・注記・データム・幾何公差・溶接記号の参照は、参照元(図面の束の中の部品か組立)の立体を指す。
 * 版 30 未満の図面は、参照元の部品(元が組立なら参照の componentId が指す部品)の長いらせんの立体を指す名前の無い参照に
 * 印を足して読み直し、書く時は、印か、その立体を指す名前の無い参照が在れば欄の版を 30 にする(使ったファイルだけ新形式)。
 */
import { countHelixSplitMarks, DRAWING_FEATURE_SCHEMA, type AssemblyDocument, type DrawingDocument,
  type DrawingSourceInput } from '@pointercad/model';

import { parseFailure } from './codedFailure.js';
import { parseDrawingWithDiagnostic, serializeDrawing } from './drawingJson.js';
import { isRecord } from './guards.js';
import { assemblyHelixSplitIndex, hasUnnamedReference, HELIX_SPLIT_SCHEMA, indexHasHelix, loadHelixSplitFamilies,
  markHelixSplitReferences, partHelixSplitIndex, referencesHelixSplitBody,
  type HelixSplitIndex } from './helixSplitReselect.js';
import type { ReadPcadFileError } from './pcadFile.js';
import { PCAD_SCHEMA_VERSION } from './schema.js';

/** 図面の欄の版(版 32 は元の版。元の版の無い 32 は今の標準の版。drawingFeatureSchema.ts と同じ読み)。 */
function drawingFieldSchema(document: DrawingDocument): number {
  return document.schemaVersion === DRAWING_FEATURE_SCHEMA
    ? document.priorDrawingSchemaVersion ?? PCAD_SCHEMA_VERSION : document.schemaVersion;
}

/** 参照元から届く部品ごとの長いらせんの立体の表と、置いた部品を引く組立(元が部品なら null)。 */
async function sourceIndex(source: DrawingSourceInput): Promise<{ readonly index: HelixSplitIndex; readonly document: AssemblyDocument | null }> {
  if (source.sourceKind === 'part') return { index: partHelixSplitIndex(source.document), document: null };
  const assemblies = source.library?.assemblies ?? new Map<string, AssemblyDocument>();
  const documents = [source.document, ...assemblies.values()];
  // 参照元の組立の版と参照によらず組む(図面の参照は組立の中の部品を指し、版は図面の欄の版で決める)。
  const loading = loadHelixSplitFamilies(documents, 'source');
  if (loading !== null) await loading;
  return { index: assemblyHelixSplitIndex(documents, source.library?.parts ?? new Map(), assemblies, 'source'), document: source.document };
}

type DrawingMarkResult =
  | { readonly ok: true; readonly document: DrawingDocument }
  | { readonly ok: false; readonly error: ReadPcadFileError };

/**
 * 版 30 未満の図面の、参照元の長いらせんの立体を指す名前の無い参照に印を足す(図面の束を開く時)。
 * 足す参照が無い・版 30 以上なら同じ文書を返す。版 30 未満の保存に印が在る時は断る。族の表を読めない時も開く。
 */
export async function helixSplitMarkedDrawing(document: DrawingDocument, source: DrawingSourceInput): Promise<DrawingMarkResult> {
  if (drawingFieldSchema(document) >= HELIX_SPLIT_SCHEMA) return { ok: true, document };
  if (countHelixSplitMarks(document) > 0) return parseFailure('notPcad', 'selectionMarksNeedVersion30');
  if (!hasUnnamedReference(document)) return { ok: true, document };
  const { index, document: assembly } = await sourceIndex(source);
  if (!indexHasHelix(index)) return { ok: true, document };
  // 読み終えた図面を同じ書き手で封筒にし、印を足して同じ読み手で読み直す(欄の検査を 2 か所に持たない)。
  const raw: unknown = JSON.parse(serializeDrawing(document));
  if (!isRecord(raw)) return { ok: true, document };
  const marks = { count: 0 };
  // 図面の参照の componentId は「親/子」の道の文字列(helixSplitReselect.ts の occurrenceScope)。
  const marked = markHelixSplitReferences(raw['document'], index, assembly, marks, true);
  if (marks.count === 0) return { ok: true, document };
  const reread = parseDrawingWithDiagnostic(JSON.stringify({ ...raw, document: marked }));
  return reread.ok ? { ok: true, document: reread.document } : { ok: false, error: reread.error };
}

/**
 * 書く図面。欄の版が 30 未満で、印か、参照元の長いらせんの立体を指す名前の無い参照が在れば、欄の版を 30 にする
 * (版 32 は元の版を 30 に)。族の表を読めない部品を指す名前の無い参照も 30 にする(保存は止めない)。
 */
export async function helixSplitSavedDrawing(document: DrawingDocument, source: DrawingSourceInput): Promise<DrawingDocument> {
  if (drawingFieldSchema(document) >= HELIX_SPLIT_SCHEMA) return document;
  if (countHelixSplitMarks(document) === 0) {
    if (!hasUnnamedReference(document)) return document;
    const { index, document: assembly } = await sourceIndex(source);
    if (!referencesHelixSplitBody(document, index, assembly, true)) return document;
  }
  return document.schemaVersion === DRAWING_FEATURE_SCHEMA
    ? { ...document, priorDrawingSchemaVersion: HELIX_SPLIT_SCHEMA } : { ...document, schemaVersion: HELIX_SPLIT_SCHEMA };
}
