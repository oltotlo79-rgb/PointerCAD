import { expect, it } from 'vitest';

import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import { SELF_ALIGNING_BALL_CYLINDRICAL, SELF_ALIGNING_ROLLER_CYLINDRICAL } from './cylindricalSelfAligningBearings.js';

it('公表寸法が一致した円筒穴だけを登録し、呼びと外形・個数の扱いを確かめる', async () => {
  const populations = [
    [SELF_ALIGNING_BALL_CYLINDRICAL, 86, '1200', [10, 30, 9, 0.6], 'B-82', '195'],
    [SELF_ALIGNING_ROLLER_CYLINDRICAL, 88, '22205', [25, 52, 18, 1], 'B-218', '305'],
  ] as const;
  await PRODUCT_CATALOG_REGISTRY.ensure(populations.map(([family]) => family.id));
  for (const [family, count, callout, dimensions, first, second] of populations) {
    expect(PRODUCT_CATALOG_REGISTRY.loaded(family.id)).toBe(family);
    expect(family.stock).toBe('count');
    expect(family.rows).toHaveLength(count);
    expect(new Set(family.rows.map(({ key }) => key)).size).toBe(count);
    expect(family.rows.every((row) => row.verified && row.evidence.reference === ''
      && row.evidence.locator.includes('円筒穴') && !row.key.includes('K'))).toBe(true);
    const sample = family.rows.find((row) => row.key === callout);
    if (sample === undefined) throw new Error('Missing published cylindrical specimen');
    expect([sample.dims.boreDiameter, sample.dims.outsideDiameter, sample.dims.width, sample.dims.minimumChamfer])
      .toEqual(dimensions);
    expect(sample.evidence.locator).toBe(`冊子 2203/E ${first}／冊子 B2100E-4 ${second} 円筒穴 ${callout} d・D・B・r最小`);
    expect(family.partName(sample, {})).toContain(callout);
    expect(family.build(sample, {})?.solids.map((solid) => solid.kind)).toEqual(['primitive', 'primitive', 'boolean']);
    expect(family.nominalVolume(sample, {})).toBeNull();
  }
});
