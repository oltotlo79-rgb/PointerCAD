import { expect, it } from 'vitest';

import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import { SINTERED_FLANGED_BUSHING as family } from './sinteredFlangedBushing.js';

// 製品の行を写さず、別々の 2 つの資料の読みが一致した値から作った表。
// 並び: innerDiameter, outerDiameter, length, flangeDiameter, flangeThickness。
const INDEPENDENT_ROWS = [
  [8, 12, 6, 16, 2],
  [8, 12, 8, 16, 2],
  [8, 12, 10, 16, 2],
  [8, 12, 12, 16, 2],
];

it('つば付き焼結ブシュの 5 寸法が、独立の読みの表と全行一致する', async () => {
  await PRODUCT_CATALOG_REGISTRY.ensure([family.id]);
  expect(PRODUCT_CATALOG_REGISTRY.loaded(family.id)).toBe(family);
  expect(family.rows.map(({ dims }) => [dims.innerDiameter, dims.outerDiameter, dims.length, dims.flangeDiameter, dims.flangeThickness])).toEqual(INDEPENDENT_ROWS);
});
