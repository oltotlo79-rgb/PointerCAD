/**
 * 掛けたベルト・チェーンの追従(Q-05)の単体。呼びの表と輪の部品は検査だけの仮の値(規格の表から取った値ではない。Q-04 の単体と同じ形)。
 * - 輪を動かす・回す・差し替えると、掛けた時と同じ計算で作った部品を直す。合わない時は部品を元のまま残し、理由を一覧に出す。
 * - 記録ごと・前の文書と同じ記録は省く・知らせは形を作ったまま出す・作ったベルトやコマを消すと記録ごと消える。
 * 期待値は tools/expect.py(区画の道具)で計算した。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import { addComponent, removeComponent } from '../assemblyEdit.js';
import type { CatalogItemRow } from '../catalog/types.js';
import { createAssemblyDocument } from '../createAssemblyDocument.js';
import { rigidPlacementOf } from '../fastening/frames.js';
import type { RigidPlacement } from '../placementMath.js';
import type { AssemblyComponent, AssemblyDocument, Placement } from '../types.js';
import { planDriveCommand, type DriveCommandRequest } from './applyDrive.js';
import type { DriveCatalog } from './driveCatalog.js';
import { createDriveBeltFamily, createDriveChainLinkFamily } from './driveFamilies.js';
import type { DriveRecord, DriveRecordMember } from './driveRecord.js';
import type { DriveWheelSize } from './driveTypes.js';
import { driveChecks, syncDrives } from './syncDrives.js';

const EVIDENCE = { title: '仮の値(検査だけ)', edition: null, locator: '—', reference: 'test' } as const;
const row = (key: string, dims: Readonly<Record<string, number>>): CatalogItemRow => ({
  key, size: key.toUpperCase(), standardLabel: '仮', dims, evidence: EVIDENCE, verification: 'unverified', verified: false, note: '仮の値',
});
const IDENTITY = { kindKey: 'catalog.mechanical.kind.test', catalogRevision: 'test-r1', generatorRevision: 'test-g1', diagram: 'bush' } as const;
const V_DIMS = { topWidth: 11, height: 7, angle: 30, lineDepth: 2.5 } as const;
const V_ROW = row('v-x', V_DIMS);
const V_SERIES_ROW = row('v-s', V_DIMS);
const CHAIN_ROW = row('c-x', {
  pitch: 10, rollerDiameter: 6, innerWidth: 6, pinDiameter: 3.5, bushingBore: 3.6, plateHeight: 9, innerPlateThickness: 1.2,
  outerPlateThickness: 1.2, pinLength: 12,
});
const V_FAMILY = createDriveBeltFamily('vBelt', { ...IDENTITY, id: 'test-v' }, [V_ROW, V_SERIES_ROW]);
const CHAIN_FAMILY = createDriveChainLinkFamily({ ...IDENTITY, id: 'test-c' }, [CHAIN_ROW]);

/** 輪の部品(部品の出どころの partRef → 大きさ。中心は部品の原点、軸は +Z)。 */
const WHEEL_PARTS: Readonly<Record<string, DriveWheelSize>> = {
  'sheave-100': { type: 'referenceDiameter', diameter: 100 },
  'sheave-120': { type: 'referenceDiameter', diameter: 120 },
  'sprocket-15': { type: 'sprocket', toothCount: 15, pitch: 10 },
  'sprocket-30': { type: 'sprocket', toothCount: 30, pitch: 10 },
};

const CATALOG: DriveCatalog = {
  profiles: [
    { kind: 'vBelt', family: V_FAMILY, row: V_ROW },
    { kind: 'vBelt', family: V_FAMILY, row: V_SERIES_ROW, series: [700, 900] },
    { kind: 'rollerChain', family: CHAIN_FAMILY, row: CHAIN_ROW },
  ],
  wheel: (source) => {
    if (source.kind !== 'part') return null;
    const size = WHEEL_PARTS[source.partRef];
    return size === undefined ? null : { size, center: [0, 0, 0], axis: [0, 0, 1] };
  },
};

const mm = (value: number) => expressionValueFromNumber(value);
const at = (x: number, y = 0, z = 0): Placement => ({ position: [mm(x), mm(y), mm(z)], rotation: [0, 0, 0, 1] });
/** 合う長さ(径 100 の輪 2 つ、中心距離 300): 2·300 + π·100。 */
const MATCHED_V_LENGTH = 600 + 100 * Math.PI;
const MEMBERS: readonly [DriveRecordMember, DriveRecordMember] = [{ componentId: 'component-1' }, { componentId: 'component-2' }];

function wheelPart(id: string, partRef: string, placement: Placement): AssemblyComponent {
  return { id, name: `${partRef}:1`, source: { kind: 'part', partRef }, placement, fixed: false, visible: true, suppressed: false };
}

function placementsOf(document: AssemblyDocument): Map<string, RigidPlacement> {
  return new Map(document.components.map((component) => [component.id, rigidPlacementOf(component.placement)]));
}

/** 掛ける命令(Q-04)を確定した文書。 */
function committed(document: AssemblyDocument, request: Partial<DriveCommandRequest> & Pick<DriveCommandRequest, 'kind' | 'profileKey'>):
  AssemblyDocument {
  const result = planDriveCommand(document, placementsOf(document), CATALOG, { members: MEMBERS, ...request });
  if (!result.ok || result.document === null) throw new Error(`expected a document: ${JSON.stringify(result)}`);
  return result.document;
}

function componentOf(document: AssemblyDocument, id: string): AssemblyComponent {
  const found = document.components.find((component) => component.id === id);
  if (found === undefined) throw new Error(`missing ${id}`);
  return found;
}

/** 部品 1 つを差し替えた文書(id は変えない)。 */
function withComponent(document: AssemblyDocument, id: string, change: Partial<AssemblyComponent>): AssemblyDocument {
  return { ...document, components: document.components.map((component) => (component.id === id ? { ...component, ...change } : component)) };
}

function expectNear(actual: readonly number[], expected: readonly number[], digits = 9): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, index) => { expect(actual[index]).toBeCloseTo(value, digits); });
}

const positionOf = (document: AssemblyDocument, id: string) => componentOf(document, id).placement.position.map((value) => value.value);

/** 径 100 の輪 2 つ(component-1 は原点、component-2 は +X へ 300)に V ベルト(component-3)を掛けた文書。 */
function beltDocument(profileKey = 'v-x'): AssemblyDocument {
  const wheels = addComponent(addComponent(createAssemblyDocument('組立'), wheelPart('component-1', 'sheave-100', at(0))),
    wheelPart('component-2', 'sheave-100', at(300)));
  return committed(wheels, { kind: 'vBelt', profileKey, selection: MATCHED_V_LENGTH });
}

/** スプロケット 15・30 に 70 リンクのチェーンを掛けた文書(輪 2 を動かして中心距離を合わせる)。 */
function chainDocument(): AssemblyDocument {
  const wheels = addComponent(addComponent(createAssemblyDocument('組立'), wheelPart('component-1', 'sprocket-15', at(0))),
    wheelPart('component-2', 'sprocket-30', at(200)));
  return committed(wheels, { kind: 'rollerChain', profileKey: 'c-x', selection: 70, move: 1 });
}

describe('輪を動かすと作り直す', () => {
  it('掛けた直後は何も変えない(同じ文書。理由と知らせは無い)', () => {
    const belt = beltDocument();
    expect(syncDrives(belt, CATALOG)).toBe(belt);
    const chain = chainDocument();
    expect(syncDrives(chain, CATALOG)).toBe(chain);
    expect(driveChecks(belt, CATALOG)).toEqual([]);
    expect(driveChecks(chain, CATALOG)).toEqual([]);
  });

  it('輪を 2 つとも +Y へ 50 動かすと、ベルトの置き方だけが動く(出どころ・名前・記録・輪はそのまま)', () => {
    const belt = beltDocument();
    const moved = withComponent(withComponent(belt, 'component-1', { placement: at(0, 50) }), 'component-2', { placement: at(300, 50) });
    const next = syncDrives(moved, CATALOG);
    expectNear(positionOf(next, 'component-3'), [0, 50, 0]);
    expectNear(componentOf(next, 'component-3').placement.rotation, [0, 0, 0, 1], 12);
    expect(componentOf(next, 'component-3').source).toBe(componentOf(belt, 'component-3').source);
    expect(componentOf(next, 'component-3').name).toBe(componentOf(belt, 'component-3').name);
    expect(next.drives).toBe(moved.drives);
    expect(next.components.slice(0, 2)).toEqual(moved.components.slice(0, 2));
    expect(syncDrives(next, CATALOG)).toBe(next);
  });

  it('輪 2 を中心距離のまま +Y の側へ回すと、ベルトは Z 軸まわりに 90 度回る', () => {
    const next = syncDrives(withComponent(beltDocument(), 'component-2', { placement: at(0, 300) }), CATALOG);
    expectNear(componentOf(next, 'component-3').placement.rotation, [0, 0, Math.SQRT1_2, Math.SQRT1_2], 12);
    expectNear(positionOf(next, 'component-3'), [0, 0, 0]);
  });

  it('チェーン: 輪を 2 つとも動かすと 70 個のコマが同じ量だけ動く(id・組・数はそのまま)', () => {
    const chain = chainDocument();
    const record = chain.drives?.[0];
    if (record === undefined) throw new Error('missing record');
    // 輪 2 の X は、掛けた時に動かして決めた式(丸めない値)をそのまま使う。mm() は有効 12 桁へ丸めるので、
    // 通すと中心距離が変わり、Y へ動かすだけの検査にならない。
    const second = componentOf(chain, 'component-2').placement;
    const moved = withComponent(withComponent(chain, 'component-1', { placement: at(0, 40) }), 'component-2',
      { placement: { ...second, position: [second.position[0], mm(40), second.position[2]] } });
    const next = syncDrives(moved, CATALOG);
    expect(next.components).toHaveLength(chain.components.length);
    expect(next.drives).toBe(moved.drives);
    for (const id of record.componentIds) {
      const [x, y, z] = positionOf(chain, id);
      expectNear(positionOf(next, id), [x ?? NaN, (y ?? NaN) + 40, z ?? NaN]);
      expectNear(componentOf(next, id).placement.rotation, componentOf(chain, id).placement.rotation, 12);
      expect(componentOf(next, id).rigidGroupId).toBe(componentOf(chain, id).rigidGroupId);
    }
  });

  it('記録 2 つのうち 1 つが合わなくても、合う方は作り直す', () => {
    const first = beltDocument();
    const wheels = addComponent(addComponent(first, wheelPart('component-4', 'sheave-100', at(0, 500))),
      wheelPart('component-5', 'sheave-100', at(300, 500)));
    const both = committed(wheels, { kind: 'vBelt', profileKey: 'v-x', selection: MATCHED_V_LENGTH,
      members: [{ componentId: 'component-4' }, { componentId: 'component-5' }] });
    expect(both.drives?.map((record) => record.componentIds)).toEqual([['component-3'], ['component-6']]);
    const edited = withComponent(withComponent(withComponent(both, 'component-2', { placement: at(310) }),
      'component-4', { placement: at(0, 600) }), 'component-5', { placement: at(300, 600) });
    const next = syncDrives(edited, CATALOG);
    expect(componentOf(next, 'component-3')).toBe(componentOf(edited, 'component-3'));
    expectNear(positionOf(next, 'component-6'), [0, 600, 0]);
    expect(driveChecks(next, CATALOG).map((check) => [check.recordId, check.code])).toEqual([['drive-1', 'centerNotAtSelection']]);
  });
});

describe('合わない時は部品を元のまま残し、理由を出す', () => {
  const issueOf = (document: AssemblyDocument) => {
    const [check, ...rest] = driveChecks(document, CATALOG);
    if (check === undefined || rest.length > 0 || check.kind !== 'issue') throw new Error(`expected one issue: ${JSON.stringify(rest)}`);
    expect(check.recordId).toBe('drive-1');
    expect(check.memberIds).toEqual(['component-1', 'component-2']);
    return check;
  };

  it('中心距離が選んだ長さに合わない(輪 2 を +X へ 10 動かす)', () => {
    const moved = withComponent(beltDocument(), 'component-2', { placement: at(310) });
    expect(syncDrives(moved, CATALOG)).toBe(moved);
    const issue = issueOf(moved);
    expect(issue.code).toBe('centerNotAtSelection');
    expect(issue.detail['centerDistance']).toBeCloseTo(310, 9);
    expect(issue.detail['selectedCenterDistance']).toBeCloseTo(300, 9);
  });

  it('軸が平行でない(輪 2 を X 軸まわりに 10 度傾ける)・同じ面に無い(輪 2 を Z へ 5 ずらす)', () => {
    const half = (10 * Math.PI) / 360;
    const tilted = withComponent(beltDocument(), 'component-2', { placement: { ...at(300), rotation: [Math.sin(half), 0, 0, Math.cos(half)] } });
    expect(syncDrives(tilted, CATALOG)).toBe(tilted);
    const tilt = issueOf(tilted);
    expect(tilt.code).toBe('axesNotParallel');
    expect(tilt.detail['angleRadians']).toBeCloseTo((10 * Math.PI) / 180, 12);
    const lifted = withComponent(beltDocument(), 'component-2', { placement: at(300, 0, 5) });
    expect(syncDrives(lifted, CATALOG)).toBe(lifted);
    expect(issueOf(lifted).code).toBe('notCoplanar');
    expect(issueOf(lifted).detail['offset']).toBeCloseTo(5, 12);
  });

  it('輪を差し替える(径 120 の輪: 長さが合わない / 輪でない部品: 輪 2 が族の輪でない)', () => {
    const larger = withComponent(beltDocument(), 'component-2', { source: { kind: 'part', partRef: 'sheave-120' } });
    expect(syncDrives(larger, CATALOG)).toBe(larger);
    const issue = issueOf(larger);
    expect(issue.code).toBe('centerNotAtSelection');
    expect(issue.detail['centerDistance']).toBeCloseTo(300, 9);
    expect(issue.detail['selectedCenterDistance']).toBeCloseTo(284.11603412161185, 6);
    const plain = withComponent(beltDocument(), 'component-2', { source: { kind: 'part', partRef: 'plain' } });
    expect(syncDrives(plain, CATALOG)).toBe(plain);
    expect(issueOf(plain)).toMatchObject({ code: 'notCatalogWheel', detail: { wheel: 1 } });
  });

  it('掛ける部品が 3 つの記録・作った部品が無い記録は触らない', () => {
    const belt = beltDocument();
    const three: DriveRecord = { id: 'drive-1', kind: 'vBelt', members: [...MEMBERS, { componentId: 'component-3' }],
      designation: { profile: 'v-x' }, selection: MATCHED_V_LENGTH, componentIds: [] };
    const withThree = { ...belt, drives: [three] };
    expect(syncDrives(withThree, CATALOG)).toBe(withThree);
    expect(driveChecks(withThree, CATALOG)).toEqual([{ kind: 'issue', recordId: 'drive-1', memberIds: ['component-1', 'component-2', 'component-3'],
      code: 'membersNotSupported', detail: { count: 3 } }]);
    const empty: DriveRecord = { id: 'drive-1', kind: 'vBelt', members: [...MEMBERS], designation: { profile: 'v-x' },
      selection: MATCHED_V_LENGTH, componentIds: [] };
    const withEmpty = { ...belt, drives: [empty] };
    expect(syncDrives(withEmpty, CATALOG)).toBe(withEmpty);
    expect(issueOf(withEmpty)).toMatchObject({ code: 'partsMismatch', detail: { expected: 1, found: 0 } });
  });

  it('呼びが目録に無い記録(製品の目録の呼びが空の間)は、部品を消さない', () => {
    const belt = beltDocument();
    const empty: DriveCatalog = { ...CATALOG, profiles: [] };
    expect(syncDrives(belt, empty)).toBe(belt);
    expect(driveChecks(belt, empty)).toMatchObject([{ kind: 'issue', code: 'unknownProfile' }]);
  });
});

describe('知らせと前の文書', () => {
  it('系列に無い長さの記録も作り直し、知らせを出す(統括の決定 2026-12-07)', () => {
    const belt = beltDocument('v-s');
    const moved = withComponent(withComponent(belt, 'component-1', { placement: at(0, 50) }), 'component-2', { placement: at(300, 50) });
    const next = syncDrives(moved, CATALOG);
    expectNear(positionOf(next, 'component-3'), [0, 50, 0]);
    expect(driveChecks(next, CATALOG)).toEqual([{ kind: 'notice', recordId: 'drive-1', memberIds: ['component-1', 'component-2'],
      code: 'lengthNotInSeries', detail: { selection: MATCHED_V_LENGTH } }]);
  });

  it('記録と部品が前の文書と同じ物なら作り直さない。違えば今の計算へ戻す', () => {
    const belt = beltDocument();
    const dragged = withComponent(belt, 'component-3', { placement: at(5) });
    expect(syncDrives(dragged, CATALOG, dragged)).toBe(dragged);
    expectNear(positionOf(syncDrives(dragged, CATALOG), 'component-3'), [0, 0, 0]);
    expectNear(positionOf(syncDrives(dragged, CATALOG, belt), 'component-3'), [0, 0, 0]);
  });

  it('記録の無い文書はそのまま', () => {
    const document = createAssemblyDocument('組立');
    expect(syncDrives(document, CATALOG)).toBe(document);
    expect(driveChecks(document, CATALOG)).toEqual([]);
  });
});

describe('消す', () => {
  it('ベルトを消すと記録も消える', () => {
    const removed = removeComponent(beltDocument(), 'component-3');
    expect(removed.components.map((component) => component.id)).toEqual(['component-1', 'component-2']);
    expect(removed.drives).toEqual([]);
  });

  it('チェーンのコマを 1 つ消すと、全部のコマと記録が消える(輪は残る)', () => {
    const chain = chainDocument();
    const link = chain.drives?.[0]?.componentIds[5];
    if (link === undefined) throw new Error('missing link');
    const removed = removeComponent(chain, link);
    expect(removed.components.map((component) => component.id)).toEqual(['component-1', 'component-2']);
    expect(removed.drives).toEqual([]);
  });

  it('輪を消すと、記録とベルトは残り、理由を出す', () => {
    const belt = beltDocument();
    const removed = removeComponent(belt, 'component-2');
    expect(removed.components.map((component) => component.id)).toEqual(['component-1', 'component-3']);
    expect(removed.drives).toEqual(belt.drives);
    expect(syncDrives(removed, CATALOG)).toBe(removed);
    expect(driveChecks(removed, CATALOG)).toMatchObject([{ kind: 'issue', code: 'unknownComponent', detail: { wheel: 1 } }]);
  });
});
