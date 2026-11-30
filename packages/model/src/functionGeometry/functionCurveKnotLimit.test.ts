import { describe, expect, it } from 'vitest';

import { readFunctionCurveGeometry, type FunctionCurveGeometryInput } from './functionCurveGeometry.js';

/** 計算部が返す節点数の断り(符号 knotLimit)を、橋の返信の確かめが符号と元の文のまま渡す事。 */
const input: FunctionCurveGeometryInput = { featureId: 'knots', components: [[[0, 0, 0], [1, 0, 0]]],
  bounds: { minimum: [-1, -1, -1], maximum: [2, 2, 2] } };

describe('関数曲線の節点数の断りの返信(符号 knotLimit)', () => {
  it('符号 knotLimit の失敗の返信は、符号と文を保って読む', () => {
    expect(readFunctionCurveGeometry({ status: 'failed', message: '関数曲線の節点数が上限を超えています。', diagnostic: 'knotLimit' }, input))
      .toEqual({ status: 'failed', message: '関数曲線の節点数が上限を超えています。', diagnostic: 'knotLimit' });
  });

  it('表に無い符号の返信は読めない返信として、内部の誤りの符号にする', () => {
    expect(readFunctionCurveGeometry({ status: 'failed', message: '関数曲線の節点数が上限を超えています。', diagnostic: 'knotCount' }, input))
      .toEqual({ status: 'failed', message: '関数曲線の計算結果を確認できませんでした。', diagnostic: 'internal' });
  });
});
