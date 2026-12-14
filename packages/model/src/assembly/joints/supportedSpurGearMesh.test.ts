/**
 * T-05 の完了条件(docs/次の版の作業一覧.md の T-05 の行)を、純粋な関数で見る。
 * - 中心距離 m(z1+z2)/2 の単体 → 1 つ目の it(自由な 2 個の道。supportedSpurGearMesh.ts:131・:205-206)
 * - 比 z2/z1 の単体 → 1 つ目の it(歯数の比 :165、連動の比 −z1/z2 :168)
 * - モジュールが違う時は断る → 2 つ目の it(:200-203。圧力角の違い・歯先と歯底の干渉も同じ 'module')
 * 期待はどれも入力の歯数とモジュールから決まる値。
 */
import { describe, expect, it } from 'vitest';

import { addComponent, createComponentFor } from '../assemblyEdit.js';
import { SPUR_GEAR_FAMILY } from '../catalog/families/involuteGear.js';
import { PRODUCT_CATALOG_REGISTRY } from '../catalog/registry.js';
import { createCatalogItemSource } from '../catalog/source.js';
import { createAssemblyDocument } from '../createAssemblyDocument.js';
import { IDENTITY_QUATERNION, type RigidPlacement } from '../placementMath.js';
import type { AssemblyDocument } from '../types.js';
import type { JointFramePair } from './jointFrames.js';
import { planSupportedSpurGearMesh } from './supportedSpurGearMesh.js';

const GEAR = { module: '2', pressureAngle: '20', addendum: '2', dedendum: '2.5', width: '12', phase: '0' };
const IDS = ['component-1', 'component-2'] as const;
const PLACEMENTS = new Map<string, RigidPlacement>([
  ['component-1', { position: [0, 0, 0], rotation: IDENTITY_QUATERNION }],
  ['component-2', { position: [100, 0, 0], rotation: IDENTITY_QUATERNION }],
]);
const NO_FRAMES = new Map<string, JointFramePair>();

function twoGears(first: Readonly<Record<string, string>>, second: Readonly<Record<string, string>>): AssemblyDocument {
  const row = SPUR_GEAR_FAMILY.rows[0];
  if (row === undefined) throw new Error('row');
  let document = createAssemblyDocument('組立');
  for (const values of [first, second]) {
    // 自由な 2 個(固定・合致・ジョイントなし)の道を通すため、最初の部品に付く固定を外す。
    const component = createComponentFor(document, createCatalogItemSource(SPUR_GEAR_FAMILY, row, values));
    document = addComponent(document, { ...component, fixed: false });
  }
  return document;
}

describe('歯車のかみ合い(T-05)', () => {
  it('中心距離 m(z1+z2)/2 の位置へ 2 個目を置き、歯数の比 z2/z1 から比 −z1/z2 の連動を付ける', async () => {
    await PRODUCT_CATALOG_REGISTRY.ensure([SPUR_GEAR_FAMILY.id]);
    const result = planSupportedSpurGearMesh(twoGears({ ...GEAR, teeth: '20' }, { ...GEAR, teeth: '40' }), IDS,
      PRODUCT_CATALOG_REGISTRY, PLACEMENTS, NO_FRAMES);
    if (!result.ok) throw new Error(result.issue);
    // m=2・z1=20・z2=40: 中心距離 2×(20+40)/2=60、歯数の比 40/20=2、連動の比 −20/40=−0.5。
    expect([result.centerDistance, result.toothRatio]).toEqual([60, 2]);
    const position = result.document.components[1]?.placement.position.map(({ value }) => value) ?? [];
    expect(position[0]).toBeCloseTo(60, 9);
    expect(position.slice(1)).toEqual([0, 0]);
    expect(result.document.mechanismCouplings?.at(-1)).toMatchObject({ kind: 'gear', ratio: { value: -0.5 } });
    expect(result.document.joints.map(({ a, fixedDatumId }) => [a.componentId, fixedDatumId !== undefined]))
      .toEqual([['component-1', true], ['component-2', true]]);
    expect(result.document.jointDatums?.length).toBe(2);
  });

  it('モジュール・圧力角が違う時と、歯先が相手の歯底より高い時は断る', async () => {
    await PRODUCT_CATALOG_REGISTRY.ensure([SPUR_GEAR_FAMILY.id]);
    const plan = (second: Readonly<Record<string, string>>) => planSupportedSpurGearMesh(
      twoGears({ ...GEAR, teeth: '20' }, { ...GEAR, teeth: '40', ...second }), IDS, PRODUCT_CATALOG_REGISTRY, PLACEMENTS, NO_FRAMES);
    // 2 個目の歯先 3 > 1 個目の歯底 2.5 は干渉。
    expect([plan({ module: '3' }), plan({ pressureAngle: '25' }), plan({ addendum: '3' })])
      .toEqual([{ ok: false, issue: 'module' }, { ok: false, issue: 'module' }, { ok: false, issue: 'module' }]);
  });
});
