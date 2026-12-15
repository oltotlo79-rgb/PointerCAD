import { expect, it } from 'vitest';

import { resolvePart } from '../../../part/resolvePart.js';
import { headlessTaperKeyOutline } from '../profiles/woodruffAndTaperKeys.js';
import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import { buildCatalogItemPart, catalogItemRejection, createCatalogItemSource } from '../source.js';
import { HEADLESS_TAPER_KEY as family } from './headlessTaperKey.js';

const INDEPENDENT_DIMENSIONS = [
  ["2x2", 2, 2, 6, 30],
  ["3x3", 3, 3, 6, 36],
  ["4x4", 4, 4, 8, 45],
  ["5x5", 5, 5, 10, 56],
  ["6x6", 6, 6, 14, 70],
  ["8x7", 8, 7, 18, 90],
  ["10x8", 10, 8, 22, 110],
  ["12x8", 12, 8, 28, 140],
  ["14x9", 14, 9, 36, 160],
  ["16x10", 16, 10, 45, 180],
  ["18x11", 18, 11, 50, 200],
  ["20x12", 20, 12, 56, 220],
  ["22x14", 22, 14, 63, 250],
  ["25x14", 25, 14, 70, 280],
  ["28x16", 28, 16, 80, 320],
  ["32x18", 32, 18, 90, 360],
];

it('付表2の長さで頭なしキーの名目勾配を作り、空欄と範囲外を配置・再開の共通口で拒む', async () => {
  await PRODUCT_CATALOG_REGISTRY.ensure([family.id]);
  expect(PRODUCT_CATALOG_REGISTRY.loaded(family.id)).toBe(family);
  expect(family.rows.map((row) => [row.key, row.dims.width, row.dims.height, row.dims.lengthMin, row.dims.lengthMax]))
    .toEqual(INDEPENDENT_DIMENSIONS);
  expect(family.stock).toBe('count');
  const row = family.rows.find((entry) => entry.key === '4x4');
  if (row === undefined) throw new Error('Missing published 4x4 taper key');
  expect(row.evidence.locator).toBe('付表2 7 頁 第3行 頭なし T');
  expect(createCatalogItemSource(family, row).options.length).toBe('8');
  for (const length of ['', '7.999', '45.001']) {
    const source = createCatalogItemSource(family, row, { length });
    expect(catalogItemRejection(source)).toMatchObject({ code: 'invalid-option-value', fields: ['length'] });
    expect(buildCatalogItemPart(source)).toBeNull();
  }
  for (const length of ['8', '10+5', '45']) {
    const source = createCatalogItemSource(family, row, { length });
    expect(catalogItemRejection(source)).toBeNull();
    const part = buildCatalogItemPart(source);
    if (part === null) throw new Error('No profile for the accepted length');
    expect(part.solids).toMatchObject([{ kind: 'extrude', symmetric: true, distance: { value: 4 } }]);
    expect(resolvePart(part).errors).toEqual([]);
  }
  const outline = headlessTaperKeyOutline({ width: 4, heightAtThickEnd: 4, length: 15, minimumLength: 8, maximumLength: 45 });
  expect(outline?.[2]).toEqual({ kind: 'line', from: [15, 3.85], to: [0, 4] });
});
