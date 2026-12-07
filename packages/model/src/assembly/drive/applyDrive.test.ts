/**
 * ベルト・チェーンを掛ける命令(Q-04)の単体。呼びの表と輪の部品は検査だけの仮の値(規格の表から取った値ではない)。
 * - 中心距離が選んだ長さに合う時は、そのまま部品と記録を足す。合わない時は、動かす輪を選ぶまで文書を作らず、選ぶと輪を動かす。
 * - 置き場の向き・チェーンのコマの組・歯付きの幅の呼び・版・断る理由。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import { addComponent, nextComponentName } from '../assemblyEdit.js';
import type { CatalogItemRow } from '../catalog/types.js';
import { createCatalogItemSource } from '../catalog/source.js';
import { createAssemblyDocument } from '../createAssemblyDocument.js';
import { rigidPlacementOf } from '../fastening/frames.js';
import type { RigidPlacement } from '../placementMath.js';
import { DRIVE_RECORDS_SCHEMA, type AssemblyComponent, type AssemblyDocument, type Mate, type Placement } from '../types.js';
import { planDriveCommand, type DriveCommandRequest, type DriveCommandResult } from './applyDrive.js';
import type { DriveCatalog } from './driveCatalog.js';
import { createDriveBeltFamily, createDriveChainLinkFamily, driveBeltValues, driveLinkValues } from './driveFamilies.js';
import type { DriveRecord, DriveRecordMember } from './driveRecord.js';
import type { DriveWheelSize } from './driveTypes.js';

const EVIDENCE = { title: '仮の値(検査だけ)', edition: null, locator: '—', reference: 'test' } as const;
const row = (key: string, dims: Readonly<Record<string, number>>): CatalogItemRow => ({
  key, size: key.toUpperCase(), standardLabel: '仮', dims, evidence: EVIDENCE, verification: 'unverified', verified: false, note: '仮の値',
});
const IDENTITY = { kindKey: 'catalog.mechanical.kind.test', catalogRevision: 'test-r1', generatorRevision: 'test-g1', diagram: 'bush' } as const;
const V_ROW = row('v-x', { topWidth: 11, height: 7, angle: 30, lineDepth: 2.5 });
const V_BROKEN_ROW = row('v-broken', { topWidth: 11, height: 7, angle: 30 });
const TIMING_ROW = row('t-x', { pitch: 6, backOffset: 1.3, landOffset: 0, toothBaseWidth: 2.4, toothHeight: 1.1, toothAngle: 36 });
const RIBBED_ROW = row('r-x', { ribPitch: 4, ribHeight: 2, backThickness: 2, angle: 36, lineDepth: 1 });
const CHAIN_ROW = row('c-x', {
  pitch: 10, rollerDiameter: 6, innerWidth: 6, pinDiameter: 3.5, bushingBore: 3.6, plateHeight: 9, innerPlateThickness: 1.2,
  outerPlateThickness: 1.2, pinLength: 12,
});
const V_FAMILY = createDriveBeltFamily('vBelt', { ...IDENTITY, id: 'test-v' }, [V_ROW, V_BROKEN_ROW]);
const TIMING_FAMILY = createDriveBeltFamily('timingBelt', { ...IDENTITY, id: 'test-t' }, [TIMING_ROW]);
const RIBBED_FAMILY = createDriveBeltFamily('vRibbedBelt', { ...IDENTITY, id: 'test-r' }, [RIBBED_ROW]);
const CHAIN_FAMILY = createDriveChainLinkFamily({ ...IDENTITY, id: 'test-c' }, [CHAIN_ROW]);

/** 輪の部品(部品の出どころの partRef → 大きさ。中心は部品の原点、軸は +Z)。 */
const WHEEL_PARTS: Readonly<Record<string, DriveWheelSize>> = {
  'sheave-100': { type: 'referenceDiameter', diameter: 100 },
  'pulley-20': { type: 'toothedPulley', toothCount: 20, pitch: 6 },
  'pulley-40': { type: 'toothedPulley', toothCount: 40, pitch: 6 },
  'sprocket-15': { type: 'sprocket', toothCount: 15, pitch: 10 },
  'sprocket-30': { type: 'sprocket', toothCount: 30, pitch: 10 },
  'sprocket-15-p12': { type: 'sprocket', toothCount: 15, pitch: 12 },
};
/** 溝の中央が部品の原点から +X へ 10 ずれた輪の部品。 */
const OFFSET_SHEAVE = 'sheave-100-offset';

const CATALOG: DriveCatalog = {
  profiles: [
    { kind: 'vBelt', family: V_FAMILY, row: V_ROW },
    { kind: 'vBelt', family: V_FAMILY, row: V_BROKEN_ROW },
    { kind: 'timingBelt', family: TIMING_FAMILY, row: TIMING_ROW, widths: [{ key: 'w12', width: 12 }] },
    { kind: 'vRibbedBelt', family: RIBBED_FAMILY, row: RIBBED_ROW },
    { kind: 'rollerChain', family: CHAIN_FAMILY, row: CHAIN_ROW },
  ],
  wheel: (source) => {
    if (source.kind !== 'part') return null;
    if (source.partRef === OFFSET_SHEAVE) return { size: { type: 'referenceDiameter', diameter: 100 }, center: [10, 0, 0], axis: [0, 0, 1] };
    const size = WHEEL_PARTS[source.partRef];
    return size === undefined ? null : { size, center: [0, 0, 0], axis: [0, 0, 1] };
  },
};

const mm = (value: number) => expressionValueFromNumber(value);
/** 部品の配置(z は式で書いた 0。動かさない座標が式のまま残る事を見る)。 */
const at = (x: number, y = 0): Placement => ({ position: [mm(x), mm(y), { ...mm(0), source: '5 - 5' }], rotation: [0, 0, 0, 1] });

function wheelPart(id: string, partRef: string, placement: Placement, extra: Partial<AssemblyComponent> = {}): AssemblyComponent {
  return { id, name: `${partRef}:1`, source: { kind: 'part', partRef }, placement, fixed: false, visible: true, suppressed: false, ...extra };
}

/** 輪 2 つの文書(component-1 と component-2)。 */
function wheelsDocument(first: AssemblyComponent, second: AssemblyComponent, extra: Partial<AssemblyDocument> = {}): AssemblyDocument {
  return { ...addComponent(addComponent(createAssemblyDocument('組立'), first), second), ...extra };
}

function placementsOf(document: AssemblyDocument): Map<string, RigidPlacement> {
  return new Map(document.components.map((component) => [component.id, rigidPlacementOf(component.placement)]));
}

const MEMBERS: readonly [DriveRecordMember, DriveRecordMember] = [{ componentId: 'component-1' }, { componentId: 'component-2' }];
const MATCHED_V_LENGTH = 600 + 100 * Math.PI;

function run(document: AssemblyDocument, request: Partial<DriveCommandRequest> & Pick<DriveCommandRequest, 'kind' | 'profileKey'>,
  placements: ReadonlyMap<string, RigidPlacement> = placementsOf(document)): DriveCommandResult {
  return planDriveCommand(document, placements, CATALOG, { members: MEMBERS, ...request });
}

function committed(result: DriveCommandResult): AssemblyDocument {
  if (!result.ok || result.document === null) throw new Error(`expected a document: ${JSON.stringify(result)}`);
  return result.document;
}

function failureOf(result: DriveCommandResult) {
  if (result.ok) throw new Error('expected a refusal');
  return result.failure;
}

function componentOf(document: AssemblyDocument, id: string): AssemblyComponent {
  const found = document.components.find((component) => component.id === id);
  if (found === undefined) throw new Error(`missing ${id}`);
  return found;
}

const sheaves = (second: Placement = at(300)) => wheelsDocument(wheelPart('component-1', 'sheave-100', at(0)), wheelPart('component-2', 'sheave-100', second));

describe('ベルトを掛ける(中心距離が合う時)', () => {
  it('長さを選ぶまでは計画だけを返し、合う長さを選ぶとベルトの部品と記録を足す', () => {
    const document = sheaves();
    const waiting = run(document, { kind: 'vBelt', profileKey: 'v-x' });
    expect(waiting).toMatchObject({ ok: true, centerShift: null, document: null, componentIds: [] });
    const result = run(document, { kind: 'vBelt', profileKey: 'v-x', selection: MATCHED_V_LENGTH });
    const next = committed(result);
    if (!result.ok) throw new Error('unreachable');
    expect(result.centerShift).toBeCloseTo(0, 9);
    expect(result.componentIds).toEqual(['component-3']);
    const values = driveBeltValues('vBelt', [WHEEL_PARTS['sheave-100'], WHEEL_PARTS['sheave-100']], MATCHED_V_LENGTH, {});
    if (values === null) throw new Error('missing values');
    const belt = componentOf(next, 'component-3');
    expect(belt.source).toEqual(createCatalogItemSource(V_FAMILY, V_ROW, values));
    expect(belt.name).toBe(nextComponentName(document, V_FAMILY.partName(V_ROW, values)));
    expect(belt.placement.position.map((value) => value.value)).toEqual([0, 0, 0]);
    expect(belt.placement.rotation).toEqual([0, 0, 0, 1]);
    expect(belt.fixed).toBe(false);
    const record: DriveRecord = {
      id: 'drive-1', kind: 'vBelt', members: [...MEMBERS], designation: { profile: 'v-x' }, selection: MATCHED_V_LENGTH, componentIds: ['component-3'],
    };
    expect(next.drives).toEqual([record]);
    expect(next.components.slice(0, 2)).toEqual(document.components);
  });

  it('輪 1 が +Y にある時、ベルトの x 軸は +Y(Z 軸まわりに 90 度)', () => {
    const next = committed(run(sheaves(at(0, 300)), { kind: 'vBelt', profileKey: 'v-x', selection: MATCHED_V_LENGTH }));
    const rotation = componentOf(next, 'component-3').placement.rotation;
    [0, 0, Math.SQRT1_2, Math.SQRT1_2].forEach((expected, index) => { expect(rotation[index]).toBeCloseTo(expected, 12); });
  });

  it('族の輪の中心が部品の原点からずれた部品は、ずれた中心に掛ける', () => {
    const document = wheelsDocument(wheelPart('component-1', OFFSET_SHEAVE, at(0)), wheelPart('component-2', 'sheave-100', at(310)));
    const next = committed(run(document, { kind: 'vBelt', profileKey: 'v-x', selection: MATCHED_V_LENGTH }));
    expect(componentOf(next, 'component-3').placement.position.map((value) => value.value)).toEqual([10, 0, 0]);
  });

  it('族の輪でない部品は、部品自身の原点の軸と大きさの指定で掛ける', () => {
    const document = wheelsDocument(wheelPart('component-1', 'plain', at(0)), wheelPart('component-2', 'plain', at(300)));
    const size: DriveWheelSize = { type: 'referenceDiameter', diameter: 100 };
    const members: readonly [DriveRecordMember, DriveRecordMember] = [
      { componentId: 'component-1', axis: { kind: 'origin', componentId: 'component-1', element: 'z' }, size },
      { componentId: 'component-2', axis: { kind: 'origin', componentId: 'component-2', element: 'z' }, size },
    ];
    const next = committed(run(document, { kind: 'vBelt', profileKey: 'v-x', members, selection: MATCHED_V_LENGTH }));
    expect(next.drives?.[0]?.members).toEqual(members);
  });

  it('版は保存形式の版 30 以上を名乗る(低い版は上げ、高い版はそのまま)', () => {
    const low = committed(run({ ...sheaves(), schemaVersion: 20 }, { kind: 'vBelt', profileKey: 'v-x', selection: MATCHED_V_LENGTH }));
    expect(low.schemaVersion).toBe(DRIVE_RECORDS_SCHEMA);
    const high = committed(run({ ...sheaves(), schemaVersion: DRIVE_RECORDS_SCHEMA + 1 }, { kind: 'vBelt', profileKey: 'v-x', selection: MATCHED_V_LENGTH }));
    expect(high.schemaVersion).toBe(DRIVE_RECORDS_SCHEMA + 1);
  });
});

describe('中心距離が合わない時は輪を動かす', () => {
  const expectedCenter = (1000 - 100 * Math.PI) / 2;

  it('動かす輪を選ぶまでは差だけを返し、輪 1 を選ぶと輪 1 を動かす(動かない座標は式のまま)', () => {
    const document = sheaves();
    const waiting = run(document, { kind: 'vBelt', profileKey: 'v-x', selection: 1000 });
    if (!waiting.ok) throw new Error('expected a plan');
    expect(waiting.document).toBeNull();
    expect(waiting.centerShift).toBeCloseTo(expectedCenter - 300, 9);
    const next = committed(run(document, { kind: 'vBelt', profileKey: 'v-x', selection: 1000, move: 1 }));
    const moved = componentOf(next, 'component-2');
    expect(moved.placement.position[0].value).toBeCloseTo(expectedCenter, 9);
    expect(moved.placement.position[1]).toBe(componentOf(document, 'component-2').placement.position[1]);
    expect(moved.placement.position[2]).toBe(componentOf(document, 'component-2').placement.position[2]);
    expect(componentOf(next, 'component-1')).toEqual(componentOf(document, 'component-1'));
    expect(componentOf(next, 'component-3').placement.position.map((value) => value.value)).toEqual([0, 0, 0]);
  });

  it('輪 0 を選ぶと輪 0 を逆の向きへ動かし、ベルトは動いた輪 0 の中心に置く', () => {
    const next = committed(run(sheaves(), { kind: 'vBelt', profileKey: 'v-x', selection: 1000, move: 0 }));
    const x = componentOf(next, 'component-1').placement.position[0].value;
    expect(x).toBeCloseTo(300 - expectedCenter, 9);
    expect(componentOf(next, 'component-3').placement.position[0].value).toBe(x);
  });

  it('チェーン: コマを掛ける順に内・外と交互に置き、全部を 1 つの締結の組にする', () => {
    const document = wheelsDocument(wheelPart('component-1', 'sprocket-15', at(0)), wheelPart('component-2', 'sprocket-30', at(200)));
    const result = run(document, { kind: 'rollerChain', profileKey: 'c-x', selection: 70, move: 1 });
    const next = committed(result);
    if (!result.ok) throw new Error('unreachable');
    expect(result.componentIds).toHaveLength(70);
    const links = result.componentIds.map((id) => componentOf(next, id));
    expect(new Set(links.map((link) => link.rigidGroupId))).toEqual(new Set(['fastening-1']));
    expect(links.map((link) => link.source)).toEqual(links.map((_, index) =>
      createCatalogItemSource(CHAIN_FAMILY, CHAIN_ROW, driveLinkValues(index % 2 === 0 ? 'inner' : 'outer', 70))));
    expect(next.drives?.[0]).toMatchObject({ kind: 'rollerChain', designation: { profile: 'c-x' }, selection: 70, componentIds: result.componentIds });
    expect(componentOf(next, 'component-2').rigidGroupId).toBeUndefined();
  });

  it('歯付きベルト: 記録は幅の呼びを持ち、部品は幅の中央を輪の中央の面に置く', () => {
    const document = wheelsDocument(wheelPart('component-1', 'pulley-20', at(0)), wheelPart('component-2', 'pulley-40', at(200)));
    const next = committed(run(document, { kind: 'timingBelt', profileKey: 't-x', widthKey: 'w12', selection: 90, move: 1 }));
    expect(next.drives?.[0]).toMatchObject({ designation: { profile: 't-x', width: 'w12' }, selection: 90 });
    const belt = componentOf(next, 'component-3');
    expect(belt.source).toMatchObject({ options: { pulleyTeeth0: '20', pulleyTeeth1: '40', teeth: '90', width: '12' } });
    expect(belt.placement.position.map((value) => value.value)).toEqual([0, 0, -6]);
  });

  it('V リブドベルト: 記録はリブの数を持つ', () => {
    const next = committed(run(sheaves(), { kind: 'vRibbedBelt', profileKey: 'r-x', ribCount: 4, selection: 1000, move: 1 }));
    expect(next.drives?.[0]?.designation).toEqual({ profile: 'r-x', ribCount: 4 });
  });
});

describe('断る理由', () => {
  const v = { kind: 'vBelt', profileKey: 'v-x', selection: 1000 } as const;
  const sprockets = (first: string) => wheelsDocument(wheelPart('component-1', first, at(0)), wheelPart('component-2', 'sprocket-30', at(200)));

  it('呼び・幅・リブの数・寸法・同じ部品', () => {
    expect(failureOf(run(sheaves(), { ...v, profileKey: 'none' })).code).toBe('unknownProfile');
    expect(failureOf(run(sheaves(), { ...v, profileKey: 'v-broken' })).code).toBe('invalidProfile');
    expect(failureOf(run(sheaves(), { kind: 'timingBelt', profileKey: 't-x', widthKey: 'w99' })).code).toBe('invalidWidth');
    expect(failureOf(run(sheaves(), { kind: 'vRibbedBelt', profileKey: 'r-x', ribCount: 2.5 })).code).toBe('invalidRibCount');
    expect(failureOf(run(sheaves(), { kind: 'vRibbedBelt', profileKey: 'r-x' })).code).toBe('invalidRibCount');
    expect(failureOf(run(sheaves(), { ...v, members: [MEMBERS[0], MEMBERS[0]] })).code).toBe('sameComponent');
  });

  it('輪を作れない部品(輪の番号を添える)', () => {
    const plain = wheelsDocument(wheelPart('component-1', 'sheave-100', at(0)), wheelPart('component-2', 'plain', at(300)));
    const axisOf = (componentId: string, element: 'z' | 'xy') => ({ kind: 'origin', componentId, element } as const);
    expect(failureOf(run(plain, v))).toEqual({ code: 'notCatalogWheel', detail: { wheel: 1 } });
    expect(failureOf(run(plain, { ...v, members: [MEMBERS[0], { componentId: 'component-2', axis: axisOf('component-2', 'z') }] })).code)
      .toBe('noWheelSize');
    expect(failureOf(run(plain, { ...v, members: [MEMBERS[0], { componentId: 'component-2', axis: axisOf('component-1', 'z') }] })).code)
      .toBe('axisNotSupported');
    expect(failureOf(run(plain, { ...v, members: [MEMBERS[0], { componentId: 'component-2', axis: axisOf('component-2', 'xy') }] })).code)
      .toBe('axisNotSupported');
    expect(failureOf(run(sheaves(), { ...v, members: [{ componentId: 'component-9' }, MEMBERS[1]] }))).toEqual({ code: 'unknownComponent', detail: { wheel: 0 } });
    const suppressed = wheelsDocument(wheelPart('component-1', 'sheave-100', at(0), { suppressed: true }), wheelPart('component-2', 'sheave-100', at(300)));
    expect(failureOf(run(suppressed, v)).code).toBe('suppressedComponent');
    expect(failureOf(run(sheaves(), v, new Map())).code).toBe('noPlacement');
  });

  it('輪のピッチが呼びに合わない・種類に合わない輪・形が作れない(計算と形の符号をそのまま返す)', () => {
    expect(failureOf(run(sprockets('sprocket-15-p12'), { kind: 'rollerChain', profileKey: 'c-x', selection: 70 })))
      .toEqual({ code: 'profilePitchMismatch', detail: { wheel: 0, pitch: 12, profilePitch: 10 } });
    expect(failureOf(run(sprockets('sprocket-15'), { ...v })).code).toBe('wheelKindMismatch');
    expect(failureOf(run(sprockets('sprocket-15'), { kind: 'rollerChain', profileKey: 'c-x', selection: 71, move: 1 })))
      .toEqual({ code: 'oddLinkCount', detail: { linkCount: 71 } });
  });

  it('動かせない輪: 同じ組・固定・組の外から指されている・ほかの掛ける物に使われている', () => {
    const grouped = sheaves();
    const sameGroup = { ...grouped, components: grouped.components.map((component) => ({ ...component, rigidGroupId: 'fastening-1' })) };
    expect(failureOf(run(sameGroup, { ...v, move: 1 })).code).toBe('sameGroup');
    const fixed = wheelsDocument(wheelPart('component-1', 'sheave-100', at(0)), wheelPart('component-2', 'sheave-100', at(300), { fixed: true }));
    expect(failureOf(run(fixed, { ...v, move: 1 })).code).toBe('fixed');
    const mate: Mate = {
      id: 'mate-1', name: '合致1', kind: 'coincident', flipped: false, suppressed: false,
      a: { kind: 'origin', componentId: 'component-2', element: 'xy' }, b: { kind: 'origin', componentId: 'component-1', element: 'xy' },
    };
    expect(failureOf(run({ ...sheaves(), mates: [mate] }, { ...v, move: 1 }))).toEqual({ code: 'referenced', detail: { count: 1 } });
    const other: DriveRecord = { id: 'drive-1', kind: 'vBelt', members: [...MEMBERS], designation: { profile: 'v-x' }, selection: 1000, componentIds: [] };
    expect(failureOf(run({ ...sheaves(), drives: [other] }, { ...v, move: 1 }))).toEqual({ code: 'drivenElsewhere', detail: { count: 1 } });
  });
});
