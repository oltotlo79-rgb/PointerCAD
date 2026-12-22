import { describe, expect, it } from 'vitest';

import { failureMessage } from '../i18n/failureMessage.js';
import { mateTargetMessage } from './mateTargetMessage.js';

describe('合致・ジョイントの断りの画面の文', () => {
  it('選び直せない対象は理由の文を出す', () => {
    expect(mateTargetMessage({ ok: false, code: 'missingSubShape', message: 'missingSubShape' }))
      .toBe('合致の対象が見つかりません。形が大きく変わったため、選び直してください。');
  });

  it('取り付け位置の無いジョイントの理由', () => {
    expect(failureMessage({ key: 'assembly.failure.jointResidual.missingFrame', parameters: {} }))
      .toBe('ジョイントの取り付け位置と向きがまだ指定されていません。');
  });

  it.each([
    ['assemblyError.nearParallelAngle', 'この角度では合致を付けられません。『平行』を使ってください。'],
    ['assemblyError.negativeDistance', '距離は 0 以上にしてください。向きは『裏返す』で変えられます。'],
    ['assembly.failure.mateResidual.degenerate', '法線・点・半径が不正なため、この合致を計算できません。'],
    ['assemblyError.noAxis', 'この形からは軸が決まりません。'],
  ] as const)('合致を計算できない理由 %s', (key, text) => {
    expect(failureMessage({ key, parameters: {} })).toBe(text);
  });

  it('変数の上限の理由に数と配置IDが入る', () => {
    expect(failureMessage({ key: 'assembly.failure.diagnosis.variableLimit', parameters: {
      scope: { key: 'assembly.failure.diagnosis.scopeComponent', parameters: {} },
      variables: '606', maximum: '600', ids: 'a、b',
    } })).toBe('合致やジョイントでつながった組の変数が 606 個あり、上限 600 個を超えたため解けませんでした。'
      + ' 関連する合致やジョイントを見直すか、組をサブアセンブリに分けてください。 対象の配置ID: a、b。');
  });
});
