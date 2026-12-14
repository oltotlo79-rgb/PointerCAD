/**
 * 押し出しの開始・終端の指定と、拡張したスケッチ拘束を使う部品の保存の版(T-01・T-02)。
 * その部品は専用の版で書き、元の版を `priorExtrudeSchemaVersion` に残す。読む時は記録が合うかを確かめて元の版へ戻す。
 */
import {
  PART_EXTRUDE_SPAN_SCHEMA, usesExtendedSketchConstraint, usesExtrudeSpan, type PartDocument,
} from '@pointercad/model';

import { isRecord } from '../guards.js';
import { PCAD_MAX_SCHEMA_VERSION, PCAD_SCHEMA_VERSION } from '../schema.js';

function usesSpanSchema(document: PartDocument): boolean {
  return document.solids.some(usesExtrudeSpan)
    || document.sketches.some((sketch) => sketch.constraints?.some(usesExtendedSketchConstraint) === true);
}

/** 保存する文書と封筒の版。範囲の指定を使う部品だけ専用の版で書き、元の版を添える。 */
export function extrudeSpanSavedDocument(
  document: PartDocument, serialized: PartDocument,
): { readonly schema: number; readonly document: PartDocument } {
  if (!usesSpanSchema(document)) return { schema: document.schemaVersion, document: serialized };
  const saved = { ...serialized, schemaVersion: PART_EXTRUDE_SPAN_SCHEMA, priorExtrudeSchemaVersion: document.schemaVersion };
  return { schema: PART_EXTRUDE_SPAN_SCHEMA, document: saved };
}

/** 欄の版の門に使う版。版 32 の文書は元の版(記録が整数でない時は 32 のまま。restoreExtrudeSpanDocument が断る)。 */
export function extrudeSpanFieldSchema(envelope: Record<string, unknown>, schema: number): number {
  if (schema !== PART_EXTRUDE_SPAN_SCHEMA) return schema;
  const document = envelope['document'];
  const prior = isRecord(document) ? document['priorExtrudeSchemaVersion'] : undefined;
  return typeof prior === 'number' && Number.isInteger(prior) ? prior : schema;
}

/**
 * 読んだ部品で、範囲の指定の有無と封筒の版・元の版の記録が合うかを確かめ、元の版へ戻した文書を返す。
 * 合わない時は null(呼び出し側が壊れたファイルとして断る)。
 */
export function restoreExtrudeSpanDocument(raw: unknown, decoded: PartDocument, schema: number): PartDocument | null {
  const span = usesSpanSchema(decoded);
  const prior = isRecord(raw) ? raw['priorExtrudeSchemaVersion'] : undefined;
  if (span !== (schema === PART_EXTRUDE_SPAN_SCHEMA)
    || (!span && prior !== undefined)
    || (span && (typeof prior !== 'number' || !Number.isInteger(prior)
      || prior < PCAD_SCHEMA_VERSION || prior > PCAD_MAX_SCHEMA_VERSION))) {
    return null;
  }
  return typeof prior === 'number' ? { ...decoded, schemaVersion: prior } : decoded;
}
