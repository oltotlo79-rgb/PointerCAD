/**
 * 選ぶ窓の検索の寸法の語(P-02。画面を持たない)。「内径 20」「内径20mm」「内径 19〜21」「内径 19 〜 21 mm」のように、寸法の欄
 * (族が宣言した model の `filterFields` と、今の分類の行の欄 `standardPartDimensions.ts`)の名前と値を続けて入れた語を取り出し、
 * 行の寸法と比べる。比べは寸法の欄の絞りと同じ(`catalogRowFilter.ts` の `dimensionWithin`。両端を含み、許容差の中は同じとみる)。
 * 値 1 つは「その値と同じ」、範囲は両端を含む。値と mm・範囲の印の間は空白で区切ってもよい(P-03)。
 * 語は検索の揃え(全角を半角・小文字・空白 1 つ。`catalogSearch.ts`)の後の物を受け取る。欄の名前の表もその揃えの後の文字を鍵にする。
 * 寸法の語がある時は、その名前の欄を持つ行だけが当たる(欄を持たない行は外す)。
 */
import { MESSAGE_KEYS, t, type MessageKey } from '../i18n/t.js';
import { dimensionWithin, type CatalogFilterField, type DimensionDraft } from './catalogRowFilter.js';

/** 検索の行が持つ寸法の欄と行の寸法(族の宣言の欄か今の分類の欄。寸法の語で探せる行だけ)。 */
export interface EntryDimensions {
  readonly fields: readonly CatalogFilterField[];
  readonly values: Readonly<Record<string, number>>;
}

/**
 * 寸法の語 1 つ。`labelKeys` は名前が同じ欄の名前の鍵(どれかの欄で比べる)、`min`・`max` は限り(null はその側を限らない)、
 * `single` は値 1 つで入れた語(範囲の印を使っていない)。
 */
export interface DimensionTerm {
  readonly name: string;
  readonly labelKeys: readonly string[];
  readonly min: number | null;
  readonly max: number | null;
  readonly single: boolean;
}

/** 語の並びを、寸法の語と、それ以外の言葉(今までどおり文字で照らす)に分けた物。 */
interface DimensionQuery {
  readonly words: readonly string[];
  readonly terms: readonly DimensionTerm[];
}

/**
 * 画面の名前のほかに語として読む言い換えの名前(欄の名前の鍵ごと)。O リングの断面の太さは、行の表示では「太さ」と出し、
 * 線材の径として「線径」とも呼ぶ。
 */
const LABEL_ALIASES: Readonly<Partial<Record<string, readonly MessageKey[]>>> = {
  'catalog.dimension.crossSection': ['catalog.filter.alias.wireDiameter', 'catalog.filter.alias.section'],
};

/**
 * 値の語: 数・「数〜数」・「数〜」・「〜数」。数には mm を付けてもよい。範囲の印は「~」(全角の「～」は揃えで「~」になる)と「〜」。
 */
const VALUE_PATTERN = /^(?:(\d+(?:\.\d+)?)(?:mm)?)?(?:([~\u301c])(?:(\d+(?:\.\d+)?)(?:mm)?)?)?$/u;

/** 値として続けて読む語の数の上限(「19」「mm」「~」「21」「mm」の 5 語)。 */
const MAX_VALUE_WORDS = 5;

/** 前の語につなげて読む語(mm か範囲の印で始まる語)。 */
const CONTINUATION = /^(?:mm|[~\u301c])/u;

/** 範囲の印で終わる値(続く語を範囲の大きい側として読む)。 */
const OPEN_RANGE = /[~\u301c]$/u;

/** 欄の名前の鍵ごとに、語として読む名前(揃える前の文字)と欄の名前の鍵の組。i18n に無い鍵の欄は読まない。 */
export function dimensionLabelNames(fields: readonly CatalogFilterField[]): readonly (readonly [string, string])[] {
  return [...new Set(fields.map((field) => field.labelKey))].flatMap((labelKey) => {
    const own = MESSAGE_KEYS.find((candidate) => candidate === labelKey);
    if (own === undefined) return [];
    return [own, ...(LABEL_ALIASES[labelKey] ?? [])].map((key) => [t(key), labelKey] as const);
  });
}

/** 値の語の限り。値の語でない時は undefined。 */
function boundsOfValue(text: string): Pick<DimensionTerm, 'min' | 'max' | 'single'> | undefined {
  const found = VALUE_PATTERN.exec(text);
  if (found === null) return undefined;
  const low: string | undefined = found[1], range: string | undefined = found[2], high: string | undefined = found[3];
  if (low === undefined && high === undefined) return undefined;
  const min = low === undefined ? null : Number(low);
  if (range === undefined) return { min, max: min, single: true };
  return { min, max: high === undefined ? null : Number(high), single: false };
}

/** 読んだ値と、値として使った後ろの語の数。 */
interface ValueReading {
  readonly bounds: Pick<DimensionTerm, 'min' | 'max' | 'single'>;
  readonly used: number;
}

/**
 * 名前の後の値を読む。`head` は名前と同じ語に続けた文字(「内径20」の「20」。2 語の形では空)、`start` は名前の次の語の位置。
 * 後ろの語は、mm か範囲の印で始まる語と、範囲の印で終わった値の次の語だけをつなげ、値として読める一番長い所までを使う
 * (「20 30」の「30」はつながない)。値が読めない時は undefined。
 */
function valueAt(head: string, words: readonly string[], start: number): ValueReading | undefined {
  const own = head === '' ? undefined : boundsOfValue(head);
  let found: ValueReading | undefined = own === undefined ? undefined : { bounds: own, used: 0 };
  let text = head;
  for (let used = 1; used <= MAX_VALUE_WORDS && start + used <= words.length; used += 1) {
    const word = words[start + used - 1];
    if (text !== '' && !CONTINUATION.test(word) && !OPEN_RANGE.test(text)) break;
    text += word;
    const bounds = boundsOfValue(text);
    if (bounds !== undefined) found = { bounds, used };
  }
  return found;
}

/** 読んだ寸法の語と、使った語の数(名前の語を含む)。 */
interface TermReading {
  readonly term: DimensionTerm;
  readonly used: number;
}

/**
 * `index` の語から始まる寸法の語。「名前 値」(名前だけの語の後に値)か「名前値」(名前と値を 1 語に続けた語)。
 * 1 語の形の名前は長い物から当てる(「断面の太さ3.5」を「太さ」で読まない)。寸法の語でない時は undefined。
 */
function termAt(
  words: readonly string[], index: number, names: readonly string[], labels: ReadonlyMap<string, readonly string[]>,
): TermReading | undefined {
  const word = words[index];
  const own = labels.get(word);
  const paired = own === undefined ? undefined : valueAt('', words, index + 1);
  if (own !== undefined && paired !== undefined) return { term: { name: word, labelKeys: own, ...paired.bounds }, used: 1 + paired.used };
  for (const name of names) {
    const labelKeys = labels.get(name);
    if (labelKeys === undefined || word.length <= name.length || !word.startsWith(name)) continue;
    const joined = valueAt(word.slice(name.length), words, index + 1);
    if (joined !== undefined) return { term: { name, labelKeys, ...joined.bounds }, used: 1 + joined.used };
  }
  return undefined;
}

/** 同じ名前の語が 2 つある時は、両方の限りの重なり(重ならなければ最小が最大を越え、どの行も当たらない)。 */
function bothTerms(first: DimensionTerm, second: DimensionTerm): DimensionTerm {
  const min = first.min === null ? second.min : second.min === null ? first.min : Math.max(first.min, second.min);
  const max = first.max === null ? second.max : second.max === null ? first.max : Math.min(first.max, second.max);
  return { ...first, min, max, single: first.single && second.single };
}

/**
 * 揃えた後の語の並びから寸法の語を取り出す。「名前 値」か「名前値」を寸法の語とし(値と mm・範囲の印の間の空白は読み飛ばす)、
 * 名前の後に値が無い語・名前でない語は言葉のまま残す(「M8」「六角ボルト」は今までどおり文字で照らす)。
 * `labels` は揃えた後の名前から欄の名前の鍵への表。
 */
export function readDimensionTerms(words: readonly string[], labels: ReadonlyMap<string, readonly string[]>): DimensionQuery {
  const names = [...labels.keys()].sort((a, b) => b.length - a.length);
  const rest: string[] = [];
  const terms = new Map<string, DimensionTerm>();
  let index = 0;
  while (index < words.length) {
    const found = termAt(words, index, names, labels);
    if (found === undefined) {
      rest.push(words[index]);
      index += 1;
      continue;
    }
    index += found.used;
    const previous = terms.get(found.term.name);
    terms.set(found.term.name, previous === undefined ? found.term : bothTerms(previous, found.term));
  }
  return { words: rest, terms: [...terms.values()] };
}

/** 行の、その語の名前の欄(宣言の順の最初の物)。 */
function fieldOf(dimensions: EntryDimensions, term: DimensionTerm): CatalogFilterField | undefined {
  return dimensions.fields.find((field) => term.labelKeys.includes(field.labelKey));
}

/** 行の寸法が寸法の語を全部満たすか(語の名前の欄を持たない行は満たさない)。 */
export function matchesDimensionTerms(dimensions: EntryDimensions, terms: readonly DimensionTerm[]): boolean {
  return terms.every((term) => {
    const field = fieldOf(dimensions, term);
    return field !== undefined && dimensionWithin(dimensions.values[field.key], term.min, term.max);
  });
}

/**
 * 選び直した窓の寸法の欄の初めの値(欄の鍵ごと)。範囲の欄は語の限りをそのまま入れる。一致の欄(表にある値の選択肢)は、
 * 値 1 つの語の時だけ、その行の値を入れる(範囲は選択肢で表せないので入れない。呼びは選び直す先の行のまま)。
 */
export function dimensionDraftsOf(dimensions: EntryDimensions, terms: readonly DimensionTerm[]): Readonly<Partial<Record<string, DimensionDraft>>> {
  const drafts: Partial<Record<string, DimensionDraft>> = {};
  for (const term of terms) {
    const field = fieldOf(dimensions, term);
    if (field?.kind === 'range') drafts[field.key] = { min: term.min === null ? '' : String(term.min), max: term.max === null ? '' : String(term.max) };
    else if (field !== undefined && term.single) drafts[field.key] = { min: String(dimensions.values[field.key]), max: String(dimensions.values[field.key]) };
  }
  return drafts;
}
