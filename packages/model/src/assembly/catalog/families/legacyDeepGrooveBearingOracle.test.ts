// 規格資料の出典は規格番号と一般名で照合する。
/**
 * P-09 深溝玉軸受の従来の入口(legacyDeepGrooveBearing.ts)の 57 行と、寸法表の 2 回目の独立の読み
 * (standard/deepGrooveBallBearingOracle.fixture.ts。製品の表を見ずに取り出した)の突合せ。
 * 族の網羅の検査(catalogFamilyListsPolicy.test.ts)は、families の直下で本体を読む独立の読みの検査を求めるので、ここに置く。
 * 寸法表そのもの(standard/bearings.ts)の突合せは standard/deepGrooveBallBearingOracle.test.ts のまま。
 */
import { describe, expect, it } from 'vitest';

import { ALL_DEEP_GROOVE_BALL_BEARINGS } from '../../standard/bearings.js';
import { DEEP_GROOVE_BALL_BEARING_ORACLE } from '../../standard/deepGrooveBallBearingOracle.fixture.js';
import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import { LEGACY_DEEP_GROOVE_ENTRY } from '../registry/p09.js';

import { LEGACY_DEEP_GROOVE_FAMILY } from './legacyDeepGrooveBearing.js';

describe('P-09 深溝玉軸受の従来の入口の行', () => {
  it('57 行が、寸法表の独立の読みと d・D・B・r(最小)で一致し、窓には出さない', async () => {
    expect(LEGACY_DEEP_GROOVE_FAMILY.rows.map(({ size, dims, listed }) =>
      [size, dims.boreDiameter, dims.outsideDiameter, dims.width, dims.minimumChamfer, listed]))
      .toEqual(DEEP_GROOVE_BALL_BEARING_ORACLE.rows.map(([size, d, D, B, r]) =>
        [size, Number(d), Number(D), Number(B), Number(r), false]));
    expect(LEGACY_DEEP_GROOVE_FAMILY.rows.map(({ key }) => key))
      .toEqual(ALL_DEEP_GROOVE_BALL_BEARINGS.map(({ key }) => key));
    await PRODUCT_CATALOG_REGISTRY.ensure([LEGACY_DEEP_GROOVE_ENTRY.id]);
    expect(PRODUCT_CATALOG_REGISTRY.loaded(LEGACY_DEEP_GROOVE_ENTRY.id)?.rows).toEqual(LEGACY_DEEP_GROOVE_FAMILY.rows);
    expect(PRODUCT_CATALOG_REGISTRY.entry(LEGACY_DEEP_GROOVE_ENTRY.id)?.commandOnly).toBe(true);
  });
});
