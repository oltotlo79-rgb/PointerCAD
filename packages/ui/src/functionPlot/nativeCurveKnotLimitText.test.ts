import { describe, expect, it } from 'vitest';

import { failureMessage } from '../i18n/failureMessage.js';
import messages from '../i18n/ja/functionPlotDiagnostics.json';

/**
 * 計算部の節点数の断り(符号 knotLimit)は、部品の再計算で鍵 functionPlot.failure.nativeCurveKnotLimit の文になる
 * (model の recomputeFunctionCurves の符号と鍵の表)。その画面の文が辞書の文で、計算部の元の文と 1 文字も違わない事。
 */
describe('関数曲線の節点数の断りの画面の文', () => {
  it('鍵 functionPlot.failure.nativeCurveKnotLimit の文は辞書の文で、計算部の元の文と同じ', () => {
    expect(failureMessage({ key: 'functionPlot.failure.nativeCurveKnotLimit', parameters: {} }))
      .toBe(messages['functionPlot.failure.nativeCurveKnotLimit']);
    expect(messages['functionPlot.failure.nativeCurveKnotLimit']).toBe('関数曲線の節点数が上限を超えています。');
  });
});
