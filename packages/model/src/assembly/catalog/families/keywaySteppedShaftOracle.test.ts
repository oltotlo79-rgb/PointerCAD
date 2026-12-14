// 規格資料の出典は規格番号と一般名で照合する。
/**
 * P-13 キー溝付きの段付き軸(keywaySteppedShaft.ts)の行と、JIS B 1301:1996 の平行キーの表の独立の読みの突合せ。
 * READING は、独立の読みと一致した値(8×7 の 1 行)。製品のファイルから値を取らない。
 */
import { describe, expect, it } from 'vitest';

import { KEYWAY_STEPPED_SHAFT_FAMILY } from './keywaySteppedShaft.js';

const READING = { b: 8, h: 7, rMin: 0.16, rMax: 0.25, t1Shaft: 4, t2Hub: 3.3, shaftRangeLowRef: 22, shaftRangeHighRef: 30 } as const;

describe('JIS B 1301 のキー溝付きの段付き軸の行', () => {
  it('行は呼び 8×7 の 1 行だけで、溝の幅は b、軸の溝の深さは t1', () => {
    expect(KEYWAY_STEPPED_SHAFT_FAMILY.rows.map((row) => [row.key, row.size, row.dims])).toEqual([
      [`${READING.b}x${READING.h}`, `${READING.b}x${READING.h}`, { width: READING.b, depth: READING.t1Shaft }],
    ]);
  });
});
