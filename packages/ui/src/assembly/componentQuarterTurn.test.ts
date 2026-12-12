/**
 * 置いた後に選んだ部品を X・Y・Z で 90° 回す(R-07)の店の側: 欄の「回す」と同じ計画(部品の中心。形の無い部品は部品の原点)を
 * 1 回入れ、元に戻す 1 回で戻る事。期待は手で解いた値: X 軸の 90° は (x, y, z) → (x, −z, y) で、向きは (sin45°, 0, 0, cos45°) を
 * 左から掛ける。中心 c のまわりの位置は p' = c + R(p − c)。命令の入口からの流れは commandRegistry.test.ts。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import {
  addComponent, createAssemblyDocument, createComponentFor, DEFAULT_COMPONENT_PLACEMENT, resolveAssembly, type AssemblyComponent,
  type AssemblyDocument, type Mate, type SolidBody, type SolidFaceEntry,
} from '@pointercad/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { turnSelectedComponent } from './componentRotationOpen.js';

beforeEach(resetTestStore);

const HALF = Math.SQRT1_2;
const state = () => useAppStore.getState();
const X_PLUS = { axis: 0, angleDeg: 90 } as const;

/** 部品の座標の箱 [0, 20] × [0, 10] × [0, 40] の 8 頂点(平面だけ。範囲は頂点そのもの。componentRotation.test.ts と同じ)。 */
function boxBody(): SolidBody {
  const points = [0, 20].flatMap((x) => [0, 10].flatMap((y) => [0, 40].map((z) => [x, y, z])));
  const face: SolidFaceEntry = { index: 0, surfaceKind: 'plane', area: 1, centroid: [0, 0, 0], axis: null, radius: null,
    triangleOffset: 0, triangleCount: 2 };
  return { featureId: 'body', mesh: { positions: new Float32Array(points.flat()), normals: new Float32Array(),
    indices: new Uint32Array([0, 1, 2, 3, 4, 5]), edgePositions: new Float32Array(), triangleCount: 2 }, volume: 1, isValid: true,
  faces: [face], edges: [], vertices: [], threadMarks: [] };
}

interface OpenOptions {
  /** 部品に箱の形を持たせるか(既定は持たせる)。 */
  readonly shaped?: boolean;
  /** 選ぶ部品の後ろに足す部品(位置 (0, 0, 0))の id。 */
  readonly otherId?: string;
  readonly mates?: readonly Mate[];
}

/** 部品(位置 (100, 0, 0))の組立を開いて表示を置き、その部品を選ぶ。 */
function openOne(overrides: Partial<AssemblyComponent> = {}, options: OpenOptions = {}): AssemblyComponent {
  const { shaped = true, otherId, mates = [] } = options;
  const empty = createAssemblyDocument('組立');
  const created = createComponentFor(empty, { kind: 'part', partRef: 'part-1' }, { placement: { ...DEFAULT_COMPONENT_PLACEMENT,
    position: [expressionValueFromNumber(100), expressionValueFromNumber(0), expressionValueFromNumber(0)] } });
  const component = { ...created, ...overrides };
  let withComponent = addComponent(empty, component);
  if (otherId !== undefined) withComponent = addComponent(withComponent, { ...createComponentFor(withComponent, { kind: 'part', partRef: 'part-1' }), id: otherId });
  const document: AssemblyDocument = { ...withComponent, mates };
  state().openAssembly(document);
  const resolved = resolveAssembly(document);
  useAppStore.setState({ assemblyView: { sourceDocument: document,
    resolved: { ...resolved, partKeys: shaped ? new Map([[component.id, 'key-box']]) : resolved.partKeys },
    bodies: shaped ? new Map([['key-box', [boxBody()]]]) : new Map(), appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() } });
  state().setSelection([component.id]);
  return component;
}

function placed(): { readonly position: readonly number[]; readonly rotation: readonly number[]; readonly fixed: boolean | undefined } {
  const component = state().assembly?.components[0];
  return { position: component?.placement.position.map((value) => value.value) ?? [], rotation: component?.placement.rotation ?? [],
    fixed: component?.fixed };
}

function expectClose(actual: readonly number[], expected: readonly number[]): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, index) => { expect(actual[index]).toBeCloseTo(value, 9); });
}

describe('置いた後に選んだ部品を 90° 回す(R-07)', () => {
  it('X で部品の中心 (110, 5, 20) を通る X 軸のまわりに 90° 回し、位置 (100, 0, 0) → (100, 25, 15)。元に戻す 1 回で戻る', () => {
    const component = openOne();
    const before = state().assembly;
    expect(turnSelectedComponent(X_PLUS)).toEqual({ ready: true, reasonKey: null });
    // p − c = (−10, −5, −20) → X 90° で (−10, 20, −5) → p' = (100, 25, 15)。
    expectClose(placed().position, [100, 25, 15]);
    expectClose(placed().rotation, [HALF, 0, 0, HALF]);
    expect(state().selection).toEqual([component.id]);
    expect(state().assemblyUndoStack?.past).toHaveLength(1);
    state().undo();
    expect(state().assembly?.components).toEqual(before?.components);
  });

  it('形の無い部品(中心を測れない)は部品の原点のまわりに回すので、位置は変わらず向きだけが変わる', () => {
    openOne({}, { shaped: false });
    expect(turnSelectedComponent({ axis: 2, angleDeg: -90 })).toEqual({ ready: true, reasonKey: null });
    expectClose(placed().position, [100, 0, 0]);
    expectClose(placed().rotation, [0, 0, -HALF, HALF]);
  });

  it('固定した部品も回し、固定は残す(W-02)', () => {
    openOne({ fixed: true });
    expect(turnSelectedComponent(X_PLUS)).toEqual({ ready: true, reasonKey: null });
    expectClose(placed().rotation, [HALF, 0, 0, HALF]);
    expect(placed().fixed).toBe(true);
  });

  it('合致に指されている時は、数を入れた理由の文を出して文書を変えない', () => {
    const mate: Mate = { id: 'mate-1', name: '一致', kind: 'coincident', flipped: false, suppressed: false,
      a: { kind: 'origin', componentId: 'comp-a', element: 'origin' }, b: { kind: 'origin', componentId: 'comp-b', element: 'origin' } };
    const component = openOne({ id: 'comp-a' }, { otherId: 'comp-b', mates: [mate] });
    const before = state().assembly;
    expect(turnSelectedComponent(X_PLUS)).toEqual({ ready: false, reasonKey: 'propertyPanel.assemblyRotate.reason.referenced',
      feedback: 'handled' });
    expect(state().fileMessage).toEqual({ key: 'propertyPanel.assemblyRotate.reason.referenced', failed: true, parameters: { count: '1' } });
    expect(state().assembly).toBe(before);
    expect(state().selection).toEqual([component.id]);
  });

  it('部品を選んでいない時と計算中は、理由を返して文書を変えない', () => {
    openOne();
    const before = state().assembly;
    state().setSelection([]);
    expect(turnSelectedComponent(X_PLUS)).toEqual({ ready: false, reasonKey: 'command.unavailable.componentRotation' });
    state().setSelection([before?.components[0]?.id ?? '']);
    useAppStore.setState({ isComputing: true });
    expect(turnSelectedComponent(X_PLUS)).toEqual({ ready: false, reasonKey: 'command.unavailable.computing' });
    expect(state().assembly).toBe(before);
  });
});
