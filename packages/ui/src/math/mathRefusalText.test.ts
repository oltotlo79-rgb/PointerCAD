/** 計算の側が返す理由の鍵と値が、画面でこれまでと同じ文になる事を確かめる。 */
import { expressionValueFromNumber } from '@pointercad/expression';
import {
  addMathGeometryDefinition, createEmptyPartDocument, DEFAULT_MATH_GEOMETRY_TOLERANCE, ParameterInputError,
  removeMathGeometryDefinition, renameDocumentMathParameter, replaceMathGeometryQuantity, setMathGeometryAngleUnit,
  type MathGeometryDefinition, type MathGeometryQuantity, type Parameter, type PartDocument,
} from '@pointercad/model';
import { describe, expect, it, vi } from 'vitest';

import { failureMessage } from '../i18n/failureMessage.js';
import { t } from '../i18n/t.js';
import { thrownFailureMessage } from '../i18n/thrownFailureMessage.js';
import { prepareDocumentMathEnvironment } from './prepareDocumentMathEditor.js';

const LINE = { kind: 'sketch-curve', sketchId: 'sketch-1', featureId: 'line-1' } as const;
const LENGTH: MathGeometryQuantity = { kind: 'length', curve: LINE };
const ANGLE: MathGeometryQuantity = { kind: 'angle', first: LINE, second: { ...LINE, featureId: 'line-2' }, unit: 'degree' };

function measured(quantity: MathGeometryQuantity): PartDocument {
  const base = createEmptyPartDocument();
  const definition: MathGeometryDefinition = { id: 'g1', documentId: base.id, name: '測定1', quantity,
    tolerance: DEFAULT_MATH_GEOMETRY_TOLERANCE };
  return { ...base, mathGeometry: [definition] };
}

function refusalText(result: ReturnType<typeof addMathGeometryDefinition>): string {
  if (result.ok) throw new Error('Expected a refusal');
  return failureMessage(result.text);
}

function duplicatedIdentity(): PartDocument {
  const row = (name: string): Parameter => ({ name, value: expressionValueFromNumber(1), unit: 'mm', description: '', mathId: 'coefficient:1' });
  return { ...createEmptyPartDocument(), parameters: [row('A'), row('B')] };
}

describe('測定値の定義を断る文', () => {
  it.each([
    ['', '名前を入れてください。'],
    ['1体積', '名前は数字で始められません。'],
    ['sqrt', 'その名前は使えません(計算に使う言葉です)。'],
    [' 体積', '名前に使えない文字が入っています。'],
    ['測定1', 'その名前はすでにあります。'],
    ['a'.repeat(129), '名前が長すぎます。'],
  ])('名前 %j', (name, text) => {
    expect(refusalText(addMathGeometryDefinition(measured(LENGTH), { name, quantity: LENGTH }, 'g2'))).toBe(text);
  });

  it('識別番号の重複・見つからない定義・選び直しの不一致・角度でない定義', () => {
    expect(refusalText(addMathGeometryDefinition(measured(LENGTH), { name: '測定2', quantity: LENGTH }, 'g1')))
      .toBe('同じ識別番号の図形の測定値が既にあります。');
    expect(refusalText(removeMathGeometryDefinition(measured(LENGTH), 'missing'))).toBe('指定した図形の測定値が見つかりません。');
    expect(refusalText(replaceMathGeometryQuantity(measured(ANGLE), 'g1', LENGTH))).toBe('選び直しでは、同じ種類の量だけを選べます。');
    expect(refusalText(replaceMathGeometryQuantity(measured(ANGLE), 'g1', { ...ANGLE, unit: 'radian' })))
      .toBe('選び直しでは、角度の単位が同じ量だけを選べます。');
    expect(refusalText(setMathGeometryAngleUnit(measured(LENGTH), 'g1', 'radian'))).toBe('角度の単位は、角度を測る定義にだけ設定できます。');
  });

  it('値の無い測定値から係数を作れない時と、陰関数の根の「=」', () => {
    expect(t('mathGeometry.createParameter.disabled.noValue')).toBe('値が決まっていないため、係数を作れません。');
    expect(failureMessage({ key: 'functionPlot.implicitEqualsNotSupported', parameters: {} }))
      .toBe('陰関数は「=」を含む式を計算できません。F=0の左辺Fだけを入力してください。例: X^2+Y^2=1ではなく、X^2+Y^2-1と入力します。');
  });
});

describe('係数の参照番号を断る文', () => {
  it.each([
    ['parameter.identity.invalidSerial', '係数の参照番号が不正です。'],
    ['parameter.identity.invalidId', '係数の参照先が不正または重複しています。'],
    ['parameter.identity.serialRange', '係数の参照番号が上限を超えています。'],
    ['parameter.identity.serialExhausted', '係数の参照番号が上限に達しました。'],
  ] as const)('投げられた %s', (key, text) => {
    expect(thrownFailureMessage(new ParameterInputError(key, key), 'math.workerFailed')).toBe(text);
  });

  it('参照先が重複した文書は、式の入力の準備でも係数の改名でも同じ文で断る', async () => {
    const document = duplicatedIdentity(), evaluate = vi.fn();
    const context = { client: { evaluate }, identity: { documentId: document.id, documentVersion: 1 }, isCurrent: () => true };
    const failure: unknown = await prepareDocumentMathEnvironment(document, context).then(() => null, (error: unknown) => error);
    expect(failure).toBeInstanceOf(ParameterInputError);
    expect(thrownFailureMessage(failure, 'math.loadFailed')).toBe('係数の参照先が不正または重複しています。');
    const renamed = await renameDocumentMathParameter(document, 'A', 'C', context);
    if (renamed.ok) throw new Error('Expected a refusal');
    expect(failureMessage(renamed.text)).toBe('係数の参照先が不正または重複しています。');
    expect(evaluate).not.toHaveBeenCalled();
  });
});
