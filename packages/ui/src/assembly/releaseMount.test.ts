import { createAssemblyDocument, createEmptyPartDocument, resolveAssembly, resolvePart, EMPTY_PART_LIBRARY,
  createCatalogItemSource, CATALOG_FAMILY_ID, DEFAULT_COMPONENT_PLACEMENT, PRODUCT_CATALOG_REGISTRY, WORK_PLANES,
  type AssemblyComponent, type PartDocument, type SolidBody } from '@pointercad/model';
import { beforeEach, describe, expect, it } from 'vitest';
import * as actions from './dragComponentActions.js';
import { useAppStore } from '../store/useAppStore.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import type { AssemblyMateFaceHit } from '../viewport/createAssemblyLayer.js';

beforeEach(resetTestStore);

type Face = SolidBody['faces'][number];
type Edge = SolidBody['edges'][number];
type Point = readonly [number, number, number];

/** 軸受の外輪の円柱の半径。穴の半径と 1e-6 mm の内で比べる(mountReleasedComponent.ts の TOLERANCE_MM)。 */
const SEAT_RADIUS = 31;
const DROP: Point = [10, 20, 0];

function circle(index: number, radius: number, center: Point): Edge {
  return { index, curveKind: 'circle', radius, axis: [0, 0, 1], axisOrigin: center, length: 2 * Math.PI * radius,
    start: [center[0] + radius, center[1], center[2]], end: [center[0] + radius, center[1], center[2]],
    midpoint: [center[0] - radius, center[1], center[2]], segmentOffset: 0, segmentCount: 0 };
}

function plane(index: number, z: number, edges: readonly number[]): Face {
  return { index, surfaceKind: 'plane', area: 4, centroid: [1, 2, z], axis: [0, 0, 1], radius: null,
    triangleOffset: 0, triangleCount: 1, boundaryEdgeIndices: [...edges] };
}

function cylinder(index: number, radius: number, center: Point, exterior: boolean, edges: readonly number[]): Face {
  return { index, surfaceKind: 'cylinder', area: 4, centroid: [center[0] + radius, center[1], center[2] + 1],
    axis: [0, 0, 1], radius, triangleOffset: 0, triangleCount: 1, axisOrigin: center, cylinderSpan: [0, 3],
    cylinderExterior: exterior, boundaryEdgeIndices: [...edges] };
}

function solid(featureId: string, faces: Face[], edges: Edge[]): SolidBody {
  return { featureId, volume: 1, isValid: true, faces, edges, vertices: [], threadMarks: [],
    mesh: { positions: new Float32Array(), normals: new Float32Array(), indices: new Uint32Array(),
      edgePositions: new Float32Array(), triangleCount: 0 } };
}

/** 上面(z=3)に半径 radius の穴。穴の円柱(面 4)と上面(面 3)は口の円(辺 8)を共有する。 */
function hostWithHole(radius: number): SolidBody {
  return solid('box', [plane(3, 3, [8]), cylinder(4, radius, [4, 5, 0], false, [8])], [circle(8, radius, [4, 5, 3])]);
}

const hostWithoutHole = (): SolidBody => solid('box', [plane(3, 3, [])], []);

/** 軸受: 座(z=0 の平面)と外輪の円柱が円(辺 0)を共有する(mountReleasedComponent.ts の localSeatRadii)。 */
const bearing = (): SolidBody => solid('bearing', [plane(0, 0, [0]), cylinder(1, SEAT_RADIUS, [0, 0, 0], true, [0])],
  [circle(0, SEAT_RADIUS, [0, 0, 0])]);

interface DragBearingFixture {
  readonly source: AssemblyComponent['source'];
  readonly body: SolidBody;
}

function openFixture(host: SolidBody, installed?: DragBearingFixture): void {
  const part: PartDocument = { ...createEmptyPartDocument(), solids: [{ id: 'box', name: 'box', kind: 'importedSolid',
    suppressed: false, shapeRef: 'box-shape', bodyKind: 'solid',
    source: { format: 'step', fileName: 'box.step', unit: 'mm', byteLength: 1 } }] };
  const library = { ...EMPTY_PART_LIBRARY, parts: new Map([['part', part]]) };
  const components: AssemblyComponent[] = [
    { id: 'host', name: 'host', source: { kind: 'part', partRef: 'part' }, placement: DEFAULT_COMPONENT_PLACEMENT,
      fixed: true, visible: true, suppressed: false },
    { id: 'bearing', name: 'bearing', placement: DEFAULT_COMPONENT_PLACEMENT, fixed: false, visible: true, suppressed: false,
      source: installed?.source ?? { kind: 'standardPart', catalog: 'deepGrooveBallBearing', size: '6206', options: {},
        catalogRevision: 'test-catalog', generatorRevision: 'test-generator' } },
  ];
  const document = { ...createAssemblyDocument('drop'), components };
  const resolved = resolveAssembly(document, { library, standardPart: () => createEmptyPartDocument(),
    resolvedParts: new Map([['part', resolvePart(part, { importedShapes: new Map([['box-shape', Uint8Array.of(1)]]) })]]) });
  const bearingKey = resolved.partKeys.get('bearing');
  if (bearingKey === undefined) throw new Error('the bearing needs a part key');
  useAppStore.getState().openAssembly(document, library);
  useAppStore.setState({ assemblyView: { sourceDocument: document, resolved,
    bodies: new Map([['part', [host]], [bearingKey, [installed?.body ?? bearing()]]]),
    appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() }, isComputing: false, selectionKind: 'body' });
}

/** 離した面。部品の鍵が上の部品(host)の物と違う時は、組の中の部品の面(createAssemblyLayer.ts の描いた鍵)。 */
function faceHit(faceIndex: number, partKey: string): AssemblyMateFaceHit {
  const drag = useAppStore.getState().assemblyDrag;
  if (drag === null) throw new Error('a drag is required');
  return { componentId: 'host', partKey, bodyFeatureId: 'box', faceIndex,
    mountDrop: { worldPoint: DROP, sourceDocument: drag.document, sourceBodies: drag.view.bodies,
      current: () => true, nearPointer: () => true } };
}

/** 軸受を DROP まで動かして離す。hit が無い時は、束の前(Z)と同じく離した面を見ない。 */
function dragBearing(host: SolidBody, hit?: () => AssemblyMateFaceHit, installed?: DragBearingFixture) {
  resetTestStore();
  openFixture(host, installed);
  expect(actions.beginComponentDrag('bearing', WORK_PLANES.xy, [0, 0, 0])).toBe(true);
  actions.moveComponentDrag([...DROP]);
  const finished = actions.finishComponentDrag([...DROP], {}, hit?.());
  const state = useAppStore.getState();
  const placed = state.assembly?.components.find(component => component.id === 'bearing');
  return { finished, position: placed?.placement.position.map(value => value.value),
    mates: state.assembly?.mates.map(mate => mate.kind), undo: state.assemblyUndoStack?.past.length };
}

interface CatalogShaftSpec {
  readonly id: string;
  readonly key: string;
  readonly boreRadius: number;
  readonly seat: boolean;
}

const CATALOG_SEAT_SPECS: readonly CatalogShaftSpec[] = [
  { id: CATALOG_FAMILY_ID.thinOpenDeepGrooveBearing, key: '6800', boreRadius: 5, seat: true },
  { id: CATALOG_FAMILY_ID.selfAligningBallCylindrical, key: '1200', boreRadius: 5, seat: true },
  { id: CATALOG_FAMILY_ID.selfAligningRollerCylindrical, key: '22205', boreRadius: 12.5, seat: true },
  { id: CATALOG_FAMILY_ID.sinteredBushStraight, key: 'd5-D8-L4', boreRadius: 2.5, seat: false },
  { id: CATALOG_FAMILY_ID.linearBushClosedMetric, key: 'd3-D7-L10', boreRadius: 1.5, seat: false },
  { id: CATALOG_FAMILY_ID.cylindricalThrustRollerBearing, key: '81102', boreRadius: 7.5, seat: false },
];

function expectCatalogShaftDisposition({ id, key, boreRadius: radius, seat }: CatalogShaftSpec): void {
  const family = PRODUCT_CATALOG_REGISTRY.loaded(id);
  const row = family?.rows.find((item) => item.key === key);
  if (family === undefined || row === undefined) throw new Error(`Missing registered shaft specimen ${key}`);
  const source = createCatalogItemSource(family, row);
  const body = solid('bearing', [plane(0, 0, [0]), cylinder(1, radius, [0, 0, 0], false, [0])],
    [circle(0, radius, [0, 0, 0])]);
  const shaft = solid('box', [plane(3, 3, [8]), cylinder(4, radius, [4, 5, 0], true, [8])],
    [circle(8, radius, [4, 5, 3])]);
  const placed = dragBearing(shaft, () => faceHit(4, 'part'), { source, body });
  expect(placed).toMatchObject({ finished: true, mates: seat ? ['concentric', 'coincident'] : [], undo: 1 });
  const position: Point = seat ? [4, 5, 3] : DROP;
  expect(placed.position?.[0]).toBeCloseTo(position[0], 9);
  expect(placed.position?.[1]).toBeCloseTo(position[1], 9);
  expect(placed.position?.[2]).toBeCloseTo(position[2], 9);
  expect(useAppStore.getState().assembly?.components.find(({ id: key }) => key === 'bearing')?.source).toEqual(source);
}

describe('離した所での取り付け: 穴が無い・対象でない時は普通の移動として確定する(R6-J1)', () => {
  it('組の中の部品の面で離すと、面を見ない離し(束の前)と同じ移動になる', () => {
    const ordinary = dragBearing(hostWithHole(SEAT_RADIUS));
    expect(ordinary.finished).toBe(true);
    expect(ordinary.undo).toBe(1);
    expect(ordinary.position?.[0]).toBeCloseTo(DROP[0], 9);
    expect(ordinary.position?.[1]).toBeCloseTo(DROP[1], 9);
    expect(dragBearing(hostWithHole(SEAT_RADIUS), () => faceHit(4, 'inner-part'))).toEqual(ordinary);
  });

  it.each([
    ['穴の無い面', hostWithoutHole, 3],
    ['座の大きさに合わない穴の面', () => hostWithHole(SEAT_RADIUS + 1), 4],
  ] as const)('%s で離すと、面を見ない離し(束の前)と同じ移動になる', (_name, host, faceIndex) => {
    const ordinary = dragBearing(host());
    expect(ordinary.finished).toBe(true);
    expect(ordinary.mates).toEqual([]);
    expect(dragBearing(host(), () => faceHit(faceIndex, 'part'))).toEqual(ordinary);
  });

  it('座の大きさに合う穴の面で離すと、穴の口に取り付け、同軸と一致の合致を 1 回の取り消しの単位で足す', async () => {
    const mounted = dragBearing(hostWithHole(SEAT_RADIUS), () => faceHit(4, 'part'));
    expect(mounted.finished).toBe(true);
    expect(mounted.undo).toBe(1);
    expect(mounted.mates).toEqual(['concentric', 'coincident']);
    expect(mounted.position?.[0]).toBeCloseTo(4, 9);
    expect(mounted.position?.[1]).toBeCloseTo(5, 9);
    expect(mounted.position?.[2]).toBeCloseTo(3, 9);

    await PRODUCT_CATALOG_REGISTRY.ensure(CATALOG_SEAT_SPECS.map(({ id }) => id));
    for (const specimen of CATALOG_SEAT_SPECS) expectCatalogShaftDisposition(specimen);
  });
});
