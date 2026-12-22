/**
 * フレームの部品のねじ山の 5 族とカムフォロア・寸法指定の溝用のナット(X-15f)の形の表し方を実際の形(OCCT)で確かめる:実際の形(`representation: 'modeled'`)はねじ山を
 * 削る(めねじは穴の壁、おねじは軸の外)ので、省いた形(欄なし＝族の既定)より体積が小さい。どちらも 1 つの妥当な立体。
 * ねじの印: ねじ穴を前から印つきで開けていた族(溝用のナット・ジョイントバー)は、印が欄なしと同じ。欄なしで印の無かった族
 * (ローレットナットの下穴・スタッドとアジャスターの軸)は、実際の形で印が 1 つ付く(nutRepresentationKernel.test.ts と同じ数え方)。
 * 代表の行は、族ごとにねじの巻数(ねじの長さ ÷ ピッチ)が少ない行。溝用のナット(6.3 ÷ 1 ＝ 6.3 巻)・ジョイントバー(4.1 ÷ 0.8 ≒ 5.1 巻)・
 * カムフォロア(D16 は 8 巻)・寸法指定の溝用のナット(欄の初めの値 M5 で 6 ÷ 0.8 ＝ 7.5 巻)は 10 巻以下。ローレットナット(9 ÷ 0.8 ＝ 11.25 巻)・
 * スタッド(15.5 ÷ 0.8 ≒ 19.4 巻)・アジャスター(15 ÷ 1.25 ＝ 12 巻)は、族の全部の行が 10 巻を超えるので、10 巻を超える行で照らす。
 * 10 巻を超えるらせんは、長いらせんの直し(短く分けて作る)が入るまで形が正しいと言えないので、この検査は長いらせんの直しの後に入れる。
 * 期待は、体積の大小・立体が 1 つ・妥当・誤りが 0・印の数だけで、印の数は形の関数のコードから出した値(形を測った値は書かない)。
 */
import { createKernelApi } from '@pointercad/kernel';
import { loadOcctForNode } from '@pointercad/kernel/testing/occt-node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDirectKernelBridge, type SolidBody } from '../../../kernelBridge.js';
import { recomputePart } from '../../../part/recomputePart.js';
import type { PartDocument } from '../../../part/types.js';
import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';

const CASES = [
  { family: 't-slot-nut', item: 's8-m6-pre-steel', marks: { simplified: 1, modeled: 1 } },
  { family: 't-slot-joint-bar', item: 's6-120x10x4.1-m5x4-steel', marks: { simplified: 4, modeled: 4 } },
  { family: 't-slot-knurled-nut', item: 's8-d12-h9-m5-brass', marks: { simplified: 0, modeled: 1 } },
  { family: 't-slot-stud', item: 's8-16.3x7.8-m5-l15.5-steel', marks: { simplified: 0, modeled: 1 } },
  { family: 't-slot-adjuster', item: 'm8-d20-l15-nylon', marks: { simplified: 0, modeled: 1 } },
  // 2026-12-19 22:39 の利用者の回答「2族にも足す」で欄を持った 2 族。寸法指定の溝用ナットは溝用のナットと同じ形の関数
  // (buildSlotNutPart。ねじ穴 1 つ)なので印も同じ数。カムフォロアの印の数は測っていない(未確認)ので照らさない。
  { family: 'cam-follower-stud-metric', item: 'D16', marks: null },
  { family: 'slot-nut-specified', item: 'specified', marks: { simplified: 1, modeled: 1 } },
] as const;

const bridge = createDirectKernelBridge(createKernelApi(loadOcctForNode));
beforeAll(async () => {
  await Promise.all([loadOcctForNode(), PRODUCT_CATALOG_REGISTRY.ensure(CASES.map(({ family }) => family))]);
}, 180_000);
afterAll(() => { bridge.dispose(); });

async function bodyOf(part: PartDocument): Promise<SolidBody> {
  try {
    const result = await recomputePart(part, bridge);
    expect(result.errors).toEqual([]);
    expect(result.bodies).toHaveLength(1);
    const body = result.bodies[0];
    if (body === undefined) throw new Error('Missing native body');
    expect(body.isValid).toBe(true);
    return body;
  } finally {
    await bridge.releasePart(part.id);
  }
}

describe('フレームの部品のねじ山の形の表し方(X-15f)', () => {
  it.each(CASES)('$family $item: 実際の形はねじ山を削り、省いた形より体積が小さく、1 つの妥当な立体',
    async ({ family: familyId, item, marks }) => {
      const family = PRODUCT_CATALOG_REGISTRY.loaded(familyId);
      const row = family?.rows.find(({ key }) => key === item);
      if (family === undefined || row === undefined) throw new Error(`fixture: ${familyId} ${item}`);
      // 寸法指定の溝用のナットは欄の初めの値で作る(表の族は欄が形の表し方だけなので空)。
      const values = Object.fromEntries(family.options.filter((spec) => spec.key !== 'representation')
        .map((spec) => [spec.key, spec.defaultValue]));
      const simplifiedPart = family.build(row, values);
      const modeledPart = family.build(row, { ...values, representation: 'modeled' });
      if (simplifiedPart === null || modeledPart === null) throw new Error(`fixture build: ${familyId} ${item}`);
      const simplified = await bodyOf(simplifiedPart);
      const modeled = await bodyOf(modeledPart);
      expect(modeled.volume).toBeLessThan(simplified.volume);
      if (marks === null) return;
      expect(simplified.threadMarks).toHaveLength(marks.simplified);
      expect(modeled.threadMarks).toHaveLength(marks.modeled);
      if (marks.simplified === marks.modeled) expect(modeled.threadMarks).toEqual(simplified.threadMarks);
    }, 180_000);
});
