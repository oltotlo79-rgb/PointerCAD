import { describe, expect, it } from 'vitest';
import { partReadFailureMessage } from './partReadFailureText.js';

type PartReadError = Parameters<typeof partReadFailureMessage>[0];

/** 理由ごとの画面の文(表とは別に字で持つ)。 */
const EXPECTED = {
  duplicateConstraintId: '拘束の id が文書の中で重なっています({id})。ファイルが壊れている可能性があります。',
  duplicateAppearanceId: '外観の割り当ての id が重なっています({id})。ファイルが壊れている可能性があります。',
  duplicateSelectionSetId: '選択セットの id が重なっています({id})。ファイルが壊れている可能性があります。',
  duplicateCanvasId: '下絵の id が重なっています({id})。ファイルが壊れている可能性があります。',
  malformedPartJson: 'ファイルの中身を読み取れませんでした。PointerCAD のファイルか確かめてください。',
  notPartEnvelope: 'PointerCAD の部品ファイルではないようです。',
  partRestorationMismatch: '押し出しの開始・終端指定またはスケッチ拘束と部品の保存形式が一致しません。',
  edgeDistanceHoleNeedsVersion24: '辺からの距離の穴を読むには保存形式の版24が必要です。',
  sweepShapeNeedsVersion24: 'スイープのねじれ・終わりの大きさ・肉厚を読むには保存形式の版24が必要です。',
  surfaceBlendNeedsVersion24: '滑らかなつなぎを読むには保存形式の版24が必要です。',
  thickenNeedsVersion24: '厚み付けを読むには保存形式の版24が必要です。',
  sheetConvertNeedsVersion24: '板金への変換を読むには保存形式の版24が必要です。',
  surfaceOffsetNeedsVersion24: '面全体のオフセットを読むには保存形式の版24が必要です。',
  wrongPartKind: 'この形式の種類({kind})にはまだ対応していません。',
  partVersionMismatch: 'ファイルの版の記録が食い違っています(封筒 {envelope} / 文書 {document})。',
  partVersionTooNew: 'このファイルは新しい版の PointerCAD で保存されています(版 {version})。アプリを更新してください。',
  partVersionTooOld: '対応していない古い版です(版 {version})。',
  extendedSketchNeedsVersion22: 'Extended sketch constraints require document schema22',
  sketchFaceHolesNeedsVersion23: '穴つきの面を読むには保存形式の版23が必要です。',
  missingField: 'ファイルの中身が壊れています({path} が見つかりません)。',
  invalidField: 'ファイルの中身が壊れています({path} の形が違います)。',
  selectionMarksNeedVersion30: '面・辺・頂点の選び直しの印を読むには保存形式の版30が必要です。',
  archiveTooLarge: 'ファイルが大きすぎるため開けません。',
  archiveUnreadable: 'ファイルを開けませんでした。壊れているかもしれません。',
  documentEntryMissing: 'PointerCAD のファイルではないようです(document.json が入っていません)。',
} as const satisfies Readonly<Record<PartReadError['reason'], string>>;

describe('部品の読み込みの理由の文', () => {
  it('理由ごとの文を 1 字ずつ保つ', () => {
    const cases: readonly PartReadError[] = [
      { reason: 'duplicateConstraintId', parameters: {} },
      { reason: 'duplicateAppearanceId', parameters: {} },
      { reason: 'duplicateSelectionSetId', parameters: {} },
      { reason: 'duplicateCanvasId', parameters: {} },
      { reason: 'malformedPartJson', parameters: {} },
      { reason: 'notPartEnvelope', parameters: {} },
      { reason: 'partRestorationMismatch', parameters: {} },
      { reason: 'edgeDistanceHoleNeedsVersion24', parameters: {} },
      { reason: 'sweepShapeNeedsVersion24', parameters: {} },
      { reason: 'surfaceBlendNeedsVersion24', parameters: {} },
      { reason: 'thickenNeedsVersion24', parameters: {} },
      { reason: 'sheetConvertNeedsVersion24', parameters: {} },
      { reason: 'surfaceOffsetNeedsVersion24', parameters: {} },
      { reason: 'wrongPartKind', parameters: {} },
      { reason: 'partVersionMismatch', parameters: {} },
      { reason: 'partVersionTooNew', parameters: {} },
      { reason: 'partVersionTooOld', parameters: {} },
      { reason: 'extendedSketchNeedsVersion22', parameters: {} },
      { reason: 'sketchFaceHolesNeedsVersion23', parameters: {} },
      { reason: 'missingField', parameters: {} },
      { reason: 'invalidField', parameters: {} },
      { reason: 'selectionMarksNeedVersion30', parameters: {} },
      { reason: 'archiveTooLarge', parameters: {} },
      { reason: 'archiveUnreadable', parameters: {} },
      { reason: 'documentEntryMissing', parameters: {} },
    ];
    expect(cases).toHaveLength(Object.keys(EXPECTED).length);
    expect(Object.fromEntries(cases.map(error => [error.reason, partReadFailureMessage(error)]))).toEqual(EXPECTED);
  });

  it('場所・id・種別・版を差し込み、値の中の記号を読み替えない', () => {
    expect(partReadFailureMessage({ reason: 'missingField', parameters: { path: 'document.name' } }))
      .toBe('ファイルの中身が壊れています(document.name が見つかりません)。');
    expect(partReadFailureMessage({ reason: 'invalidField', parameters: { path: '$& {path} $1' } }))
      .toBe('ファイルの中身が壊れています($& {path} $1 の形が違います)。');
    expect(partReadFailureMessage({ reason: 'partVersionMismatch', parameters: { envelope: '24', document: '23' } }))
      .toBe(EXPECTED.partVersionMismatch.replace('{envelope}', '24').replace('{document}', '23'));
  });
});
