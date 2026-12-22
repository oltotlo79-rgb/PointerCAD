/**
 * ベルト・チェーンの族(Q-04)の単体。寸法はどれも仮の値で、規格の表から取った値ではない(知られた呼び・ピッチと重ならない値にした)。
 * - 族の欄・行(選ぶ窓に出さない)・部品の名前。
 * - 族の部品の出どころから組んだ部品が、同じ輪と長さで直に作った形(Q-03)の部品と同じ事(命令が置く枠と、族が組む形が合う)。
 *   選んだ長さに合う中心距離は輪の半径と長さだけで決まる(Q-01 の解き方)ので、粗い中心距離は族と違う値でよい。
 * - コマの形は輪に依らない事(族は 12 歯の輪 2 つで作り、ここでは 15 歯と 30 歯の輪で作った形と照らす)。
 */
import { describe, expect, it } from 'vitest';

import { createCatalogRegistry } from '../catalog/registry.js';
import { buildCatalogItemPart, createCatalogItemSource } from '../catalog/source.js';
import type { CatalogFamily, CatalogItemRow } from '../catalog/types.js';
import { driveRowSpec } from './driveCatalog.js';
import { createDriveBeltFamily, createDriveChainLinkFamily, driveBeltValues, driveLinkValues } from './driveFamilies.js';
import { buildDriveShape } from './driveShape.js';
import type { DriveKind, DrivePlan, DriveWheelSize } from './driveTypes.js';
import { planDrive } from './planDrive.js';

type Sizes = readonly [DriveWheelSize, DriveWheelSize];

const EVIDENCE = { title: '仮の値(検査だけ)', edition: null, locator: '—', reference: 'test' } as const;
const row = (key: string, dims: Readonly<Record<string, number>>): CatalogItemRow => ({
  key, size: key.toUpperCase(), standardLabel: '仮', dims, evidence: EVIDENCE, verification: 'unverified', verified: false, note: '仮の値',
});
const IDENTITY = { kindKey: 'catalog.mechanical.kind.test', catalogRevision: 'test-r1', generatorRevision: 'test-g1', diagram: 'bush' } as const;
const V_ROW = row('v-x', { topWidth: 11, height: 7, angle: 30, lineDepth: 2.5 });
const TIMING_ROW = row('t-x', { pitch: 6, backOffset: 1.3, landOffset: 0, toothBaseWidth: 2.4, toothHeight: 1.1, toothAngle: 36 });
const RIBBED_ROW = row('r-x', { ribPitch: 4, ribHeight: 2, backThickness: 2, angle: 36, lineDepth: 1 });
const CHAIN_ROW = row('c-x', {
  pitch: 10, rollerDiameter: 6, innerWidth: 6, pinDiameter: 3.5, bushingBore: 3.6, plateHeight: 9, innerPlateThickness: 1.2,
  outerPlateThickness: 1.2, pinLength: 12,
});

/** 選んだ長さに合う中心距離に輪 1 を置いた計画(輪 0 が原点、軸は +Z)。 */
function matchedPlan(kind: DriveKind, sizes: Sizes, selection: number, roughCenter: number): DrivePlan {
  const at = (centerDistance: number): DrivePlan => {
    const result = planDrive({
      kind, crossed: false, selection,
      wheels: [{ center: [0, 0, 0], axis: [0, 0, 1], size: sizes[0] }, { center: [centerDistance, 0, 0], axis: [0, 0, 1], size: sizes[1] }],
    });
    if (!result.ok) throw new Error(`plan rejected: ${result.failure.code}`);
    return result.plan;
  };
  const rough = at(roughCenter);
  if (rough.selected === null) throw new Error('missing selection');
  return at(rough.selected.centerDistance);
}

async function catalogPart(family: CatalogFamily, catalogRow: CatalogItemRow, values: Readonly<Record<string, string>>) {
  const registry = createCatalogRegistry([{ id: family.id, group: family.group, kindKey: family.kindKey, load: () => Promise.resolve(family) }]);
  await registry.ensure([family.id]);
  return buildCatalogItemPart(createCatalogItemSource(family, catalogRow, values), registry);
}

describe('ベルト・チェーンの族', () => {
  it('欄の鍵・行は選ぶ窓に出さない・部品の名前に呼びと長さが出る', () => {
    const vBelt = createDriveBeltFamily('vBelt', { ...IDENTITY, id: 'test-v' }, [V_ROW]);
    const timing = createDriveBeltFamily('timingBelt', { ...IDENTITY, id: 'test-t' }, [TIMING_ROW]);
    const ribbed = createDriveBeltFamily('vRibbedBelt', { ...IDENTITY, id: 'test-r' }, [RIBBED_ROW]);
    const chain = createDriveChainLinkFamily({ ...IDENTITY, id: 'test-c' }, [CHAIN_ROW]);
    expect(vBelt.options.map((option) => option.key)).toEqual(['sheave0', 'sheave1', 'length']);
    // 歯付きベルトだけ形の表し方の欄を持つ(X-15g。2026-12-19 の利用者の回答「9か所に欄を書き足す」)。
    expect(timing.options.map((option) => option.key)).toEqual(['pulleyTeeth0', 'pulleyTeeth1', 'teeth', 'width', 'representation']);
    expect(ribbed.options.map((option) => option.key)).toEqual(['ribCount', 'sheave0', 'sheave1', 'length']);
    expect(chain.options.map((option) => option.key)).toEqual(['link', 'links']);
    expect([vBelt, timing, ribbed, chain].map((family) => family.rows.map((familyRow) => familyRow.listed))).toEqual([[false], [false], [false], [false]]);
    expect(vBelt.partName(V_ROW, { sheave0: '80', sheave1: '160', length: '700' })).toBe('Vベルト V-X 長さ700');
    expect(timing.partName(TIMING_ROW, { pulleyTeeth0: '20', pulleyTeeth1: '40', teeth: '90', width: '12' }))
      .toBe('歯付きベルト T-X 歯数90 幅12');
    expect(ribbed.partName(RIBBED_ROW, { ribCount: '4', sheave0: '80', sheave1: '160', length: '800' })).toBe('Vリブドベルト R-X 4リブ 長さ800');
    expect(chain.partName(CHAIN_ROW, driveLinkValues('outer', 70))).toBe('ローラチェーン C-X 外リンク（70リンク）');
  });

  it('V ベルト: 族から組んだ部品は、同じ輪と長さで直に作った形の部品と同じ(名前だけ族の名前)', async () => {
    const family = createDriveBeltFamily('vBelt', { ...IDENTITY, id: 'test-v' }, [V_ROW]);
    const sizes: Sizes = [{ type: 'referenceDiameter', diameter: 76, lineOffset: 2 }, { type: 'referenceDiameter', diameter: 160 }];
    const values = driveBeltValues('vBelt', sizes, 700, {});
    // 線のずれ 2 は径へ 2 × 2 を足して、長さを数える線の上の径にする。
    expect(values).toEqual({ sheave0: '80', sheave1: '160', length: '700' });
    if (values === null) throw new Error('missing values');
    const spec = driveRowSpec('vBelt', V_ROW, {});
    if (spec === null) throw new Error('missing spec');
    const direct = buildDriveShape(matchedPlan('vBelt', sizes, 700, 300), spec);
    if (!direct.ok || direct.shape.kind !== 'belt') throw new Error('expected a belt');
    expect(await catalogPart(family, V_ROW, values)).toEqual({ ...direct.shape.part, name: 'Vベルト V-X 長さ700' });
  });

  it('歯付きベルト: 族から組んだ部品は、同じ輪・歯数・幅で直に作った形の部品と同じ', async () => {
    const family = createDriveBeltFamily('timingBelt', { ...IDENTITY, id: 'test-t' }, [TIMING_ROW]);
    const sizes: Sizes = [{ type: 'toothedPulley', toothCount: 20, pitch: 6 }, { type: 'toothedPulley', toothCount: 40, pitch: 6 }];
    const values = driveBeltValues('timingBelt', sizes, 90, { width: 12 });
    expect(values).toEqual({ pulleyTeeth0: '20', pulleyTeeth1: '40', teeth: '90', width: '12' });
    if (values === null) throw new Error('missing values');
    const spec = driveRowSpec('timingBelt', TIMING_ROW, { width: 12 });
    if (spec === null) throw new Error('missing spec');
    const direct = buildDriveShape(matchedPlan('timingBelt', sizes, 90, 250), spec);
    if (!direct.ok || direct.shape.kind !== 'belt') throw new Error('expected a belt');
    expect(await catalogPart(family, TIMING_ROW, values)).toEqual({ ...direct.shape.part, name: '歯付きベルト T-X 歯数90 幅12' });
  });

  it('コマの形は輪に依らない(15 歯と 30 歯の輪で作った形のコマと同じ)', async () => {
    const family = createDriveChainLinkFamily({ ...IDENTITY, id: 'test-c' }, [CHAIN_ROW]);
    const spec = driveRowSpec('rollerChain', CHAIN_ROW, {});
    if (spec === null) throw new Error('missing spec');
    const sprockets: Sizes = [{ type: 'sprocket', toothCount: 15, pitch: 10 }, { type: 'sprocket', toothCount: 30, pitch: 10 }];
    const direct = buildDriveShape(matchedPlan('rollerChain', sprockets, 70, 300), spec);
    if (!direct.ok || direct.shape.kind !== 'chain') throw new Error('expected a chain');
    expect(await catalogPart(family, CHAIN_ROW, driveLinkValues('inner', 70)))
      .toEqual({ ...direct.shape.innerLink, name: 'ローラチェーン C-X 内リンク（70リンク）' });
    expect(await catalogPart(family, CHAIN_ROW, driveLinkValues('outer', 70)))
      .toEqual({ ...direct.shape.outerLink, name: 'ローラチェーン C-X 外リンク（70リンク）' });
  });

  it('輪の大きさが種類に合わない・寸法が欠けた・長さが短すぎる時は作らない', async () => {
    const sheaves: Sizes = [{ type: 'referenceDiameter', diameter: 80 }, { type: 'referenceDiameter', diameter: 160 }];
    expect(driveBeltValues('timingBelt', sheaves, 90, { width: 12 })).toBeNull();
    expect(driveBeltValues('vRibbedBelt', sheaves, 800, {})).toBeNull();
    expect(driveRowSpec('vBelt', row('v-short', { topWidth: 11, height: 7, angle: 30 }), {})).toBeNull();
    expect(driveRowSpec('timingBelt', TIMING_ROW, {})).toBeNull();
    const family = createDriveBeltFamily('vBelt', { ...IDENTITY, id: 'test-v' }, [V_ROW]);
    // 大きい方の輪の周 160π ≒ 502.65 より短い長さには、どの中心距離でも掛からない。
    expect(await catalogPart(family, V_ROW, { sheave0: '80', sheave1: '160', length: '500' })).toBeNull();
  });
});
