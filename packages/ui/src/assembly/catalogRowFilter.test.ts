/**
 * 寸法の欄で族の行を絞る中身(P-01)。実際の族の表(アンギュラ玉軸受 183 行・六角穴付きボルト 19 行・O リング P 122 行)で、
 * 両端を含む範囲・許容差・式・読めない文字・片側だけの範囲・一致・0 件の理由を確かめる。行の数と値は族の表から数えた
 * (angularContactBallBearing.ts の BASES、socketHeadCapScrew.ts の ROWS、oRing.ts の GROUPS)。
 */
import { PRODUCT_CATALOG_REGISTRY } from '@pointercad/model';
import { beforeAll, describe, expect, it } from 'vitest';

import { MESSAGE_KEYS } from '../i18n/t.js';
import { listedRows } from './catalogFamilyChoices.js';
import {
  dimensionValues, filterRowsByDimensions, type CatalogFilterField, type DimensionDraft, type DimensionFilterResult,
} from './catalogRowFilter.js';

beforeAll(async () => {
  await PRODUCT_CATALOG_REGISTRY.ensure(PRODUCT_CATALOG_REGISTRY.entries.map((entry) => entry.id));
});

function familyOf(id: string): NonNullable<ReturnType<typeof PRODUCT_CATALOG_REGISTRY.loaded>> {
  const family = PRODUCT_CATALOG_REGISTRY.loaded(id);
  if (family === undefined) throw new Error(`${id} を読み込めない`);
  return family;
}

/** 族の宣言で絞り、残った行の鍵と結果を返す。 */
function narrow(id: string, drafts: Readonly<Record<string, DimensionDraft>>): {
  readonly keys: readonly string[]; readonly result: DimensionFilterResult } {
  const family = familyOf(id);
  const result = filterRowsByDimensions(listedRows(family), family.filterFields ?? [], drafts);
  return { keys: result.rows.map((row) => row.key), result };
}

const range = (min: string, max: string): DimensionDraft => ({ min, max });
const BEARING = 'angular-contact-ball-bearing';
const BORE_20 = ['7004', '7004B', '7004C', '7204', '7204B', '7204C', '7304', '7304B', '7304C'];

describe('範囲の欄', () => {
  it('何も入れなければ絞らず、行の順のまま全部を返す', () => {
    const { keys, result } = narrow(BEARING, {});
    expect(keys).toHaveLength(183);
    expect(result).toMatchObject({ active: 0, unreadable: [], empty: null });
  });

  it('内径 20〜20 は 9 行、外径 50〜60 を足すと 7304 の 3 行、幅の最大 10 を足すと幅で 0 件(前の欄との組)', () => {
    expect(narrow(BEARING, { boreDiameter: range('20', '20') }).keys).toEqual(BORE_20);
    const both = narrow(BEARING, { boreDiameter: range('20', '20'), outsideDiameter: range('50', '60') });
    expect(both.keys).toEqual(['7304', '7304B', '7304C']);
    expect(both.result.active).toBe(2);
    const none = narrow(BEARING, { boreDiameter: range('20', '20'), outsideDiameter: range('50', '60'), width: range('', '10') });
    expect(none.keys).toEqual([]);
    expect(none.result).toMatchObject({ active: 3, empty: { fieldKey: 'width', reason: { kind: 'combination' } } });
    // 幅の最大 10 だけなら当てはまる行がある(7000 の幅 8 など)。
    expect(narrow(BEARING, { width: range('', '10') }).keys).toContain('7000');
  });

  it('両端を含み、許容差(1e-6 mm)の中は同じとみる。許容差の外は外す', () => {
    expect(narrow(BEARING, { boreDiameter: range('20.0000005', '20') }).keys).toEqual(BORE_20);
    expect(narrow(BEARING, { boreDiameter: range('19.9999995', '19.9999995') }).keys).toEqual(BORE_20);
    const outside = narrow(BEARING, { boreDiameter: range('20.01', '20.01') });
    expect(outside.keys).toEqual([]);
    expect(outside.result.empty).toEqual({ fieldKey: 'boreDiameter', reason: { kind: 'noMatch', lowest: 10, highest: 100 } });
  });

  it('欄の文字は式として読み、片側だけでも絞れる。読めない文字の欄は絞りに使わず鍵を返す', () => {
    expect(narrow(BEARING, { boreDiameter: range('10*2', '40/2') }).keys).toEqual(BORE_20);
    expect(narrow(BEARING, { boreDiameter: range('', '10') }).keys).toEqual(['7000', '7000B', '7000C', '7200', '7200B', '7200C', '7300']);
    expect(narrow(BEARING, { boreDiameter: range('100', '') }).keys).toEqual(['7020', '7020B', '7020C', '7220', '7220B', '7220C',
      '7320', '7320B', '7320C']);
    const unreadable = narrow(BEARING, { boreDiameter: range('20+', '20'), outsideDiameter: range('52', '52') });
    // 内径の欄は使わず、外径 52 だけで絞る(7205 の 25×52 と 7304 の 20×52。行の順は 72 系が先)。
    expect(unreadable.keys).toEqual(['7205', '7205B', '7205C', '7304', '7304B', '7304C']);
    expect(unreadable.result).toMatchObject({ active: 1, unreadable: ['boreDiameter'], empty: null });
  });

  it('最小が最大より大きい時は、その欄で 0 件にして理由を返す。行の範囲の外は行の値の範囲を添える', () => {
    expect(narrow(BEARING, { boreDiameter: range('30', '20') }).result)
      .toMatchObject({ rows: [], empty: { fieldKey: 'boreDiameter', reason: { kind: 'inverted' } } });
    expect(narrow(BEARING, { boreDiameter: range('500', '') }).result.empty)
      .toEqual({ fieldKey: 'boreDiameter', reason: { kind: 'noMatch', lowest: 10, highest: 100 } });
    // 0 件の後の欄は絞りに数えるが、理由は最初に 0 件にした欄のまま。
    expect(narrow(BEARING, { boreDiameter: range('500', ''), width: range('', 'x') }).result)
      .toMatchObject({ active: 1, unreadable: ['width'], empty: { fieldKey: 'boreDiameter' } });
  });

  it('行がその鍵を持たない欄は、その欄で 0 件にして理由を返す', () => {
    const family = familyOf(BEARING);
    const field: CatalogFilterField = { key: 'noSuchDimension', labelKey: 'catalog.dimension.width', unit: 'mm', kind: 'range' };
    expect(filterRowsByDimensions(listedRows(family), [field], { noSuchDimension: range('1', '') }))
      .toEqual({ rows: [], active: 1, unreadable: [], empty: { fieldKey: 'noSuchDimension', reason: { kind: 'missing' } } });
  });
});

describe('一致の欄', () => {
  it('呼び径 8 は M8、ピッチ 2 は M14・M16、組で当てはまらない時は後の欄で 0 件', () => {
    expect(narrow('socket-head-cap-screw', { nominalDiameter: range('8', '8') }).keys).toEqual(['M8']);
    expect(narrow('socket-head-cap-screw', { pitch: range('2', '2') }).keys).toEqual(['M14', 'M16']);
    expect(narrow('socket-head-cap-screw', { nominalDiameter: range('8', '8'), pitch: range('2', '2') }).result.empty)
      .toEqual({ fieldKey: 'pitch', reason: { kind: 'combination' } });
  });

  it('選択肢は行にある値を小さい順に 1 つずつ(同じ値の行が 2 つあっても 1 つ)', () => {
    const screws = listedRows(familyOf('socket-head-cap-screw'));
    expect(dimensionValues(screws, 'pitch')).toEqual([0.4, 0.45, 0.5, 0.7, 0.8, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6]);
    expect(dimensionValues(listedRows(familyOf('o-ring-p')), 'crossSection')).toEqual([1.9, 2.4, 3.5, 5.7, 8.4]);
    expect(dimensionValues(screws, 'noSuchDimension')).toEqual([]);
  });

  it('O リング P は断面の太さ 3.5 で 28 行、内径 30〜40 を足すと 10 行', () => {
    expect(narrow('o-ring-p', { crossSection: range('3.5', '3.5') }).keys).toHaveLength(28);
    expect(narrow('o-ring-p', { crossSection: range('3.5', '3.5'), innerDiameter: range('30', '40') }).keys).toEqual(['P31', 'P31.5',
      'P32', 'P34', 'P35', 'P35.5', 'P36', 'P38', 'P39', 'P40']);
  });
});

describe('欄の名前', () => {
  it('どの族の宣言の名前の鍵も画面の文言の表にある', () => {
    const missing = PRODUCT_CATALOG_REGISTRY.entries.flatMap((entry) => (PRODUCT_CATALOG_REGISTRY.loaded(entry.id)?.filterFields ?? [])
      .filter((field) => !MESSAGE_KEYS.some((key) => key === field.labelKey)).map((field) => `${entry.id} ${field.labelKey}`));
    expect(missing).toEqual([]);
  });
});
