/**
 * 歯車の族の部品名(部品表・CSV・保存に出る)。数は入れた文字のまま出し(lengthOption.ts の lengthText と同じ形)、
 * JIS の行のはすば歯車は歯直角のモジュールと規格の圧力角で呼ぶ。期待は入力から決まる文字列。
 */
import { describe, expect, it } from 'vitest';

import { NORMAL_MODULE_ROWS } from './gearNormalModule.js';
import { HELICAL_GEAR_FAMILY, HELICAL_JIS_GEAR_FAMILY, RACK_GEAR_FAMILY, SPUR_GEAR_FAMILY, SPUR_JIS_GEAR_FAMILY } from './involuteGear.js';

describe('歯車の部品名', () => {
  it('JIS のはすば歯車は、歯直角のモジュールと規格の圧力角 20° で呼び、軸直角の圧力角を名前に入れない', () => {
    const row = NORMAL_MODULE_ROWS.find(({ size }) => size === 'm2 (I)');
    if (row === undefined) throw new Error('m2');
    expect(HELICAL_JIS_GEAR_FAMILY.partName(row, { teeth: '24', width: '12', phase: '0', helixAngle: '15' }))
      .toBe('はすば歯車 JIS 歯直角m2 (I) 歯数24 歯直角圧力角20° 歯幅12 ねじれ角15°');
    expect(SPUR_JIS_GEAR_FAMILY.partName(row, { teeth: '24', width: '12', phase: '0' }))
      .toBe('平歯車 JIS m2 (I) 歯数24 圧力角20° 歯幅12');
  });

  it('寸法指定は入れた文字のまま出し、はすば歯車は入れた値が軸直角である事を断る', () => {
    const row = SPUR_GEAR_FAMILY.rows[0];
    if (row === undefined) throw new Error('row');
    const values = { module: '1/3', teeth: '30', pressureAngle: '20', addendum: '0.4', dedendum: '0.5', width: '10', phase: '0' };
    expect(SPUR_GEAR_FAMILY.partName(row, values)).toBe('平歯車 寸法指定 m1/3 歯数30 圧力角20° 歯幅10');
    expect(HELICAL_GEAR_FAMILY.partName(row, { ...values, helixAngle: '20' }))
      .toBe('はすば歯車 寸法指定 軸直角m1/3 歯数30 軸直角圧力角20° 歯幅10 ねじれ角20°');
    const rackRow = RACK_GEAR_FAMILY.rows[0];
    if (rackRow === undefined) throw new Error('rack row');
    expect(RACK_GEAR_FAMILY.partName(rackRow, values)).toBe('ラック 寸法指定 m1/3 歯数30 圧力角20° 歯幅10');
  });
});
