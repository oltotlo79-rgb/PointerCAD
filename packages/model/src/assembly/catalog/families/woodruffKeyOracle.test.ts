import { expect, it } from 'vitest';

import { resolvePart } from '../../../part/resolvePart.js';
import { woodruffKeyOutline } from '../profiles/woodruffAndTaperKeys.js';
import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import { WOODRUFF_KEY_FLAT_BOTTOM, WOODRUFF_KEY_ROUND_BOTTOM } from './woodruffKeys.js';

const SOURCE_TABLE = [
  ["1x4", 1, 4, 1.4, 1.1],
  ["1.5x7", 1.5, 7, 2.6, 2.1],
  ["2x7", 2, 7, 2.6, 2.1],
  ["2x10", 2, 10, 3.7, 3],
  ["2.5x10", 2.5, 10, 3.7, 3],
  ["3x13", 3, 13, 5, 4],
  ["3x16", 3, 16, 6.5, 5.2],
  ["4x16", 4, 16, 6.5, 5.2],
  ["4x19", 4, 19, 7.5, 6],
  ["5x16", 5, 16, 6.5, 5.2],
  ["5x19", 5, 19, 7.5, 6],
  ["5x22", 5, 22, 9, 7.2],
  ["6x22", 6, 22, 9, 7.2],
  ["6x25", 6, 25, 10, 8],
  ["8x28", 8, 28, 11, 8.8],
  ["10x32", 10, 32, 13, 10.4],
] as const;

it('付表3の現行呼びを丸底と平底に分け、軸を X・幅を Y・高さを Z に保つ', async () => {
  const forms = [[WOODRUFF_KEY_ROUND_BOTTOM, 'WA', false], [WOODRUFF_KEY_FLAT_BOTTOM, 'WB', true]] as const;
  await PRODUCT_CATALOG_REGISTRY.ensure(forms.map(([family]) => family.id));
  for (const [family, form, flat] of forms) {
    expect(PRODUCT_CATALOG_REGISTRY.loaded(family.id)).toBe(family);
    expect(family.stock).toBe('count');
    expect(family.rows.map((row) => [row.key, row.dims.width, row.dims.diameter, row.dims.height]))
      .toEqual(SOURCE_TABLE.map(([key, b, d0, h, h1]) => [key, b, d0, flat ? h1 : h]));
    const row = family.rows.find((entry) => entry.key === '3x16');
    if (row === undefined) throw new Error('Missing published 3x16');
    expect(row.evidence.locator).toBe(`付表3 8 頁 第8行 ${form}`);
    const built = family.build(row, {});
    if (built === null) throw new Error('The published profile is missing');
    expect(built.solids).toMatchObject([{ kind: 'extrude', symmetric: true, distance: { value: 3 } }]);
    expect(built.sketches.flatMap((sketch) => sketch.features).filter((entry) => entry.kind === 'arc'))
      .toHaveLength(flat ? 2 : 1);
    expect(resolvePart(built).errors).toEqual([]);
    expect(family.partName(row, {})).toContain('3×16');
  }
  const profile = woodruffKeyOutline({ width: 3, parentDiameter: 16, height: 6.5, flatHeight: 5.2 });
  expect(profile?.[1]).toMatchObject({ kind: 'line', from: [expect.any(Number), -5.2], to: [expect.any(Number), -5.2] });
});
