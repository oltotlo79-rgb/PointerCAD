/**
 * 部分組立の中の合致・ジョイントで、保存した位置と違う所に解けている輪のベルト(組立の版 36)。中心距離・追従・接合チェック・描く所の全部が
 * 解いた後の輪を読む。呼びの表と輪の部品は検査だけの仮の値(nestedDriveMember.test.ts と同じ形)。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import { appendSolid, createEmptyPartDocument, createPrimitiveFeature } from '../../part/createPartDocument.js';
import type { Vec3 } from '../../sketch/vec3.js';
import { placeAttachedComponents } from '../attachedComponents.js';
import type { CatalogItemRow } from '../catalog/types.js';
import { createAssemblyDocument } from '../createAssemblyDocument.js';
import { rigidPlacementOf } from '../fastening/frames.js';
import { EMPTY_PART_LIBRARY } from '../partLibrary.js';
import { applyPlacementToPoint, type RigidPlacement } from '../placementMath.js';
import { resolveAssembly, type ResolvedAssembly } from '../resolveAssembly.js';
import type { AssemblyComponent, AssemblyDocument, ComponentSource, Mate, Placement } from '../types.js';
import { planDriveCommand, type DriveCommandRequest } from './applyDrive.js';
import type { DriveCatalog } from './driveCatalog.js';
import { createDriveBeltFamily } from './driveFamilies.js';
import type { DriveRecordMember } from './driveRecord.js';
import type { DriveSubAssemblies } from './driveWheels.js';
import { drivePartsLeftBehind, placeNestedDriveParts } from './nestedDrivePlacements.js';
import { driveChecks, syncDrives } from './syncDrives.js';

const V_ROW: CatalogItemRow = {
  key: 'v-x', size: 'V-X', standardLabel: '仮', dims: { topWidth: 11, height: 7, angle: 30, lineDepth: 2.5 },
  evidence: { title: '仮の値(検査だけ)', edition: null, locator: '—', reference: 'test' }, verification: 'unverified', verified: false, note: '仮の値',
};
const V_FAMILY = createDriveBeltFamily('vBelt', { id: 'test-v', kindKey: 'catalog.mechanical.kind.test', catalogRevision: 'test-r1',
  generatorRevision: 'test-g1', diagram: 'bush' }, [V_ROW]);
const CATALOG: DriveCatalog = {
  profiles: [{ kind: 'vBelt', family: V_FAMILY, row: V_ROW }],
  wheel: (source) => source.kind === 'part' ? { size: { type: 'referenceDiameter', diameter: 100 }, center: [0, 0, 0], axis: [0, 0, 1] } : null,
};

const PART: ComponentSource = { kind: 'part', partRef: 'sheave' };
const at = (x: number, y = 0): Placement => ({
  position: [expressionValueFromNumber(x), expressionValueFromNumber(y), expressionValueFromNumber(0)], rotation: [0, 0, 0, 1] });
const rigid = (position: Vec3): RigidPlacement => ({ position, rotation: [0, 0, 0, 1] });
function component(id: string, source: ComponentSource, placement: Placement): AssemblyComponent {
  return { id, name: id, source, placement, fixed: false, visible: true, suppressed: false };
}

/** 部分組立は x = 290 に置く。中の輪 leaf に保存した位置は世界の (305, 7, 0)、解いた後は (300, 0, 0)。 */
const UNIT: AssemblyDocument = { ...createAssemblyDocument('unit'), components: [component('leaf', PART, at(15, 7))] };
const ASSEMBLIES = new Map([['unit', UNIT]]);
const ROOT: AssemblyDocument = { ...createAssemblyDocument('組立'),
  components: [component('component-1', PART, at(0)), component('component-2', { kind: 'subAssembly', assemblyRef: 'unit' }, at(290))] };
const SOLVED_LEAF: Vec3 = [300, 0, 0];

const ROOT_WHEEL: DriveRecordMember = { componentId: 'component-1' };
const LEAF: DriveRecordMember = { componentId: 'component-2', path: ['leaf'] };
/** 径 100 の輪 2 つ、中心距離 300 に合う長さ: 2·300 + π·100。 */
const MATCHED_LENGTH = 600 + 100 * Math.PI;

/** 中の輪を `leaf`(世界の位置)に解いた結果。 */
function solvedAt(leaf: Vec3, document: AssemblyDocument = ROOT): ResolvedAssembly {
  const part = createEmptyPartDocument();
  const library = { ...EMPTY_PART_LIBRARY, assemblies: ASSEMBLIES,
    parts: new Map([['sheave', appendSolid(part, { ...createPrimitiveFeature(part, 'box'), id: 'body' })]]) };
  const resolved = resolveAssembly(document, { library, subAssemblies: ASSEMBLIES });
  const nested = resolved.subAssemblies?.get('component-2');
  if (nested === undefined) throw new Error('部分組立が必要');
  const inner = { ...nested, resolved: { ...nested.resolved, placements: new Map([...nested.resolved.placements, ['leaf', rigid(leaf)]]) } };
  return placeAttachedComponents(document, { ...resolved, subAssemblies: new Map([['component-2', inner]]) });
}
const occurrencesOf = (solved: ResolvedAssembly): DriveSubAssemblies => ({ solved, documents: ASSEMBLIES });

function plan(members: DriveCommandRequest['members'], solved: ResolvedAssembly, assemblies: DriveSubAssemblies, document = ROOT) {
  const result = planDriveCommand(document, solved.placements, CATALOG,
    { kind: 'vBelt', profileKey: 'v-x', selection: MATCHED_LENGTH, members }, undefined, assemblies);
  if (!result.ok) throw new Error(result.failure.code);
  return result;
}
/** 解いた後の輪へ掛けた文書。ベルトは最後の部品。 */
function belted(members: DriveCommandRequest['members'] = [ROOT_WHEEL, LEAF], document = ROOT): AssemblyDocument {
  const solved = solvedAt(SOLVED_LEAF, document);
  const next = plan(members, solved, occurrencesOf(solved), document).document;
  if (next === null) throw new Error('文書が必要');
  return next;
}
function beltOf(document: AssemblyDocument): AssemblyComponent {
  const belt = document.components.find(({ id }) => id === document.drives?.[0]?.componentIds[0]);
  if (belt === undefined) throw new Error('ベルトが必要');
  return belt;
}
/** ベルトの保存した置き方を、離れた所へずらした文書。 */
const misplaced = (document: AssemblyDocument): AssemblyDocument => ({ ...document,
  components: document.components.map((item) => item === beltOf(document) ? { ...item, placement: at(50, 50) } : item) });

const POINTS: readonly Vec3[] = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]];
/** 2 つの配置が同じ所か(4 点の行き先で比べる)。 */
function expectSame(placement: RigidPlacement | undefined, pointOf: (point: Vec3) => Vec3): void {
  if (placement === undefined) throw new Error('配置が必要');
  for (const point of POINTS) {
    const actual = applyPlacementToPoint(placement, point), expected = pointOf(point);
    for (const axis of [0, 1, 2] as const) expect(actual[axis]).toBeCloseTo(expected[axis], 9);
  }
}

describe('保存した位置と違う所に解けた、部分組立の中の輪のベルト', () => {
  it('計画の中心距離は、解いた後の輪の位置から出す', () => {
    const solved = solvedAt(SOLVED_LEAF);
    expect(plan([ROOT_WHEEL, LEAF], solved, occurrencesOf(solved)).plan.centerDistance).toBeCloseTo(300, 9);
    expect(plan([ROOT_WHEEL, LEAF], solved, ASSEMBLIES).plan.centerDistance).toBeCloseTo(Math.hypot(305, 7), 9);
  });

  it('掛けたベルトは、追従でも接合チェックでも解いた後の輪に合う', () => {
    const document = belted(), solved = solvedAt(SOLVED_LEAF);
    expect(driveChecks(document, CATALOG, occurrencesOf(solved))).toEqual([]);
    expect(driveChecks(document, CATALOG, ASSEMBLIES)).toMatchObject([{ kind: 'issue', code: 'centerNotAtSelection' }]);
    const synced = beltOf(syncDrives(misplaced(document), CATALOG, undefined, occurrencesOf(solved)));
    const saved = rigidPlacementOf(beltOf(document).placement);
    expectSame(rigidPlacementOf(synced.placement), (point) => applyPlacementToPoint(saved, point));
  });

  it('描く所のベルトは、中の輪が動いた所へ付いて動き、長さの合わない所では動かさない', () => {
    const document = belted(), belt = beltOf(document), saved = rigidPlacementOf(belt.placement);
    const shown = (leaf: Vec3): RigidPlacement | undefined => {
      const solved = solvedAt(leaf);
      const resolved = { ...solved, placements: new Map([...solved.placements, [belt.id, rigid([50, 50, 0])]]) };
      return placeNestedDriveParts(document, resolved, CATALOG).placements.get(belt.id);
    };
    expectSame(shown(SOLVED_LEAF), (point) => applyPlacementToPoint(saved, point));
    // 輪を原点の輪の周りに +Z で 90 度回した所。ベルトも同じだけ回る。
    expectSame(shown([0, 300, 0]), (point) => {
      const [x, y, z] = applyPlacementToPoint(saved, point);
      return [-y, x, z];
    });
    expectSame(shown([320, 0, 0]), ([x, y, z]) => [x + 50, y + 50, z]);
  });

  it('中の部品へ固定した輪は、保存した配置が古くても、相手の今の位置で読む', () => {
    const plate: AssemblyComponent = { ...component('plate', PART, at(400)), attachedTo: { path: ['component-2', 'leaf'], placement: at(0) } };
    const root = { ...ROOT, components: [...ROOT.components, plate] };
    const document = belted([ROOT_WHEEL, { componentId: 'plate' }], root);
    expect(driveChecks(document, CATALOG, occurrencesOf(solvedAt(SOLVED_LEAF, root)))).toEqual([]);
  });

  it('解いた時と違う部分組立の文書では、文書に保存した位置を読む', () => {
    const moved = new Map([['unit', { ...UNIT, components: [component('leaf', PART, at(10))] }]]);
    expect(driveChecks(belted(), CATALOG, { solved: solvedAt([320, 0, 0]), documents: moved })).toEqual([]);
  });

  it('中の輪に掛けたベルトが無い組立は、同じ物を返す', () => {
    const solved = solvedAt(SOLVED_LEAF);
    expect(placeNestedDriveParts(ROOT, solved, CATALOG)).toBe(solved);
  });
});

/** `solved` の部分組立を、根の合致・ジョイントで中の輪ごと x へ `dx` 動かした結果。 */
function unitShifted(solved: ResolvedAssembly, dx: number): ResolvedAssembly {
  const shift = ({ position: [x, y, z], rotation }: RigidPlacement): RigidPlacement => ({ position: [x + dx, y, z], rotation });
  const nested = solved.subAssemblies?.get('component-2');
  if (nested === undefined) throw new Error('部分組立が必要');
  const placements = new Map([...nested.resolved.placements].map(([id, placement]) => [id, shift(placement)] as const));
  return { ...solved, placements: new Map([...solved.placements, ['component-2', shift(nested.placement)]]),
    subAssemblies: new Map([['component-2', { ...nested, placement: shift(nested.placement), resolved: { ...nested.resolved, placements } }]]) };
}
/** `solved` の根の部品 `id` を `placement` に置いた結果。 */
const withPlacement = (solved: ResolvedAssembly, id: string, placement: RigidPlacement): ResolvedAssembly =>
  ({ ...solved, placements: new Map([...solved.placements, [id, placement]]) });
/** `solved` の輪へ、合う長さのベルトを掛けた文書。 */
function beltedAt(document: AssemblyDocument, members: DriveCommandRequest['members'], solved: ResolvedAssembly): AssemblyDocument {
  const next = plan(members, solved, occurrencesOf(solved), document).document;
  if (next === null) throw new Error('文書が必要');
  return next;
}
const AWAY = rigid([50, 50, 0]);

describe('根の合致・ジョイントで、保存した位置と違う所に解けた輪のベルト', () => {
  /** 部分組立は x = 270 に保存し、中の輪はその 10 先に解ける。根の合致で 20 動いた所で、中心距離が 300 になる。 */
  const saved: AssemblyDocument = { ...ROOT, components: ROOT.components.map((item) => item.id === 'component-2' ? { ...item, placement: at(270) } : item) };
  const unitAt = (dx: number): ResolvedAssembly => unitShifted(solvedAt([280, 0, 0], saved), dx);
  /** 根の輪は x = 200 に保存し、根の合致で別の所に解ける。 */
  const second: AssemblyDocument = { ...ROOT, components: [...ROOT.components, component('component-3', PART, at(200))] };
  const secondAt = (position: Vec3): ResolvedAssembly => withPlacement(solvedAt(SOLVED_LEAF, second), 'component-3', rigid(position));

  it('動いた部分組立の中の輪に合っていれば、接合チェックに出ない', () => {
    const document = beltedAt(saved, [ROOT_WHEEL, LEAF], unitAt(20));
    expect(driveChecks(document, CATALOG, occurrencesOf(unitAt(20)))).toEqual([]);
  });

  it('掛けた後に根の合致の値が替わって長さから外れると、接合チェックに出し、ベルトは動かさない', () => {
    const document = beltedAt(saved, [ROOT_WHEEL, LEAF], unitAt(20)), belt = beltOf(document);
    const moved = withPlacement(unitAt(50), belt.id, AWAY);
    expect(driveChecks(document, CATALOG, occurrencesOf(moved))).toMatchObject([{ kind: 'issue', code: 'centerNotAtSelection' }]);
    expect(placeNestedDriveParts(document, moved, CATALOG)).toBe(moved);
  });

  it('根の輪どうしのベルトも、解いた後の輪で照らす', () => {
    const document = beltedAt(second, [ROOT_WHEEL, { componentId: 'component-3' }], secondAt([300, 0, 0]));
    expect(driveChecks(document, CATALOG, occurrencesOf(secondAt([300, 0, 0])))).toEqual([]);
    expect(driveChecks(document, CATALOG, occurrencesOf(secondAt([330, 0, 0])))).toMatchObject([{ kind: 'issue', code: 'centerNotAtSelection' }]);
  });

  it('根の輪どうしのベルトも、描く所は解いた後の輪へ付き、既に付いていれば同じ物を返す', () => {
    const document = beltedAt(second, [ROOT_WHEEL, { componentId: 'component-3' }], secondAt([300, 0, 0]));
    const belt = beltOf(document), hung = rigidPlacementOf(belt.placement);
    // 輪を原点の輪の周りに +Z で 90 度回した所。ベルトも同じだけ回る。
    const turned = placeNestedDriveParts(document, withPlacement(secondAt([0, 300, 0]), belt.id, AWAY), CATALOG);
    expectSame(turned.placements.get(belt.id), (point) => {
      const [x, y, z] = applyPlacementToPoint(hung, point);
      return [-y, x, z];
    });
    const settled = withPlacement(secondAt([300, 0, 0]), belt.id, hung);
    expect(placeNestedDriveParts(document, settled, CATALOG)).toBe(settled);
  });

  /** ベルトの原点を、2 つ目の輪の原点へ合わせる合致。 */
  const beltMate = (beltId: string, suppressed: boolean): Mate => ({ id: 'mate-1', name: '合致1', kind: 'coincident', flipped: false, suppressed,
    a: { kind: 'origin', componentId: beltId, element: 'origin' }, b: { kind: 'origin', componentId: 'component-3', element: 'origin' } });

  it('ベルトが合致の端に在る時は、合致を解いた所から動かさない', () => {
    const document = beltedAt(second, [ROOT_WHEEL, { componentId: 'component-3' }], secondAt([300, 0, 0])), belt = beltOf(document);
    const solved = withPlacement(secondAt([300, 0, 0]), belt.id, AWAY);
    expect(placeNestedDriveParts({ ...document, mates: [beltMate(belt.id, false)] }, solved, CATALOG)).toBe(solved);
  });

  it('その合致を抑制すると、ベルトは輪へ付く', () => {
    const document = beltedAt(second, [ROOT_WHEEL, { componentId: 'component-3' }], secondAt([300, 0, 0])), belt = beltOf(document);
    const placed = placeNestedDriveParts({ ...document, mates: [beltMate(belt.id, true)] },
      withPlacement(secondAt([300, 0, 0]), belt.id, AWAY), CATALOG);
    const hung = rigidPlacementOf(belt.placement);
    expectSame(placed.placements.get(belt.id), (point) => applyPlacementToPoint(hung, point));
  });

  it('動きの表示で輪が離れたのにベルトが残る時だけ、付いて来ないと答える', () => {
    const document = beltedAt(second, [ROOT_WHEEL, { componentId: 'component-3' }], secondAt([300, 0, 0])), belt = beltOf(document);
    const solved = withPlacement(secondAt([300, 0, 0]), belt.id, rigidPlacementOf(belt.placement));
    const wheelAt = (position: Vec3, rotation: RigidPlacement['rotation'] = [0, 0, 0, 1]): ResolvedAssembly =>
      withPlacement(solved, 'component-3', { position, rotation });
    expect(drivePartsLeftBehind(document, solved, wheelAt([0, 300, 0]), CATALOG)).toBe(true);
    // 輪が自分の軸(z)の周りに 90 度回っただけの時と、ベルトも一緒に動いた時。
    expect(drivePartsLeftBehind(document, solved, wheelAt([300, 0, 0], [0, 0, Math.SQRT1_2, Math.SQRT1_2]), CATALOG)).toBe(false);
    expect(drivePartsLeftBehind(document, solved, withPlacement(wheelAt([0, 300, 0]), belt.id, AWAY), CATALOG)).toBe(false);
  });
});
