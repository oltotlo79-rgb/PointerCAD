// 規格資料の出典は規格番号と一般名で照合する。
/**
 * P-06 歯車の JIS の 3 族(平歯車・はすば歯車・ラック。involuteGear.ts)の行と、規格の表の独立の読みの突合せ。
 * READING は、独立の読みと一致した値。製品のファイルから値を取らない。
 * JIS B 1701-2:2017 表 1(上段と下段。系列 I・II)と JIS B 1701-1:2012 表 2(標準基準ラック)。
 */
import { describe, expect, it } from 'vitest';

import { BASIC_RACK } from './gearNormalModule.js';
import { HELICAL_JIS_GEAR_FAMILY, RACK_JIS_GEAR_FAMILY, SPUR_JIS_GEAR_FAMILY } from './involuteGear.js';

const READING = {
  upperSeriesI: [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 16, 20, 25, 32, 40, 50],
  upperSeriesII: [1.125, 1.375, 1.75, 2.25, 2.75, 3.5, 4.5, 5.5, 6.5, 7, 9, 11, 14, 18, 22, 28, 36, 45],
  lowerSeriesI: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8],
  lowerSeriesII: [0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.7, 0.75, 0.9],
  avoided: 6.5,
  rack: { pressureAngle: 20, addendum: 1, dedendum: 1.25, clearance: 0.25, rootRadius: 0.38 },
} as const;

const MODULES = [
  ...[...READING.lowerSeriesI, ...READING.upperSeriesI].map((module) => ({ module, series: 'I' })),
  ...[...READING.lowerSeriesII, ...READING.upperSeriesII].map((module) => ({ module, series: 'II' })),
].sort((left, right) => left.module - right.module);

describe('JIS B 1701 の歯車の 3 族の行', () => {
  it('3 族とも、読みの 2 つの系列のモジュールを小さい順に 1 行ずつ持ち、歯末と歯元は基準ラックの倍数', () => {
    expect(MODULES).toHaveLength(52);
    for (const family of [SPUR_JIS_GEAR_FAMILY, HELICAL_JIS_GEAR_FAMILY, RACK_JIS_GEAR_FAMILY]) {
      expect(family.rows.map((row) => row.key)).toEqual(MODULES.map(({ module, series }) => `jis-normal-${series}-${module}`));
      expect(family.rows.map((row) => [row.dims.normalModule, row.dims.addendum, row.dims.dedendum]))
        .toEqual(MODULES.map(({ module }) => [module, module * READING.rack.addendum, module * READING.rack.dedendum]));
      expect(family.rows.filter((row) => row.note.includes('できるだけ避ける')).map((row) => row.dims.normalModule))
        .toEqual([READING.avoided]);
    }
  });

  it('基準ラックの値は読みの表 2 と同じ', () => {
    expect(BASIC_RACK).toEqual(READING.rack);
  });
});
