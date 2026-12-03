import { expressionValueFromNumber } from '@pointercad/expression';
import { readDocumentBundle, writeDocumentBundle } from '@pointercad/io';
import { addComponent, createAssemblyDocument, createAssemblyDocumentBundle, createComponentFor, createEmptyPartDocument,
  ASSEMBLY_DIMENSIONS_SCHEMA, EMPTY_PART_LIBRARY, resolveAssembly, resolvePart, type AssemblyDocument, type MateTarget, type Placement,
  type resolveMateTarget } from '@pointercad/model';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { t } from '../i18n/t.js';
import { displayNumber } from '../sketch/numericInputPresentation.js';
import type { AssemblyView } from '../store/assemblySlice.js';
import { renderCurrentStore } from '../store/testing/renderCurrentStore.testSupport.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { AssemblyDimensionSection } from './AssemblyDimensionSection.js';
import { AssemblyDimensionPopover, MatePopover } from './MatePopover.js';
import { addDimensionTarget, changeDimensionKind, commitDimensionDraft, deleteAssemblyDimensionById, dimensionDraftCheck, moveAssemblyDimensionLeaderById,
  renameAssemblyDimensionById, startAssemblyDimension } from './assemblyDimensionActions.js';
import { addAssemblyDimension, assemblyDimensionMarks, assemblyDimensionValue, assemblyDimensionValues } from './assemblyDimensionCommands.js';
import { addMateTarget, startJoint } from './mateActions.js';

type Outcome = ReturnType<typeof resolveMateTarget>;
const plane = (point: readonly [number, number, number], direction: readonly [number, number, number]): Outcome =>
  ({ ok: true, target: { kind: 'plane', point, direction, radius: null } });
const vertex = (point: readonly [number, number, number]): Outcome =>
  ({ ok: true, target: { kind: 'point', point, direction: null, radius: null } });

describe('3D の寸法記入の値(手で検算できる箱 2 つ)', () => {
  // 100×100×100 の箱 A を原点に、同じ箱 B を X に 300 ずらして置いた時の、解いた後の世界座標の対象。
  it('向かい合う面 x=100 と x=300 の間は 200、線は A の面の点から法線ぶん', () => {
    const value = assemblyDimensionValue('planeDistance', plane([100, 50, 50], [1, 0, 0]), plane([300, 50, 50], [-1, 0, 0]));
    expect(value).toEqual({ ok: true, value: 200, segment: [[100, 50, 50], [300, 50, 50]] });
  });
  it('頂点 (100,100,100) と (300,0,0) の間は √(200²+100²+100²) = √60000 = 244.948974278317…(有効 6 桁で 244.949)', () => {
    const value = assemblyDimensionValue('pointDistance', vertex([100, 100, 100]), vertex([300, 0, 0]));
    if (!value.ok) throw new Error('value');
    expect(value.value).toBeCloseTo(244.948974278318, 12);
    expect(displayNumber(value.value).text).toBe('244.949');
    expect(value.segment).toEqual([[100, 100, 100], [300, 0, 0]]);
  });
  it('直線の向きが反転しても 30 度を出し、円の軸や平面を直線の角度として扱わない', () => {
    const a = { ok: true, target: { kind: 'axis', point: [5, 0, 0], direction: [1, 0, 0], radius: null },
      edge: { kind: 'line', ends: [[0, 0, 0], [10, 0, 0]], length: 10 } } as const;
    const c = Math.cos(Math.PI / 6);
    const b = { ok: true, target: { kind: 'axis', point: [5 * c, 2.5, 0], direction: [-c, -0.5, 0], radius: null },
      edge: { kind: 'line', ends: [[0, 0, 0], [10 * c, 5, 0]], length: 10 } } as const;
    const angle = assemblyDimensionValue('lineAngle', a, b);
    if (!angle.ok || angle.segment !== null) throw new Error('Expected angle');
    expect(angle.value).toBeCloseTo(30, 12);
    expect(angle.angle.apex).toEqual([0, 0, 0]);
    expect(angle.angle.to).toEqual([c, 0.5, -0]);
    expect(assemblyDimensionValue('lineAngle', a, { ...b, edge: { ...b.edge, kind: 'circle' } }))
      .toEqual({ ok: false, reason: 'kind' });
    expect(assemblyDimensionValue('planeAngle', a, b)).toEqual({ ok: false, reason: 'kind' });
  });

  it('B を Z 軸まわりに 30° 回すと平行でなく、種類が合わない・解けない対象は理由の符号だけ', () => {
    const turned = plane([300, 50, 50], [-Math.cos(Math.PI / 6), -Math.sin(Math.PI / 6), 0]);
    expect(assemblyDimensionValue('planeDistance', plane([100, 50, 50], [1, 0, 0]), turned)).toEqual({ ok: false, reason: 'notParallel' });
    expect(assemblyDimensionValue('planeDistance', plane([100, 50, 50], [1, 0, 0]), vertex([300, 0, 0]))).toEqual({ ok: false, reason: 'kind' });
    expect(assemblyDimensionValue('pointDistance', { ok: false, code: 'missingComponent', message: '' }, vertex([300, 0, 0])))
      .toEqual({ ok: false, reason: 'missingComponent' });
  });
});

function placement(x: number): Placement {
  return { position: [expressionValueFromNumber(x), expressionValueFromNumber(0), expressionValueFromNumber(0)], rotation: [0, 0, 0, 1] };
}

function openTwoParts(): AssemblyDocument {
  let document = createAssemblyDocument('組立');
  document = addComponent(document, createComponentFor(document, { kind: 'part', partRef: 'a' }, { partName: 'A', placement: placement(0) }));
  document = addComponent(document, createComponentFor(document, { kind: 'part', partRef: 'b' }, { partName: 'B', placement: placement(300) }));
  useAppStore.getState().openAssembly(document, { ...EMPTY_PART_LIBRARY,
    parts: new Map([['a', createEmptyPartDocument()], ['b', createEmptyPartDocument()]]) });
  return document;
}

function publishView(): void {
  const state = useAppStore.getState();
  if (state.assembly === null) return;
  const resolvedParts = new Map([...state.assemblyLibrary.parts].map(([key, part]) => [key, resolvePart(part)]));
  const resolved = resolveAssembly(state.assembly, { library: state.assemblyLibrary, resolvedParts });
  useAppStore.setState({ isComputing: false, assemblyView: { sourceDocument: state.assembly, resolved,
    bodies: new Map(), appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() } });
}

function current(): { readonly document: AssemblyDocument; readonly view: AssemblyView } {
  const state = useAppStore.getState();
  if (state.assembly === null || state.assemblyView === null) throw new Error('fixture');
  return { document: state.assembly, view: state.assemblyView };
}

let detachView = (): void => undefined;
beforeEach(() => {
  resetTestStore();
  detachView = useAppStore.subscribe((next, previous) => { if (next.assembly !== previous.assembly) publishView(); });
});
afterEach(() => { detachView(); });

describe('3D の寸法記入の操作(作成・名前・札の置き場所・消す)', () => {
  const yz = (componentId: string): MateTarget => ({ kind: 'origin', componentId, element: 'yz' });
  function pickPlanes(): void {
    startAssemblyDimension();
    changeDimensionKind('planeDistance');
    for (const componentId of ['component-1', 'component-2']) expect(addDimensionTarget(yz(componentId))).toBe(true);
  }

  it('部品の yz 平面 2 枚(X に 300 離す)を「寸法として残す」と、版 28 の記入 1 つが文書 1 回で入り、元に戻す 1 回で消える', async () => {
    const opened = openTwoParts();
    pickPlanes();
    expect(dimensionDraftCheck(useAppStore.getState())).toMatchObject({ ok: true, kind: 'planeDistance' });
    expect(renderCurrentStore(AssemblyDimensionPopover)).toContain(t('measure.dimension3d.keep'));
    expect(renderCurrentStore(MatePopover)).not.toContain(t('measure.dimension3d.keep'));
    const undoDepth = useAppStore.getState().assemblyUndoStack?.past.length ?? 0;
    expect(commitDimensionDraft()).toBe(true);
    const after = useAppStore.getState();
    expect(after.assemblyMateDraft).toBeNull();
    expect(after.selection).toEqual(['dimension-1']);
    expect(after.assemblyUndoStack?.past).toHaveLength(undoDepth + 1);
    const { document, view } = current();
    expect(document.schemaVersion).toBe(ASSEMBLY_DIMENSIONS_SCHEMA);
    expect(document.mates).toEqual(opened.mates);
    expect(document.assemblyDimensions).toEqual([{ id: 'dimension-1', name: t('measure.dimension3d.defaultName').replace('{count}', '1'),
      kind: 'planeDistance', a: yz('component-1'), b: yz('component-2'), leader: [0, 0, 0] }]);
    expect(assemblyDimensionValues(document, view).get('dimension-1')).toEqual({ ok: true, value: 300, segment: [[0, 0, 0], [300, 0, 0]] });
    expect(assemblyDimensionValues(document, view)).toBe(assemblyDimensionValues(document, view));
    const restored = await readDocumentBundle(await writeDocumentBundle(createAssemblyDocumentBundle(document, after.assemblyLibrary)), 'assembly');
    if (!restored.ok || restored.bundle.kind !== 'assembly') throw new Error('round trip');
    expect(restored.bundle.document.assemblyDimensions).toEqual(document.assemblyDimensions);
    useAppStore.getState().undoAssembly();
    expect(useAppStore.getState().assembly?.assemblyDimensions ?? []).toEqual([]);
    useAppStore.getState().redoAssembly();
    expect(current().document.assemblyDimensions).toEqual(document.assemblyDimensions);
  });

  it('寸法の打ちかけからジョイントへ切り替えると対象を引き継がず、元の異部品制約が働く', () => {
    openTwoParts();
    pickPlanes();
    const first = yz('component-1');
    expect(addMateTarget(first)).toBe(false);
    startJoint('revolute');
    expect(useAppStore.getState().assemblyMateDraft).toMatchObject({ jointKind: 'revolute', targets: [] });
    expect(addMateTarget(first)).toBe(true);
    expect(addMateTarget({ kind: 'origin', componentId: 'component-1', element: 'xy' })).toBe(false);
    expect(commitDimensionDraft()).toBe(false);
  });

  it('名前・札の置き場所・削除はそれぞれ文書 1 回。読めない入力は文書を変えない。全部消しても版は 28 のまま', () => {
    openTwoParts();
    pickPlanes();
    commitDimensionDraft();
    const depth = (): number => useAppStore.getState().assemblyUndoStack?.past.length ?? 0;
    const start = depth();
    renameAssemblyDimensionById('dimension-1', '  幅  ');
    renameAssemblyDimensionById('dimension-1', '   ');
    moveAssemblyDimensionLeaderById('dimension-1', 0, '10');
    moveAssemblyDimensionLeaderById('dimension-1', 1, 'abc');
    expect(depth()).toBe(start + 2);
    const { document, view } = current();
    expect(document.assemblyDimensions?.[0]).toMatchObject({ name: '幅', leader: [10, 0, 0] });
    expect(assemblyDimensionMarks(document, view)).toEqual([{ result: { kind: 'faceDistance', value: 300, unit: 'mm',
      segment: [[10, 0, 0], [310, 0, 0]] }, text: `300 ${t('numericInput.unit.mm')}`, angle: null, anchor: null }]);
    deleteAssemblyDimensionById('dimension-1');
    expect(depth()).toBe(start + 3);
    expect(current().document.assemblyDimensions).toEqual([]);
    expect(current().document.schemaVersion).toBe(ASSEMBLY_DIMENSIONS_SCHEMA);
  });

  it('相手の部品を消しても記入は残り、値の代わりに「参照が外れた」の印と理由を出す。同じ参照を二度は足せない', () => {
    openTwoParts();
    pickPlanes();
    commitDimensionDraft();
    const { document } = current();
    expect(addAssemblyDimension(document, 'planeDistance', [yz('component-1'), yz('component-1')]))
      .toBeNull();
    useAppStore.getState().applyAssembly({ ...document, components: document.components.filter((item) => item.id !== 'component-2') });
    const after = current();
    expect(after.document.assemblyDimensions).toHaveLength(1);
    expect(assemblyDimensionValues(after.document, after.view).get('dimension-1')).toEqual({ ok: false, reason: 'missingComponent' });
    expect(assemblyDimensionMarks(after.document, after.view)).toEqual([]);
    const markup = renderCurrentStore(AssemblyDimensionSection);
    expect(markup).toContain(t('measure.dimension3d.detached'));
    expect(markup).toContain(t('measure.dimension3d.reason.missingComponent'));
  });
});
