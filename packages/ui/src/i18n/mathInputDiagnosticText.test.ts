import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CANDIDATE_MATH_BY_ID, decodeMathWorkReply } from '@pointercad/expression/math/contracts';
import { describe, expect, it } from 'vitest';

import { failureMessage } from './failureMessage.js';
import { MESSAGE_KEYS } from './t.js';

const expressionSource = fileURLToPath(new URL('../../../expression/src/', import.meta.url));

/** expression の製品のコード(検査・検査用の補助を除く)の本文。 */
function expressionProductSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'testing' ? [] : expressionProductSources(path);
    return /\.tsx?$/u.test(entry.name) && !/\.(test|testSupport|spec|fixture|d)\./u.test(entry.name) ? [readFileSync(path, 'utf8')] : [];
  });
}

/**
 * 計算部が誤りの返信に付ける math.error の鍵と、差し込む値、移す前の detail の文。
 * 右の文は、計算部のコード(mathBackendResult.ts・mathDeclaredValues.ts・numericalIntegral.ts・evaluateExactMathResult.ts)の
 * detail の文字から写した物(文言の表は読まない)。
 */
const DIAGNOSTICS: readonly (readonly [string, string, Readonly<Record<string, string>>, string])[] = [
  ['math.error.backend.coordinateRange', 'non-finite', {}, '数値が作図に使用できる範囲を超えています。'],
  ['math.error.backend.finiteResult', 'non-finite', {}, '有限の数値を求められません。'],
  ['math.error.backend.rectangularArray', 'dimension', {}, 'ベクトルや配列は各方向の成分数と数値の型を揃えてください。'],
  ['math.error.declarationValueKind', 'domain', { label: '幅B' }, '幅Bの値と指定した種類が一致しません。値の式または種類を確認してください。'],
  ['math.error.nonFiniteIntegral', 'non-finite', {}, '積分の途中で有限な実数を計算できませんでした。範囲と式を確認してください。'],
  ['math.error.requiredConditions', 'domain', {}, '元の式に必要な成立条件を満たしていません。'],
];

const request = { source: 'x', angleUnit: 'radian' as const, notation: 'text' as const, coefficients: [],
  identity: { documentId: 'diagnostic-text', documentVersion: 1, editorId: 'value', inputRevision: 1 } };
const context = { operationsById: CANDIDATE_MATH_BY_ID, coefficientIds: new Set<string>(), declaredIds: new Set<string>() };

/** Worker の返信の形のまま、誤りの評価を 1 つ持つ返信。 */
function reply(reason: string, detail: string, diagnostic: unknown): unknown {
  return { kind: 'math-result', serial: 1, identity: request.identity, source: request.source, notation: request.notation,
    angleUnit: request.angleUnit, expression: null, evaluation: { status: 'invalid', reason, detail, diagnostic } };
}

describe('計算部の誤りの返信の鍵(math.error)を、返信の確かめを通して画面の文にする', () => {
  it('計算部のコードが返信に付ける math.error の鍵は、この表の 6 つと 1 対 1 で、どれも文言の表にある', () => {
    const code = expressionProductSources(expressionSource).join('\n');
    const sent = new Set([...code.matchAll(/key\s*:\s*'(math\.error\.[\w.]+)'/gu)].map((match) => match[1] ?? ''));
    expect(sent).toEqual(new Set(DIAGNOSTICS.map(([key]) => key)));
    for (const [key] of DIAGNOSTICS) expect(MESSAGE_KEYS, key).toContain(key);
  });

  it.each(DIAGNOSTICS)('%s は返信の確かめを通り、移す前の detail の文と 1 文字も違わない文になる', (key, reason, parameters, before) => {
    const decoded = decodeMathWorkReply(reply(reason, before, { key, parameters }), request, context).result.evaluation;
    expect(decoded).toEqual({ status: 'invalid', reason, detail: before, diagnostic: { key, parameters } });
    if (decoded.status !== 'invalid' || decoded.diagnostic === undefined) throw new Error(`${key} lost its diagnostic`);
    expect(failureMessage(decoded.diagnostic)).toBe(before);
  });

  it('宣言した値の名前を欠く返信や、値を持たない鍵に余分な値を付けた返信は受け取らない', () => {
    const declaration = DIAGNOSTICS.find(([key]) => key === 'math.error.declarationValueKind');
    const integral = DIAGNOSTICS.find(([key]) => key === 'math.error.nonFiniteIntegral');
    if (declaration === undefined || integral === undefined) throw new Error('diagnostic table changed');
    expect(() => decodeMathWorkReply(reply(declaration[1], declaration[3],
      { key: declaration[0], parameters: {} }), request, context)).toThrow();
    expect(() => decodeMathWorkReply(reply(integral[1], integral[3],
      { key: integral[0], parameters: { label: '幅B' } }), request, context)).toThrow();
  });
});
