/**
 * 選ぶ窓の寸法の欄で族の行を絞る中身(P-01。画面を持たない)。族が宣言した欄(model の `filterFields`)ごとに、利用者が入れた
 * 最小・最大の文字を式として読み、両端を含めて比べる。許容差の中は同じとみる(正本の `withinMagnitude` と `SKETCH_TOLERANCE_MM`。
 * 手書きの許容差の比べを持たない)。欄は宣言の順に当て、0 件になった時は最初に 0 件にした欄と理由の符号を返す
 * (画面の文は ui の i18n が持つ。2026-11-20 18:2x の回答 (3))。検索の寸法の語(P-02)も、同じ比べ(`dimensionWithin`)で行を照らす。
 */
import { evaluateExpression } from '@pointercad/expression';
import { SKETCH_TOLERANCE_MM, withinMagnitude, type CatalogRegistry } from '@pointercad/model';

type LoadedFamily = NonNullable<ReturnType<CatalogRegistry['loaded']>>;
type FamilyRow = LoadedFamily['rows'][number];

/** 族が宣言した寸法の欄 1 つ(行の寸法の鍵・名前の i18n の鍵・単位・比べ方)。 */
export type CatalogFilterField = NonNullable<LoadedFamily['filterFields']>[number];

/** 欄 1 つに入れた文字。範囲の欄は最小・最大、一致の欄は選んだ値を両方に持つ。空の文字はその側を限らない。 */
export interface DimensionDraft {
  readonly min: string;
  readonly max: string;
}

/**
 * 0 件の理由。`inverted` は最小が最大より大きい、`noMatch` はその欄だけで当てはまる行が無い(寸法で絞る前の行の値の範囲を添える)、
 * `missing` はその欄の値を持つ行が無い、`combination` はその欄だけなら行があるが前の欄との組で無い。
 */
type EmptyReason =
  | { readonly kind: 'inverted' }
  | { readonly kind: 'noMatch'; readonly lowest: number; readonly highest: number }
  | { readonly kind: 'missing' }
  | { readonly kind: 'combination' };

export interface DimensionFilterResult {
  /** 残った行(渡した行の順)。 */
  readonly rows: readonly FamilyRow[];
  /** 絞りに使った欄の数。0 なら絞っていない。 */
  readonly active: number;
  /** 数か式として読めなかった欄の鍵(その欄は絞りに使わない)。 */
  readonly unreadable: readonly string[];
  /** 0 件になった欄と理由。行が残る時は null。 */
  readonly empty: { readonly fieldKey: string; readonly reason: EmptyReason } | null;
}

/** 欄の限り(null はその側を限らない)。 */
interface Bounds {
  readonly min: number | null;
  readonly max: number | null;
}

/** 欄の文字 1 つの読み。空は限りなし(null)、読めない時は undefined。 */
function boundOf(text: string): number | null | undefined {
  if (text.trim() === '') return null;
  const read = evaluateExpression(text);
  return read.ok ? read.value.value : undefined;
}

/** 欄の限り。どちらかの文字が読めない時は undefined。 */
function boundsOf(draft: DimensionDraft | undefined): Bounds | undefined {
  const min = boundOf(draft?.min ?? '');
  const max = boundOf(draft?.max ?? '');
  return min === undefined || max === undefined ? undefined : { min, max };
}

/** `value` が `bound` 以上(許容差の中は同じとみる)。 */
function atLeast(value: number, bound: number): boolean {
  return bound <= value || withinMagnitude(value - bound, SKETCH_TOLERANCE_MM);
}

/** 最小が最大より大きい(許容差を越えて)。 */
function inverted(bounds: Bounds): boolean {
  return bounds.min !== null && bounds.max !== null && !atLeast(bounds.max, bounds.min);
}

/** 行の値が限りの中か(両端を含む)。値を持たない行は外す。 */
function within(value: number | undefined, bounds: Bounds): boolean {
  if (value === undefined || !Number.isFinite(value)) return false;
  return (bounds.min === null || atLeast(value, bounds.min)) && (bounds.max === null || atLeast(bounds.max, value));
}

/**
 * 行の値が最小・最大(null はその側を限らない)の中か。寸法の欄の絞りと同じ比べ(両端を含み、許容差の中は同じとみる)で、
 * 検索の寸法の語(P-02、`dimensionSearchTerms.ts`)が使う。最小が最大を許容差より大きく越える時は、どの値も当たらない。
 */
export function dimensionWithin(value: number | undefined, min: number | null, max: number | null): boolean {
  return within(value, { min, max });
}

/** 行の、その鍵の有限の値(行の順)。 */
function valuesOf(rows: readonly FamilyRow[], key: string): number[] {
  return rows.flatMap((row) => {
    const value = row.dims[key];
    return value === undefined || !Number.isFinite(value) ? [] : [value];
  });
}

/** その欄で 0 件になった理由(`rows` は寸法で絞る前の行)。 */
function emptyReason(rows: readonly FamilyRow[], key: string, bounds: Bounds): EmptyReason {
  if (inverted(bounds)) return { kind: 'inverted' };
  const values = valuesOf(rows, key);
  if (values.length === 0) return { kind: 'missing' };
  if (!values.some((value) => within(value, bounds))) return { kind: 'noMatch', lowest: Math.min(...values), highest: Math.max(...values) };
  return { kind: 'combination' };
}

/**
 * 行を寸法の欄で絞る。欄は宣言の順に当てる。限りの無い欄と読めない欄は絞りに使わない。
 * 1 つの欄で 0 件になった後も、残りの欄の読めない文字は数える(欄の誤りの印に使う)。
 */
export function filterRowsByDimensions(rows: readonly FamilyRow[], fields: readonly CatalogFilterField[],
  drafts: Readonly<Partial<Record<string, DimensionDraft>>>): DimensionFilterResult {
  let remaining = rows;
  let active = 0;
  let empty: DimensionFilterResult['empty'] = null;
  const unreadable: string[] = [];
  for (const field of fields) {
    const bounds = boundsOf(drafts[field.key]);
    if (bounds === undefined) { unreadable.push(field.key); continue; }
    if (bounds.min === null && bounds.max === null) continue;
    active += 1;
    if (empty !== null) continue;
    remaining = inverted(bounds) ? [] : remaining.filter((row) => within(row.dims[field.key], bounds));
    if (remaining.length === 0) empty = { fieldKey: field.key, reason: emptyReason(rows, field.key, bounds) };
  }
  return { rows: remaining, active, unreadable, empty };
}

/** 一致の欄の選択肢: 行にある値(小さい順。許容差の中で同じ値は 1 つ)。 */
export function dimensionValues(rows: readonly FamilyRow[], key: string): readonly number[] {
  return valuesOf(rows, key).sort((a, b) => a - b).reduce<number[]>((kept, value) => {
    const last = kept.at(-1);
    if (last === undefined || !withinMagnitude(value - last, SKETCH_TOLERANCE_MM)) kept.push(value);
    return kept;
  }, []);
}
