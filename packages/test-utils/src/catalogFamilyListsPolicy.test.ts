import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as ts from 'typescript';

/**
 * 規格部品の族の登録の表と、検査(単体・画面検査)が持つ族の一覧・並びを読み比べる。
 * 族を足した束が、画面検査の族の一覧(e2e/tests/aluminumFrameCatalogFlow.ts の FRAME_KINDS)を直し忘れ、
 * 外部検査で初めて落ちた(2026-11-19)。その漏れを、送る前の単体の決まりの検査で落とす。
 *
 * - ほぼ全部の一覧: 検査のファイルの配列(入れ子を含む)のうち、登録の表の族の id か種類の鍵を、すべての族・1 つの分類・
 *   1 つの包み(registry/<包み>.ts)のどれかの 9 割以上(かつ 5 つ以上)持つ配列は、そのどれかの並びと完全に同じでなければならない。
 *   入れ子のうち一番内側の「ほぼ全部」の配列だけを照らす。
 * - 末尾から数える切り出し: `catalogFamilyEntries('<分類>').slice(a, b).map((entry) => entry.id)).toEqual(<期待>)` の期待を、
 *   登録の表のその分類の並びの同じ切り出しと比べる。期待は配列の文字か、同じファイルの `const 名前 = [...]` の id の並び。
 * - 族の表から引く製品のファイル(FAMILY_ID_READERS): 登録の表の族の id と規格部品の種類(STANDARD_CATALOG_ID の値)を、
 *   文字(文字列と、置き換えの無いテンプレート)や表を通さない名前で直書きしない。族の表(familyIds.ts)の宣言から引く。
 * 製品のモジュールは読み込まない(test-utils は製品のパッケージに依存しない)。登録の表もファイルの文字として読む。
 */

const root = fileURLToPath(new URL('../../../', import.meta.url));
const REGISTRY = 'packages/model/src/assembly/catalog/registry.ts';
const SLICE = /catalogFamilyEntries\('([A-Za-z]+)'\)\.slice\((-?\d+)(?:,\s*(-?\d+))?\)\.map\(\(entry\) => entry\.id\)\)\s*\.toEqual\(([^;]+?)\);/gsu;
const NAMED = /^([A-Z][A-Z0-9_]*)\.map\(/u;
const SHARE = 0.9;
const MINIMUM = 5;
const EXCLUDED = new Set(['node_modules', 'dist', 'test-results', 'playwright-report']);

interface FamilyEntry {
  readonly id: string;
  readonly group: string;
  readonly kindKey: string;
  readonly pack: string;
  readonly module: string;
  readonly exportName: string;
}

interface ExpressionSource {
  readonly path: string;
  readonly expression: ts.Expression;
}

interface RegistryImport {
  readonly path: string;
  readonly name: string;
}

interface RegistryModule {
  readonly declarations: ReadonlyMap<string, ts.Expression>;
  readonly imports: ReadonlyMap<string, RegistryImport>;
}

const REGISTRY_DIRECTORY = posix.dirname(REGISTRY);

function registryImportPath(owner: string, specifier: string): string {
  const path = posix.join(posix.dirname(owner), specifier.replace(/\.js$/u, '.ts'));
  if (!specifier.startsWith('.') || !specifier.endsWith('.js') || !path.startsWith(REGISTRY_DIRECTORY + '/')) {
    throw new Error(`登録の表の参照先が不正: ${owner}: ${specifier}`);
  }
  return path;
}

function readRegistryModule(read: (path: string) => string, path: string): RegistryModule {
  const source = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true);
  const declarations = new Map<string, ts.Expression>();
  const imports = new Map<string, RegistryImport>();
  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement) && (statement.declarationList.flags & ts.NodeFlags.Const) !== 0) {
      for (const item of statement.declarationList.declarations) {
        if (!ts.isIdentifier(item.name) || item.initializer === undefined) continue;
        if (declarations.has(item.name.text)) throw new Error(`登録の表の名前が重複: ${path}: ${item.name.text}`);
        declarations.set(item.name.text, item.initializer);
      }
    } else if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const bindings = statement.importClause?.namedBindings;
      if (bindings === undefined || !ts.isNamedImports(bindings) || statement.importClause?.isTypeOnly === true) continue;
      for (const item of bindings.elements.filter(item => !item.isTypeOnly)) {
        imports.set(item.name.text, {
          path: statement.moduleSpecifier.text, name: (item.propertyName ?? item.name).text,
        });
      }
    }
  }
  return { declarations, imports };
}

function catalogTestImports(file: string, text: string): ReadonlySet<string> {
  const parsed = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  return new Set(parsed.statements.flatMap(statement => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) return [];
    const specifier = statement.moduleSpecifier.text;
    return specifier.startsWith('./') ? [posix.join(posix.dirname(file), specifier.replace(/\.js$/u, '.ts'))] : [];
  }));
}

function loadedFamily(node: ts.VariableDeclaration): ts.CallExpression | null {
  if (!ts.isIdentifier(node.name) || node.initializer === undefined || (node.parent.flags & ts.NodeFlags.Const) === 0) return null;
  const value = bareExpression(node.initializer);
  if (!ts.isCallExpression(value) || !ts.isPropertyAccessExpression(value.expression)
      || value.expression.name.text !== 'loaded' || !ts.isIdentifier(value.expression.expression)
      || value.expression.expression.text !== 'PRODUCT_CATALOG_REGISTRY' || value.arguments.length !== 1) return null;
  return value;
}

function directBindings(block: ts.Block): ts.VariableDeclaration[] {
  return block.statements.flatMap(statement => ts.isVariableStatement(statement)
    ? [...statement.declarationList.declarations] : []);
}

function literalBefore(block: ts.Block, name: string, at: ts.Node): string | null {
  const matches = directBindings(block).filter(declaration => ts.isIdentifier(declaration.name) && declaration.name.text === name);
  if (matches.length !== 1 || matches[0].pos >= at.pos || (matches[0].parent.flags & ts.NodeFlags.Const) === 0) return null;
  const value = matches[0].initializer;
  return value !== undefined && ts.isStringLiteral(value) ? value.text : null;
}

function hasDirectRows(block: ts.Block, symbol: string, at: ts.Node): boolean {
  const references = (node: ts.Node): boolean => {
    if (ts.isFunctionLike(node) || ts.isBlock(node)) return false;
    return ts.isPropertyAccessExpression(node) && node.name.text === 'rows'
      && ts.isIdentifier(node.expression) && node.expression.text === symbol || ts.forEachChild(node, references) === true;
  };
  return directBindings(block).filter(declaration => ts.isIdentifier(declaration.name) && declaration.name.text === symbol).length === 1
    && block.statements.some(statement => statement.pos > at.end && references(statement));
}

/** A registry-based Oracle must read rows from the very same local family binding. */
function namedRegistryRowReads(test: { readonly name: string; readonly text: string }): ReadonlySet<string> {
  const parsed = ts.createSourceFile(test.name, test.text, ts.ScriptTarget.Latest, true);
  const identities = new Set<string>();
  function visit(node: ts.Node): void {
    if (ts.isBlock(node)) {
      for (const declaration of directBindings(node)) {
        const loader = loadedFamily(declaration);
        if (loader === null) continue;
        const argument = loader.arguments[0];
        const identity = ts.isStringLiteral(argument) ? argument.text
          : ts.isIdentifier(argument) ? literalBefore(node, argument.text, declaration) : null;
        if (identity !== null && hasDirectRows(node, declaration.name.getText(parsed), declaration)) identities.add(identity);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  return identities;
}

/** The existing disc-spring reader contains a separate independent axial/radial section assertion. */
function readsDiscSpringSection(test: { readonly name: string; readonly text: string }, family: FamilyEntry): boolean {
  if (test.name !== 'discSpringCatalog.test.ts' || family.id !== 'disc-spring-catalog') return false;
  const parsed = ts.createSourceFile(test.name, test.text, ts.ScriptTarget.Latest, true);
  const required = new Set([
    'expect(Math.min(...radial)).toBe(innerDiameter)',
    'expect(Math.max(...radial)).toBe(outerDiameter)',
    'expect(Math.max(...axial)).toBe(freeHeight)',
    'expect(Math.abs(run * axialWall - rise * radialWall) / Math.hypot(run, rise)).toBeCloseTo(thickness, 12)',
  ]);
  function visit(node: ts.Node): void {
    if (ts.isCallExpression(node)) required.delete(node.getText(parsed));
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  return required.size === 0;
}

function bareExpression(expression: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression)) {
    expression = expression.expression;
  }
  return expression;
}

type RegistryResolver = (source: ExpressionSource, trail?: readonly string[]) => ExpressionSource;

function makeRegistryResolver(read: (path: string) => string): RegistryResolver {
  const cache = new Map<string, RegistryModule>();
  const resolve: RegistryResolver = ({ path, expression }, trail = []) => {
    const node = bareExpression(expression);
    const identity = `${path}:${node.pos}:${node.end}`;
    if (trail.includes(identity)) throw new Error(`登録の表の循環参照: ${path}: ${node.getText()}`);
    if (ts.isPropertyAccessExpression(node)) {
      const fields = registryProperties({ path, expression: node.expression }, resolve, [...trail, identity]);
      const field = fields.get(node.name.text);
      if (field === undefined) throw new Error(`登録の表の欄が無い: ${path}: ${node.getText()}`);
      return resolve(field, [...trail, identity]);
    }
    if (!ts.isIdentifier(node)) return { path, expression: node };
    const module = cache.get(path) ?? readRegistryModule(read, path);
    cache.set(path, module);
    const imported = module.imports.get(node.text);
    const target = imported === undefined ? path : registryImportPath(path, imported.path);
    const owner = cache.get(target) ?? readRegistryModule(read, target);
    cache.set(target, owner);
    const value = owner.declarations.get(imported?.name ?? node.text);
    if (value === undefined) throw new Error(`登録の表の値が無い: ${target}: ${node.text}`);
    return resolve({ path: target, expression: value }, [...trail, identity]);
  };
  return resolve;
}

function registryProperties(source: ExpressionSource, resolve: RegistryResolver, trail: readonly string[] = []) {
  const { path, expression } = resolve(source, trail);
  const identity = `${path}:${expression.pos}:${expression.end}`;
  if (trail.includes(identity) || !ts.isObjectLiteralExpression(expression)) throw new Error(`登録の表の項目を読めない: ${path}`);
  const fields = new Map<string, ExpressionSource>();
  for (const item of expression.properties) {
    const values = ts.isSpreadAssignment(item)
      ? registryProperties({ path, expression: item.expression }, resolve, [...trail, identity])
      : registryProperty(path, item);
    for (const [name, value] of values) {
      if (fields.has(name)) throw new Error(`登録の表の欄が重複: ${path}: ${name}`);
      fields.set(name, value);
    }
  }
  return fields;
}

function registryProperty(path: string, item: ts.ObjectLiteralElementLike): [string, ExpressionSource][] {
  if (ts.isShorthandPropertyAssignment(item)) return [[item.name.text, { path, expression: item.name }]];
  if (!ts.isPropertyAssignment(item) || (!ts.isIdentifier(item.name) && !ts.isStringLiteral(item.name))) {
    throw new Error(`登録の表の欄を読めない: ${path}: ${item.getText()}`);
  }
  return [[item.name.text, { path, expression: item.initializer }]];
}

function registryRows(source: ExpressionSource, resolve: RegistryResolver, trail: readonly string[] = []): ExpressionSource[] {
  const { path, expression } = resolve(source, trail);
  const identity = `${path}:${expression.pos}:${expression.end}`;
  if (trail.includes(identity) || !ts.isArrayLiteralExpression(expression) || expression.elements.length === 0) {
    throw new Error(`登録の表の包みを読めない: ${path}`);
  }
  return expression.elements.flatMap(element => ts.isSpreadElement(element)
    ? registryRows({ path, expression: element.expression }, resolve, [...trail, identity])
    : [{ path, expression: element }]);
}

function registryValue(fields: ReadonlyMap<string, ExpressionSource>, owner: string, name: string): ExpressionSource {
  const value = fields.get(name);
  if (value === undefined) throw new Error(`登録の表に必須欄が無い: ${owner}: ${name}`);
  return value;
}

function rootFamilyExport(expression: ts.Expression): ts.PropertyAccessExpression | null {
  let leaf = bareExpression(expression);
  if (ts.isCallExpression(leaf)) leaf = bareExpression(leaf.expression);
  while (ts.isPropertyAccessExpression(leaf)
      || (ts.isElementAccessExpression(leaf) && ts.isStringLiteral(leaf.argumentExpression))) {
    const receiver = bareExpression(leaf.expression);
    if (ts.isAwaitExpression(receiver)) return ts.isPropertyAccessExpression(leaf) ? leaf : null;
    leaf = receiver;
  }
  return null;
}

function readRegistryEntry(row: ExpressionSource, pack: string, resolve: RegistryResolver): FamilyEntry {
  const fields = registryProperties(row, resolve);
  const label = (name: string): string => {
    const value = resolve(registryValue(fields, row.path, name)).expression;
    if (!ts.isStringLiteral(value) || value.text === '') throw new Error(`登録の表の値を読めない: ${row.path}: ${name}`);
    return value.text;
  };
  const loader = resolve(registryValue(fields, row.path, 'load')).expression;
  const leaf = ts.isArrowFunction(loader) && !ts.isBlock(loader.body) ? rootFamilyExport(loader.body) : null;
  const waiting = leaf === null ? null : bareExpression(leaf.expression);
  const imported = waiting !== null && ts.isAwaitExpression(waiting) ? bareExpression(waiting.expression) : null;
  const specifier = imported !== null && ts.isCallExpression(imported) && imported.expression.kind === ts.SyntaxKind.ImportKeyword
    && imported.arguments.length === 1 ? imported.arguments[0] : null;
  if (leaf === null || specifier === null || !ts.isStringLiteral(specifier)) {
    throw new Error(`登録の表の遅延読込を読めない: ${row.path}`);
  }
  const path = registryImportPath(row.path, specifier.text);
  if (!path.startsWith(FAMILIES_DIR + '/')) throw new Error(`登録の表の族の実体が無い: ${path}`);
  return { id: label('id'), group: label('group'), kindKey: label('kindKey'), pack,
    module: posix.relative(FAMILIES_DIR, path).replace(/\.ts$/u, ''), exportName: leaf.name.text };
}

/** Follow the actual source declarations and local spreads without loading product modules. */
function registryEntries(read: (path: string) => string): FamilyEntry[] {
  const { declarations } = readRegistryModule(read, REGISTRY);
  const resolve = makeRegistryResolver(read);
  const registry = declarations.get('PRODUCT_CATALOG_REGISTRY');
  if (registry === undefined || !ts.isCallExpression(registry) || !ts.isIdentifier(registry.expression)
      || registry.expression.text !== 'createCatalogRegistry' || registry.arguments.length !== 1) {
    throw new Error('登録口の並びを読めない');
  }
  const argument = bareExpression(registry.arguments[0]);
  if (!ts.isArrayLiteralExpression(argument) || argument.elements.length === 0) throw new Error('登録口の包みを読めない');
  const entries = argument.elements.flatMap(pack => {
    if (!ts.isSpreadElement(pack)) throw new Error(`登録口の包みが不正: ${pack.getText()}`);
    const source = resolve({ path: REGISTRY, expression: pack.expression });
    return registryRows(source, resolve).map(row => readRegistryEntry(row, posix.basename(source.path, '.ts'), resolve));
  });
  const ids = new Set<string>();
  for (const entry of entries) {
    if (ids.has(entry.id)) throw new Error(`登録の表の族 ID が重複: ${entry.id}`);
    ids.add(entry.id);
  }
  return entries;
}

interface ArraySpan { readonly start: number; readonly end: number; readonly literals: readonly string[] }
interface Target { readonly name: string; readonly order: readonly string[] }
interface Findings { readonly checked: string[]; readonly failures: string[] }

/** `/` が正規表現の始まりに立つ所か(直前の空白でない文字が演算子・括弧の開き・区切り、または行の頭)。 */
function regexAllowed(text: string, index: number): boolean {
  let before = index - 1;
  while (before >= 0 && (text[before] === ' ' || text[before] === '\t')) before -= 1;
  return before < 0 || '(,=:[!&|?{};+-*%<>~^\n'.includes(text[before]);
}

/** 正規表現の文字の終わりの次の位置(角括弧の中の / と逆斜線の後の 1 文字は終わりに数えない)。行の内で閉じなければ割り算とみる。 */
function regexEnd(text: string, index: number): number {
  let position = index + 1;
  let inClass = false;
  while (position < text.length && text[position] !== '\n') {
    const char = text[position];
    if (char === '\\') { position += 2; continue; }
    if (char === '[') inClass = true;
    else if (char === ']') inClass = false;
    else if (char === '/' && !inClass) return position + 1;
    position += 1;
  }
  return index + 1;
}

/** 配列の文字の範囲と、その中(入れ子を含む)の文字列の並び。文字列・注釈・正規表現の中の括弧は数えない。 */
function arraySpans(text: string): ArraySpan[] {
  const spans: ArraySpan[] = [];
  const stack: { start: number; literals: string[] }[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (text.startsWith('//', index)) {
      const end = text.indexOf('\n', index);
      index = end < 0 ? text.length : end;
    } else if (text.startsWith('/*', index)) {
      const end = text.indexOf('*/', index + 2);
      index = end < 0 ? text.length : end + 2;
    } else if (char === '/' && regexAllowed(text, index)) {
      index = regexEnd(text, index);
    } else if (char === '\'' || char === '"' || char === '`') {
      let end = index + 1;
      while (end < text.length && text[end] !== char) end += text[end] === '\\' ? 2 : 1;
      const literal = text.slice(index + 1, end);
      for (const open of stack) open.literals.push(literal);
      index = end + 1;
    } else {
      if (char === '[') stack.push({ start: index, literals: [] });
      else if (char === ']') {
        const open = stack.pop();
        if (open !== undefined) spans.push({ start: open.start, end: index, literals: open.literals });
      }
      index += 1;
    }
  }
  return spans;
}

/** 「ほぼ全部」を量る相手: すべての族・分類ごと・包みごと(どれも登録の表の並び)。 */
function targetsOf(entries: readonly FamilyEntry[], pick: (entry: FamilyEntry) => string): Target[] {
  const targets: Target[] = [{ name: 'すべての族', order: entries.map(pick) }];
  for (const [label, by] of [['分類', (entry: FamilyEntry) => entry.group], ['包み', (entry: FamilyEntry) => entry.pack]] as const) {
    for (const name of [...new Set(entries.map(by))]) {
      targets.push({ name: `${label} ${name}`, order: entries.filter((entry) => by(entry) === name).map(pick) });
    }
  }
  return targets;
}

/** ほぼ全部の一覧なら、合う相手か、一番近い相手(合わない)。どの相手にも「ほぼ全部」でなければ undefined。 */
function judge(values: readonly string[], targets: readonly Target[]): { readonly matched: boolean; readonly target: Target } | undefined {
  const unique = new Set(values);
  let nearest: { readonly share: number; readonly target: Target } | undefined;
  for (const target of targets) {
    const overlap = target.order.filter((value) => unique.has(value)).length;
    if (overlap < Math.max(MINIMUM, SHARE * target.order.length)) continue;
    if (values.length === target.order.length && values.every((value, index) => value === target.order[index])) {
      return { matched: true, target };
    }
    const share = overlap / target.order.length;
    if (nearest === undefined || share > nearest.share) nearest = { share, target };
  }
  return nearest === undefined ? undefined : { matched: false, target: nearest.target };
}

function lineOf(text: string, position: number): number {
  return text.slice(0, position).split('\n').length;
}

/** ほぼ全部の一覧を照らす。合った物は checked に、外れは failures に足す。 */
function checkLists(path: string, text: string, entries: readonly FamilyEntry[], findings: Findings): void {
  const spans = arraySpans(text);
  for (const [label, pick] of [['族の id', (entry: FamilyEntry) => entry.id], ['種類の鍵', (entry: FamilyEntry) => entry.kindKey]] as const) {
    const known = new Set(entries.map(pick));
    const targets = targetsOf(entries, pick);
    const candidates = spans.flatMap((span) => {
      const values = span.literals.filter((literal) => known.has(literal));
      const verdict = values.length > 0 ? judge(values, targets) : undefined;
      return verdict === undefined ? [] : [{ span, values, verdict }];
    });
    for (const { span, values, verdict } of candidates) {
      if (candidates.some((other) => other.span.start > span.start && other.span.end < span.end)) continue;
      const place = `${path}:${lineOf(text, span.start)} ${label}(${verdict.target.name})`;
      if (verdict.matched) { findings.checked.push(place); continue; }
      const missing = verdict.target.order.filter((value) => !values.includes(value));
      const extra = values.filter((value) => !verdict.target.order.includes(value));
      findings.failures.push(`${place}: ${values.length} 個 / 登録 ${verdict.target.order.length} 個。無い ${missing.join(', ')} 多い ${extra.join(', ')}`);
    }
  }
}

/** 期待の文字(配列の文字か、同じファイルの `const 名前 = [...]` の名前)から、族の id の並びを読む。読めなければ undefined。 */
function expectedIds(text: string, expectation: string, ids: ReadonlySet<string>): string[] | undefined {
  let source = expectation;
  const named = NAMED.exec(expectation);
  if (named !== null) {
    const definition = new RegExp(`const ${named[1]}\\b[^=]*=\\s*\\[`, 'u').exec(text);
    if (definition === null) return undefined;
    const begin = definition.index + definition[0].length - 1;
    const outer = arraySpans(text.slice(begin)).find((span) => span.start === 0);
    if (outer === undefined) return undefined;
    source = text.slice(begin, begin + outer.end + 1);
  } else if (!expectation.startsWith('[')) return undefined;
  const outer = arraySpans(source).find((span) => span.start === 0);
  return outer?.literals.filter((literal) => ids.has(literal));
}

/** 末尾から数える切り出しの期待を、登録の表の同じ切り出しと比べる。 */
function checkSlices(path: string, text: string, entries: readonly FamilyEntry[], findings: Findings): void {
  const ids = new Set(entries.map((entry) => entry.id));
  for (const match of text.matchAll(SLICE)) {
    const order = entries.filter((entry) => entry.group === match[1]).map((entry) => entry.id);
    const actual = match[3] === undefined ? order.slice(Number(match[2])) : order.slice(Number(match[2]), Number(match[3]));
    const expected = expectedIds(text, match[4].trim(), ids);
    const range = match[3] === undefined ? match[2] : match[2] + ', ' + match[3];
    const place = `${path}:${lineOf(text, match.index ?? 0)} slice(${range})`;
    if (expected === undefined) findings.failures.push(`${place}: 期待を読めない`);
    else if (expected.join(',') === actual.join(',')) findings.checked.push(place);
    else findings.failures.push(`${place}: 期待 ${expected.join(', ')} / 登録の表 ${actual.join(', ')}`);
  }
}

function testFiles(directory: string, pattern: RegExp): string[] {
  if (!existsSync(resolve(root, directory))) return [];
  return readdirSync(resolve(root, directory), { withFileTypes: true }).flatMap((entry) => {
    const path = posix.join(directory, entry.name);
    if (entry.isDirectory()) return EXCLUDED.has(entry.name) ? [] : testFiles(path, pattern);
    return entry.isFile() && pattern.test(entry.name) ? [path] : [];
  });
}

function sourceTestFiles(): string[] {
  const roots = ['packages', 'apps'].flatMap((group) => readdirSync(resolve(root, group), { withFileTypes: true })
    .filter((entry) => entry.isDirectory()).map((entry) => posix.join(group, entry.name, 'src')));
  return [...testFiles('e2e/tests', /\.ts$/u), ...roots.flatMap((directory) => testFiles(directory, /\.test\.tsx?$/u))].sort();
}

function audit(read: (path: string) => string, paths: readonly string[]): Findings {
  const entries = registryEntries(read);
  const findings: Findings = { checked: [], failures: [] };
  for (const path of paths) {
    const text = read(path);
    checkLists(path, text, entries, findings);
    checkSlices(path, text, entries, findings);
  }
  return findings;
}

const FAMILIES_DIR = 'packages/model/src/assembly/catalog/families';
const EXPORTED_FAMILY = /^export const ([A-Z][A-Z0-9_]*_FAMIL(?:Y|IES))\b/gmu;
/**
 * 独立の読みの表(*Oracle*.test.ts が読む fixture)を持たない族と、その理由(P2)。読みの表を足した時は、ここから消す。
 * 登録の表に無い id を書くと落ちる(書き損じを残さない)。
 */
const NO_READING_TABLE: ReadonlyMap<string, string> = new Map([
  ['compression-spring', '線径・中心径・自由長・巻数を入れる族'],
  ['oil-seal-specified', '内径・外径・幅を入れる族'],
  ['shaft-collar-specified', '内径・外径・幅を入れる族'],
  ['linear-shaft-specified', '軸径・長さを入れる族'],
  ['t-slot-frame-specified', '断面の寸法を入れる族'],
  ['angle-bracket-specified', '寸法を入れる族'],
  ['join-plate-specified', '寸法を入れる族'],
  ['slot-nut-specified', '寸法を入れる族'],
  ['t-slot-frame-series', '製造元の寸法に合わせた系列。独立の読みの表が無い(今の状態のまま)'],
  ['spur-gear-specified', 'モジュール・歯数・圧力角・歯幅を入れる族'],
  ['helical-gear-specified', 'モジュール・歯数・圧力角・歯幅を入れる族'],
  ['rack-gear-specified', 'モジュール・歯数・圧力角・歯幅を入れる族'],
]);

function mentions(text: string, word: string): boolean {
  return new RegExp(`\\b${word}\\b`, 'u').test(text);
}

/**
 * 族の検査の網羅(P2)。(A) 本体のファイル(families の下)が書き出す族は、全部登録の表にある(登録の表から消し忘れ・足し忘れを止める)。
 * (B) 登録の表の族は、(i) 書き出しの名前か、それを作る関数の名前を、行を読む families の検査のどれかが持ち、
 * (ii) 本体か、本体が読む同じフォルダーのファイル(行の表)を、独立の読みの検査(*Oracle*.test.ts)のどれかが読む。
 * 製品のモジュールは読み込まない(ファイルの文字として読む)。
 */
function coverage(read: (path: string) => string, list: (directory: string) => readonly string[],
  exempt: ReadonlyMap<string, string>): string[] {
  const entries = registryEntries(read);
  const failures: string[] = [];
  const ids = new Set(entries.map((entry) => entry.id));
  for (const id of exempt.keys()) if (!ids.has(id)) failures.push(`読みの表の無い族の例外 ${id} が登録の表に無い`);
  const names = list(FAMILIES_DIR).filter((name) => name.endsWith('.ts'));
  const tests = names.filter((name) => name.endsWith('.test.ts')).map((name) => ({ name, text: read(`${FAMILIES_DIR}/${name}`) }));
  const oracles = tests.filter((test) => test.name.includes('Oracle'));
  const registered = new Set(entries.map(entry => `${entry.module}.ts:${entry.exportName}`));
  const directRows = new Map(tests.map(test => [test.name, namedRegistryRowReads(test)]));
  const oracleImports = new Map(oracles.map(test => [test.name, catalogTestImports(test.name, test.text)]));
  for (const name of names.filter((candidate) => !/\.(test|testSupport|fixture)\./u.test(candidate))) {
    for (const match of read(`${FAMILIES_DIR}/${name}`).matchAll(EXPORTED_FAMILY)) {
      if (!registered.has(`${name}:${match[1]}`)) failures.push(`${FAMILIES_DIR}/${name} の ${match[1]} が登録の表に無い`);
    }
  }
  for (const source of entries) {
    if (exempt.has(source.id)) continue;
    const body = read(`${FAMILIES_DIR}/${source.module}.ts`);
    const factory = new RegExp(`^export const ${source.exportName}\\b[^=]*=\\s*([A-Za-z][A-Za-z0-9_]*)\\(`, 'mu').exec(body)?.[1];
    const words = factory === undefined ? [source.exportName] : [source.exportName, factory];
    if (!tests.some(test => (test.text.includes('.rows') && words.some(word => mentions(test.text, word)))
      || directRows.get(test.name)?.has(source.id))) {
      failures.push(`${source.id}: ${words.join(' か ')} の行を読む検査が無い`);
    }
    const file = source.module + '.ts';
    const local = new Set([file, ...catalogTestImports(file, body)]);
    if (!oracles.some(test => directRows.get(test.name)?.has(source.id)
        || [...local].some(module => oracleImports.get(test.name)?.has(module)))
        && !tests.some(test => readsDiscSpringSection(test, source))) {
      failures.push(`${source.id}: ${source.module} かそれが読む行の表を読む独立の読みの検査が無い`);
    }
  }
  return failures;
}

interface FixtureFamily {
  readonly id: string;
  readonly module: string;
  readonly exportName: string;
}

interface FixturePack {
  readonly name: string;
  readonly group: string;
  readonly families: readonly FixtureFamily[];
}

/** Both fixtures use the same imported const arrays that the production reader requires. */
function registryFixtureFiles(packs: readonly FixturePack[]): Readonly<Record<string, string>> {
  const imports: string[] = [];
  const spreads: string[] = [];
  const files: Record<string, string> = {};
  for (const { name, group, families } of packs) {
    const symbol = name.toUpperCase() + '_CATALOG_FAMILIES';
    imports.push("import { " + symbol + " } from './registry/" + name + ".js';");
    spreads.push('...' + symbol);
    files[REGISTRY_DIRECTORY + '/registry/' + name + '.ts'] = [
      'export const ' + symbol + ' = [',
      ...families.map(({ id, module, exportName }) =>
        "{ id: '" + id + "', group: '" + group + "', kindKey: 'kind." + id
        + "', load: async () => (await import('../families/" + module + ".js'))." + exportName + ' },'),
      '];',
    ].join('\n');
  }
  files[REGISTRY] = [
    ...imports, 'export const PRODUCT_CATALOG_REGISTRY = createCatalogRegistry([' + spreads.join(', ') + ']);',
  ].join('\n');
  return files;
}

/** 族の id と規格部品の種類の宣言(族の表)。 */
const FAMILY_ID_TABLE = 'packages/model/src/assembly/catalog/familyIds.ts';
/** 族の id・規格部品の種類を、族の表の宣言から引く画面と組立の層のファイル。 */
const FAMILY_ID_READERS = [
  'packages/ui/src/assembly/catalogDimensionFocus.ts',
  'packages/ui/src/assembly/catalogFamilyGroups.tsx',
  'packages/ui/src/assembly/mechanicalMount.ts',
  'packages/ui/src/assembly/mountReleasedComponent.ts',
  'packages/ui/src/assembly/standardPartPicker.ts',
  'packages/ui/src/viewport/createAssemblyLayer.ts',
];

/** 族の表の STANDARD_CATALOG_ID の値(規格部品の種類)。表を読めなければ投げる(0 件のまま素通りしない)。 */
function standardCatalogIds(text: string): string[] {
  const source = ts.createSourceFile(FAMILY_ID_TABLE, text, ts.ScriptTarget.Latest, true);
  const initializer = source.statements.filter(ts.isVariableStatement)
    .flatMap((statement) => [...statement.declarationList.declarations])
    .find((item) => ts.isIdentifier(item.name) && item.name.text === 'STANDARD_CATALOG_ID')?.initializer;
  const table = initializer === undefined ? undefined : bareExpression(initializer);
  if (table === undefined || !ts.isObjectLiteralExpression(table) || table.properties.length === 0) {
    throw new Error(`規格部品の種類の表を読めない: ${FAMILY_ID_TABLE}`);
  }
  return table.properties.map((property) => {
    if (!ts.isPropertyAssignment(property) || !ts.isStringLiteral(property.initializer)) {
      throw new Error(`規格部品の種類の値を読めない: ${FAMILY_ID_TABLE}: ${property.getText(source)}`);
    }
    return property.initializer.text;
  });
}

/** 族の表の宣言の名前。`表.鍵` の鍵は、表から引く書き方なので数えない。 */
const FAMILY_ID_TABLE_NAMES: ReadonlySet<string> = new Set(['CATALOG_FAMILY_ID', 'STANDARD_CATALOG_ID']);

/** 族の表の宣言を引く `表.鍵` の鍵か(型の位置の `typeof 表.鍵` を含む)。 */
function familyTableKey(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent)) {
    return parent.name === node && ts.isIdentifier(parent.expression) && FAMILY_ID_TABLE_NAMES.has(parent.expression.text);
  }
  return ts.isQualifiedName(parent) && parent.right === node && ts.isIdentifier(parent.left)
    && FAMILY_ID_TABLE_NAMES.has(parent.left.text);
}

/**
 * 族の id・規格部品の種類を直書きした場所: 文字(文字列と、置き換えの無いテンプレート)と、族の表を通さない名前
 * (`CHOICES.hexBolt` の hexBolt など)。注釈は数えない。
 */
function hardcodedFamilyIds(path: string, text: string, ids: ReadonlySet<string>): string[] {
  const kind = path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    const literal = ts.isStringLiteralLike(node) && ids.has(node.text);
    const name = ts.isIdentifier(node) && ids.has(node.text) && !familyTableKey(node);
    if (literal || name) {
      found.push(`${path}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1} ${node.getText(source)}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('規格部品の族の一覧と登録の表', () => {
  it('検査が持つ族のほぼ全部の一覧と末尾から数える切り出しは、登録の表の並びと同じ', () => {
    const findings = audit((path) => readFileSync(resolve(root, path), 'utf8'), sourceTestFiles());
    expect(findings.failures).toEqual([]);
    // 族を足す時に直していた 4 本は、族の一覧を登録の表から導く形へ直した。手で写した一覧と位置の切り出しを戻していない事。
    // (登録の表を読めない時は registryEntries が投げるので、0 件のまま素通りしない。)
    const files = new Set(findings.checked.map((place) => place.slice(0, place.indexOf(':'))));
    expect(['e2e/tests/aluminumFrameCatalogFlow.ts', 'packages/model/src/assembly/catalog/catalogItem.test.ts',
      'packages/ui/src/assembly/CatalogFamilyPicker.test.tsx', 'packages/ui/src/assembly/frameCatalogChoices.test.ts']
      .filter((path) => files.has(path))).toEqual([]);
  });

  // 分類 frame の 10 族(包み ka)と分類 pipe の 1 族(包み kb)。9 割は 9 族。
  const FRAME = ['a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9'];
  const fixtureFamily = (id: string): FixtureFamily => ({ id, module: 'fixture', exportName: 'FIXTURE_FAMILY' });
  const listFiles = registryFixtureFiles([
    { name: 'ka', group: 'frame', families: FRAME.map(fixtureFamily) },
    { name: 'kb', group: 'pipe', families: [fixtureFamily('b1')] },
  ]);
  const fixture = (test: string): ((path: string) => string) => path => listFiles[path] ?? test;
  // 入れ子の文字の型(テンプレートの中のテンプレート)を書かない(この検査が自分のファイルも読むので、読みを易しく保つ)。
  const list = (names: readonly string[]): string => '[' + names.map((name) => "'" + name + "'").join(', ') + ']';
  // 切り出しの呼び出しの文字は、つないで作る(この検査が自分のファイルの文字を本物の切り出しと読まないため)。
  const entriesCall = 'catalogFamily' + 'Entries';

  it('自己試験: ほぼ全部の一覧に 1 つ足りない・並びが違うは外れ、9 割に届かない一覧と同じ並びは外れない', () => {
    const pairs = FRAME.slice(0, 9).map((name) => `['${name}', 'kind.${name}']`).join(', ');
    expect(audit(fixture(`const KINDS = [${pairs}];`), ['x.test.ts']).failures).toEqual([
      'x.test.ts:1 族の id(分類 frame): 9 個 / 登録 10 個。無い a9 多い ',
      'x.test.ts:1 種類の鍵(分類 frame): 9 個 / 登録 10 個。無い kind.a9 多い ',
    ]);
    const swapped = ['a0', 'a1', 'a3', 'a2', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9'];
    expect(audit(fixture(`expect(ids).toEqual(${list(swapped)});`), ['x.test.ts']).failures).toHaveLength(1);
    expect(audit(fixture(`ensure(${list(FRAME.slice(0, 3))});\nexpect(ids).toEqual(${list([...FRAME, 'b1'])});`), ['x.test.ts']))
      .toEqual({ checked: ['x.test.ts:2 族の id(すべての族)'], failures: [] });
  });

  it('自己試験: 末尾から数える切り出しは、配列の文字と名前の付いた並びの両方を登録の表と比べる', () => {
    const text = [
      "const LAST = [['a8', 'hint'], ['a9', 'hint']] as const;",
      'expect(' + entriesCall + "('frame').slice(-2).map((entry) => entry.id)).toEqual(LAST.map(([id]) => id));",
      'expect(' + entriesCall + "('frame').slice(-3, -1).map((entry) => entry.id)).toEqual(['a7', 'a9']);",
    ].join('\n');
    expect(audit(fixture(text), ['x.test.ts'])).toEqual({ checked: ['x.test.ts:2 slice(-2)'],
      failures: ['x.test.ts:3 slice(-3, -1): 期待 a7, a9 / 登録の表 a7, a8'] });
  });

  it('自己試験: 正規表現・注釈・文字列の中の括弧と引用符で、配列の切れ目を誤らない', () => {
    const text = [
      `const quote = /['"[]/u; // ${list(FRAME.slice(0, 9))}`,
      "const words = '[not an array';",
      `expect(ids).toEqual(${list(FRAME)});`,
    ].join('\n');
    expect(audit(fixture(text), ['x.test.ts'])).toEqual({ checked: ['x.test.ts:3 族の id(分類 frame)'], failures: [] });
  });

  it('規格部品の族は、本体の書き出しが全部登録の表にあり、登録の表の族は全部、行を読む検査と独立の読みの検査に照らされる', () => {
    const read = (path: string): string => readFileSync(resolve(root, path), 'utf8');
    expect(coverage(read, (directory) => readdirSync(resolve(root, directory)), NO_READING_TABLE)).toEqual([]);
  });

  // 仮の本体のファイル: alpha は行の表 alphaRows を読み、beta は作る関数 createBeta で作る。
  const coverageFiles: Readonly<Record<string, string>> = {
    ...registryFixtureFiles([{ name: 'ka', group: 'frame', families: [
      { id: 'alpha', module: 'alpha', exportName: 'ALPHA_FAMILY' },
      { id: 'beta', module: 'beta', exportName: 'BETA_FAMILY' },
    ] }]),
    [`${FAMILIES_DIR}/alpha.ts`]: "import { ALPHA_RECORDS } from './alphaRows.js';\nexport const ALPHA_FAMILY = createAlpha(ALPHA_RECORDS);",
    [`${FAMILIES_DIR}/alphaOracle.test.ts`]: "import { ALPHA_RECORDS } from './alphaRows.js';",
    [`${FAMILIES_DIR}/alpha.test.ts`]: 'expect(ALPHA_FAMILY.rows).not.toEqual([]);',
    [`${FAMILIES_DIR}/beta.ts`]: 'export const BETA_FAMILY: Family = createBeta(ROWS);',
    [`${FAMILIES_DIR}/betaOracle.test.ts`]: "import { ROWS } from './beta.js';",
    [`${FAMILIES_DIR}/beta.test.ts`]: 'expect(createBeta(RECORDS).rows).not.toEqual([]);',
  };
  const coverageOf = (files: Readonly<Record<string, string>>, exempt: ReadonlyMap<string, string> = new Map()): string[] =>
    coverage((path) => files[path] ?? '', (directory) => Object.keys(files)
      .filter((path) => path.startsWith(`${directory}/`)).map((path) => path.slice(directory.length + 1)), exempt);
  const without = (name: string): Readonly<Record<string, string>> =>
    Object.fromEntries(Object.entries(coverageFiles).filter(([path]) => path !== `${FAMILIES_DIR}/${name}`));

  it('自己試験: 族の網羅は、行を読む検査・独立の読みの検査・登録の表の足し忘れ・例外の書き損じを外れにする', () => {
    expect(coverageOf(coverageFiles)).toEqual([]);
    expect(coverageOf(without('alpha.test.ts'))).toEqual(['alpha: ALPHA_FAMILY か createAlpha の行を読む検査が無い']);
    expect(coverageOf(without('betaOracle.test.ts'))).toEqual(['beta: beta かそれが読む行の表を読む独立の読みの検査が無い']);
    expect(coverageOf(without('betaOracle.test.ts'), new Map([['beta', '理由'], ['gamma', '理由']])))
      .toEqual(['読みの表の無い族の例外 gamma が登録の表に無い']);
    expect(coverageOf({ ...coverageFiles, [`${FAMILIES_DIR}/gamma.ts`]: 'export const GAMMA_FAMILY = createGamma(ROWS);' }))
      .toEqual([`${FAMILIES_DIR}/gamma.ts の GAMMA_FAMILY が登録の表に無い`]);
  });

  it('族の表から引く画面と組立のファイルは、族の id と規格部品の種類を直書きしない', () => {
    const read = (path: string): string => readFileSync(resolve(root, path), 'utf8');
    const ids = new Set([...registryEntries(read).map((entry) => entry.id), ...standardCatalogIds(read(FAMILY_ID_TABLE))]);
    expect(FAMILY_ID_READERS.flatMap((path) => hardcodedFamilyIds(path, read(path), ids))).toEqual([]);
  });

  it('自己試験: 直書きの族の id と種類は拾い、表から引く書き方・注釈・違う文字は拾わない', () => {
    const text = [
      "const RADIAL = new Set(['a0', CATALOG_FAMILY_ID.a1, CATALOG_FAMILY_ID.hexBolt]);",
      '// a0 と hexBolt は注釈の中',
      "const choices = source.catalog === `hexBolt` ? CHOICES[STANDARD_CATALOG_ID.hexBolt] : CHOICES.hexBolt;",
      "type Bolt = typeof STANDARD_CATALOG_ID.hexBolt | 'a0-extra';",
      '<option value="a0">{label}</option>;',
    ].join('\n');
    expect(hardcodedFamilyIds('x.tsx', text, new Set(['a0', 'hexBolt'])))
      .toEqual(["x.tsx:1 'a0'", 'x.tsx:3 `hexBolt`', 'x.tsx:3 hexBolt', 'x.tsx:5 "a0"']);
    expect(standardCatalogIds("export const STANDARD_CATALOG_ID = { hexBolt: 'hexBolt', channel: 'channel' } as const satisfies Table;"))
      .toEqual(['hexBolt', 'channel']);
    expect(() => standardCatalogIds("export const STANDARD_CATALOG_ID = { hexBolt: HEX_BOLT } as const;")).toThrow();
  });
});
