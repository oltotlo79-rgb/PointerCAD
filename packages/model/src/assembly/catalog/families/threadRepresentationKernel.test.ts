/**
 * ねじ山を持つ 11 族の形の表し方(X-15c)を実際の形(OCCT)で確かめる: 実際の形(`representation: 'modeled'`)は軸のねじ山を削るので、
 * 省いた形(欄なし＝族の既定)より体積が小さく、立体の数と妥当さ、ねじの範囲の印は省いた形と同じ。代表は族ごとに 1 つで、
 * 巻数(ねじの長さ ÷ ピッチ。kernel の makeThread.ts:284)が 10 を超える物(なべ小ねじ M3×12・皿小ねじ M2×25 など)を含める。
 * 長さは各族の範囲の中(setScrew.ts の LENGTHS)。期待はどれも大小・数・同じかの関係で、形を測った数値を持たない。10 巻を超える
 * 形は、長いらせんを分けて作る直し(R4 の次の便)の上でだけ正しいので、この検査はその直しの後に流す。
 */
import { createKernelApi } from '@pointercad/kernel';
import { loadOcctForNode } from '@pointercad/kernel/testing/occt-node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDirectKernelBridge, type SolidBody } from '../../../kernelBridge.js';
import { recomputePart } from '../../../part/recomputePart.js';
import type { PartDocument } from '../../../part/types.js';
import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';

const CASES = [
  { family: 'hex-bolt-main', item: 'M6', length: '20' },
  { family: 'socket-head-cap-screw', item: 'M5', length: '12' },
  { family: 'button-head-socket-screw', item: 'M5', length: '12' },
  { family: 'countersunk-socket-screw', item: 'M5', length: '12' },
  { family: 'cross-recessed-pan-head-screw', item: 'M3', length: '12' },
  { family: 'cross-recessed-countersunk-screw', item: 'M2', length: '25' },
  { family: 'cross-recessed-cheese-head-screw', item: 'M4', length: '10' },
  { family: 'set-screw-cup-point', item: 'M5', length: '8' },
  { family: 'set-screw-flat-point', item: 'M5', length: '8' },
  { family: 'set-screw-cone-point', item: 'M5', length: '8' },
  { family: 'set-screw-dog-point', item: 'M5', length: '10' },
] as const;

const bridge = createDirectKernelBridge(createKernelApi(loadOcctForNode));
beforeAll(async () => {
  await Promise.all([loadOcctForNode(), PRODUCT_CATALOG_REGISTRY.ensure(CASES.map(({ family }) => family))]);
}, 180_000);
afterAll(() => { bridge.dispose(); });

async function bodiesOf(part: PartDocument): Promise<readonly SolidBody[]> {
  try {
    const result = await recomputePart(part, bridge);
    expect(result.errors).toEqual([]);
    expect(result.bodies.length).toBeGreaterThan(0);
    expect(result.bodies.every((body) => body.isValid)).toBe(true);
    return result.bodies;
  } finally {
    await bridge.releasePart(part.id);
  }
}

const volumeOf = (bodies: readonly SolidBody[]): number => bodies.reduce((total, body) => total + body.volume, 0);

describe('ねじ山の形の表し方(X-15c)', () => {
  it.each(CASES)('$family $item×$length: 実際の形はねじ山を削った 1 つの妥当な立体で、省いた形より体積が小さく、ねじの印は同じ',
    async ({ family: familyId, item, length }) => {
      const family = PRODUCT_CATALOG_REGISTRY.loaded(familyId);
      const row = family?.rows.find(({ key }) => key === item);
      if (family === undefined || row === undefined) throw new Error(`fixture: ${familyId} ${item}`);
      const simplifiedPart = family.build(row, { length });
      const modeledPart = family.build(row, { length, representation: 'modeled' });
      if (simplifiedPart === null || modeledPart === null) throw new Error(`fixture build: ${familyId} ${item}`);
      const simplified = await bodiesOf(simplifiedPart);
      const modeled = await bodiesOf(modeledPart);
      // 頭と軸は和で 1 つの立体にする(C/profiles/screw.ts:65,96,120,164・setScrew.ts の差)。
      expect(simplified).toHaveLength(1);
      expect(modeled).toHaveLength(1);
      expect(volumeOf(modeled)).toBeLessThan(volumeOf(simplified));
      // ねじの印は外ねじの段が返し、和(boolean)の段は印を持たない(kernel の recomputeSolids.ts:967-970・1111-1116)。
      // 表し方で印が変わらない事だけを確かめる(makeThread.ts:791-809 は modeled の有無によらず同じ印を返す)。
      expect(modeled.flatMap((body) => body.threadMarks)).toEqual(simplified.flatMap((body) => body.threadMarks));
    }, 180_000);
});
