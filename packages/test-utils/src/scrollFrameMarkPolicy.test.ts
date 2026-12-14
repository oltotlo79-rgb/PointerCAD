/**
 * 高さを先に取って中を巻き取る答えの枠は、中が溢れると Tab の止まりになる(中に焦点を受ける物が無い時)。そこで Space・Home などが
 * 窓の外の全体の操作へ渡らないよう、枠には印 data-scroll-frame を付ける(commandRegistry.ts の scrollsMarkedFrame が、印の枠そのものに
 * 焦点がある間は修飾の無い送りのキーを取らない)。枠の class は手で持たず、製品の CSS から読む(1 つの class だけの規則で、
 * 縮まない〔flex: none・flex: 0 0 auto・flex-shrink: 0〕・高さ〔height・block-size〕・overflow-y が auto か scroll の物)。
 * その class を className に持つ製品の JSX の要素が、どれも印を持つ事を照らす。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const MARK = 'data-scroll-frame';
const TEST_SOURCE = /\.(?:test|spec|testSupport)\.tsx$/u;

interface FramedElement { readonly line: number; readonly marked: boolean }

function sourceRoots(): string[] {
  return ['packages', 'apps'].flatMap(group => readdirSync(resolve(root, group), { withFileTypes: true })
    .filter(entry => entry.isDirectory() && existsSync(resolve(root, group, entry.name, 'src')))
    .map(entry => posix.join(group, entry.name, 'src')));
}

function filesUnder(directory: string, extension: string): string[] {
  return readdirSync(resolve(root, directory), { withFileTypes: true }).flatMap(entry => {
    const path = posix.join(directory, entry.name);
    if (entry.isDirectory()) return ['node_modules', 'dist'].includes(entry.name) ? [] : filesUnder(path, extension);
    return entry.isFile() && path.endsWith(extension) ? [path] : [];
  });
}

function read(path: string): string {
  return readFileSync(resolve(root, path), 'utf8');
}

function declarationsOf(block: string): ReadonlyMap<string, string> {
  return new Map(block.split(';').flatMap(part => {
    const colon = part.indexOf(':');
    if (colon < 0) return [];
    const value = part.slice(colon + 1).trim().toLowerCase().replace(/\s+/gu, ' ');
    return [[part.slice(0, colon).trim().toLowerCase(), value] as const];
  }));
}

/** 縮まない(flex: none・flex: 0 0 auto・flex-shrink: 0)。高さ(height・block-size)と合わせて、高さを先に取る枠の条件。 */
function keepsHeight(declarations: ReadonlyMap<string, string>): boolean {
  const flex = declarations.get('flex');
  const fixed = flex === 'none' || flex === '0 0 auto' || declarations.get('flex-shrink') === '0';
  return fixed && (declarations.has('height') || declarations.has('block-size'));
}

/** 1 つの class だけの規則で、高さを先に取り(keepsHeight)、縦に巻き取る(overflow-y か overflow の縦が auto か scroll)物の class。 */
function scrollFrameClasses(css: string): string[] {
  const classes: string[] = [];
  for (const rule of css.replace(/\/\*[\s\S]*?\*\//gu, '').matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    const declarations = declarationsOf(rule[2]);
    const overflowY = declarations.get('overflow-y') ?? declarations.get('overflow')?.split(/\s+/u).at(-1);
    if (!keepsHeight(declarations) || (overflowY !== 'auto' && overflowY !== 'scroll')) continue;
    // @import などの文が規則の前に在る時は、最後の ; の後だけが選び方。
    for (const selector of (rule[1].split(';').at(-1) ?? '').split(',')) {
      const single = /^\.([\w-]+)$/u.exec(selector.trim());
      if (single !== null) classes.push(single[1]);
    }
  }
  return classes;
}

/** 文字と、テンプレートの文字の部分を集める(式の中の文字も)。className の class を読むため。 */
function literalTexts(node: ts.Node): string[] {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node)
    || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) return [node.text];
  const texts: string[] = [];
  ts.forEachChild(node, child => { texts.push(...literalTexts(child)); });
  return texts;
}

/** className に枠の class を持つ JSX の要素の行と、印の有無。 */
function framedElements(path: string, text: string, classes: ReadonlySet<string>): FramedElement[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: FramedElement[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const attributes = node.attributes.properties.filter(ts.isJsxAttribute);
      const named = (name: string) => attributes.find(attribute => attribute.name.getText(source) === name);
      const value = named('className')?.initializer;
      const tokens = value === undefined ? [] : literalTexts(value).flatMap(part => part.split(/\s+/u));
      if (tokens.some(token => classes.has(token))) {
        found.push({ line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, marked: named(MARK) !== undefined });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('巻き取る答えの枠の印(data-scroll-frame)', () => {
  it('製品の CSS で高さを先に取って巻き取る枠の class を className に持つ製品の要素は、どれも印を持つ', () => {
    const roots = sourceRoots();
    const classes = new Set(roots.flatMap(directory => filesUnder(directory, '.css')).flatMap(path => scrollFrameClasses(read(path))));
    expect(classes.size).toBeGreaterThan(0);
    const elements = roots.flatMap(directory => filesUnder(directory, '.tsx')).filter(path => !TEST_SOURCE.test(path)).flatMap(path => {
      const text = read(path);
      return [...classes].some(name => text.includes(name)) ? framedElements(path, text, classes).map(element => ({ path, ...element })) : [];
    });
    expect(elements.length).toBeGreaterThan(0);
    expect(elements.filter(element => !element.marked).map(element => `${element.path}:${String(element.line)}`)).toEqual([]);
  });

  it('枠の class は 1 つの class だけの規則の縮まない・高さ・縦の巻き取りで決め、注・@media・複合の選び方を取り違えない(検査そのものの確かめ)', () => {
    const css = [
      '/* .note { flex: none; height: 1rem; overflow-y: auto; } */',
      '@import "base.css";',
      '.slot { box-sizing: border-box; flex: none; height: min(13rem, 34dvh); overflow-y: auto; }',
      '@media (max-height: 600px) { .short { flex: none; height: 4rem; overflow: hidden scroll; } }',
      '.fixed { flex: 0  0 auto; height: 5rem; overflow-y: auto; }',
      '.noshrink { flex-shrink: 0; height: 5rem; overflow-y: scroll; }',
      '.logical { flex: none; block-size: 5rem; overflow-y: auto; }',
      '.slot--tall { height: 20rem; }',
      '.list { height: 6rem; overflow-y: auto; }',
      '.cap { flex: none; max-height: 6rem; max-block-size: 6rem; overflow-y: auto; }',
      '.wide { flex: none; height: 6rem; overflow-x: auto; }',
      '.panel .nested { flex: none; height: 6rem; overflow-y: auto; }',
    ].join('\n');
    expect(scrollFrameClasses(css).sort()).toEqual(['fixed', 'logical', 'noshrink', 'short', 'slot']);
  });

  it('className の文字・テンプレート・式の中の文字から class を読み、印の無い要素を見つける(検査そのものの確かめ)', () => {
    const tsx = [
      'export const A = () => <div className="slot" data-scroll-frame="">a</div>;',
      "export const B = (tall: boolean) => <div className={`slot${tall ? ' slot--tall' : ''}`} />;",
      'export const C = () => <p className="slot--tall slotted">c</p>;',
      'export const D = (on: boolean) => <span className={on ? "x slot" : "y"} />;',
    ].join('\n');
    expect(framedElements('fixture.tsx', tsx, new Set(['slot']))).toEqual([
      { line: 1, marked: true }, { line: 2, marked: false }, { line: 4, marked: false },
    ]);
  });
});
