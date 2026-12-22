/**
 * 置く時の値(X-15 の X-15a): 設定「ねじ山の形(置く時)」を入れるのは、欄より前から在るねじ山の族(「形の表し方」の欄の既定が
 * 省いた形)で、利用者が欄を選んでいない時だけ。欄の無い族・既定が実際の形の族(ボールねじ・組 G)は、受け取った値をそのまま返す。
 */
import { describe, expect, it } from 'vitest';
import { withPlacementRepresentation } from './catalogFamilyChoices.js';

type Family = Parameters<typeof withPlacementRepresentation>[0];

const LENGTH = { key: 'length', kind: 'lengthExpression', labelKey: 'catalog.mechanical.length', defaultValue: '20' } as const;
function representation(absent: 'modeled' | 'simplified') {
  return {
    key: 'representation', kind: 'choice', labelKey: 'catalog.representation.label', guideKey: 'catalog.representation.label',
    choices: ['modeled', 'simplified'], defaultValue: absent, optional: true, shownInPicker: true,
  } as const;
}
const threaded: Family = { options: [LENGTH, representation('simplified')] };
const modeledByDefault: Family = { options: [LENGTH, representation('modeled')] };
const plain: Family = { options: [LENGTH] };

describe('置く時のねじ山の形を入れる値', () => {
  it('ねじ山の族で欄を選んでいない時は、設定の実際の形を入れる(既定の設定)', () => {
    expect(withPlacementRepresentation(threaded, { length: '30' }, 'modeled')).toEqual({ length: '30', representation: 'modeled' });
  });

  it('設定が欄の既定(省いた形)と同じ時は、受け取った値そのものを返す(保存は欄を足す前と同じ)', () => {
    const values = { length: '30' };
    expect(withPlacementRepresentation(threaded, values, 'simplified')).toBe(values);
  });

  it('利用者が欄を選んだ時は、設定より選んだ値を使う', () => {
    const values = { representation: 'simplified' };
    expect(withPlacementRepresentation(threaded, values, 'modeled')).toBe(values);
  });

  it('欄の既定が実際の形の族と、欄の無い族は、設定に関わらず値を変えない', () => {
    const values = { length: '30' };
    for (const setting of ['modeled', 'simplified'] as const) {
      expect(withPlacementRepresentation(modeledByDefault, values, setting)).toBe(values);
      expect(withPlacementRepresentation(plain, values, setting)).toBe(values);
    }
  });
});
