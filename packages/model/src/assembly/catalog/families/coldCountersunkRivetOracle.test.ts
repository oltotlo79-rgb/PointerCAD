// 規格資料の出典は規格番号と一般名で照合する。
/**
 * P-11 冷間成形の皿リベット(90° と 75°。coldCountersunkRivet.ts)の行と、JIS B 1213:1995 の表の独立の読みの突合せ。
 * READING は、独立の読みと一致した値(呼び径 d・皿頭径 Dk・皿頭の角度)。製品のファイルから値を取らない。
 */
import { describe, expect, it } from 'vitest';

import { COLD_COUNTERSUNK_RIVET_75_FAMILY, COLD_COUNTERSUNK_RIVET_FAMILY } from './coldCountersunkRivet.js';

const READING = [
  [1, 2, 90],
  [1.2, 2.4, 90],
  [1.4, 2.8, 90],
  [1.6, 3.2, 90],
  [1.7, 3.4, 90],
  [2, 4, 90],
  [2.3, 4.6, 90],
  [2.5, 5, 90],
  [2.6, 5.2, 90],
  [3, 6, 90],
  [3.5, 7, 90],
  [4, 8, 90],
  [4.5, 9, 90],
  [5, 10, 90],
  [6, 12, 90],
  [8, 16, 90],
  [10, 16, 75],
  [12, 19, 75],
  [13, 21, 75],
  [14, 22, 75],
] as const;

describe('JIS B 1213 の皿リベットの行', () => {
  it('90° と 75° の族は、読みの皿リベットの行と呼び径・皿頭径・角度で同じ並びに一致する', () => {
    for (const [family, angle] of [[COLD_COUNTERSUNK_RIVET_FAMILY, 90], [COLD_COUNTERSUNK_RIVET_75_FAMILY, 75]] as const) {
      expect(family.rows.map((row) => [row.dims.nominalDiameter, row.dims.headDiameter, row.dims.countersinkAngle]))
        .toEqual(READING.filter((reading) => reading[2] === angle));
    }
    expect(READING).toHaveLength(20);
  });
});
