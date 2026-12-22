import { beforeAll, describe, expect, it } from 'vitest';
import { placement } from './boltedPlacement.testSupport.js';

import type { Vec3 } from '../../sketch/vec3.js';
import { addComponent, createComponentFor } from '../assemblyEdit.js';
import { bomPartName, buildBom } from '../bom.js';
import { PRODUCT_CATALOG_REGISTRY } from '../catalog/registry.js';
import { createAssemblyDocument } from '../createAssemblyDocument.js';
import { buildStandardPartFromSource } from '../standard/buildStandardPart.js';
import type { AssemblyDocument, Placement } from '../types.js';
import { applyBoltedJoint } from './applyBoltedJoint.js';
import {
  fastenerKindChoices, isFastenerSource, nutFamilyMeasures, unselectedFastenerFamilies, usesFastenerKinds, washerFamilyMeasures,
} from './fastenerFamilies.js';
import { planBoltedJoint } from './planBoltedJoint.js';
import type { BoltedJointPlan, BoltedJointRequest, FasteningHoleSpec, FasteningNutKind, FasteningWasherVariant } from './types.js';

/*
 * 板A(z=0 から −Z へ厚さ 10)と板B(z=0 から +Z へ厚さ 12)の M8 通し穴(径 9)。締め付け 22、附属書JA のボルト M8 のねじ部は 22。
 * 長さの候補は検査用の入力。ナットは板Bの外面 z=12、頭は板Aの外面 z=−10 から外へ、座金の厚さだけずれる。
 */
const REVISIONS = new Map([['plateA', 'rev-a'], ['plateB', 'rev-b']]);

function plates(): AssemblyDocument {
  let document = createAssemblyDocument('組立1');
  document = addComponent(document, createComponentFor(document, { kind: 'part', partRef: 'plateA' }, { placement: placement([0, 0, 0]) }));
  return addComponent(document, createComponentFor(document, { kind: 'part', partRef: 'plateB' }, { placement: placement([0, 0, 0]) }));
}

function hole(componentId: string, partRef: string, spec: FasteningHoleSpec, into: Vec3): BoltedJointRequest['first'] {
  return {
    componentId, sourceKey: `part:${partRef}@${REVISIONS.get(partRef) ?? ''}`, holeFeatureId: 'hole-1',
    matingFace: { bodyFeatureId: 'extrude-1', index: 0, fingerprint: {
      kind: 'face', surfaceKind: 'plane', area: 100, position: [0, 0, 0], axis: into, radius: null } },
    hole: spec, axisOrigin: [0, 0, 0], axisDirection: into, matingFaceNormal: [-into[0], -into[1], -into[2]],
  };
}

const DEFAULT: BoltedJointRequest = {
  first: hole('component-1', 'plateA', { kind: 'clearance', diameter: 9, length: 10 }, [0, 0, -1]),
  second: hole('component-2', 'plateB', { kind: 'clearance', diameter: 9, length: 12 }, [0, 0, 1]),
  dimensionSeries: 'annexJA', explicitBolt: { nominal: 'M8', threadSeries: 'coarse' }, minimumProtrusion: 0,
  headWashers: [], nutWashers: [],
  lengthAvailability: [{ boltRowKey: 'JIS-B-1180:2014:M8:P1.25:annexJA', lengths: [20, 25, 30, 35, 40],
    basis: 'perDiameterEvidence', verified: true, source: 'test fixture (not a JIS value)' }],
};

function planOf(overrides: Partial<BoltedJointRequest> = {}): BoltedJointPlan {
  const result = planBoltedJoint(plates(), { ...DEFAULT, ...overrides }, REVISIONS);
  if (!result.ok) throw new Error(JSON.stringify(result.rejections));
  return result.plan;
}

function heightOf(placed: Placement | undefined): number {
  return placed?.position[2].value ?? NaN;
}

function operation(plan: BoltedJointPlan, role: BoltedJointPlan['operations'][number]['role']) {
  const [found, ...others] = plan.operations.filter((entry) => entry.role === role);
  if (found === undefined || others.length > 0) throw new Error(role);
  return found;
}

beforeAll(async () => {
  await PRODUCT_CATALOG_REGISTRY.ensure(['square-nut-jis-b1163', 'flange-nut', 'hex-nut-style2', 'hex-nut-thin',
    'plain-washer-small', 'plain-washer-large', 'spring-washer-number3']);
});

describe('締結で選べるナットの種類(P-11)', () => {
  it.each([
    // 種類, 族, 行の鍵, 高さ, 選ばれる長さ, 突き出し(長さ − 22 − 高さ)
    ['square', 'square-nut-jis-b1163', 'M8', 6.5, 30, 1.5],
    ['flange', 'flange-nut', 'M8', 8, 30, 0],
    ['style2', 'hex-nut-style2', 'S2-M8', 7.5, 30, 0.5],
    ['thin', 'hex-nut-thin', 'T-M8', 4, 30, 4],
  ] as const)('%s は M8 の 1 行に決まり、板の外面へ置いて、部品と部品表に出る', (kind, family, item, height, length, protrusion) => {
    expect(nutFamilyMeasures(kind, 'M8', 1.25)?.height).toBe(height);
    const document = plates();
    const plan = planOf({ nutKind: kind });
    expect(plan.nutKind).toBe(kind);
    expect([plan.gripLength, plan.boltLength]).toEqual([22, length]);
    expect(plan.protrusion).toBeCloseTo(protrusion, 9);
    const nut = operation(plan, 'nut');
    expect([nut.catalog, nut.size, nut.rowKey]).toEqual(['catalogItem', 'M8', `${family}:${item}`]);
    expect(nut.options).toMatchObject({ family, item });
    expect(heightOf(nut.placement)).toBeCloseTo(12, 9);
    nut.placement.rotation.forEach((value, index) => expect(value).toBeCloseTo(index === 3 ? 1 : 0, 12));

    const applied = applyBoltedJoint(document, plan, REVISIONS);
    if (!applied.ok) throw new Error(JSON.stringify(applied.rejections));
    const placed = applied.document.components.find((component) => component.id === applied.componentIds[1]);
    if (placed?.source.kind !== 'standardPart') throw new Error('nut');
    expect(isFastenerSource(placed.source)).toBe(true);
    // 確定した部品は、文書を開き直した時と同じ道(登録口の族)でも組める。
    expect(buildStandardPartFromSource(placed.source)).not.toBeNull();
    const row = buildBom(applied.document, { partKeys: new Map(), bodies: new Map() })
      .find((entry) => entry.componentIds.includes(placed.id));
    expect([row?.quantity, row?.name]).toEqual([1, bomPartName(placed)]);
  });

  it.each([
    ['square', 'M12', 1.75], ['flange', 'M18', 2.5], ['style2', 'M4', 0.7], ['square', 'M8', 1], ['thin', 'M8', 1],
  ] as const)('%s の族に %s・ピッチ %d の行は無い', (kind, nominal, pitch) => {
    expect(nutFamilyMeasures(kind, nominal, pitch)).toBeNull();
  });

  it('行の無い呼びでは近い呼びや六角ナットに替えず、選んだ種類を理由に添えて断る', () => {
    const result = planBoltedJoint(plates(), { ...DEFAULT, nutKind: 'square', explicitBolt: { nominal: 'M12', threadSeries: 'coarse' } }, REVISIONS);
    expect(result.ok ? null : result.rejections).toEqual([
      { code: 'nutRowMissing', detail: { nominal: 'M12', pitch: 1.75, nutKind: 'square', reason: 'nutKindRow' } }]);
  });
});

describe('締結で選べる座金の種類(P-11)', () => {
  it.each([
    ['plainSmall', 'plainWasher', 'plain-washer-small', 1.6, 35],
    ['plainLarge', 'plainWasher', 'plain-washer-large', 2, 35],
    ['springNumber3', 'springWasher', 'spring-washer-number3', 2.5, 35],
  ] as const)('%s はナットの側と頭の側で厚さの分だけナットとボルトをずらす', (variant, kind, family, thickness, length) => {
    expect(washerFamilyMeasures(variant, 'M8')?.thickness).toBe(thickness);
    // 締め付け 22+t、六角ナット 6.5 → 30.1〜31 以上の最小 35。
    const nutSide = planOf({ nutWashers: [kind], nutWasherVariant: variant });
    expect(nutSide.gripLength).toBeCloseTo(22 + thickness, 9);
    expect(nutSide.boltLength).toBe(length);
    const washer = operation(nutSide, 'nutWasher');
    expect([washer.catalog, washer.size, washer.options.family]).toEqual(['catalogItem', '8', family]);
    expect(heightOf(washer.placement)).toBeCloseTo(12, 9);
    expect(heightOf(operation(nutSide, 'nut').placement)).toBeCloseTo(12 + thickness, 9);

    const headSide = planOf({ headWashers: [kind], headWasherVariant: variant });
    expect(heightOf(operation(headSide, 'headWasher').placement)).toBeCloseTo(-10, 9);
    expect(heightOf(operation(headSide, 'bolt').placement)).toBeCloseTo(-10 - thickness, 9);

    const applied = applyBoltedJoint(plates(), nutSide, REVISIONS);
    if (!applied.ok) throw new Error(JSON.stringify(applied.rejections));
    const rows = buildBom(applied.document, { partKeys: new Map(), bodies: new Map() });
    const placed = applied.document.components.find((component) => component.source.kind === 'standardPart'
      && component.source.options.family === family);
    expect(rows.filter((row) => row.componentIds.includes(placed?.id ?? '')).map((row) => row.quantity)).toEqual([1]);
  });

  it('ばね座金 3 号は M6 からで、M5 には行が無い', () => {
    expect(washerFamilyMeasures('springNumber3', 'M5')).toBeNull();
    expect(washerFamilyMeasures('springNumber3', 'M6')).not.toBeNull();
  });
});

describe('種類を選ばない締結(P-11)', () => {
  it('計画に種類の欄を足さず、今までの規格部品を今までの欄で置く', () => {
    const plan = planOf({ headWashers: ['plainWasher'], nutWashers: ['springWasher'] });
    expect('nutKind' in plan).toBe(false);
    expect(plan.operations.map((entry) => [entry.role, entry.catalog, entry.size, entry.options])).toEqual([
      ['headWasher', 'plainWasher', 'M8', {}],
      ['bolt', 'hexBolt', 'M8', { length: String(plan.boltLength), dimensionSeries: 'annexJA', threadSeries: 'coarse' }],
      ['nutWasher', 'springWasher', 'M8', {}],
      ['nut', 'hexNut', 'M8', { dimensionSeries: 'annexJA', threadSeries: 'coarse' }]]);
    expect(JSON.stringify(planOf({ nutKind: undefined, headWasherVariant: undefined, nutWasherVariant: undefined })))
      .toBe(JSON.stringify(planOf()));
  });

  it('選んだ種類の欄だけを写し、1 つでも在れば種類を使った締結とみなす', () => {
    expect(Object.keys(fastenerKindChoices({ nutKind: undefined }))).toEqual([]);
    expect(usesFastenerKinds({ nutKind: undefined, headWasherVariant: undefined })).toBe(false);
    expect(fastenerKindChoices({ nutKind: 'thin', nutWasherVariant: 'plainLarge' })).toEqual({ nutKind: 'thin', nutWasherVariant: 'plainLarge' });
    expect(usesFastenerKinds({ nutWasherVariant: 'plainSmall' })).toBe(true);
  });

  it('どの指定も選んでいない種類の部品だけを挙げる(今までの六角ナット・座金は挙げない)', () => {
    const nutKind: FasteningNutKind = 'flange', nutWasherVariant: FasteningWasherVariant = 'plainLarge';
    const applied = applyBoltedJoint(plates(), planOf({ nutKind, headWashers: ['plainWasher'], nutWashers: ['plainWasher'], nutWasherVariant }), REVISIONS);
    if (!applied.ok) throw new Error(JSON.stringify(applied.rejections));
    const sources = applied.document.components.map((component) => component.source);
    expect(unselectedFastenerFamilies(sources, [{}])).toEqual(['plain-washer-large', 'flange-nut']);
    expect(unselectedFastenerFamilies(sources, [{}, { nutKind }])).toEqual(['plain-washer-large']);
    expect(unselectedFastenerFamilies(sources, [{ nutKind, nutWasherVariant }, {}])).toEqual([]);
  });
});
