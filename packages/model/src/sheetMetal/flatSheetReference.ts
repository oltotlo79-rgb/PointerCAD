/** 図面が板金のどの入力を展開するか。メッシュや派生座標は参照へ入れない。 */
import type { DrawingSheetFlatReference } from '@pointercad/drawing';
import type { PartDocument } from '../part/types.js';

type FlatReferenceKey = 'sheetMetal.flatReferencePart' | 'sheetMetal.flatReferenceFeature' | 'sheetMetal.flatReferencePlacement';

/** 展開の参照が部品に合わない理由の、文の表の鍵。合っていれば null。 */
export function sheetFlatReferenceIssue(document: PartDocument, reference: DrawingSheetFlatReference): FlatReferenceKey | null {
  if (reference.partId !== document.id) return 'sheetMetal.flatReferencePart';
  const feature = document.solids.find((item) => item.id === reference.sourceFeatureId);
  if (feature === undefined || !['sheetBase', 'sheetFlange', 'sheetBend', 'sheetRelief', 'sheetConvert'].includes(feature.kind))
    return 'sheetMetal.flatReferenceFeature';
  if (reference.fixedPanelId.length === 0 || reference.seamConnectionIds.some((id) => id.length === 0)
    || new Set(reference.seamConnectionIds).size !== reference.seamConnectionIds.length)
    return 'sheetMetal.flatReferencePlacement';
  return null;
}

/** 同じ理由を、画面へ渡す鍵と値の形で返す。 */
export function sheetFlatReferenceDiagnostic(document: PartDocument, reference: DrawingSheetFlatReference) {
  const key = sheetFlatReferenceIssue(document, reference);
  return key === null ? null : { text: { key, parameters: {} } };
}
