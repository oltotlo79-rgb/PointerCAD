/**
 * 部分組立の中の部品に掛けたベルト(組立の版 36)。呼びの表と輪の部品は検査だけの仮の値(syncDrives.test.ts と同じ形)。
 * 輪の位置は、根の部分組立の配置に、部分組立の文書の置き方を重ねた所。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import type { CatalogItemRow } from '../catalog/types.js';
import { createAssemblyDocument } from '../createAssemblyDocument.js';
import { rigidPlacementOf } from '../fastening/frames.js';
import { usesNestedOccurrence } from '../nestedMateTargets.js';
import type { AssemblyComponent, AssemblyDocument, ComponentSource, Placement } from '../types.js';
import { planDriveCommand, type DriveCommandRequest, type DriveCommandResult } from './applyDrive.js';
import type { DriveCatalog } from './driveCatalog.js';
import { createDriveBeltFamily } from './driveFamilies.js';
import type { DriveRecordMember } from './driveRecord.js';
import { driveChecks, syncDrives } from './syncDrives.js';

const V_ROW: CatalogItemRow = {
  key: 'v-x', size: 'V-X', standardLabel: '仮', dims: { topWidth: 11, height: 7, angle: 30, lineDepth: 2.5 },
  evidence: { title: '仮の値(検査だけ)', edition: null, locator: '—', reference: 'test' }, verification: 'unverified', verified: false, note: '仮の値',
};
const V_FAMILY = createDriveBeltFamily('vBelt', { id: 'test-v', kindKey: 'catalog.mechanical.kind.test', catalogRevision: 'test-r1',
  generatorRevision: 'test-g1', diagram: 'bush' }, [V_ROW]);
/** 部品はどれも径 100 の輪(中心は部品の原点、軸は +Z)。部分組立は輪でない。 */
const CATALOG: DriveCatalog = {
  profiles: [{ kind: 'vBelt', family: V_FAMILY, row: V_ROW }],
  wheel: (source) => source.kind === 'part' ? { size: { type: 'referenceDiameter', diameter: 100 }, center: [0, 0, 0], axis: [0, 0, 1] } : null,
};

const PART: ComponentSource = { kind: 'part', partRef: 'sheave' };
const UNIT: ComponentSource = { kind: 'subAssembly', assemblyRef: 'unit' };

const at = (x: number, y = 0): Placement => ({
  position: [expressionValueFromNumber(x), expressionValueFromNumber(y), expressionValueFromNumber(0)], rotation: [0, 0, 0, 1] });

function component(id: string, source: ComponentSource, placement: Placement): AssemblyComponent {
  return { id, name: id, source, placement, fixed: false, visible: true, suppressed: false };
}

/** 部分組立の文書。中の輪は x = `x` と、そこから 300 離れた所。 */
const unitAt = (x: number): ReadonlyMap<string, AssemblyDocument> => new Map([['unit', { ...createAssemblyDocument('unit'),
  components: [component('leaf', PART, at(x)), component('leaf-2', PART, at(x + 300))] }]]);
const ASSEMBLIES = unitAt(10);

/** 根の輪(原点)と、x = `x` に置いた部分組立。 */
const rootWith = (x: number): AssemblyDocument => ({ ...createAssemblyDocument('組立'),
  components: [component('component-1', PART, at(0)), component('component-2', UNIT, at(x))] });

const ROOT_WHEEL: DriveRecordMember = { componentId: 'component-1' };
const LEAF: DriveRecordMember = { componentId: 'component-2', path: ['leaf'] };
const LEAF_2: DriveRecordMember = { componentId: 'component-2', path: ['leaf-2'] };
/** 径 100 の輪 2 つ、中心距離 300 に合う長さ: 2·300 + π·100。 */
const MATCHED_LENGTH = 600 + 100 * Math.PI;

function run(document: AssemblyDocument, members: DriveCommandRequest['members'], change: Partial<DriveCommandRequest> = {}): DriveCommandResult {
  const placements = new Map(document.components.map((item) => [item.id, rigidPlacementOf(item.placement)] as const));
  return planDriveCommand(document, placements, CATALOG,
    { kind: 'vBelt', profileKey: 'v-x', selection: MATCHED_LENGTH, members, ...change }, undefined, ASSEMBLIES);
}

function committed(result: DriveCommandResult): AssemblyDocument {
  if (!result.ok || result.document === null) throw new Error(`expected a document: ${JSON.stringify(result)}`);
  return result.document;
}

function placed(document: AssemblyDocument, id: string, placement: Placement): AssemblyDocument {
  return { ...document, components: document.components.map((item) => item.id === id ? { ...item, placement } : item) };
}

const positionOf = (document: AssemblyDocument, id: string): readonly number[] =>
  document.components.find((item) => item.id === id)?.placement.position.map((value) => value.value) ?? [];

describe('部分組立の中の部品に掛けるベルト', () => {
  it('根の輪と中の輪の中心距離で計画し、道を持つ記録を残す', () => {
    const result = run(rootWith(290), [ROOT_WHEEL, LEAF]);
    if (!result.ok) throw new Error(result.failure.code);
    expect(result.plan.centerDistance).toBeCloseTo(300, 9);
    const document = committed(result);
    expect(document.drives).toMatchObject([{ members: [ROOT_WHEEL, LEAF], componentIds: ['component-3'] }]);
    expect(usesNestedOccurrence(document)).toBe(true);
  });

  it('中の輪を動かして合わせる時は、部分組立ごと動かす', () => {
    const document = committed(run(rootWith(190), [ROOT_WHEEL, LEAF], { move: 1 }));
    expect(positionOf(document, 'component-1')).toEqual([0, 0, 0]);
    expect(positionOf(document, 'component-2')[0]).toBeCloseTo(290, 9);
  });

  it('同じ部分組立の中の別の輪どうしに掛けられる。同じ輪と、離して合わせる事は断る', () => {
    expect(committed(run(rootWith(0), [LEAF, LEAF_2])).drives).toMatchObject([{ members: [LEAF, LEAF_2] }]);
    expect(run(rootWith(0), [LEAF, LEAF])).toMatchObject({ ok: false, failure: { code: 'sameComponent' } });
    expect(run(rootWith(0), [LEAF, LEAF_2], { selection: MATCHED_LENGTH + 100, move: 1 })).toMatchObject({ ok: false, failure: { code: 'sameGroup' } });
  });

  it('根の輪と部分組立を一緒に動かすと、ベルトが付いてくる', () => {
    const document = committed(run(rootWith(290), [ROOT_WHEEL, LEAF]));
    const before = positionOf(document, 'component-3');
    const moved = placed(placed(document, 'component-1', at(0, 50)), 'component-2', at(290, 50));
    const next = syncDrives(moved, CATALOG, document, ASSEMBLIES);
    expect(positionOf(next, 'component-3')[1]).toBeCloseTo(before[1] + 50, 9);
    expect(driveChecks(next, CATALOG, ASSEMBLIES)).toEqual([]);
  });

  it('部分組立の中で輪が動く・無くなると、ベルトを残して理由を出す', () => {
    const document = committed(run(rootWith(290), [ROOT_WHEEL, LEAF]));
    expect(syncDrives(document, CATALOG, document, unitAt(20))).toBe(document);
    expect(driveChecks(document, CATALOG, unitAt(20))).toMatchObject([{ kind: 'issue', code: 'centerNotAtSelection' }]);
    expect(driveChecks(document, CATALOG)).toMatchObject([{ kind: 'issue', code: 'unknownComponent', detail: { wheel: 1 } }]);
  });
});
