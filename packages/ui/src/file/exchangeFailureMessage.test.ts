import { DxfDataError, ThreeMfDataError, ThreeMfExportLimitError, type DxfDataErrorCode, type ThreeMfDataErrorCode,
  type ThreeMfReadDiagnostic } from '@pointercad/io';
import { DrawingDxfInputError, type SketchToDxfRefusal } from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { dxfFailureMessage, shapeExportErrorOf, shapeExportFailureMessage, sketchDxfRefusalMessage, threeMfFailureMessage, threeMfImportFailureMessage } from './exchangeFailureMessage.js';

/**
 * 計算の層(io・model)は DXF と 3MF の断りを理由の符号だけで返し、画面の側が符号ごとの文を 1 つの一覧で持つ(rules/04)。
 * 画面に出る文が前の版と 1 字も変わらない事を、製品の一覧から離した字句で留める。
 */
const DXF_DATA_TEXT = [
  ['unsupported', 'この DXF の形式には対応していません。'],
  ['tooLarge', 'この DXF は大きすぎて開けません。'],
  ['nonUniformScale', 'ブロックの縦横で倍率が違う配置には対応していません。'],
  ['tooManyEntities', 'この DXF は図形が多すぎて取り込めません。'],
  ['blockNesting', 'ブロックの入れ子が深すぎます。'],
  ['invalidWriteValue', 'DXF に書き出せない値の図形が含まれています。'],
  ['controlCharacter', 'DXFの文字列に制御文字は使えません。'],
  ['invalidString', 'DXFの文字列が正しくありません。'],
] as const satisfies readonly (readonly [DxfDataErrorCode, string])[];

const DRAWING_INPUT_TEXT = '図面の用紙またはレイヤーが正しくありません。';

const SKETCH_REFUSAL_TEXT = [
  ['notPlanar', 'この形は平らではないので DXF に書き出せません。'],
] as const satisfies readonly (readonly [SketchToDxfRefusal, string])[];

describe('DXF の断りの符号から画面の文を引く', () => {
  it('読み書きの断りは、符号ごとに前の版と同じ文を出す', () => {
    for (const [code, text] of DXF_DATA_TEXT) {
      expect(dxfFailureMessage(new DxfDataError(code)), code).toBe(text);
    }
  });

  it('計算の層の例外は文を持たず、符号だけを持つ', () => {
    for (const [code] of DXF_DATA_TEXT) {
      expect(new DxfDataError(code).message, code).toBe(code);
    }
    expect(new DrawingDxfInputError('invalidPaper').message).toBe('invalidPaper');
  });

  it('図面の用紙・レイヤーの断りは、どちらの符号も同じ 1 文を出す', () => {
    expect(dxfFailureMessage(new DrawingDxfInputError('invalidPaper'))).toBe(DRAWING_INPUT_TEXT);
    expect(dxfFailureMessage(new DrawingDxfInputError('duplicateLayer'))).toBe(DRAWING_INPUT_TEXT);
  });

  it('スケッチを写せない理由の符号から、前の版と同じ文を出す', () => {
    for (const [reason, text] of SKETCH_REFUSAL_TEXT) {
      expect(sketchDxfRefusalMessage(reason), reason).toBe(text);
    }
  });
});

describe('立体の書き出しの断り', () => {
  it('橋が付けた鍵と値(text)が在ればその文を出し、無ければ計算部の文をそのまま出す', () => {
    const shown = (outcome: Parameters<typeof shapeExportErrorOf>[0]): string => shapeExportFailureMessage('3mf', shapeExportErrorOf(outcome));
    expect(shown({ kind: 'failed', message: 'deadline', text: { key: 'exchangeError.export.deadline', parameters: { seconds: '25' } } }))
      .toBe('書き出しが25秒を超えたため中止しました。形を確認してから、もう一度お試しください。');
    expect(shown({ kind: 'failed', message: '計算部の文' })).toBe('計算部の文');
  });
});

const THREE_MF_DATA_TEXT = [
  ['number', 'ファイルへ書けない数が含まれています。'],
  ['positions', '書き出す三角形の頂点の並びが正しくありません。'],
  ['indices', '書き出す三角形の添字の並びが正しくありません。'],
  ['color', '書き出しの色の値が正しくありません。'],
] as const satisfies readonly (readonly [ThreeMfDataErrorCode, string])[];

const THREE_MF_LIMIT_TEXT = [
  ['triangles', '3MFの三角形は100万枚までです。'],
  ['bytes', '3MF書き出しの追加メモリは512MiBまでです。'],
  ['deadline', '3MF書き出しの計算時間は25秒までです。'],
] as const satisfies readonly (readonly [ThreeMfExportLimitError['reason'], string])[];

const THREE_MF_READ_TEXT = [
  [{ code: 'unreadable' }, 'このファイルを読めませんでした。ファイルが壊れているか、対応していない形式です。'],
  [{ code: 'tooLarge' }, 'ファイルが大きすぎるため開けません。'],
  [{ code: 'noFace' }, 'この形には面がありません。'],
  [{ code: 'triangleLimit', count: 5_000_001 }, 'この形は大きすぎて開けません(三角形が 5000001 個)。'],
] as const satisfies readonly (readonly [ThreeMfReadDiagnostic, string])[];

describe('3MF の断りの符号から画面の文を引く', () => {
  it('書き出しの値の誤りは、符号ごとに前の版と同じ文を出す', () => {
    for (const [code, text] of THREE_MF_DATA_TEXT) {
      expect(threeMfFailureMessage(new ThreeMfDataError(code)), code).toBe(text);
    }
  });

  it('書き出しの上限の断りは、符号ごとに前の版と同じ文を出す', () => {
    for (const [reason, text] of THREE_MF_LIMIT_TEXT) {
      expect(threeMfFailureMessage(new ThreeMfExportLimitError(reason)), reason).toBe(text);
    }
  });

  it('読み込みの断りは、符号ごとに前の版と同じ文を出す', () => {
    for (const [diagnostic, text] of THREE_MF_READ_TEXT) {
      expect(threeMfImportFailureMessage({ ok: false, diagnostic }), diagnostic.code).toBe(text);
    }
  });

  it('計算の層の例外は文を持たず、符号だけを持つ', () => {
    for (const [code] of THREE_MF_DATA_TEXT) {
      expect(new ThreeMfDataError(code).message, code).toBe(code);
    }
    for (const [reason] of THREE_MF_LIMIT_TEXT) {
      expect(new ThreeMfExportLimitError(reason).message, reason).toBe(reason);
    }
  });
});
