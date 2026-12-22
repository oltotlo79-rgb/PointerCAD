/**
 * 計算の層(model・io)に、日本語の失敗の文を持たせない決まりの見張り。
 * 計算の層は失敗を理由の符号か文の鍵(FailureText)で返し、文は画面の側の文言の表が鍵ごとに 1 つ持つ。
 * 断る物(製品の文字列とテンプレート。注は見ない):
 *   - 日本語と「。」を含む文。
 *   - 例外(throw・new …Error・super)と欄 message に渡す日本語。「。」が無くても断る。文へ差し込む値(欄 parameters の中)は見ない。
 * 失敗でない文は ALLOWED が理由つきで許す。数は増えた時だけ落とす(減らした時に表を直さなくてよい)。
 * 規格部品の説明は、族を足すたびに増えるので、フォルダーごとに許す(例外と message に渡す日本語は、ここでも断る)。
 * 見つけられない物: 「。」の無い文を定数に置いてから渡す書き方。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { productFiles } from './packageImportBoundary.testSupport.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const CALCULATION_LAYERS = ['packages/model/src', 'packages/io/src'];

interface AllowedSentences { readonly file: string; readonly sentenceCount: number; readonly reason: string }

const ALLOWED: readonly AllowedSentences[] = [
  { file: 'packages/io/src/dxf/dxfCurves.ts', sentenceCount: 1, reason: '読み込みは成功していて、形が少し変わる事を知らせる文' },
  { file: 'packages/io/src/dxf/writeDxf.ts', sentenceCount: 1, reason: '書き出しは成功していて、折れ線に近づけた数を知らせる文' },
  { file: 'packages/model/src/appearance/densityMaterials.ts', sentenceCount: 3, reason: '材料の密度の出どころの説明' },
  { file: 'packages/model/src/exchange/dxfToSketch.ts', sentenceCount: 3, reason: '取り込みは成功していて、変えた所と取り込めなかった数を知らせる文' },
  { file: 'packages/model/src/scripting/scriptGuestBootstrap.ts', sentenceCount: 11, reason: '利用者のスクリプトの中へ投げる文(画面の側の表を読めない)' },
  { file: 'packages/model/src/sketch/splineMath.ts', sentenceCount: 3, reason: 'DXF の取り込みの知らせに並べる文(スケッチの失敗は鍵を使う)' },
];
/** 規格部品の寸法・簡略の説明を持つ所。 */
const DESCRIPTION_FOLDERS = [
  'packages/model/src/assembly/catalog/',
  'packages/model/src/assembly/fastening/',
  'packages/model/src/assembly/standard/',
];

const JAPANESE = /[\u3040-\u30ff\u4e00-\u9fff]/u;
const COMMENT_LINE = /^\s*(?:\*|\/\/|\/\*)/u;

interface JapaneseText { readonly line: number; readonly place: 'sentence' | 'failure'; readonly text: string }

function nameOf(node: ts.Node): string | undefined {
  return ts.isIdentifier(node) || ts.isStringLiteral(node) ? node.text : undefined;
}

/** 失敗として渡す所(例外・欄 message)に在るか。関数の境で止める。 */
function isPassedAsFailure(node: ts.Node): boolean {
  let child = node;
  while (!ts.isSourceFile(child) && !ts.isFunctionLike(child.parent)) {
    const parent = child.parent;
    if (ts.isPropertyAssignment(parent)) {
      if (nameOf(parent.name) === 'parameters') return false;
      if (nameOf(parent.name) === 'message' && child === parent.initializer) return true;
    }
    if (ts.isThrowStatement(parent)) return true;
    if (ts.isNewExpression(parent) && nameOf(parent.expression)?.endsWith('Error') === true) return true;
    if (ts.isCallExpression(parent) && parent.expression.kind === ts.SyntaxKind.SuperKeyword) return true;
    child = parent;
  }
  return false;
}

function japaneseTexts(file: string, source: string): JapaneseText[] {
  // 注だけに日本語が在るファイルは構文木を作らない。
  if (!source.split('\n').some(line => JAPANESE.test(line) && !COMMENT_LINE.test(line))) return [];
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const found: JapaneseText[] = [];
  const visit = (node: ts.Node): void => {
    let text = '';
    if (ts.isStringLiteralLike(node)) text = node.text;
    else if (ts.isTemplateExpression(node)) text = node.head.text + node.templateSpans.map(span => span.literal.text).join('');
    if (JAPANESE.test(text)) {
      const failure = isPassedAsFailure(node);
      if (failure || text.includes('。')) {
        found.push({ line: tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1, place: failure ? 'failure' : 'sentence', text });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

describe('計算の層の日本語の失敗の文を見つける', () => {
  it.each([
    ["export const REASON = '点が足りません。';", 'sentence'],
    ['export const reason = (limit: number) => `点は ${String(limit)} 個までです。`;', 'sentence'],
    ["export const result = { ok: false, message: '点が足りません' };", 'failure'],
    ["export const result = (many: boolean) => ({ message: many ? '点が多すぎます' : 'none' });", 'failure'],
    ["export function check(): void { throw new RangeError('範囲の外です'); }", 'failure'],
    ["export const stop = (): Promise<never> => Promise.reject(new Error('止まりました'));", 'failure'],
    ["export class StopError extends Error { constructor() { super('止まりました'); } }", 'failure'],
  ])('%s', (source, place) => {
    expect(japaneseTexts('probe.ts', source).map(found => found.place)).toEqual([place]);
  });

  it.each([
    '// 点が足りません。\nexport const count = 1;',
    '/**\n * 点が足りません。\n */\nexport const count = 1;',
    "export const label = '軸の外径';",
    "export const failure = { ok: false, message: 'tooFewPoints', text: { key: 'sketch.error.tooFewPoints', parameters: {} } };",
    "export function check(): void { throw new FailureTextError({ key: 'a.b', parameters: { name: '外径' } }); }",
  ])('当てない: %s', source => {
    expect(japaneseTexts('probe.ts', source)).toEqual([]);
  });
});

describe('model・io の製品', () => {
  it('日本語の失敗の文が無い(文は画面の側の文言の表に置き、計算の層は符号か鍵を返す)', () => {
    const allowedCounts = new Map(ALLOWED.map(row => [row.file, row.sentenceCount]));
    const refused: string[] = [];
    // src/testing は検査の補助(製品から読まれない)。
    const files = CALCULATION_LAYERS.flatMap(directory => productFiles(root, directory)).filter(file => !file.includes('/testing/'));
    for (const file of files) {
      const texts = japaneseTexts(file, readFileSync(resolve(root, file), 'utf8'));
      const sentences = texts.filter(found => found.place === 'sentence');
      const described = DESCRIPTION_FOLDERS.some(folder => file.startsWith(folder));
      const tooMany = !described && sentences.length > (allowedCounts.get(file) ?? 0);
      refused.push(...[...texts.filter(found => found.place === 'failure'), ...(tooMany ? sentences : [])]
        .map(found => `${file}:${String(found.line)} ${found.text}`));
    }
    expect(refused).toEqual([]);
  });
});
