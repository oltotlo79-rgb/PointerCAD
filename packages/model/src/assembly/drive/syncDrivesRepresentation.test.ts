/**
 * 掛けた歯付きベルトの追従(Q-05)と形の表し方の欄(X-15g)。追従は文書を当てるたびに掛けた時と同じ計算で部品を作り直す(syncDrives.ts)が、
 * 部品で省いた形を選んだベルトは、作り直しても欄を残す(同じ族の時だけ。命令は欄を書かないので、欄なし＝実際の形のベルトは今までどおり)。
 * 呼びの表と輪の部品は検査だけの仮の値(規格の表から取った値ではない。syncDrives.test.ts・driveFamilies.test.ts と同じ形)。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import { addComponent } from '../assemblyEdit.js';
import type { CatalogItemRow } from '../catalog/types.js';
import { createAssemblyDocument } from '../createAssemblyDocument.js';
import { rigidPlacementOf } from '../fastening/frames.js';
import type { RigidPlacement } from '../placementMath.js';
import type { AssemblyComponent, AssemblyDocument, Placement } from '../types.js';
import { planDriveCommand } from './applyDrive.js';
import type { DriveCatalog } from './driveCatalog.js';
import { createDriveBeltFamily } from './driveFamilies.js';
import type { DriveRecordMember } from './driveRecord.js';
import type { DriveWheelSize } from './driveTypes.js';
import { syncDrives } from './syncDrives.js';

const EVIDENCE = { title: '仮の値(検査だけ)', edition: null, locator: '—', reference: 'test' } as const;
const TIMING_ROW: CatalogItemRow = {
  key: 't-x', size: 'T-X', standardLabel: '仮', evidence: EVIDENCE, verification: 'unverified', verified: false, note: '仮の値',
  dims: { pitch: 6, backOffset: 1.3, landOffset: 0, toothBaseWidth: 2.4, toothHeight: 1.1, toothAngle: 36 },
};
const TIMING_FAMILY = createDriveBeltFamily('timingBelt', {
  id: 'test-t', kindKey: 'catalog.mechanical.kind.test', catalogRevision: 'test-r1', generatorRevision: 'test-g1', diagram: 'bush',
}, [TIMING_ROW]);
const OTHER_FAMILY = createDriveBeltFamily('timingBelt', {
  id: 'test-t2', kindKey: 'catalog.mechanical.kind.test', catalogRevision: 'test-r1', generatorRevision: 'test-g1', diagram: 'bush',
}, [TIMING_ROW]);

/** 輪の部品(部品の出どころの partRef → 大きさ。中心は部品の原点、軸は +Z)。 */
const WHEEL_PARTS: Readonly<Record<string, DriveWheelSize>> = {
  'pulley-20': { type: 'toothedPulley', toothCount: 20, pitch: 6 },
  'pulley-40': { type: 'toothedPulley', toothCount: 40, pitch: 6 },
};
const CATALOG: DriveCatalog = {
  profiles: [{ kind: 'timingBelt', family: TIMING_FAMILY, row: TIMING_ROW, widths: [{ key: 'w12', width: 12 }] }],
  wheel: (source) => {
    if (source.kind !== 'part') return null;
    const size = WHEEL_PARTS[source.partRef];
    return size === undefined ? null : { size, center: [0, 0, 0], axis: [0, 0, 1] };
  },
};
const MEMBERS: readonly [DriveRecordMember, DriveRecordMember] = [{ componentId: 'component-1' }, { componentId: 'component-2' }];
const SIMPLIFIED = { representation: 'simplified' } as const;

const mm = (value: number) => expressionValueFromNumber(value);
const at = (x: number, y = 0, z = 0): Placement => ({ position: [mm(x), mm(y), mm(z)], rotation: [0, 0, 0, 1] });

function wheelPart(id: string, partRef: string, placement: Placement): AssemblyComponent {
  return { id, name: `${partRef}:1`, source: { kind: 'part', partRef }, placement, fixed: false, visible: true, suppressed: false };
}

function componentOf(document: AssemblyDocument, id: string): AssemblyComponent {
  const found = document.components.find((component) => component.id === id);
  if (found === undefined) throw new Error(`missing ${id}`);
  return found;
}

function withComponent(document: AssemblyDocument, id: string, change: Partial<AssemblyComponent>): AssemblyDocument {
  return { ...document, components: document.components.map((component) => (component.id === id ? { ...component, ...change } : component)) };
}

const positionOf = (document: AssemblyDocument, id: string) => componentOf(document, id).placement.position.map((value) => value.value);

/** 20 歯と 40 歯の輪(component-1 は原点、component-2 は中心距離を合わせて +X)に 90 歯の歯付きベルト(component-3)を掛けた文書。 */
function beltDocument(): AssemblyDocument {
  const wheels = addComponent(addComponent(createAssemblyDocument('組立'), wheelPart('component-1', 'pulley-20', at(0))),
    wheelPart('component-2', 'pulley-40', at(200)));
  const placements = new Map<string, RigidPlacement>(wheels.components.map((component) => [component.id, rigidPlacementOf(component.placement)]));
  const result = planDriveCommand(wheels, placements, CATALOG,
    { kind: 'timingBelt', members: MEMBERS, profileKey: 't-x', widthKey: 'w12', selection: 90, move: 1 });
  if (!result.ok || result.document === null) throw new Error(`expected a document: ${JSON.stringify(result)}`);
  return result.document;
}

/** ベルトの出どころの欄に値を足した文書(部品の窓で形の表し方を替えた時と同じ、欄は最後の鍵)。 */
function withBeltOptions(document: AssemblyDocument, options: Readonly<Record<string, string>>): AssemblyDocument {
  const source = componentOf(document, 'component-3').source;
  if (source.kind !== 'standardPart') throw new Error('expected a standard part');
  return withComponent(document, 'component-3', { source: { ...source, options: { ...source.options, ...options } } });
}

/** 輪を 2 つとも +Y へ 50 動かした文書(輪 2 の X は、掛けた時に動かして決めた式をそのまま使う。syncDrives.test.ts:146-150 と同じ)。 */
function movedWheels(document: AssemblyDocument): AssemblyDocument {
  const second = componentOf(document, 'component-2').placement;
  return withComponent(withComponent(document, 'component-1', { placement: at(0, 50) }), 'component-2',
    { placement: { ...second, position: [second.position[0], mm(50), second.position[2]] } });
}

describe('掛けた歯付きベルトの形の表し方は、追従で作り直しても残る(X-15g)', () => {
  it('命令が掛けたベルトは欄を書かない(欄なし＝実際の形)', () => {
    const source = componentOf(beltDocument(), 'component-3').source;
    expect(source.kind === 'standardPart' ? source.options : null).not.toHaveProperty('representation');
  });

  it('省いた形を選んだベルトは、そのまま当てても作り直さない(同じ文書)', () => {
    const simplified = withBeltOptions(beltDocument(), SIMPLIFIED);
    expect(syncDrives(simplified, CATALOG)).toBe(simplified);
  });

  it('省いた形を選んだベルトは、輪を動かすと置き方だけが動き、出どころ(欄を含む)はそのまま', () => {
    const simplified = withBeltOptions(beltDocument(), SIMPLIFIED);
    const [x, y, z] = positionOf(simplified, 'component-3');
    const moved = movedWheels(simplified);
    const next = syncDrives(moved, CATALOG);
    const position = positionOf(next, 'component-3');
    expect(position[0]).toBeCloseTo(x ?? Number.NaN, 9);
    expect(position[1]).toBeCloseTo((y ?? Number.NaN) + 50, 9);
    expect(position[2]).toBeCloseTo(z ?? Number.NaN, 9);
    expect(componentOf(next, 'component-3').source).toBe(componentOf(simplified, 'component-3').source);
    expect(syncDrives(next, CATALOG)).toBe(next);
  });

  it('族が替わる時(目録の呼びの族と部品の族が違う)は、欄を残さず目録の族で作り直す', () => {
    const belt = beltDocument();
    const source = componentOf(belt, 'component-3').source;
    if (source.kind !== 'standardPart') throw new Error('expected a standard part');
    const foreign = withComponent(belt, 'component-3',
      { source: { ...source, options: { ...source.options, family: OTHER_FAMILY.id, ...SIMPLIFIED } } });
    const next = syncDrives(foreign, CATALOG);
    expect(componentOf(next, 'component-3').source).toEqual(source);
  });
});
