/** 図面が板金のどの入力を展開するか。メッシュや派生座標は参照へ入れない。 */
import type { DrawingSheetFlatReference } from '@pointercad/drawing';
import type { PartDocument } from '../part/types.js';

const FLAT_REFERENCE_MESSAGES = {
  flatReferencePart: '展開図の元部品が一致しません。元と同じ部品ファイルを選んでください。',
  flatReferenceFeature: '展開図の元になる板金フィーチャーが見つかりません。',
  flatReferencePlacement: '展開図の固定面か継ぎ目が不正です。',
} as const;

function flatReferenceIssue(reason: keyof typeof FLAT_REFERENCE_MESSAGES) {
  const key = `sheetMetal.${reason}` as const;
  return { message: FLAT_REFERENCE_MESSAGES[reason], text: { key, parameters: {} } };
}

/** Public compatibility for existing archive readers and model callers. */
export function sheetFlatReferenceIssue(document: PartDocument, reference: DrawingSheetFlatReference): string | null {
  return sheetFlatReferenceDiagnostic(document, reference)?.message ?? null;
}

function sheetFlatReferenceDiagnostic(document: PartDocument, reference: DrawingSheetFlatReference):
ReturnType<typeof flatReferenceIssue> | null {
  if (reference.partId !== document.id) return flatReferenceIssue('flatReferencePart');
  const feature = document.solids.find((item) => item.id === reference.sourceFeatureId);
  if (feature === undefined || !['sheetBase', 'sheetFlange', 'sheetBend', 'sheetRelief', 'sheetConvert'].includes(feature.kind))
    return flatReferenceIssue('flatReferenceFeature');
  if (reference.fixedPanelId.length === 0 || reference.seamConnectionIds.some((id) => id.length === 0)
    || new Set(reference.seamConnectionIds).size !== reference.seamConnectionIds.length)
    return flatReferenceIssue('flatReferencePlacement');
  return null;
}
