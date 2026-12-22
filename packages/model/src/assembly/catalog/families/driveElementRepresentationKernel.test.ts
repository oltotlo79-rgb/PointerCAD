/**
 * ギヤ・スプロケット・歯付きプーリー・圧縮ばね・歯付きベルトの省いた形(X-15g)を実際の形(OCCT)で確かめる: 省いた形は 1 つの妥当な
 * 立体で、体積は式(driveElementRepresentation.test.ts と同じ式)に相対 1e-6 で合う。歯・溝・らせんを除いた包みは実際の形(欄なし)より
 * 大きく、ベルトは内側の歯を除くので小さい。代表は族の 1 行目と欄の初めの値。ベルトは driveFamilies.test.ts と同じ仮の行(規格の表から
 * 取った値ではない)を 20 歯と 40 歯の輪に 90 歯で掛ける。はすば歯車は平歯車と同じ円柱の作り(tipCylinderPart)なので代表に入れない。
 */
import { createKernelApi } from '@pointercad/kernel';
import { loadOcctForNode } from '@pointercad/kernel/testing/occt-node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDirectKernelBridge, type SolidBody } from '../../../kernelBridge.js';
import { recomputePart } from '../../../part/recomputePart.js';
import type { PartDocument } from '../../../part/types.js';
import { createDriveBeltFamily, driveBeltValues } from '../../drive/driveFamilies.js';
import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

const CATALOG_IDS = [
  'spur-gear-specified', 'rack-gear-specified', 'roller-chain-sprocket-measured', 'timing-pulley-trapezoidal', 'timing-pulley-jis-h',
  'compression-spring',
] as const;
const BELT = 'timing-belt';
const CASES = [...CATALOG_IDS, BELT] as const;
/** 測ったスプロケットの欄には初めの値が無いので、pulleySprocketOracle.test.ts の SPROCKET_INPUT と同じ値を入れる。 */
const SPROCKET = {
  teeth: '15', pitch: '6.35*2', tipDiameter: '66', rootDiameter: '50', seatRadius: '4', seatAngle: '110', tipChord: '2', faceWidth: '8',
  boreDiameter: '16',
} as const;
const EVIDENCE = { title: '仮の値(検査だけ)', edition: null, locator: '—', reference: 'test' } as const;
const BELT_ROW: CatalogItemRow = {
  key: 't-x', size: 'T-X', standardLabel: '仮', evidence: EVIDENCE, verification: 'unverified', verified: false, note: '仮の値',
  dims: { pitch: 6, backOffset: 1.3, landOffset: 0, toothBaseWidth: 2.4, toothHeight: 1.1, toothAngle: 36 },
};
const BELT_FAMILY = createDriveBeltFamily('timingBelt', {
  id: 'test-t', kindKey: 'catalog.mechanical.kind.test', catalogRevision: 'test-r1', generatorRevision: 'test-g1', diagram: 'bush',
}, [BELT_ROW]);
const BELT_TEETH = 90;
const BELT_WIDTH = 12;

const bridge = createDirectKernelBridge(createKernelApi(loadOcctForNode));
beforeAll(async () => {
  await Promise.all([loadOcctForNode(), PRODUCT_CATALOG_REGISTRY.ensure([...CATALOG_IDS])]);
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

interface Fixture {
  readonly family: CatalogFamily;
  readonly row: CatalogItemRow;
  readonly values: Readonly<Record<string, string>>;
}

/** 族の 1 行目と、形の表し方のほかの欄の初めの値。ベルトは 20 歯と 40 歯の輪に掛けた欄の値(命令が書く値)。 */
function fixtureOf(id: typeof CASES[number]): Fixture {
  if (id === BELT) {
    const values = driveBeltValues('timingBelt', [{ type: 'toothedPulley', toothCount: 20, pitch: 6 }, { type: 'toothedPulley', toothCount: 40, pitch: 6 }],
      BELT_TEETH, { width: BELT_WIDTH });
    if (values === null) throw new Error('fixture: belt values');
    return { family: BELT_FAMILY, row: BELT_ROW, values };
  }
  const family = PRODUCT_CATALOG_REGISTRY.loaded(id);
  const row = family?.rows[0];
  if (family === undefined || row === undefined) throw new Error(`fixture: ${id}`);
  const defaults = Object.fromEntries(family.options.filter((spec) => spec.key !== 'representation')
    .map((spec) => [spec.key, spec.rowDefault?.(row) ?? spec.defaultValue]));
  return { family, row, values: id === 'roller-chain-sprocket-measured' ? { ...defaults, ...SPROCKET } : defaults };
}

const dim = (row: CatalogItemRow, key: string): number => row.dims[key] ?? Number.NaN;
const ring = (outsideDiameter: number, boreDiameter: number, height: number): number =>
  Math.PI * ((outsideDiameter / 2) ** 2 - (boreDiameter / 2) ** 2) * height;

/** 省いた形の体積の式。 */
function envelopeVolume(id: typeof CASES[number], { row, values }: Fixture): number {
  const value = (key: string): number => Number(values[key]);
  switch (id) {
    case 'spur-gear-specified':
      return Math.PI * (value('module') * value('teeth') / 2 + value('addendum')) ** 2 * value('width');
    case 'rack-gear-specified':
      return Math.PI * value('module') * value('teeth') * (value('addendum') + value('dedendum') + value('back')) * value('width');
    case 'roller-chain-sprocket-measured':
      return ring(value('tipDiameter'), value('boreDiameter'), value('faceWidth'));
    case 'timing-pulley-trapezoidal':
      return ring(dim(row, 'outsideDiameter'), value('bore'), dim(row, 'faceWidthMin'));
    case 'timing-pulley-jis-h':
      return ring(dim(row, 'outsideDiameter'), value('bore'), value('faceWidth'));
    case 'compression-spring':
      return Math.PI * value('meanDiameter') * value('wireDiameter') * value('freeLength');
    case BELT: {
      // 帯 = ピッチ線を背の側へ backOffset、ランドの側へ landOffset ずらした 2 つの輪の間(開いた掛け方。巻き付けの角の和は 2π)。
      // 面積 = ピッチ線の長さ × (背 + ランド) + π(背² − ランド²)。ピッチ線の長さ = ピッチ × 歯数。
      const back = dim(row, 'backOffset');
      const land = dim(row, 'landOffset');
      return (dim(row, 'pitch') * BELT_TEETH * (back + land) + Math.PI * (back ** 2 - land ** 2)) * BELT_WIDTH;
    }
  }
}

describe('ギヤ・スプロケット・歯付きプーリー・ばね・歯付きベルトの省いた形(X-15g)', () => {
  it.each(CASES)('%s: 省いた形は 1 つの妥当な立体で体積は式のとおり、実際の形とは体積が違う', async (id) => {
    const fixture = fixtureOf(id);
    const simplifiedPart = fixture.family.build(fixture.row, { ...fixture.values, representation: 'simplified' });
    const modeledPart = fixture.family.build(fixture.row, fixture.values);
    if (simplifiedPart === null || modeledPart === null) throw new Error(`fixture build: ${id}`);
    const simplified = await bodyOf(simplifiedPart);
    const modeled = await bodyOf(modeledPart);
    expect(simplified.volume / envelopeVolume(id, fixture)).toBeCloseTo(1, 6);
    if (id === BELT) expect(simplified.volume).toBeLessThan(modeled.volume);
    else expect(simplified.volume).toBeGreaterThan(modeled.volume);
  }, 180_000);
});
