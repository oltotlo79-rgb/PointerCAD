import { expect, it } from 'vitest';
import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import { CLOSED_METRIC_LINEAR_BUSH, STRAIGHT_SINTERED_BUSH } from './metricBushingEnvelopes.js';

// Dimensions intersected independently in the two original sources.
const EXPECTED_STRAIGHT_SINTERED_BUSH = [[5,8,4],[8,12,6],[10,14,8],[12,18,8],[14,20,10],[25,30,20]];
const EXPECTED_CLOSED_METRIC_LINEAR_BUSH = [[3,7,10],[4,8,12],[5,10,15],[6,12,19],[8,15,17],[8,15,24],[10,19,29],[12,21,30],[13,23,32],[16,28,37],[20,32,42],[25,40,59],[30,45,64],[35,52,70],[40,60,80],[50,80,100],[60,90,110]];

it('照合済みの円筒ブシュだけを寸法の呼びで扱い、同じ内径の異なる全長を区別する', async () => {
  const families = [[STRAIGHT_SINTERED_BUSH, EXPECTED_STRAIGHT_SINTERED_BUSH],
    [CLOSED_METRIC_LINEAR_BUSH, EXPECTED_CLOSED_METRIC_LINEAR_BUSH]] as const;
  await PRODUCT_CATALOG_REGISTRY.ensure(families.map(([family]) => family.id));
  for (const [family, expected] of families) {
    expect(PRODUCT_CATALOG_REGISTRY.loaded(family.id)).toBe(family);
    expect(family.stock).toBe('count');
    expect(new Set(family.rows.map((row) => row.key)).size).toBe(expected.length);
    expect(family.rows.map((row) => [row.dims.innerDiameter, row.dims.outerDiameter, row.dims.length])).toEqual(expected);
    for (const row of family.rows) {
      expect(row).toMatchObject({ verified: true, note: '', omitDefaultDensity: true });
      expect(row.evidence.locator).toContain('頁');
      expect(family.build(row, {})?.solids.map((solid) => solid.kind)).toEqual(['primitive', 'primitive', 'boolean']);
      expect(family.partName(row, {})).toContain(row.size);
      expect(family.nominalVolume(row, {})).toBeNull();
    }
  }
  const eight = CLOSED_METRIC_LINEAR_BUSH.rows.filter((row) => row.dims.innerDiameter === 8);
  expect(eight.map((row) => row.dims.length)).toEqual([17, 24]);
});
