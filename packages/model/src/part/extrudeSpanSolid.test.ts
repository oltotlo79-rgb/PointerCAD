/**
 * T-06 の「作る」を形まで見る。両側で別の距離（前へ 8・反対側へ 3）と、面からの開始オフセット 2 の押し出しを、実際の計算部で作る。
 * 計画の単体（extrudeFaceHoles.test.ts の「異なる両側距離と開始位置」）は、長さ 11 と起点の z を計画で見て、依頼は長さだけを見る。
 * ここでは計算部が返す立体の体積・下と上の高さ・穴の縁の位置を、手で出した値と比べる
 * （作例の検査 examples/partExamples.test.ts の「実際の計算部で作り直す」と同じ書き方・同じ許し）。
 * 板は 60×40、穴は中心 (30,20)・半径 5。長さは 8 + 3 = 11、体積は 11 × (60×40 − π·5²)。
 * 下の高さは 開始 2 − 反対側 3 = −1、上の高さは −1 + 11 = 10。反転では向きが −z になり、起点 +1 から −10 まで。
 */
import { expressionValueFromNumber as num } from '@pointercad/expression';
import { createKernelApi } from '@pointercad/kernel';
import { loadOcctForNode } from '@pointercad/kernel/testing/occt-node';
import { describe, expect, it } from 'vitest';

import { createDirectKernelBridge } from '../kernelBridge.js';
import { absoluteCoordinate } from '../sketch/createSketchDocument.js';
import type { SketchFeature } from '../sketch/types.js';
import { createEmptyPartDocument } from './createPartDocument.js';
import { recomputePart } from './recomputePart.js';
import type { ExtrudeFeature, PartDocument } from './types.js';

const VOLUME = 11 * (60 * 40 - Math.PI * 5 ** 2);

/** xy の面の板 60×40 に半径 5 の穴。前へ 8・反対側へ 3、開始オフセット 2 で押し出す。 */
function spanPart(reversed: boolean): PartDocument {
  const part = createEmptyPartDocument();
  const outer: SketchFeature = { id: 'outer', name: 'outer', kind: 'rectangle', planeId: 'xy',
    corner1: absoluteCoordinate(0, 0, 0), corner2: absoluteCoordinate(60, 40, 0), construction: false };
  const inner: SketchFeature = { id: 'inner', name: 'inner', kind: 'arc', planeId: 'xy',
    center: absoluteCoordinate(30, 20, 0), radius: num(5), startAngle: num(0), endAngle: num(360), construction: false };
  const face = { id: 'face', name: 'face', kind: 'face' as const, planeId: 'xy', boundary: [{ featureId: 'outer' }],
    color: '#eeeeee', holes: [[{ featureId: 'inner' }]] };
  const extrude: ExtrudeFeature = { id: 'extrude', name: 'extrude', kind: 'extrude', suppressed: false,
    profile: { sketchId: 'sketch-1', faceFeatureId: 'face' }, distance: num(8), reversed, symmetric: false,
    startOffset: num(2), end: { kind: 'twoDistances', oppositeDistance: num(3) } };
  return { ...part, sketches: [{ ...part.sketches[0], features: [outer, inner, face] }], solids: [extrude] };
}

describe('両側で別の距離・面からの開始オフセットの押し出しを、実際の計算部で作る（T-06）', () => {
  it.each([
    { reversed: false, bottom: -1, top: 10 },
    { reversed: true, bottom: -10, top: 1 },
  ])('反転 $reversed: 立体は 1 つ、体積は 11 × (60×40 − π·5²)、高さは $bottom〜$top、穴の縁も両端に在る', async ({ reversed, bottom, top }) => {
    const partId = `extrude-span-${String(reversed)}`;
    const api = createKernelApi(loadOcctForNode);
    const bridge = createDirectKernelBridge(api);
    try {
      const result = await recomputePart(spanPart(reversed), bridge, { partId });
      try {
        expect(result.cancelled).toBe(false);
        expect(result.errors).toEqual([]);
        expect(result.bodies).toHaveLength(1);
        const [body] = result.bodies;
        expect(body.featureId).toBe('extrude');
        expect(body.isValid).toBe(true);
        expect(body.bodyKind).toBe('solid');
        expect(Math.abs(body.volume - VOLUME)).toBeLessThanOrEqual(1e-9 * VOLUME);
        // 稜線の中点の高さの最小と最大が、下と上の面の高さ（横の稜線は下か上に在り、縦の稜線の中点はその間）。
        const heights = body.edges.map((edge) => edge.midpoint[2]);
        expect(Math.min(...heights)).toBeCloseTo(bottom, 8);
        expect(Math.max(...heights)).toBeCloseTo(top, 8);
        // 穴は外周と同じだけ動く: 半径 5 の円の稜線が下と上の両方に在る。
        const rims = body.edges.filter((edge) => edge.curveKind === 'circle').map((edge) => [edge.radius, edge.midpoint[2]]);
        expect(rims).toContainEqual([expect.closeTo(5, 8), expect.closeTo(bottom, 8)]);
        expect(rims).toContainEqual([expect.closeTo(5, 8), expect.closeTo(top, 8)]);
      } finally {
        await result.referenceMeshScope?.close();
      }
    } finally {
      await api.releasePart(partId);
      bridge.dispose();
    }
  }, 180_000);
});
