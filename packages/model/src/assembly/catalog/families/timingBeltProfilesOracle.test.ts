// 規格資料の出典は規格番号と一般名で照合する。
/**
 * 歯付きベルト 台形歯形(timingBeltProfiles.ts の XL・L・H)の行と、JIS B 1856:2018 表 2・表 8 の独立の読みの突合せ。
 * 表の値は、独立の読みと一致した値。製品のファイルから値を取らない。
 * 記号は表のまま(twoBeta は 2β)。a はピッチ線から歯底面まで、hs はベルトの厚さ、ht は歯の高さ。
 */
import { describe, expect, it } from 'vitest';

import { DRIVE_TIMING_FAMILY, DRIVE_TIMING_PROFILES } from './timingBeltProfiles.js';

/** 表 2: 種類 → 基準寸法(mm と度)。 */
const TABLE_2 = {
  XL: { Pb: 5.08, twoBeta: 50, S: 2.57, ht: 1.27, hs: 2.3, rr: 0.38, ra: 0.38, a: 0.254 },
  L: { Pb: 9.525, twoBeta: 40, S: 4.65, ht: 1.91, hs: 3.6, rr: 0.51, ra: 0.51, a: 0.381 },
  H: { Pb: 12.7, twoBeta: 40, S: 6.12, ht: 2.29, hs: 4.3, rr: 1.02, ra: 1.02, a: 0.686 },
} as const;

/** 表 8: 種類 → [呼び幅, 基準幅(mm)]。 */
const TABLE_8: Readonly<Record<string, readonly (readonly [string, number])[]>> = {
  XL: [['025', 6.4], ['031', 7.9], ['037', 9.5]],
  L: [['050', 12.7], ['075', 19.1], ['100', 25.4]],
  H: [['075', 19.1], ['100', 25.4], ['150', 38.1], ['200', 50.8], ['300', 76.2]],
};

describe('JIS B 1856 の歯付きベルト 台形歯形の行', () => {
  it('行は表 2 の読みの種類の順で、寸法は基準寸法から作られる', () => {
    expect(DRIVE_TIMING_FAMILY.rows.map((row) => [row.key, row.dims])).toEqual(Object.entries(TABLE_2).map(([key, value]) => [key, {
      pitch: value.Pb, toothAngle: value.twoBeta, toothBaseWidth: value.S, toothHeight: value.ht,
      toothRootRadius: value.rr, toothTipRadius: value.ra, backOffset: value.hs - value.ht - value.a, landOffset: value.a,
    }]));
  });

  it('掛ける物の呼びの幅は、表 8 の読みの呼び幅と基準幅', () => {
    expect(DRIVE_TIMING_PROFILES.map((profile) => [profile.row.key, profile.widths])).toEqual(Object.entries(TABLE_8)
      .map(([key, widths]) => [key, widths.map(([nominal, width]) => ({ key: nominal, width }))]));
  });
});
