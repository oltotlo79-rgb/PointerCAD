/**
 * ナットの 5 族(六角 3・四角・フランジ付き)の形の表し方(X-15d)を実際の形(OCCT)で確かめる: 実際の形(`representation: 'modeled'`)は
 * ねじ穴にねじ山を削るので、省いた形(欄なし＝族の既定。下穴径の通し穴)より体積が小さい。どちらも 1 つの妥当な立体で、
 * ねじ穴の印は同じ(ねじ穴は最後の段なので印が立体に残る。kernel の worker/recomputeSolids.ts:979-985、occt/makeThread.ts:489 の
 * 置き方は 1 つ、model の part/resolvePart.ts:1432-1435 は表し方によらず同じ印を載せる)。
 * 代表の行の巻数(高さ ÷ ピッチ)はどれも 10 巻以下。
 */
import { createKernelApi } from '@pointercad/kernel';
import { loadOcctForNode } from '@pointercad/kernel/testing/occt-node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDirectKernelBridge, type SolidBody } from '../../../kernelBridge.js';
import { recomputePart } from '../../../part/recomputePart.js';
import type { PartDocument } from '../../../part/types.js';
import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';

const CASES = [
  { family: 'hex-nut-style1-extended', item: 'S1-M22' },
  { family: 'hex-nut-style2', item: 'S2-M8' },
  { family: 'hex-nut-thin', item: 'T-M8' },
  { family: 'square-nut-jis-b1163', item: 'M6' },
  { family: 'flange-nut', item: 'M8' },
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
    // ねじ穴の段が体(六角柱、フランジ付きは和)を使い切るので、見える立体は 1 つ(threadRepresentationKernel.test.ts と同じ)。
    expect(result.bodies).toHaveLength(1);
    const body = result.bodies[0];
    if (body === undefined) throw new Error('Missing native body');
    expect(body.isValid).toBe(true);
    return body;
  } finally {
    await bridge.releasePart(part.id);
  }
}

describe('ナットのねじ穴の形の表し方(X-15d)', () => {
  it.each(CASES)('$family $item: 実際の形はねじ穴にねじ山を削り、省いた形より体積が小さく、ねじ穴の印は同じ',
    async ({ family: familyId, item }) => {
      const family = PRODUCT_CATALOG_REGISTRY.loaded(familyId);
      const row = family?.rows.find(({ key }) => key === item);
      if (family === undefined || row === undefined) throw new Error(`fixture: ${familyId} ${item}`);
      const simplifiedPart = family.build(row, {});
      const modeledPart = family.build(row, { representation: 'modeled' });
      if (simplifiedPart === null || modeledPart === null) throw new Error(`fixture build: ${familyId} ${item}`);
      const simplified = await bodyOf(simplifiedPart);
      const modeled = await bodyOf(modeledPart);
      expect(modeled.volume).toBeLessThan(simplified.volume);
      expect(simplified.threadMarks).toHaveLength(1);
      expect(modeled.threadMarks).toEqual(simplified.threadMarks);
    }, 180_000);
});
