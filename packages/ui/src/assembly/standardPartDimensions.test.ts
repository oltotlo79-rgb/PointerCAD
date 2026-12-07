/**
 * 今の 7 分類の行の寸法の欄(P-03。`standardPartDimensions.ts`)。選ぶ窓の選択肢の全部が欄と値を持つ事と、代表の行の値が model の表の値の
 * ままである事を確かめる(値は fasteners.ts・bearings.ts の行番号で裏づける)。検索の並びでの確かめは catalogSearch.test.ts。
 */
import type { FastenerDimensionSeries } from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { MESSAGE_KEYS } from '../i18n/t.js';
import { standardPartDimensions } from './standardPartDimensions.js';
import {
  STANDARD_PART_CATEGORIES, standardPartChoices, standardPartUsesDimensionSeries, type StandardPartCategory,
} from './standardPartPicker.js';

const CATEGORIES = STANDARD_PART_CATEGORIES.filter((category) => category !== 'structuralSection');

/** 分類の選択肢の全部(六角ボルト・六角ナットは附属書 JA と本体の両方の寸法系)。 */
function choiceKeysOf(category: StandardPartCategory): string[] {
  const series: readonly (FastenerDimensionSeries | undefined)[] = standardPartUsesDimensionSeries(category) ? ['annexJA', 'main'] : [undefined];
  return series.flatMap((dimensionSeries) => standardPartChoices(category, dimensionSeries).map((choice) => choice.key));
}

const fieldRows = (key: string): (readonly [string, string, string])[] | undefined =>
  standardPartDimensions(key)?.fields.map((field) => [field.key, field.kind, field.labelKey] as const);

describe('今の分類の行の寸法の欄', () => {
  it('7 分類の選択肢は全部、分類の中で同じ欄と有限の値を持ち、欄の名前は文言の表にあり、値は 2 つ以上に散る', () => {
    expect(CATEGORIES).toHaveLength(7);
    const problems: string[] = [];
    for (const category of CATEGORIES) {
      const keys = choiceKeysOf(category);
      const fields = standardPartDimensions(keys[0])?.fields ?? [];
      if (fields.length === 0) problems.push(`${category}: 欄が無い`);
      for (const key of keys) {
        const dimensions = standardPartDimensions(key);
        if (dimensions?.fields !== fields) problems.push(`${key}: 欄が分類の欄と違う`);
        for (const field of fields) if (!Number.isFinite(dimensions?.values[field.key])) problems.push(`${key} ${field.key}: 値が無い`);
      }
      for (const field of fields) {
        if (!field.labelKey.startsWith('catalog.dimension.') || !MESSAGE_KEYS.some((messageKey) => messageKey === field.labelKey)) {
          problems.push(`${category} ${field.key}: 名前の鍵 ${field.labelKey}`);
        }
        if (new Set(keys.map((key) => standardPartDimensions(key)?.values[field.key])).size < 2) problems.push(`${category} ${field.key}: 値が 1 つ`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('代表の行の値は表の値のまま。7 分類に無い鍵は欄を持たない', () => {
    // fasteners.ts:17(本体の M8)・:29(附属書 JA の M10)。
    expect(standardPartDimensions('hexBolt:JIS-B-1180:2014:M8:P1.25:main')?.values).toEqual({ nominalDiameter: 8, pitch: 1.25, acrossFlats: 13 });
    expect(standardPartDimensions('hexBolt:JIS-B-1180:2014:M10:P1.5:annexJA')?.values.acrossFlats).toBe(17);
    // fasteners.ts:53(附属書 JA の M8。高さは m の最大)。
    expect(standardPartDimensions('hexNut:JIS-B-1181:2014:M8:P1.25:annexJA')?.values).toEqual({ nominalDiameter: 8, acrossFlats: 13, heightMax: 6.5 });
    // fasteners.ts:66(平座金 M8 の d1・d2)・:80(ばね座金 M8 の内径・外径)。
    expect(standardPartDimensions('plainWasher:JIS-B-1256:2008:M8')?.values).toEqual({ nominalDiameter: 8, innerDiameter: 8.4, outerDiameter: 16 });
    expect(standardPartDimensions('springWasher:JIS-B-1251:2018:M8')?.values).toEqual({ nominalDiameter: 8, innerDiameter: 8.2, outerDiameter: 15.4 });
    // fasteners.ts:94(六角穴付きボルト M8)・:108(なべ小ねじ M8)。
    expect(standardPartDimensions('socketHeadCapScrew:JIS-B-1176:2014:M8:P1.25')?.values).toEqual({ nominalDiameter: 8, pitch: 1.25 });
    expect(standardPartDimensions('panHeadScrew:JIS-B-1111:2017:M8')?.values).toEqual({ nominalDiameter: 8, pitch: 1.25 });
    // bearings.ts:13(6204 の d・D・B)。
    expect(standardPartDimensions('deepGrooveBallBearing:JIS-B-1521:2012:6204')?.values).toEqual({ boreDiameter: 20, outsideDiameter: 47, width: 14 });
    expect(standardPartDimensions('steel:unknown')).toBeUndefined();
    expect(standardPartDimensions('hexBolt:no-such-row')).toBeUndefined();
  });

  it('欄の鍵・比べ方・名前の鍵は族の宣言と同じ物(六角ナットの高さは m の最大で範囲、深溝玉軸受は族の軸受と同じ鍵)', () => {
    expect(fieldRows('hexNut:JIS-B-1181:2014:M8:P1.25:main')).toEqual([
      ['nominalDiameter', 'exact', 'catalog.dimension.nominalDiameter'], ['acrossFlats', 'exact', 'catalog.dimension.acrossFlats'],
      ['heightMax', 'range', 'catalog.dimension.height'],
    ]);
    expect(fieldRows('deepGrooveBallBearing:JIS-B-1521:2012:6204')).toEqual([
      ['boreDiameter', 'range', 'catalog.dimension.innerDiameter'], ['outsideDiameter', 'range', 'catalog.dimension.outerDiameter'],
      ['width', 'range', 'catalog.dimension.width'],
    ]);
  });
});
