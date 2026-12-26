import { beforeAll, expect, it } from 'vitest';

import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import type { CatalogItemRow } from '../types.js';

const CHECKER_FAMILY = 'steel-checker-plate-measured';
const PLATE_FAMILY = 'steel-rectangular-plate-stock';
const SS400_PLATE = `${PLATE_FAMILY} / SS400鋼板`;

/** 区分の名、行の数、その区分の行が在る所(族の id / 断面の種類。縞板だけは仕上げも)。 */
type Category = readonly [name: string, rows: number, ...stocks: string[]];

const CATEGORIES: readonly Category[] = [
  ['棒鋼 丸', 51, 'steel-stock-round-bars / 丸鋼'],
  ['棒鋼 角 SS400', 17, 'steel-stock-square-bars / 角鋼'],
  ['棒鋼 異形丸', 15, 'steel-stock-rebars / 異形棒鋼'],
  ['棒鋼 平鋼 SS400', 206, 'steel-stock-flat-bars / 平鋼'],
  ['棒鋼 平鋼 SM・SN', 2, 'steel-stock-flat-bars / 平鋼 SM・SN'],
  ['棒鋼 カラー平鋼 SS400', 1, 'steel-stock-flat-bars / カラー平鋼'],
  ['棒鋼 メッキ平鋼 SS400', 1, 'steel-stock-flat-bars / メッキ平鋼'],
  ['棒鋼 片開先平鋼', 2, 'steel-stock-single-bevel-bars / 片開先平鋼'],

  ['形鋼 L SS400', 44, 'x14-rolled-sections / L SS400'],
  ['形鋼 不等辺L SS400', 14, 'x14-rolled-sections / 不等辺L SS400'],
  ['形鋼 U SS400', 23, 'x14-rolled-sections / U SS400', 'x14-channel-designs / U SS400'],
  ['形鋼 等厚U SS400', 1, 'x14-parallel-channel / 等厚U SS400'],
  ['形鋼 H', 59, 'x14-rolled-sections / H'],
  ['形鋼 I SS400', 18, 'x14-rolled-sections / I SS400'],
  ['形鋼 レール', 8, 'x14-rails / レール', 'x14-rail-50-measured / レール'],
  ['形鋼 継目板のセット', 5, 'x14-rail-joints-measured / レール継目板セット'],

  ['軽量形鋼 C SSC400', 40, 'x14-light-sections / C SSC400'],
  ['軽量形鋼 軽溝 SSC400', 25, 'x14-light-sections / 軽溝 SSC400'],
  ['軽量形鋼 軽量H SWH400', 6, 'x14-light-sections / 軽量H SWH400'],
  ['軽量形鋼 デッキプレート 山高25・働き幅650', 3, 'x14-deck-sections / デッキプレート 山高25・働き幅650'],
  ['軽量形鋼 デッキプレート 山高50・働き幅614', 2, 'x14-deck-sections / デッキプレート 山高50・働き幅614'],
  ['軽量形鋼 デッキプレート 山高50・働き幅600', 2, 'x14-deck-sections / デッキプレート 山高50・働き幅600'],

  ['鋼管 角パイプ', 140, 'steel-stock-rect-tubes / 角鋼管'],
  ['鋼管 スモール角パイプ STKMR', 20, 'steel-stock-small-rect-tubes / 小形角鋼管'],
  ['鋼管 メッキスモール角パイプ', 8, 'steel-stock-small-rect-tubes / メッキ小形角鋼管'],
  ['鋼管 特殊角パイプ STKR400', 14, 'steel-stock-rect-tubes / 特殊角鋼管'],
  ['鋼管 コラム', 36, 'steel-stock-rect-tubes / コラム'],
  ['鋼管 コラム裏当金セット', 10, 'steel-stock-column-backing-sets / コラム裏当て金セット'],
  ['鋼管 構造用鋼管 STK400', 16, 'steel-stock-round-tubes / 構造用鋼管'],
  ['鋼管 足場管', 1, 'steel-stock-round-tubes / 足場管'],
  ['鋼管 ガス管 SGP', 18, 'steel-stock-round-tubes / ガス管'],

  ['鋼板 鋼種の表記なし', 25, `${PLATE_FAMILY} / 鋼板`],
  ['鋼板 SS400', 55, SS400_PLATE],
  ['鋼板 酸洗 SPHC-P', 15, `${PLATE_FAMILY} / 酸洗鋼板`],
  ['鋼板 冷板 SPCC', 15, `${PLATE_FAMILY} / 冷間圧延鋼板`],
  ['鋼板 溶融メッキ', 6, `${PLATE_FAMILY} / 溶融めっき鋼板`],
  ['鋼板 電気メッキ', 15, `${PLATE_FAMILY} / 電気めっき鋼板`],
  ['鋼板 亜鉛鉄板', 11, `${PLATE_FAMILY} / 亜鉛めっき鋼板`],
  ['鋼板 アルミ亜鉛合金めっき AZ150', 4, `${PLATE_FAMILY} / アルミ亜鉛合金めっき鋼板`],
  ['鋼板 縞板', 20, `${CHECKER_FAMILY} / 縞板`],
  ['鋼板 メッキ縞板', 6, `${CHECKER_FAMILY} / 縞板 / めっき`],
  ['鋼板 敷板', 5, 'steel-road-plate-measured / 敷板'],
  ['鋼板 高張力 540', 16, `${PLATE_FAMILY} / 高張力鋼板`],
  ['鋼板 特殊鋼 S45C', 5, `${PLATE_FAMILY} / 特殊鋼板`],
  ['鋼板 エキスパンドメタル', 43, 'steel-stock-expanded-sheets / エキスパンドメタル'],
  ['鋼板 アンチスリップ', 5, 'x14-anti-slip-plates / すべり止め鋼板'],
];

/**
 * 残る 1 区分。区分の元の一覧では別の表に在る鋼板 SS400 の、板厚・幅・長さ(mm)。
 * 寸法・鋼種・仕上げが上の「鋼板 SS400」の行と同じなので、同じ行で置く。
 */
const OTHER_SS400_PLATES: readonly string[] = [
  '3.2×1524×3048', '4.5×1524×3048', '6×1524×3048', '9×1219×2438', '9×1524×3048', '12×1219×2438',
  '12×1524×3048', '19×1524×3048', '22×1524×3048', '25×1524×3048', '28×1524×3048',
];

interface StockRow {
  readonly stock: string;
  readonly row: CatalogItemRow;
}

function stockRows(): readonly StockRow[] {
  return PRODUCT_CATALOG_REGISTRY.entries.flatMap(({ id }) =>
    (PRODUCT_CATALOG_REGISTRY.loaded(id)?.rows ?? []).flatMap((row): readonly StockRow[] => {
      if (row.steelStock === undefined) return [];
      const { section, finish } = row.steelStock;
      const plated = id === CHECKER_FAMILY && finish !== undefined ? ` / ${finish}` : '';
      return [{ stock: `${id} / ${section}${plated}`, row }];
    }));
}

beforeAll(async () => {
  await PRODUCT_CATALOG_REGISTRY.ensure(PRODUCT_CATALOG_REGISTRY.entries.map((entry) => entry.id));
});

it('棒鋼・形鋼・軽量形鋼・鋼管・鋼板の 46 区分が、登録の表に決まった数の行で在る', () => {
  const counts = new Map<string, number>();
  for (const { stock } of stockRows()) counts.set(stock, (counts.get(stock) ?? 0) + 1);
  expect(new Set(CATEGORIES.map(([name]) => name)).size).toBe(46);
  expect([...counts.keys()].sort()).toEqual(CATEGORIES.flatMap(([, , ...stocks]) => stocks).sort());
  expect(CATEGORIES.map(([name, , ...stocks]) => [name, stocks.reduce((sum, stock) => sum + (counts.get(stock) ?? 0), 0)]))
    .toEqual(CATEGORIES.map(([name, rows]) => [name, rows]));
});

it('残る 1 区分(別の表の鋼板 SS400)の 11 の寸法が、仕上げの表記の無い鋼板 SS400 の行に全部在る', () => {
  const plates = stockRows()
    .filter(({ stock, row }) => stock === SS400_PLATE && row.materialLabel === 'SS400' && row.steelStock?.finish === undefined)
    .map(({ row: { dims } }) => `${String(dims.thickness)}×${String(dims.width)}×${String(dims.length)}`);
  expect(new Set(OTHER_SS400_PLATES).size).toBe(11);
  expect(OTHER_SS400_PLATES.filter((size) => !plates.includes(size))).toEqual([]);
});
