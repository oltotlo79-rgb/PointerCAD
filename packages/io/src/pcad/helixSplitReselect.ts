/**
 * 10 巻を超えるらせんを分けて作る形の、保存の版(部品 30・組立 34)と、前の版の参照への選び直しの印(部品・組立。図面は
 * drawingHelixSplit.ts)。
 *
 * - 書く時: 部品は、長いらせんか印を含めば版を 30 以上にする。組立は、印か、長いらせんの立体を指す名前(意味起点)の無い
 *   参照を含めば版を 34 にする(30〜33 はベルト・チェーン・拡張・溶接で、分けて作る前のアプリも書くため)。その版以上の
 *   参照は、分けた形で選んだ物とみなす。
 * - 読む時: その版未満の文書は、長いらせんから出た立体を指す名前の無い部分形状の参照に `reselect: 'helixSplit'` を足して
 *   読み直す(1 本の辺の形で選んだ指紋が、分けた形の別の面・辺へ付かないため)。その版未満の保存に印が在れば断る。
 * どの立体が長いらせんから出たかは model(`helixSplitBodies`)が部品ごとに決める。組立と図面では、参照の親の記録が指す
 * 置いた部品(componentId など)から部品を引き、「どの部品か + 立体の id」で照らす(立体の id は部品ごとの連番で重なるため)。
 */
import { ASSEMBLY_EXTENSION_SCHEMAS, buildStandardPartFromSource, countHelixSplitMarks, DRIVE_RECORDS_SCHEMA, helixSplitBodies,
  PRODUCT_CATALOG_REGISTRY, type AssemblyDocument, type PartDocument, type StandardPartSource } from '@pointercad/model';
// 族の表は製品の登録口(PRODUCT_CATALOG_REGISTRY)だけを見る。規格部品を組む buildStandardPartFromSource も同じ登録口を使う。

import type { ReadAssemblyDocumentResult } from './assemblyJson.js';
import { parseFailure as fail } from './codedFailure.js';
import type { ParseDocumentResult } from './documentJson.js';
import { isRecord, isUnknownArray } from './guards.js';
import type { ReadPcadFileError } from './pcadFile.js';

/** 長いらせんを分けて作る形を含む部品・図面が名乗る版(読める最大の版と同じ値)。 */
export const HELIX_SPLIT_SCHEMA = DRIVE_RECORDS_SCHEMA;

/** 長いらせんの立体を指す名前の無い参照か印を含む組立が名乗る、組立の拡張の版(34)。 */
export const ASSEMBLY_HELIX_SPLIT_SCHEMA: number = ASSEMBLY_EXTENSION_SCHEMAS.helixSplit;

export const MARKS_NEED_SCHEMA_MESSAGE = '面・辺・頂点の選び直しの印を読むには保存形式の版30が必要です。';
const ASSEMBLY_MARKS_NEED_SCHEMA_MESSAGE = `面・辺・頂点の選び直しの印を読むには保存形式の版${String(ASSEMBLY_HELIX_SPLIT_SCHEMA)}が必要です。`;

/**
 * 部品の鍵('part:<partRef>' か 'standard:<規格部品の保存の元の JSON>')ごとの、長いらせんの立体の id。
 * 族の表を読めない規格部品は 'unverified'(形が決まらないので、その部品を指す名前の無い参照に全部印を付ける)。
 * `assemblies` は副組立の鍵から文書を引く(入れ子の置いた部品をたどる)。
 */
export interface HelixSplitIndex {
  readonly parts: ReadonlyMap<string, ReadonlySet<string> | 'unverified'>;
  readonly assemblies: ReadonlyMap<string, AssemblyDocument>;
}

type ComponentSource = AssemblyDocument['components'][number]['source'];
/** 参照の届く部品の鍵の一覧。null は決まらない(届く部品の全部で照らす)。 */
type Scope = readonly string[] | null;

/**
 * 照らす時の文脈。`document` は置いた部品を引く組立(部品・部品の図面は null)。`occurrence` は、componentId が置いた部品の
 * id ではなく、図面の参照の「親/子」の道の文字列(組立の描画層が作る。ui/viewport/createAssemblyLayer.ts:267)である事。
 */
interface MarkContext {
  readonly index: HelixSplitIndex;
  readonly document: AssemblyDocument | null;
  readonly occurrence: boolean;
}

/** 部品 1 つの表(部品の読み書きと、元が部品の図面)。 */
export function partHelixSplitIndex(document: PartDocument): HelixSplitIndex {
  const bodies = helixSplitBodies(document);
  const parts = new Map<string, ReadonlySet<string> | 'unverified'>();
  if (bodies.size > 0) parts.set('part:source', bodies);
  return { parts, assemblies: new Map() };
}

/** 書く部品。長いらせんか印を含み、版が 30 未満の時だけ版を 30 に上げる(使っていない部品は今の版のまま書く)。 */
export function helixSplitSavedDocument(document: PartDocument): PartDocument {
  if (document.schemaVersion >= HELIX_SPLIT_SCHEMA) return document;
  if (helixSplitBodies(document).size === 0 && countHelixSplitMarks(document) === 0) return document;
  return { ...document, schemaVersion: HELIX_SPLIT_SCHEMA };
}

/** 名前の無い、印の無い保存の参照なら、指す立体のフィーチャーの id(生の JSON と型つきの文書で同じ判定)。 */
function unnamedReferenceBody(value: Record<string, unknown>): string | null {
  const body = value['bodyFeatureId'];
  return typeof body === 'string' && typeof value['index'] === 'number' && isRecord(value['fingerprint'])
    && value['origin'] === undefined && value['reselect'] === undefined ? body : null;
}

function partKey(source: ComponentSource): string | null {
  if (source.kind === 'part') return `part:${source.partRef}`;
  return source.kind === 'standardPart' ? `standard:${JSON.stringify(source)}` : null;
}

/** 置いた部品の元から届く部品の鍵。副組立はその中の部品の全部(同じ副組立を 2 か所に置いても同じ鍵)。 */
function sourceScope(source: ComponentSource, index: HelixSplitIndex, seen: Set<string>): Scope {
  const key = partKey(source);
  if (key !== null) return [key];
  if (source.kind !== 'subAssembly') return null;
  const sub = index.assemblies.get(source.assemblyRef);
  if (sub === undefined || seen.has(source.assemblyRef)) return null;
  // `seen` はたどっている道だけを持つ(循環で止める。同じ副組立を兄弟に 2 つ置いても、どちらも同じ鍵に解く)。
  seen.add(source.assemblyRef);
  const keys: string[] = [];
  for (const component of sub.components) {
    const scope = sourceScope(component.source, index, seen);
    if (scope === null) return null;
    for (const item of scope) keys.push(item);
  }
  seen.delete(source.assemblyRef);
  return keys;
}

/** 組立の中の置いた部品の id、または入れ子の道(先頭は `document` の置いた部品、最後が部品)から届く部品の鍵。 */
function pathScope(document: AssemblyDocument, path: readonly unknown[], index: HelixSplitIndex): Scope {
  let current: AssemblyDocument | undefined = document;
  for (const [position, id] of path.entries()) {
    const source: ComponentSource | undefined = current?.components.find((component) => component.id === id)?.source;
    if (source === undefined) return null;
    if (position === path.length - 1) return sourceScope(source, index, new Set());
    current = source.kind === 'subAssembly' ? index.assemblies.get(source.assemblyRef) : undefined;
  }
  return null;
}

/**
 * 図面の参照の道の文字列(根は置いた部品の id、入れ子は `${親の道}/${子の id}`。createAssemblyLayer.ts:267)から届く部品の鍵。
 * 部品の id は '/' を含み得る(model steelStockList.ts:24)ので、文字列を '/' で分けずに、置いた部品の id と一致するか、
 * id と '/' で始まる副組立を残りの文字列でたどる(作る側の逆。ui/drawing/tableDisplay.ts:68 と同じ照らし方)。
 * 当たりが複数(id の '/' で読みが割れる)なら全部の和、当たりが無ければ決まらない(null)。
 */
function occurrenceScope(document: AssemblyDocument, path: string, index: HelixSplitIndex): Scope {
  const keys: string[] = [];
  let found = false;
  for (const component of document.components) {
    const nested = component.source.kind === 'subAssembly' && path.startsWith(`${component.id}/`)
      ? index.assemblies.get(component.source.assemblyRef) : undefined;
    if (component.id !== path && nested === undefined) continue;
    // ここで nested が在るのは道が id と '/' で始まる時だけ(id と同じ道では無い)。残りの文字列は短くなるだけなので循環でも止まる。
    const scope = nested === undefined ? sourceScope(component.source, index, new Set())
      : occurrenceScope(nested, path.slice(component.id.length + 1), index);
    if (scope === null) return null;
    found = true;
    for (const key of scope) keys.push(key);
  }
  return found ? keys : null;
}

function componentIdOf(value: unknown): string | null {
  return isRecord(value) && typeof value['componentId'] === 'string' ? value['componentId'] : null;
}

/** 継手の接続(firstPath・secondPath)の両方の部品。溶けた面と辺(bodyWeld)はどちらかの部品を指す。 */
function connectionScope(document: AssemblyDocument, first: readonly unknown[], second: unknown, index: HelixSplitIndex): Scope {
  const firstKeys = pathScope(document, first, index);
  const secondKeys = isUnknownArray(second) ? pathScope(document, second, index) : [];
  return firstKeys === null || secondKeys === null ? null : [...firstKeys, ...secondKeys];
}

/**
 * 記録が指す置いた部品。合致・継手の対象・締結と溶接の面・寸法の対象(componentId)、結び付けの元(sourceComponentId)、
 * 溶接の辺(同じ記録の first の部品)、図面の旧形の参照(同じ記録の sourceTarget)、継手の接続(firstPath と secondPath)、
 * 置いた部品そのもの(id と source)。どれも無ければ親の記録の部品を受け継ぐ。
 */
function objectScope(value: Record<string, unknown>, inherited: Scope, context: MarkContext): Scope {
  const document = context.document;
  if (document === null) return inherited;
  const id = componentIdOf(value) ?? (typeof value['sourceComponentId'] === 'string' ? value['sourceComponentId'] : null)
    ?? componentIdOf(value['first']) ?? componentIdOf(value['sourceTarget']);
  if (id !== null) return context.occurrence ? occurrenceScope(document, id, context.index) : pathScope(document, [id], context.index);
  const path = value['firstPath'];
  if (isUnknownArray(path)) return connectionScope(document, path, value['secondPath'], context.index);
  const source = value['source'];
  if (typeof value['id'] === 'string' && isRecord(source) && typeof source['kind'] === 'string') {
    return pathScope(document, [value['id']], context.index);
  }
  return inherited;
}

/** 届く部品のどれかで、`body` が長いらせんの立体か(族の表を読めない部品は、どの立体でも真)。 */
function helixBody(index: HelixSplitIndex, scope: Scope, body: string): boolean {
  return (scope ?? [...index.parts.keys()]).some((key) => {
    const helices = index.parts.get(key);
    return helices === 'unverified' || helices?.has(body) === true;
  });
}

function markIn(value: unknown, scope: Scope, context: MarkContext, marks: { count: number }): unknown {
  if (isUnknownArray(value)) return value.map((item) => markIn(item, scope, context, marks));
  if (!isRecord(value)) return value;
  const here = objectScope(value, scope, context);
  const copied = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, markIn(item, here, context, marks)]));
  const body = unnamedReferenceBody(value);
  if (body === null || !helixBody(context.index, here, body)) return copied;
  marks.count += 1;
  return { ...copied, reselect: 'helixSplit' };
}

/**
 * 生の JSON を写しながら、表の長いらせんの立体を指す名前の無い参照に印を足す。足した数を `marks` に数える。
 * `document` は参照の親の記録が指す置いた部品を引く組立(部品・部品の図面は null)。`occurrence` は図面の参照(MarkContext)。
 */
export function markHelixSplitReferences(value: unknown, index: HelixSplitIndex, document: AssemblyDocument | null,
  marks: { count: number }, occurrence = false): unknown {
  return markIn(value, null, { index, document, occurrence }, marks);
}

function searchIn(value: unknown, scope: Scope, context: MarkContext): boolean {
  if (isUnknownArray(value)) return value.some((item) => searchIn(item, scope, context));
  if (!isRecord(value)) return false;
  const here = objectScope(value, scope, context);
  const body = unnamedReferenceBody(value);
  if (body !== null && helixBody(context.index, here, body)) return true;
  return Object.values(value).some((item) => searchIn(item, here, context));
}

/** 表のどれかの部品が長いらせんを持つ(か、形を確かめられない)。無ければ参照を歩かない(ほとんどの文書)。 */
export function indexHasHelix(index: HelixSplitIndex): boolean {
  return [...index.parts.values()].some((helices) => helices === 'unverified' || helices.size > 0);
}

/** 名前の無い保存の参照のどれかが表の長いらせんの立体を指すか(書く時の版の判定。読む時に印を足す条件と同じ)。 */
export function referencesHelixSplitBody(value: unknown, index: HelixSplitIndex, document: AssemblyDocument | null,
  occurrence = false): boolean {
  return indexHasHelix(index) && searchIn(value, null, { index, document, occurrence });
}

/** 名前の無い、印の無い保存の参照が 1 つでも在るか。 */
export function hasUnnamedReference(value: unknown): boolean {
  if (isUnknownArray(value)) return value.some(hasUnnamedReference);
  if (!isRecord(value)) return false;
  return unnamedReferenceBody(value) !== null || Object.values(value).some(hasUnnamedReference);
}

/**
 * 部品の封筒を読む。`fieldSchema` は欄の版(版 32 の文書は元の版)、`read` はその封筒を読む関数。
 * 版 30 未満で長いらせんがあれば、印を付けた封筒を 1 度だけ読み直す。印を付ける参照が無ければ 1 度目の結果を返す。
 */
export function readHelixSplitMarked(
  raw: Record<string, unknown>, fieldSchema: number, read: (envelope: Record<string, unknown>) => ParseDocumentResult,
): ParseDocumentResult {
  if (fieldSchema >= HELIX_SPLIT_SCHEMA) return read(raw);
  if (countHelixSplitMarks(raw['document']) > 0) return fail('notPcad', MARKS_NEED_SCHEMA_MESSAGE);
  const first = read(raw);
  if (!first.ok) return first;
  const index = partHelixSplitIndex(first.document);
  if (!indexHasHelix(index)) return first;
  const marks = { count: 0 };
  const document = markHelixSplitReferences(raw['document'], index, null, marks);
  return marks.count === 0 ? first : read({ ...raw, document });
}

/**
 * 和集合が要る範囲。'olderAssemblies' は組立の読み書き(名前の無い参照を持つ組立が在る時だけ要る。版 34 の組立も、書く時に
 * 長いらせんの立体をまだ指すかで版を決め直すので要る)、'source' は図面の参照元(図面の参照が組立の中の部品を指すので、
 * 組立の版と参照によらず要る)。
 */
type HelixSplitScope = 'olderAssemblies' | 'source';

function needsIndex(documents: readonly AssemblyDocument[], scope: HelixSplitScope): boolean {
  return scope === 'source' || documents.some((document) => hasUnnamedReference(document));
}

/** 組立と副組立の規格部品の保存の元。 */
function standardSources(documents: readonly AssemblyDocument[]): StandardPartSource[] {
  return documents.flatMap((document) => document.components.flatMap(({ source }) => source.kind === 'standardPart' ? [source] : []));
}

/** 規格部品の族の id(族の部品だけ)。 */
function familyOf(source: StandardPartSource): string | undefined {
  return source.catalog === 'catalogItem' ? source.options['family'] : undefined;
}

/** 登録された族で、表をまだ読めていない物(読み込みが断られた時もここに残る)。 */
function familyUnread(source: StandardPartSource): boolean {
  const family = familyOf(source);
  return family !== undefined && PRODUCT_CATALOG_REGISTRY.entry(family) !== undefined
    && PRODUCT_CATALOG_REGISTRY.loaded(family) === undefined;
}

/**
 * 印を付ける・版を決めるのに要る族の表を読む。要らない時(範囲の外・全部読んである)は null を返して待たせない
 * (待ちの段数を変えない)。読み込みが断られても止めない(その族の部品は表で 'unverified' になる)。
 */
export function loadHelixSplitFamilies(documents: readonly AssemblyDocument[],
  scope: HelixSplitScope = 'olderAssemblies'): Promise<void> | null {
  if (!needsIndex(documents, scope)) return null;
  const ids = new Set<string>();
  for (const source of standardSources(documents)) {
    const family = familyOf(source);
    if (family !== undefined && familyUnread(source)) ids.add(family);
  }
  return ids.size === 0 ? null : PRODUCT_CATALOG_REGISTRY.ensure(ids).then(() => undefined, () => undefined);
}

/**
 * 族の表を読めずに、部品の形を確かめないまま印を付けた事が在りうるか(印を数えた後に知らせの文を選ぶ)。開いた後は名前の無い
 * 参照に印が付いているので、needsIndex ではなく版だけで範囲を見る('source' は版によらない)。
 */
export function helixSplitFamiliesUnread(documents: readonly AssemblyDocument[], scope: HelixSplitScope = 'olderAssemblies'): boolean {
  const older = scope === 'source' || documents.some((document) => document.schemaVersion < ASSEMBLY_HELIX_SPLIT_SCHEMA);
  return older && standardSources(documents).some(familyUnread);
}

/**
 * 部品ごとの長いらせんの立体の覚え。組立の中で部品を直すたびに主スレッドで保存できるかを確かめる時
 * (pcadFile.ts の canPersistAssemblyPartEdit)、直していない部品と規格部品を組み直さないため。鍵は readonly の文書・保存の元
 * そのもので、helixSplitBodies と buildStandardPartFromSource は中身だけで決まるので、同じ鍵からは同じ表になる。
 * 族の表を読めない時の 'unverified' は覚えない(読めた後は形を確かめる)。
 */
const partHelices = new WeakMap<PartDocument, ReadonlySet<string>>();
const standardHelices = new WeakMap<StandardPartSource, ReadonlySet<string>>();

function remembered<Key extends object>(memo: WeakMap<Key, ReadonlySet<string>>, key: Key,
  find: (key: Key) => ReadonlySet<string>): ReadonlySet<string> {
  const known = memo.get(key);
  if (known !== undefined) return known;
  const helices = find(key);
  memo.set(key, helices);
  return helices;
}

/** 規格部品を今の台本で組んだ部品の長いらせんの立体(組めない元は空)。 */
function standardPartHelices(source: StandardPartSource): ReadonlySet<string> {
  const built = buildStandardPartFromSource(source, () => undefined);
  return built === null ? new Set<string>() : helixSplitBodies(built);
}

/**
 * 組立から届く部品(抱えた部品と、本体・副組立の規格部品を今の台本で組んだ部品)ごとの、長いらせんの立体の表。
 * 族の表は先に読んでおく(`loadHelixSplitFamilies`)。範囲の外なら組まずに空の表を返す。
 */
export function assemblyHelixSplitIndex(documents: readonly AssemblyDocument[], parts: ReadonlyMap<string, PartDocument>,
  assemblies: ReadonlyMap<string, AssemblyDocument>, scope: HelixSplitScope = 'olderAssemblies'): HelixSplitIndex {
  const table = new Map<string, ReadonlySet<string> | 'unverified'>();
  if (!needsIndex(documents, scope)) return { parts: table, assemblies };
  for (const [ref, part] of parts) table.set(`part:${ref}`, remembered(partHelices, part, helixSplitBodies));
  for (const source of standardSources(documents)) {
    const key = `standard:${JSON.stringify(source)}`;
    if (table.has(key)) continue;
    table.set(key, familyUnread(source) ? 'unverified' : remembered(standardHelices, source, standardPartHelices));
  }
  return { parts: table, assemblies };
}

/**
 * 書く組立の版(writeAssemblyDocument)。`derived` はほかの機能で決めた版(版 34 の文書は中身から決め直した版)。34 未満の時、
 * 印が在るか、表の長いらせんの立体を指す名前の無い参照が在れば 34 にする(無くなれば derived へ戻る。拡張の版 32・33 と
 * 同じ決まり)。表を渡さない呼び手(汚れの比べなど)は印だけで決める。
 */
export function helixSplitAssemblySchema(document: AssemblyDocument, derived: number, index: HelixSplitIndex | undefined): number {
  if (derived >= ASSEMBLY_HELIX_SPLIT_SCHEMA) return derived;
  const uses = countHelixSplitMarks(document) > 0 || (index !== undefined && referencesHelixSplitBody(document, index, document));
  return uses ? ASSEMBLY_HELIX_SPLIT_SCHEMA : derived;
}

/** 読んだ組立と、その保存の文字列。 */
interface SavedAssembly {
  readonly document: AssemblyDocument;
  readonly text: string;
}

type AssemblyMarkResult =
  | { readonly ok: true; readonly document: AssemblyDocument; readonly assemblies: ReadonlyMap<string, AssemblyDocument> }
  | { readonly ok: false; readonly error: ReadPcadFileError };

/** 版 34 未満の組立の封筒に印を足して読み直す(足す参照が無ければ null)。文字列は読み終えた物なので JSON として読める。 */
function remarkAssembly(saved: SavedAssembly, index: HelixSplitIndex,
  read: (text: string) => ReadAssemblyDocumentResult): ReadAssemblyDocumentResult | null {
  if (saved.document.schemaVersion >= ASSEMBLY_HELIX_SPLIT_SCHEMA) return null;
  const raw: unknown = JSON.parse(saved.text);
  if (!isRecord(raw)) return null;
  const marks = { count: 0 };
  const document = markHelixSplitReferences(raw['document'], index, saved.document, marks);
  return marks.count === 0 ? null : read(JSON.stringify({ ...raw, document }));
}

/**
 * `.pcada` の本体と副組立を、版 34 未満の物だけ、長いらせんの立体を指す名前の無い参照に印を付けて読み直す
 * (印は同じ版のまま読み、書く時に版 34 へ上がる)。版 34 未満の保存に印が書かれていれば断る。
 * 族の表を読めない時も開く(その族の部品を指す名前の無い参照に印を付ける。知らせは helixSplitFamiliesUnread で選ぶ)。
 */
export async function readAssembliesHelixSplitMarked(main: SavedAssembly, subs: ReadonlyMap<string, SavedAssembly>,
  parts: ReadonlyMap<string, PartDocument>, read: (text: string) => ReadAssemblyDocumentResult): Promise<AssemblyMarkResult> {
  const documents = [main, ...subs.values()].map(({ document }) => document);
  const original = new Map<string, AssemblyDocument>();
  for (const [ref, saved] of subs) original.set(ref, saved.document);
  const unmarked: AssemblyMarkResult = { ok: true, document: main.document, assemblies: original };
  if (documents.some((document) => document.schemaVersion < ASSEMBLY_HELIX_SPLIT_SCHEMA && countHelixSplitMarks(document) > 0)) {
    return { ok: false, error: { code: 'notPcad', message: ASSEMBLY_MARKS_NEED_SCHEMA_MESSAGE } };
  }
  const loading = loadHelixSplitFamilies(documents);
  if (loading !== null) await loading;
  const index = assemblyHelixSplitIndex(documents, parts, original);
  if (!indexHasHelix(index)) return unmarked;
  const reread = (saved: SavedAssembly): AssemblyDocument | ReadPcadFileError => {
    const result = remarkAssembly(saved, index, read);
    return result === null ? saved.document : result.ok ? result.document : result.error;
  };
  const document = reread(main);
  if (!('components' in document)) return { ok: false, error: document };
  const assemblies = new Map<string, AssemblyDocument>();
  for (const [ref, saved] of subs) {
    const sub = reread(saved);
    if (!('components' in sub)) return { ok: false, error: sub };
    assemblies.set(ref, sub);
  }
  return { ok: true, document, assemblies };
}
