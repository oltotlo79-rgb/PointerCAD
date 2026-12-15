import { describe, expect, it } from 'vitest';

import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import { buildCatalogItemPart, createCatalogItemSource } from '../source.js';
import { SQUARE_NUT_FAMILY } from './squareNut.js';

// JIS B 1163:2009、印刷5頁 表5、注c。二読が一致した s・m の基準寸法だけを固定する。
const LISTED_NOMINAL_ROWS = [
  { key: 'M3', diameter: 3, acrossFlats: 5.5, height: 2.4, locator: '5頁 表5 第1行' },
  { key: 'M4', diameter: 4, acrossFlats: 7, height: 3.2, locator: '5頁 表5 第2行' },
  { key: 'M5', diameter: 5, acrossFlats: 8, height: 4, locator: '5頁 表5 第3行' },
  { key: 'M6', diameter: 6, acrossFlats: 10, height: 5, locator: '5頁 表5 第4行' },
  { key: 'M8', diameter: 8, acrossFlats: 13, height: 6.5, locator: '5頁 表5 第5行' },
  { key: 'M10', diameter: 10, acrossFlats: 17, height: 8, locator: '5頁 表5 第6行' },
] as const;

describe('JIS B 1163 の四角ナット', () => {
  it('注cで外角の面取りを省略できる6呼びの基準寸法と出どころを保持する', () => {
    expect(SQUARE_NUT_FAMILY.rows.map((row) => ({
      key: row.key, diameter: row.dims.nominalDiameter, acrossFlats: row.dims.acrossFlats, height: row.dims.height,
      locator: row.evidence.locator,
    }))).toEqual(LISTED_NOMINAL_ROWS);
    for (const row of SQUARE_NUT_FAMILY.rows) {
      expect(row.evidence).toMatchObject({ edition: '2009', reference: 'JIS B 1163:2009' });
      expect(row.verification).toBe('final-standard');
      expect(row.omitDefaultDensity).toBe(true);
    }
  });

  it('実登録から行を読み、選択の保存キーと版で6呼びとも同じ形を再構築する', async () => {
    const id = 'square-nut-jis-b1163';
    await PRODUCT_CATALOG_REGISTRY.ensure([id]);
    const family = PRODUCT_CATALOG_REGISTRY.loaded(id);
    expect(family).toBe(SQUARE_NUT_FAMILY);
    for (const row of SQUARE_NUT_FAMILY.rows) {
      const source = createCatalogItemSource(SQUARE_NUT_FAMILY, row);
      expect(source.options).toEqual({ family: id, item: row.key });
      expect(source.catalogRevision).toBe('jis-b-1163-2009-r1');
      expect(source.generatorRevision).toBe('square-nut-nominal-r1');
      const expected = SQUARE_NUT_FAMILY.build(row, {});
      expect(expected).not.toBeNull();
      expect(buildCatalogItemPart(source)).toEqual(expected);
    }
  });
});
