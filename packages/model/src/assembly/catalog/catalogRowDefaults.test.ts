/**
 * 規格部品の選ぶ画面で行を選んだまま置く時の形の検査。登録の表の全部の族の全部の行について、選ぶ画面が作るのと同じ保存の形
 * (createCatalogItemSource)で形を作る。既定が空欄の P-14 の 2 族では空欄の拒否と、別途指定した寸法での成立を確かめる。
 */
import { beforeAll, describe, expect, it } from 'vitest';

import { PRODUCT_CATALOG_REGISTRY } from './registry.js';
import { buildCatalogItemPart, catalogItemRejection, createCatalogItemSource } from './source.js';

const SPECIFIED_DIMENSIONS: Readonly<Partial<Record<string, Readonly<Record<string, string>>>>> = {
  'shaft-holder-specified': {
    width: '64', depth: '24', height: '36', shaftDiameter: '10+6', mountDiameter: '6', mountSpacing: '44',
  },
  'ball-screw-specified': {
    shaftDiameter: '20', shaftLength: '60*2', lead: '5', grooveDepth: '1', endMargin: '10',
    nutDiameter: '34', nutBore: '20.5', nutLength: '24', nutStart: '37',
  },
};

beforeAll(async () => {
  await PRODUCT_CATALOG_REGISTRY.ensure(PRODUCT_CATALOG_REGISTRY.entries.map((entry) => entry.id));
});

describe('行を選んだまま置く時の既定の値', () => {
  it('登録の表の全部の族の全部の行は、既定の値の保存の形で断られず、形を作る', () => {
    const refused: string[] = [];
    let rows = 0;
    for (const entry of PRODUCT_CATALOG_REGISTRY.entries) {
      const family = PRODUCT_CATALOG_REGISTRY.loaded(entry.id);
      if (family === undefined) throw new Error(`${entry.id} を読み込めない`);
      const dimensions = SPECIFIED_DIMENSIONS[entry.id];
      if (dimensions !== undefined) expect(family.rows.map((row) => row.key)).toEqual(['specified']);
      for (const row of family.rows) {
        rows += 1;
        if (dimensions !== undefined) {
          const blank = createCatalogItemSource(family, row);
          expect(catalogItemRejection(blank)).toMatchObject({
            code: 'invalid-option-value', fields: Object.keys(dimensions).sort(),
          });
          expect(buildCatalogItemPart(blank)).toBeNull();
        }
        const source = createCatalogItemSource(family, row, dimensions);
        const rejection = catalogItemRejection(source);
        if (rejection !== null || buildCatalogItemPart(source) === null) refused.push(`${entry.id} ${row.key} ${JSON.stringify(source.options)}`);
      }
    }
    expect(rows).toBeGreaterThan(0);
    expect(refused).toEqual([]);
  });
});
