/**
 * 規格部品を、部分組立の中の部品の穴・面へ据え付ける(X-20)。同じ部分組立(穴の開いた板)を「左の組」(原点)と「右の組」(0, 100, 50)に置き、
 * 押した配置の道を持つ合致で据え付け、保存して開き直しても同じ相手を指す。画面の座標は、x が押す面、y が 50 以上なら右の組。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { readDocumentBundle, writeDocumentBundle } from '@pointercad/io';
import {
  absoluteCoordinate, appendSolid, createAssemblyDocument, createAssemblyDocumentBundle, createCatalogItemSource, createEmptyPartDocument,
  DEFAULT_COMPONENT_PLACEMENT, embedPart, emptyEmbeddedPartAttachments, EMPTY_PART_LIBRARY, mateTargetForOccurrence, PRODUCT_CATALOG_REGISTRY,
  resolveAssembly, WORK_PLANES,
  type AssemblyComponent, type AssemblyDocument, type ComponentSource, type Placement, type PrimitiveFeature, type SolidBody,
} from '@pointercad/model';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderCurrentStore } from '../store/testing/renderCurrentStore.testSupport.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { attachAssemblyInteraction } from '../viewport/attachAssemblyInteraction.js';
import type { AssemblyMateFaceHit } from '../viewport/createAssemblyLayer.js';
import { beginComponentDrag, finishComponentDrag, moveComponentDrag } from './dragComponentActions.js';
import { MechanicalBatchMountControl } from './MechanicalBatchMountControl.js';
import { sideSeatFrameMember } from './sideSeatMount.js';

const LEFT = 'A', RIGHT = 'B', LEAF = 'plate', BEARING = 'bearing';
/** 軸受 6206 の外輪の半径。板の穴も同じ半径。 */
const SEAT_RADIUS = 31;
const FOOT_FAMILY = 't-slot-foot-base', FOOT_ITEM = 'foot-59x25x12-h2-d9-steel-130g', FRAME_FAMILY = 't-slot-frame-s6';
type Point = readonly [number, number, number];
type Face = SolidBody['faces'][number];
type Edge = SolidBody['edges'][number];

function circle(center: Point): Edge {
  const [x, y, z] = center;
  return { index: 8, curveKind: 'circle', radius: SEAT_RADIUS, axis: [0, 0, 1], axisOrigin: center, length: 2 * Math.PI * SEAT_RADIUS,
    start: [x + SEAT_RADIUS, y, z], end: [x + SEAT_RADIUS, y, z], midpoint: [x - SEAT_RADIUS, y, z], segmentOffset: 0, segmentCount: 0 };
}
function plane(index: number, centroid: Point, axis: Point, edges: readonly number[]): Face {
  return { index, surfaceKind: 'plane', area: 4, centroid, axis, radius: null, triangleOffset: 0, triangleCount: 1, boundaryEdgeIndices: [...edges] };
}
function cylinder(index: number, center: Point, exterior: boolean): Face {
  return { index, surfaceKind: 'cylinder', area: 4, centroid: [center[0] + SEAT_RADIUS, center[1], center[2] + 1], axis: [0, 0, 1],
    radius: SEAT_RADIUS, triangleOffset: 0, triangleCount: 1, axisOrigin: center, cylinderSpan: [0, 3], cylinderExterior: exterior,
    boundaryEdgeIndices: [8] };
}
function solid(faces: Face[], edges: Edge[]): SolidBody {
  return { featureId: 'extrude-1', volume: 1, isValid: true, faces, edges, vertices: [], threadMarks: [],
    mesh: { positions: new Float32Array([0, 0, 0, 100, 20, 3]), normals: new Float32Array(), indices: new Uint32Array(),
      edgePositions: new Float32Array(), triangleCount: 0 } };
}
/** 板: 上面 z=3(面 3)に、中心 (4, 5) の穴(面 4)。穴の口の円を 2 つの面が共有する。 */
const HOLED_PLATE = solid([plane(3, [1, 2, 3], [0, 0, 1], [8]), cylinder(4, [4, 5, 0], false)], [circle([4, 5, 3])]);
/** 軸受: 座 z=0 と外輪の円柱が円を共有する。 */
const BEARING_BODY = solid([plane(0, [1, 2, 0], [0, 0, 1], [8]), cylinder(1, [0, 0, 0], true)], [circle([0, 0, 0])]);
/** 長さ 100 の板: 上面 z=3(面 3)と、x=100 の端の面(面 5)が、まっすぐな辺を 1 本共有する。 */
const LONG_PLATE = solid([plane(3, [50, 10, 3], [0, 0, 1], [8]), plane(5, [100, 10, 0], [1, 0, 0], [8])], [
  { index: 8, curveKind: 'line', length: 20, start: [100, 0, 3], midpoint: [100, 10, 3], end: [100, 20, 3], axis: [0, 1, 0], radius: null,
    segmentOffset: 0, segmentCount: 1 }]);

function component(id: string, source: ComponentSource, placement: Placement = DEFAULT_COMPONENT_PLACEMENT): AssemblyComponent {
  return { id, name: id === LEFT ? '左の組' : id === RIGHT ? '右の組' : id === LEAF ? '板' : id, source, placement,
    fixed: false, visible: true, suppressed: false };
}
function at(x: number, y: number, z: number): Placement {
  return { position: [expressionValueFromNumber(x), expressionValueFromNumber(y), expressionValueFromNumber(z)], rotation: [0, 0, 0, 1] };
}

/** 組立を開き、形の計算が終わった表示を出す。`leaf` を渡すと、板の代わりにその規格部品を部分組立に入れる。 */
async function open(body: SolidBody, rootParts: readonly AssemblyComponent[] = [], leaf?: ComponentSource) {
  const size = expressionValueFromNumber(10);
  const box: PrimitiveFeature = { id: 'extrude-1', name: '板', kind: 'primitive', suppressed: false,
    origin: { kind: 'coordinate', value: absoluteCoordinate(0, 0, 0) }, axis: { kind: 'world', axis: 'z' },
    shape: { kind: 'box', sizeX: size, sizeY: size, sizeZ: size } };
  const embedded = await embedPart(EMPTY_PART_LIBRARY, appendSolid(createEmptyPartDocument(), box), 'plate.pcad', './plate.pcad',
    { importedAt: '2026-12-22T00:00:00.000Z', attachments: emptyEmbeddedPartAttachments() });
  const unit: AssemblyDocument = { ...createAssemblyDocument('unit'),
    components: [component(LEAF, leaf ?? { kind: 'part', partRef: embedded.partRef })] };
  const owner: ComponentSource = { kind: 'subAssembly', assemblyRef: 'unit' };
  const document: AssemblyDocument = { ...createAssemblyDocument('据え付け'),
    components: [component(LEFT, owner), component(RIGHT, owner, at(0, 100, 50)), ...rootParts] };
  useAppStore.getState().openAssembly(document, { ...embedded.library, assemblies: new Map([['unit', unit]]) });
  const library = useAppStore.getState().assemblyLibrary;
  const resolved = resolveAssembly(document, { library, subAssemblies: library.assemblies, standardPart: () => createEmptyPartDocument() });
  const bodies = new Map([[embedded.partRef, [body]]]);
  const bearingKey = resolved.partKeys.get(BEARING);
  if (bearingKey !== undefined) bodies.set(bearingKey, [BEARING_BODY]);
  const view = { sourceDocument: document, resolved, bodies, appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() };
  useAppStore.setState({ assemblyView: view, isComputing: false, selectionKind: 'body' });
  const hit = (id: string, faceIndex: number): AssemblyMateFaceHit => ({ componentId: `${id}/${LEAF}`, occurrencePath: [id, LEAF],
    partKey: embedded.partRef, bodyFeatureId: 'extrude-1', faceIndex });
  return { document, view, hit };
}

/** 実際の入力の聞き手へ押下を送る。x が面の番号、y が 50 以上なら右の組。 */
function press(hit: (id: string, faceIndex: number) => AssemblyMateFaceHit, points: readonly (readonly [string, number])[]): void {
  const canvas = Object.assign(new EventTarget(), { focus: vi.fn(), getBoundingClientRect: () => ({ left: 0, top: 0 }),
    ownerDocument: { defaultView: null } });
  const interaction = attachAssemblyInteraction(canvas, { pickAssemblyFace: vi.fn((x: number, y: number) => hit(y < 50 ? LEFT : RIGHT, x)),
    pickComponent: vi.fn(() => null), worldToScreen: (point: Point): readonly [number, number] => [point[0], point[1]] });
  try {
    for (const [id, faceIndex] of points) {
      canvas.dispatchEvent(Object.assign(new Event('pointerdown', { bubbles: true, cancelable: true }),
        { button: 0, buttons: 1, altKey: false, clientX: faceIndex, clientY: id === LEFT ? 0 : 60 }));
    }
  } finally { interaction.detach(); }
}

function askForBearing(mountMultiple: boolean): void {
  const choiceKey = 'deepGrooveBallBearing:JIS-B-1521:2012:6206';
  expect(useAppStore.getState().openStandardPartPicker()).toBe(true);
  useAppStore.getState().toggleComponentPick('placementMount', [], { kind: 'standardPart', category: 'deepGrooveBallBearing', choiceKey,
    lengthSource: '', dimensionSeries: 'annexJA', threadSeries: 'coarse', mountReversed: false, mountMultiple, accessory: undefined,
    recent: { kind: 'standard', category: 'deepGrooveBallBearing', choiceKey, dimensionSeries: null, lengthSource: null } });
}

function positionOf(id: string | undefined): readonly number[] {
  const found = useAppStore.getState().assembly?.components.find((item) => item.id === id);
  return found?.placement.position.map(({ value }) => value) ?? [];
}
function expectAt(actual: readonly number[], expected: Point): void {
  expect(actual).toHaveLength(3);
  expected.forEach((value, index) => { expect(actual[index]).toBeCloseTo(value, 9); });
}

beforeEach(resetTestStore);

describe('部分組立の中の部品への据え付け', () => {
  it('右の組の穴と座を押すと、その配置の穴へ置き、道を持つ 2 つの合致が保存と読み戻しで残る', async () => {
    const f = await open(HOLED_PLATE);
    askForBearing(false);
    press(f.hit, [[RIGHT, 4], [LEFT, 3]]);
    // 軸と座が別の配置の部品の時は置かない。
    expect(useAppStore.getState().assembly).toBe(f.document);
    expect(useAppStore.getState().assemblyComponentPick?.notice).toBe('notPlaced');
    press(f.hit, [[RIGHT, 3]]);
    const { assembly, assemblyLibrary } = useAppStore.getState();
    if (assembly === null) throw new Error('組立が必要');
    expect(assembly.components).toHaveLength(3);
    expectAt(positionOf(assembly.components[2]?.id), [4, 105, 53]);
    expect(assembly.mates).toMatchObject([
      { kind: 'concentric', b: { componentId: RIGHT, path: [LEAF], ref: { index: 4 } } },
      { kind: 'coincident', b: { componentId: RIGHT, path: [LEAF], ref: { index: 3 } } }]);
    const restored = await readDocumentBundle(await writeDocumentBundle(createAssemblyDocumentBundle(assembly, assemblyLibrary)), 'assembly');
    if (!restored.ok || restored.bundle.kind !== 'assembly') throw new Error('読み戻せない');
    expect(restored.bundle.document.mates).toEqual(assembly.mates);
    useAppStore.getState().undoAssembly();
    expect(useAppStore.getState().assembly).toEqual(f.document);
  });

  it('左右の組の同じ穴を並べてまとめて置き、一覧に「外 / 中」の名を出す', async () => {
    const f = await open(HOLED_PLATE);
    askForBearing(true);
    press(f.hit, [[LEFT, 4], [LEFT, 3], [RIGHT, 4], [RIGHT, 3]]);
    expect(useAppStore.getState().assemblyComponentPick?.mountBatch).toHaveLength(2);
    const list = renderCurrentStore(MechanicalBatchMountControl);
    expect(list).toContain('左の組 / 板');
    expect(list).toContain('右の組 / 板');
    expect(useAppStore.getState().confirmMechanicalMountBatch()).toBe(true);
    const placed = useAppStore.getState().assembly?.components.slice(2) ?? [];
    expect(placed).toHaveLength(2);
    expectAt(positionOf(placed[0]?.id), [4, 5, 3]);
    expectAt(positionOf(placed[1]?.id), [4, 105, 53]);
  });

  it('面と端の距離で置く部品も、右の組の板の端から測って置く', async () => {
    await PRODUCT_CATALOG_REGISTRY.ensure([FOOT_FAMILY]);
    const f = await open(LONG_PLATE);
    expect(useAppStore.getState().openStandardPartPicker()).toBe(true);
    useAppStore.getState().toggleComponentPick('placementMount', [], { kind: 'catalogItem', familyId: FOOT_FAMILY, itemKey: FOOT_ITEM,
      values: undefined, accessory: undefined, mountSideDistance: 25,
      recent: { kind: 'family', group: 'aluminumFrame', start: { familyId: FOOT_FAMILY, itemKey: FOOT_ITEM, material: '', values: {} } } });
    press(f.hit, [[RIGHT, 3], [RIGHT, 5]]);
    expect(useAppStore.getState().confirmSideSeatMount()).toBe(true);
    const { assembly } = useAppStore.getState();
    expectAt(positionOf(assembly?.components[2]?.id), [75, 110, 53]);
    expect(assembly?.mates).toMatchObject([{ b: { componentId: RIGHT, path: [LEAF], ref: { index: 3 } } },
      { b: { componentId: RIGHT, path: [LEAF], ref: { index: 5 } } }]);
  });

  it('軸受を右の組の穴の上で離すと、その穴へ取り付ける', async () => {
    const f = await open(HOLED_PLATE, [component(BEARING, { kind: 'standardPart', catalog: 'deepGrooveBallBearing', size: '6206', options: {},
      catalogRevision: 'test-catalog', generatorRevision: 'test-generator' })]);
    expect(beginComponentDrag(BEARING, WORK_PLANES.xy, [0, 0, 0])).toBe(true);
    moveComponentDrag([10, 20, 0]);
    const drag = useAppStore.getState().assemblyDrag;
    if (drag === null) throw new Error('ドラッグが必要');
    expect(finishComponentDrag([10, 20, 0], {}, { ...f.hit(RIGHT, 4), mountDrop: { worldPoint: [10, 120, 53],
      sourceDocument: drag.document, sourceBodies: drag.view.bodies, current: () => true, nearPointer: () => true } })).toBe(true);
    expectAt(positionOf(BEARING), [4, 105, 53]);
    expect(useAppStore.getState().assembly?.mates).toMatchObject([
      { kind: 'concentric', b: { componentId: RIGHT, path: [LEAF] } }, { kind: 'coincident', b: { componentId: RIGHT, path: [LEAF] } }]);
  });

  it('部分組立の中のフレームは、その配置の世界の位置の部材として読む', async () => {
    await PRODUCT_CATALOG_REGISTRY.ensure([FRAME_FAMILY]);
    const family = PRODUCT_CATALOG_REGISTRY.loaded(FRAME_FAMILY), row = family?.rows.find(({ key }) => key === 's6-25x25');
    if (family === undefined || row === undefined) throw new Error('フレームの行が必要');
    const f = await open(HOLED_PLATE, [], createCatalogItemSource(family, row, { length: '500' }));
    const ref = { bodyFeatureId: 'extrude-1', index: 0, fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1, position: [0, 0, 0],
      axis: [0, 0, 1], radius: null } } as const;
    const member = sideSeatFrameMember(f.document, f.view, mateTargetForOccurrence([RIGHT, LEAF], ref));
    expectAt(member?.start ?? [], [0, 100, 50]);
    expectAt(member?.end ?? [], [0, 100, 550]);
    expect(sideSeatFrameMember(f.document, f.view, mateTargetForOccurrence([RIGHT, 'gone'], ref))).toBeUndefined();
  });
});
