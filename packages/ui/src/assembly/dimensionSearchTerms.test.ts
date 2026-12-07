/**
 * 検索の寸法の語(P-02)の読み方・比べ方・窓の寸法の欄の初めの値。族の表は読まず、宣言の欄と行の寸法を検査の中で作る
 * (族の表を読んだ検索の並びでの確かめは catalogSearch.test.ts)。語は検索の揃えの後の物(半角・小文字)を渡す。
 */
import { describe, expect, it } from 'vitest';

import { t } from '../i18n/t.js';
import type { CatalogFilterField } from './catalogRowFilter.js';
import { dimensionDraftsOf, dimensionLabelNames, matchesDimensionTerms, readDimensionTerms, type DimensionTerm } from './dimensionSearchTerms.js';

const INNER = 'catalog.dimension.innerDiameter';
const OUTER = 'catalog.dimension.outerDiameter';
const PITCH = 'catalog.dimension.pitch';
const SECTION = 'catalog.dimension.crossSection';

const bore: CatalogFilterField = { key: 'boreDiameter', labelKey: INNER, unit: 'mm', kind: 'range' };
const outside: CatalogFilterField = { key: 'outsideDiameter', labelKey: OUTER, unit: 'mm', kind: 'range' };
const pitch: CatalogFilterField = { key: 'pitch', labelKey: PITCH, unit: 'mm', kind: 'exact' };
const section: CatalogFilterField = { key: 'crossSection', labelKey: SECTION, unit: 'mm', kind: 'exact' };

/** 名前(揃える前の文字。日本語の名前は揃えても変わらない)から欄の名前の鍵への表。検索の並びが作る表と同じ形。 */
function labelsOf(fields: readonly CatalogFilterField[]): ReadonlyMap<string, readonly string[]> {
  const labels = new Map<string, readonly string[]>();
  for (const [name, labelKey] of dimensionLabelNames(fields)) labels.set(name, [...(labels.get(name) ?? []), labelKey]);
  return labels;
}

const labels = labelsOf([bore, outside, pitch, section]);
const term = (name: string, labelKey: string, min: number | null, max: number | null, single: boolean): DimensionTerm =>
  ({ name, labelKeys: [labelKey], min, max, single });

describe('欄の名前の表', () => {
  it('宣言の欄の名前(重なりなし)と、断面の太さの言い換え 2 つを読む。i18n に無い鍵の欄は読まない', () => {
    expect(dimensionLabelNames([bore, bore, section, { ...pitch, labelKey: 'catalog.dimension.notDeclared' }])).toEqual([
      [t(INNER), INNER],
      [t(SECTION), SECTION], [t('catalog.filter.alias.wireDiameter'), SECTION], [t('catalog.filter.alias.section'), SECTION],
    ]);
  });
});

describe('寸法の語の読み方', () => {
  it('「名前 値」の 2 語と「名前値」の 1 語(mm を付けてもよい)は同じ語。値 1 つは最小と最大が同じ値', () => {
    const expected = { words: [], terms: [term(t(INNER), INNER, 20, 20, true)] };
    expect(readDimensionTerms([t(INNER), '20'], labels)).toEqual(expected);
    expect(readDimensionTerms([`${t(INNER)}20`], labels)).toEqual(expected);
    expect(readDimensionTerms([`${t(INNER)}20mm`], labels)).toEqual(expected);
    expect(readDimensionTerms([t(INNER), '20mm'], labels)).toEqual(expected);
    expect(readDimensionTerms([t(PITCH), '1.25'], labels).terms).toEqual([term(t(PITCH), PITCH, 1.25, 1.25, true)]);
  });

  it('範囲は「~」か「〜」で、片側だけでもよい(範囲は値 1 つの語ではない)', () => {
    expect(readDimensionTerms([t(INNER), '19~21'], labels).terms).toEqual([term(t(INNER), INNER, 19, 21, false)]);
    expect(readDimensionTerms([`${t(INNER)}19〜21`], labels).terms).toEqual([term(t(INNER), INNER, 19, 21, false)]);
    expect(readDimensionTerms([t(INNER), '19mm~21mm'], labels).terms).toEqual([term(t(INNER), INNER, 19, 21, false)]);
    expect(readDimensionTerms([t(INNER), '100~'], labels).terms).toEqual([term(t(INNER), INNER, 100, null, false)]);
    expect(readDimensionTerms([t(INNER), '〜10'], labels).terms).toEqual([term(t(INNER), INNER, null, 10, false)]);
  });

  it('値と mm・範囲の印の間は空白で区切ってもよい(「内径 20 mm」「内径 19 〜 21」)。数どうしはつながない', () => {
    const WAVE = '〜';
    const single = { words: [], terms: [term(t(INNER), INNER, 20, 20, true)] };
    expect(readDimensionTerms([t(INNER), '20', 'mm'], labels)).toEqual(single);
    expect(readDimensionTerms([`${t(INNER)}20`, 'mm'], labels)).toEqual(single);
    const range = { words: [], terms: [term(t(INNER), INNER, 19, 21, false)] };
    expect(readDimensionTerms([t(INNER), '19', WAVE, '21'], labels)).toEqual(range);
    expect(readDimensionTerms([`${t(INNER)}19`, WAVE, '21'], labels)).toEqual(range);
    expect(readDimensionTerms([t(INNER), '19', `${WAVE}21`], labels)).toEqual(range);
    expect(readDimensionTerms([t(INNER), '19', 'mm', '~', '21', 'mm'], labels)).toEqual(range);
    expect(readDimensionTerms([t(INNER), '100', WAVE], labels).terms).toEqual([term(t(INNER), INNER, 100, null, false)]);
    expect(readDimensionTerms([t(INNER), WAVE, '10'], labels).terms).toEqual([term(t(INNER), INNER, null, 10, false)]);
    expect(readDimensionTerms([t(INNER), '20', '30'], labels)).toEqual({ words: ['30'], terms: [term(t(INNER), INNER, 20, 20, true)] });
    expect(readDimensionTerms([t(INNER), '20', '~', t(OUTER), '47'], labels)).toEqual({ words: [],
      terms: [term(t(INNER), INNER, 20, null, false), term(t(OUTER), OUTER, 47, 47, true)] });
    expect(readDimensionTerms(['20', 'mm'], labels)).toEqual({ words: ['20', 'mm'], terms: [] });
  });

  it('名前の後に値が無い語・値でない語・名前でない語は言葉のまま残し、寸法の語と並べて使える', () => {
    expect(readDimensionTerms([t(INNER)], labels)).toEqual({ words: [t(INNER)], terms: [] });
    expect(readDimensionTerms([t(INNER), 'abc'], labels)).toEqual({ words: [t(INNER), 'abc'], terms: [] });
    expect(readDimensionTerms([t(INNER), '~'], labels)).toEqual({ words: [t(INNER), '~'], terms: [] });
    expect(readDimensionTerms([t(INNER), '20.'], labels)).toEqual({ words: [t(INNER), '20.'], terms: [] });
    expect(readDimensionTerms(['m8', '六角ボルト'], labels)).toEqual({ words: ['m8', '六角ボルト'], terms: [] });
    expect(readDimensionTerms([`${t(INNER)}x`], labels)).toEqual({ words: [`${t(INNER)}x`], terms: [] });
    expect(readDimensionTerms(['アンギュラ', t(INNER), '20', t(OUTER), '47'], labels)).toEqual({ words: ['アンギュラ'],
      terms: [term(t(INNER), INNER, 20, 20, true), term(t(OUTER), OUTER, 47, 47, true)] });
  });

  it('名前は長い物から当てる(「断面の太さ3.5」を「太さ」と読まない)。言い換えの名前も同じ欄の語', () => {
    expect(readDimensionTerms([`${t(SECTION)}3.5`], labels).terms).toEqual([term(t(SECTION), SECTION, 3.5, 3.5, true)]);
    expect(readDimensionTerms([`${t('catalog.filter.alias.section')}3.5`], labels).terms)
      .toEqual([term(t('catalog.filter.alias.section'), SECTION, 3.5, 3.5, true)]);
    expect(readDimensionTerms([t('catalog.filter.alias.wireDiameter'), '3.5'], labels).terms)
      .toEqual([term(t('catalog.filter.alias.wireDiameter'), SECTION, 3.5, 3.5, true)]);
  });

  it('同じ名前の語が 2 つある時は限りの重なり。重ならなければ最小が最大を越える', () => {
    expect(readDimensionTerms([t(INNER), '19~21', t(INNER), '20'], labels).terms).toEqual([term(t(INNER), INNER, 20, 20, false)]);
    expect(readDimensionTerms([t(INNER), '10~', t(INNER), '~30'], labels).terms).toEqual([term(t(INNER), INNER, 10, 30, false)]);
    expect(readDimensionTerms([t(INNER), '20', t(INNER), '30'], labels).terms).toEqual([term(t(INNER), INNER, 30, 20, true)]);
  });
});

describe('行の寸法との比べ', () => {
  const bearing = { fields: [bore, outside], values: { boreDiameter: 20, outsideDiameter: 47 } };

  it('値 1 つは同じ値(許容差の中は同じ)、範囲は両端を含む。寸法の語は全部満たす行だけ', () => {
    expect(matchesDimensionTerms(bearing, [term(t(INNER), INNER, 20, 20, true)])).toBe(true);
    expect(matchesDimensionTerms(bearing, [term(t(INNER), INNER, 20 + 5e-7, 20 + 5e-7, true)])).toBe(true);
    expect(matchesDimensionTerms(bearing, [term(t(INNER), INNER, 20.001, 20.001, true)])).toBe(false);
    expect(matchesDimensionTerms(bearing, [term(t(INNER), INNER, 19, 20, false)])).toBe(true);
    expect(matchesDimensionTerms(bearing, [term(t(INNER), INNER, 20, null, false)])).toBe(true);
    expect(matchesDimensionTerms(bearing, [term(t(INNER), INNER, null, 19, false)])).toBe(false);
    expect(matchesDimensionTerms(bearing, [term(t(INNER), INNER, 20, 20, true), term(t(OUTER), OUTER, 47, 47, true)])).toBe(true);
    expect(matchesDimensionTerms(bearing, [term(t(INNER), INNER, 20, 20, true), term(t(OUTER), OUTER, 42, 42, true)])).toBe(false);
  });

  it('語の名前の欄を宣言していない行・値を持たない行・最小が最大を越える語は当たらない', () => {
    expect(matchesDimensionTerms(bearing, [term(t(SECTION), SECTION, 3.5, 3.5, true)])).toBe(false);
    expect(matchesDimensionTerms({ fields: [bore], values: {} }, [term(t(INNER), INNER, 20, 20, true)])).toBe(false);
    expect(matchesDimensionTerms(bearing, [term(t(INNER), INNER, 30, 20, true)])).toBe(false);
  });
});

describe('選び直した窓の寸法の欄の初めの値', () => {
  const screw = { fields: [pitch], values: { pitch: 1.25 } };

  it('範囲の欄は語の限り(片側は空)、一致の欄は値 1 つの語の時だけ行の値', () => {
    const bearing = { fields: [bore, outside], values: { boreDiameter: 20, outsideDiameter: 47 } };
    expect(dimensionDraftsOf(bearing, [term(t(INNER), INNER, 20, 20, true), term(t(OUTER), OUTER, 40, null, false)]))
      .toEqual({ boreDiameter: { min: '20', max: '20' }, outsideDiameter: { min: '40', max: '' } });
    expect(dimensionDraftsOf(screw, [term(t(PITCH), PITCH, 1.25, 1.25, true)])).toEqual({ pitch: { min: '1.25', max: '1.25' } });
    expect(dimensionDraftsOf(screw, [term(t(PITCH), PITCH, 1, 1.5, false)])).toEqual({});
  });

  it('行が宣言していない欄の語は入れない', () => {
    expect(dimensionDraftsOf(screw, [term(t(INNER), INNER, 20, 20, true)])).toEqual({});
  });
});
