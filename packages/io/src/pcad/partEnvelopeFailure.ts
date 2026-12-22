import { withFailureDisplayText } from '@pointercad/model';
import type { ParseDocumentResult, ParseErrorCode } from './documentJson.js';

export type Version24ReadReason =
  | 'edgeDistanceHoleNeedsVersion24'
  | 'sweepShapeNeedsVersion24'
  | 'surfaceBlendNeedsVersion24'
  | 'thickenNeedsVersion24'
  | 'sheetConvertNeedsVersion24'
  | 'surfaceOffsetNeedsVersion24';

type PartEnvelopeDetail =
  | { readonly reason: 'malformedPartJson' | 'notPartEnvelope' | 'partRestorationMismatch' }
  | { readonly reason: 'duplicateConstraintId' | 'duplicateAppearanceId' | 'duplicateSelectionSetId' | 'duplicateCanvasId';
      readonly parameters: { readonly id: string } }
  | { readonly reason: Version24ReadReason | 'extendedSketchNeedsVersion22' | 'sketchFaceHolesNeedsVersion23' }
  | { readonly reason: 'wrongPartKind'; readonly parameters: { readonly kind: string } }
  | { readonly reason: 'partVersionTooOld' | 'partVersionTooNew'; readonly parameters: { readonly version: string } }
  | { readonly reason: 'partVersionMismatch'; readonly parameters: { readonly envelope: string; readonly document: string } };

type PartEnvelopeReason = PartEnvelopeDetail['reason'];

const PART_ENVELOPE_REASONS = {
  duplicateConstraintId: { code: "invalidField", legacy: "拘束の id が文書の中で重なっています({id})。ファイルが壊れている可能性があります。" },
  duplicateAppearanceId: { code: "invalidField", legacy: "外観の割り当ての id が重なっています({id})。ファイルが壊れている可能性があります。" },
  duplicateSelectionSetId: { code: "invalidField", legacy: "選択セットの id が重なっています({id})。ファイルが壊れている可能性があります。" },
  duplicateCanvasId: { code: "invalidField", legacy: "下絵の id が重なっています({id})。ファイルが壊れている可能性があります。" },
  malformedPartJson: { code: "invalidJson", legacy: "ファイルの中身を読み取れませんでした。PointerCAD のファイルか確かめてください。" },
  notPartEnvelope: { code: "notPcad", legacy: "PointerCAD の部品ファイルではないようです。" },
  partRestorationMismatch: { code: "invalidField", legacy: "押し出しの開始・終端指定またはスケッチ拘束と部品の保存形式が一致しません。" },
  edgeDistanceHoleNeedsVersion24: { code: "notPcad", legacy: "辺からの距離の穴を読むには保存形式の版24が必要です。" },
  sweepShapeNeedsVersion24: { code: "notPcad", legacy: "スイープのねじれ・終わりの大きさ・肉厚を読むには保存形式の版24が必要です。" },
  surfaceBlendNeedsVersion24: { code: "notPcad", legacy: "滑らかなつなぎを読むには保存形式の版24が必要です。" },
  thickenNeedsVersion24: { code: "notPcad", legacy: "厚み付けを読むには保存形式の版24が必要です。" },
  sheetConvertNeedsVersion24: { code: "notPcad", legacy: "板金への変換を読むには保存形式の版24が必要です。" },
  surfaceOffsetNeedsVersion24: { code: "notPcad", legacy: "面全体のオフセットを読むには保存形式の版24が必要です。" },
  wrongPartKind: { code: "unsupportedKind", legacy: "この形式の種類({kind})にはまだ対応していません。" },
  partVersionMismatch: { code: "versionMismatch", legacy: "ファイルの版の記録が食い違っています(封筒 {envelope} / 文書 {document})。" },
  partVersionTooNew: { code: "unsupportedNewVersion", legacy: "このファイルは新しい版の PointerCAD で保存されています(版 {version})。アプリを更新してください。" },
  partVersionTooOld: { code: "unsupportedOldVersion", legacy: "対応していない古い版です(版 {version})。" },
  extendedSketchNeedsVersion22: { code: "notPcad", legacy: "Extended sketch constraints require document schema22" },
  sketchFaceHolesNeedsVersion23: { code: "notPcad", legacy: "穴つきの面を読むには保存形式の版23が必要です。" },
} as const satisfies Readonly<Record<PartEnvelopeReason, { readonly code: ParseErrorCode; readonly legacy: string }>>;

export function partEnvelopeFailure(detail: PartEnvelopeDetail):
  Extract<ParseDocumentResult, { readonly ok: false }> {
  const { reason } = detail;
  const { code, legacy } = PART_ENVELOPE_REASONS[reason];
  const parameters: Readonly<Record<string, string>> = 'parameters' in detail ? detail.parameters : {};
  const message = legacy.replace(/\{([A-Za-z0-9]+)\}/gu, (marker: string, name: string) =>
    Object.hasOwn(parameters, name) ? parameters[name] ?? marker : marker);
  const error = { code, message };
  return { ok: false, error: withFailureDisplayText(error, { key: `file.partRead.${reason}`, parameters }) };
}
