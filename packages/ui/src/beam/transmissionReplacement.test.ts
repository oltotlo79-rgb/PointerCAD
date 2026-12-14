import { exactExpressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import { replacedEndForce } from './transmissionReplacement.js';

const force: readonly [number, number, number] = [120, -35.5, 0];
// beamSession.ts の 'transmission-force' が端の欄へ書く文字(exactExpressionValueFromNumber(value).source)と同じ物。
const written: readonly [string, string, string] = [
  exactExpressionValueFromNumber(force[0]).source,
  exactExpressionValueFromNumber(force[1]).source,
  exactExpressionValueFromNumber(force[2]).source,
];

describe('伝動の力を移す時に置き換わる端の荷重(黙って消さない)', () => {
  it('初めの値(0)と空の欄は荷重が無いとみなし、知らせない', () => {
    expect(replacedEndForce(['0', '0', '0'], force)).toBeNull();
    expect(replacedEndForce(['', ' ', '0'], force)).toBeNull();
  });

  it('同じ伝動の力をもう一度移した時(欄が伝動の値と同じ)は知らせない', () => {
    expect(replacedEndForce(written, force)).toBeNull();
  });

  it('利用者が入れた荷重(数・式)が 1 成分でも在れば、前の 3 成分の文字をそのまま返す', () => {
    expect(replacedEndForce(['0', '250', '0'], force)).toEqual(['0', '250', '0']);
    expect(replacedEndForce(['W*2', '0', ''], force)).toEqual(['W*2', '0', '']);
    expect(replacedEndForce([written[0], written[1], '-10'], force)).toEqual([written[0], written[1], '-10']);
  });
});
