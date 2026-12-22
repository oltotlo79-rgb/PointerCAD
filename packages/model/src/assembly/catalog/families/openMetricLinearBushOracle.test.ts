import { expect, it } from 'vitest';

import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import { OPEN_METRIC_LINEAR_BUSH as family } from './openMetricLinearBush.js';

// 製品の行を写さず、別々の 2 つの資料の読みが一致した値から作った表。
// 並び: innerDiameter, outerDiameter, length, openingWidth, openingAngle, grooveWidth, grooveBottomDiameter, grooveOuterEdgeSpan。
const INDEPENDENT_ROWS = [
  [13, 23, 32, 9, 80, 1.3, 22, 23],
  [20, 32, 42, 11, 60, 1.6, 30.5, 30.5],
  [25, 40, 59, 12, 50, 1.85, 38, 41],
  [30, 45, 64, 15, 50, 1.85, 43, 44.5],
  [35, 52, 70, 17, 50, 2.1, 49, 49.5],
  [40, 60, 80, 20, 50, 2.1, 57, 60.5],
  [50, 80, 100, 25, 50, 2.6, 76.5, 74],
  [60, 90, 110, 30, 50, 3.15, 86.5, 85],
];

it('開放形リニアブシュの 8 寸法が、独立の読みの表と全行一致する', async () => {
  await PRODUCT_CATALOG_REGISTRY.ensure([family.id]);
  expect(PRODUCT_CATALOG_REGISTRY.loaded(family.id)).toBe(family);
  expect(family.rows.map(({ dims }) => [dims.innerDiameter, dims.outerDiameter, dims.length, dims.openingWidth, dims.openingAngle, dims.grooveWidth, dims.grooveBottomDiameter, dims.grooveOuterEdgeSpan])).toEqual(INDEPENDENT_ROWS);
});
