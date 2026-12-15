/**
 * 族: O リング JIS B 2401 の P 系列(運動用・固定用、P3〜P400)と G 系列(固定用、G25〜G300)。M-31(設計 §2.3)。系列ごとに 1 つの族にする。
 *
 * 寸法は資料 K5-9(製造元の公開カタログの「JIS B 2401」の表、規格寸法の表)の
 * 「O リングの寸法」の欄の 呼び番号・内径 d1・太さ d2 を、頁の画像から読んだ 1 回目の転記。
 * 2 回目の独立の読み(語の位置と太さの欄の区切りの線から)は catalogOracles.fixture.ts の oRing で、検査が照らす。
 * 許容差・溝の寸法・材料の区分は扱わない。形は内径 d1・太さ d2 のトーラス(`profiles/oRing.ts`)。質量はゴムの密度による概算。
 * 選ぶ画面の寸法の欄(P-01、P・G で同じ): 内径は細かく続いて並ぶので範囲で、太さ(線材の径)は決まった段の値なので表にある値から選んで絞る。
 */
import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { buildORingPart, oRingVolume, type ORingDimensions } from '../profiles/oRing.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

/** 出どころの欄は資料の番号・頁を持つ(資料の URL と発行元は製品に書かない。担当の資料の記録に置く)。 */
const O_RING_EVIDENCE = {
  title: CATALOG_EVIDENCE_TITLES.oRing,
  edition: null,

  locator: 'PDF 83〜87 頁(冊子 108〜117 頁)「O リングの寸法」の欄: 呼び番号・内径 d1・太さ d2(許容差・溝部の寸法は使わない)',
  reference: 'K5-9',
} as const;

type Series = 'P' | 'G';

/** 太さ d2 ごとの [呼び番号の数字の部分, 内径 d1](mm)。 */
const GROUPS: Readonly<Record<Series, readonly (readonly [number, readonly (readonly [string, number])[]])[]>> = {
  P: [
    [1.9, [['3', 2.8], ['4', 3.8], ['5', 4.8], ['6', 5.8], ['7', 6.8], ['8', 7.8], ['9', 8.8], ['10', 9.8]]],
    [2.4, [['10A', 9.8], ['11', 10.8], ['11.2', 11], ['12', 11.8], ['12.5', 12.3], ['14', 13.8], ['15', 14.8], ['16', 15.8],
      ['18', 17.8], ['20', 19.8], ['21', 20.8], ['22', 21.8]]],
    [3.5, [['22A', 21.7], ['22.4', 22.1], ['24', 23.7], ['25', 24.7], ['25.5', 25.2], ['26', 25.7], ['28', 27.7], ['29', 28.7],
      ['29.5', 29.2], ['30', 29.7], ['31', 30.7], ['31.5', 31.2], ['32', 31.7], ['34', 33.7], ['35', 34.7], ['35.5', 35.2],
      ['36', 35.7], ['38', 37.7], ['39', 38.7], ['40', 39.7], ['41', 40.7], ['42', 41.7], ['44', 43.7], ['45', 44.7], ['46', 45.7],
      ['48', 47.7], ['49', 48.7], ['50', 49.7]]],
    [5.7, [['48A', 47.6], ['50A', 49.6], ['52', 51.6], ['53', 52.6], ['55', 54.6], ['56', 55.6], ['58', 57.6], ['60', 59.6],
      ['62', 61.6], ['63', 62.6], ['65', 64.6], ['67', 66.6], ['70', 69.6], ['71', 70.6], ['75', 74.6], ['80', 79.6], ['85', 84.6],
      ['90', 89.6], ['95', 94.6], ['100', 99.6], ['102', 101.6], ['105', 104.6], ['110', 109.6], ['112', 111.6], ['115', 114.6],
      ['120', 119.6], ['125', 124.6], ['130', 129.6], ['132', 131.6], ['135', 134.6], ['140', 139.6], ['145', 144.6], ['150', 149.6]]],
    [8.4, [['150A', 149.5], ['155', 154.5], ['160', 159.5], ['165', 164.5], ['170', 169.5], ['175', 174.5], ['180', 179.5],
      ['185', 184.5], ['190', 189.5], ['195', 194.5], ['200', 199.5], ['205', 204.5], ['209', 208.5], ['210', 209.5], ['215', 214.5],
      ['220', 219.5], ['225', 224.5], ['230', 229.5], ['235', 234.5], ['240', 239.5], ['245', 244.5], ['250', 249.5], ['255', 254.5],
      ['260', 259.5], ['265', 264.5], ['270', 269.5], ['275', 274.5], ['280', 279.5], ['285', 284.5], ['290', 289.5], ['295', 294.5],
      ['300', 299.5], ['315', 314.5], ['320', 319.5], ['335', 334.5], ['340', 339.5], ['355', 354.5], ['360', 359.5], ['375', 374.5],
      ['385', 384.5], ['400', 399.5]]],
  ],
  G: [
    [3.1, [['25', 24.4], ['30', 29.4], ['35', 34.4], ['40', 39.4], ['45', 44.4], ['50', 49.4], ['55', 54.4], ['60', 59.4],
      ['65', 64.4], ['70', 69.4], ['75', 74.4], ['80', 79.4], ['85', 84.4], ['90', 89.4], ['95', 94.4], ['100', 99.4], ['105', 104.4],
      ['110', 109.4], ['115', 114.4], ['120', 119.4], ['125', 124.4], ['130', 129.4], ['135', 134.4], ['140', 139.4], ['145', 144.4]]],
    [5.7, [['150', 149.3], ['155', 154.3], ['160', 159.3], ['165', 164.3], ['170', 169.3], ['175', 174.3], ['180', 179.3],
      ['185', 184.3], ['190', 189.3], ['195', 194.3], ['200', 199.3], ['210', 209.3], ['220', 219.3], ['230', 229.3], ['240', 239.3],
      ['250', 249.3], ['260', 259.3], ['270', 269.3], ['280', 279.3], ['290', 289.3], ['300', 299.3]]],
  ],
};

function rowsOf(series: Series): readonly CatalogItemRow[] {
  return GROUPS[series].flatMap(([crossSection, entries]) => entries.map(([number, innerDiameter]): CatalogItemRow => ({
    key: `${series}${number}`,
    size: `${series}${number}`,
    standardLabel: 'JIS B 2401',
    densityMaterialId: 'rubber',
    dims: { innerDiameter, crossSection },
    evidence: O_RING_EVIDENCE,
    verification: 'manufacturer-catalog',
    verified: true,
    note: '',
  })));
}

function dimensionsOf(row: CatalogItemRow): ORingDimensions {
  return { innerDiameter: row.dims.innerDiameter ?? NaN, crossSection: row.dims.crossSection ?? NaN };
}

function familyOf(series: Series, id: string, kindKey: string): CatalogFamily {
  const partName = (row: CatalogItemRow): string => `O リング ${row.size}`;
  return {
    id,
    group: 'mechanical',
    kindKey,
    catalogRevision: 'o-ring-2026-11-r1',
    generatorRevision: 'o-ring-1',
    options: [],
    stock: 'count',
    diagram: 'oRing',
    rows: rowsOf(series),
    filterFields: [
      { key: 'innerDiameter', labelKey: 'catalog.dimension.innerDiameter', unit: 'mm', kind: 'range' },
      { key: 'crossSection', labelKey: 'catalog.dimension.crossSection', unit: 'mm', kind: 'exact' },
    ],
    build: (row) => buildORingPart(dimensionsOf(row), partName(row)),
    nominalVolume: (row) => oRingVolume(dimensionsOf(row)),
    partName,
  };
}

export const O_RING_FAMILIES: Readonly<Record<Series, CatalogFamily>> = {
  P: familyOf('P', 'o-ring-p', 'catalog.mechanical.kind.oRingP'),
  G: familyOf('G', 'o-ring-g', 'catalog.mechanical.kind.oRingG'),
};
