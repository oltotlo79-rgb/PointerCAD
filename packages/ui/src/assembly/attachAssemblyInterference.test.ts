/**
 * 2 部品を選んだ時の隙間の自動測定(attachAssemblyInterference)の検査: 測る中身(文書・選択・長さの単位・動きの配置・
 * 表示の解の sourceDocument・resolved・bodies・placements)が変わった時だけ測り直し、表示の所有だけの差し替えでは
 * 測り直さない事(測定 → 受領の世代 → 所有の取り直し → 表示の差し替え → 測り直し、のループを作らない)。測る頼みは同時に
 * 1 本で、測っている間の変化は最新の 1 件だけを控え、待ちの上限を超えたら文を出す事。
 */
import {
  appendSolid, createAssemblyDocument, createEmptyPartDocument, createPrimitiveFeature, resolveAssembly, resolvePart,
  DEFAULT_COMPONENT_PLACEMENT, EMPTY_PART_LIBRARY, IDENTITY_PLACEMENT, type AssemblyComponent, type AssemblyDocument,
  type AssemblyInterferencePair, type InterferenceKernelBridge, type MeasureOutcome, type RigidPlacement,
} from '@pointercad/model';
import { BufferGeometry, Mesh, MeshBasicMaterial } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { executeCommand } from '../commands/commandRegistry.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { createInterferenceLayer } from '../viewport/createInterferenceLayer.js';
import { attachAssemblyInterference } from './attachAssemblyInterference.js';
import { interferenceRows } from './interferenceView.js';

type Measure = InterferenceKernelBridge['measure'];

const GAP: MeasureOutcome = { kind: 'distance', distance: 30, pointA: [20, 0, 0], pointB: [50, 0, 0], inner: false };

/** 返事を後から渡せる測定の偽物。呼ばれた回数と、まだ返していない頼みを持つ。 */
function deferredBridge() {
  const pending: ((outcome: MeasureOutcome) => void)[] = [];
  const measure = vi.fn<Measure>(() => new Promise<MeasureOutcome>((resolve) => { pending.push(resolve); }));
  const checkInterference = vi.fn<InterferenceKernelBridge['checkInterference']>(() => Promise.reject(new Error('unused')));
  return { bridge: { measure, checkInterference }, measure, answer: (outcome: MeasureOutcome = GAP): void => {
    const next = pending.shift();
    if (next === undefined) throw new Error('no pending measure');
    next(outcome);
  } };
}

/** 箱の部品 2 つ(a・b)と、ほかに 1 つ(c)を置いた組立と、その表示の解。 */
function openFixture(ids = ['a', 'b', 'c']): AssemblyDocument {
  const empty = createEmptyPartDocument();
  const part = appendSolid(empty, createPrimitiveFeature(empty, 'box'));
  const components: AssemblyComponent[] = ids.map((id) => ({
    id, name: id, source: { kind: 'part', partRef: id }, placement: DEFAULT_COMPONENT_PLACEMENT, fixed: false, visible: true,
    suppressed: false,
  }));
  const document = { ...createAssemblyDocument('隙間'), components };
  const library = { ...EMPTY_PART_LIBRARY, parts: new Map(components.map((component) => [component.id, part])) };
  useAppStore.getState().openAssembly(document, library);
  publishView(document);
  return document;
}

/** 文書の表示の解を出す(attachAssembly が再計算の後に出すのと同じ形の欄)。 */
function publishView(document: AssemblyDocument): void {
  const part = useAppStore.getState().assemblyLibrary.parts.values().next().value;
  if (part === undefined) throw new Error('part');
  const resolved = resolveAssembly(document, { library: useAppStore.getState().assemblyLibrary,
    resolvedParts: new Map(document.components.map((component) => [component.id, resolvePart(part)])) });
  useAppStore.setState({ assembly: document, assemblyView: { sourceDocument: document, resolved, bodies: new Map(),
    appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() }, isComputing: false });
}

/** 表示の所有だけを取り直した差し替え(測る中身は同じで、assemblyView の同一性だけが変わる)。 */
function republishOwnerOnly(): void {
  const view = useAppStore.getState().assemblyView;
  if (view === null) throw new Error('view');
  useAppStore.setState({ assemblyView: { ...view } });
}

async function settle(): Promise<void> {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
}

let detach: (() => void) | null = null;
beforeEach(() => { resetTestStore(); });
afterEach(() => { detach?.(); detach = null; vi.useRealTimers(); });

it('干渉の結果が出た後に表示中の配置が変わると失効し、自動では検査を繰り返さない', async () => {
  const document = openFixture();
  const kernel = deferredBridge();
  kernel.bridge.checkInterference.mockImplementation((input) => Promise.resolve({
    requestId: input.requestId, kind: 'checked', failure: null, pairs: [], failures: [], skips: [],
    totalPairCount: 3, checkedPairCount: 3, skippedPairCount: 0, pendingPairCount: 0, cancelled: false,
  }));
  detach = attachAssemblyInterference(kernel.bridge);
  expect(executeCommand('toolbar.assemblyUtility.interference').status).toBe('executed');
  await settle();
  const result = useAppStore.getState().assemblyInterferenceResult;
  expect(result?.checkedPairCount).toBe(3);
  republishOwnerOnly();
  expect(useAppStore.getState().assemblyInterferenceResult).toBe(result);
  const moved = new Map<string, RigidPlacement>([['b', { ...IDENTITY_PLACEMENT, position: [80, 0, 0] }]]);
  useAppStore.setState({ assemblyMotionSourceDocument: document, assemblyMotionPlacements: moved });
  const state = useAppStore.getState();
  expect(state.assemblyInterferenceResult).toBeNull();
  expect(state.assemblyInterferenceSelectedKey).toBeNull();
  expect(state.assemblyInterferenceError).toContain('配置が変わった');
  expect(kernel.bridge.checkInterference).toHaveBeenCalledTimes(1);
});

function publishCollidingOccurrences(): void {
  const fixture = openFixture();
  const [outer, inner, independent] = fixture.components;
  const view = useAppStore.getState().assemblyView;
  if (view === null) throw new Error('view');
  const outerKey = view.resolved.partKeys.get('a');
  const innerKey = view.resolved.partKeys.get('b');
  if (outerKey === undefined || innerKey === undefined) throw new Error('part keys');
  const reservedId = 'occurrence:["a/b"]';
  const assembly = { ...createAssemblyDocument('子'), components: [{ ...inner, name: outer.name }] };
  const innerPlacement: RigidPlacement = { ...IDENTITY_PLACEMENT, position: [40, 0, 0] };
  const resolved = { ...view.resolved, placements: new Map([['b', innerPlacement]]),
    partKeys: new Map([['b', innerKey]]) };
  const parent: AssemblyComponent = { ...outer, source: { kind: 'subAssembly', assemblyRef: 'nested' } };
  const root = { ...fixture, components: [{ ...outer, id: 'a/b' }, parent, independent, { ...outer, id: reservedId }] };
  const rootResolved = { ...view.resolved,
    placements: new Map(root.components.map(component => [component.id, IDENTITY_PLACEMENT])),
    partKeys: new Map(root.components.map(component => [component.id, outerKey])),
    subAssemblies: new Map([['a', { componentId: 'a', assemblyRef: 'nested', assembly,
      placement: IDENTITY_PLACEMENT, resolved }]]) };
  useAppStore.setState({ assembly: root, assemblyView: { ...view, sourceDocument: root, resolved: rootResolved } });
}

it('干渉の全体入口は同じ表示IDの配置を別々の形と姿勢で送り、選択入口は曖昧な行だけを拒む', async () => {
  publishCollidingOccurrences();
  const kernel = deferredBridge();
  kernel.bridge.checkInterference.mockImplementation((input) => Promise.resolve({
    requestId: input.requestId, kind: 'checked', failure: null, pairs: [], failures: [], skips: [],
    totalPairCount: 6, checkedPairCount: 6, skippedPairCount: 0, pendingPairCount: 0, cancelled: false,
  }));
  detach = attachAssemblyInterference(kernel.bridge);
  expect(executeCommand('toolbar.assemblyUtility.interference').status).toBe('executed');
  const [input] = kernel.bridge.checkInterference.mock.calls[0];
  const [root, child, free, reserved] = input.components;
  expect(new Set(input.components.map(component => component.id)).size).toBe(4);
  expect([free.id, reserved.id]).toEqual(['c', 'occurrence:["a/b"]']);
  expect(input.placements.get(root.id)?.position).toEqual([0, 0, 0]);
  expect(input.placements.get(child.id)?.position).toEqual([40, 0, 0]);
  expect(input.resolved.partKeys.get(root.id)).not.toBe(input.resolved.partKeys.get(child.id));
  const target = useAppStore.getState().assemblyInterferenceTarget;
  expect([target?.displayIds?.get(root.id), target?.displayIds?.get(child.id)]).toEqual(['["a/b"]', '["a","b"]']);
  expect(target?.names.get(root.id)).toBe(target?.names.get(child.id));
  await settle();
  expect(useAppStore.getState().assemblyInterferenceResult?.checkedPairCount).toBe(6);
  useAppStore.getState().setSelection(['a/b', free.id]);
  expect(executeCommand('toolbar.assemblyUtility.interferenceSelection')).toMatchObject({
    status: 'disabled', reasonKey: 'assembly.interference.selectionUnavailable',
  });
  expect(kernel.bridge.checkInterference).toHaveBeenCalledTimes(1);
  useAppStore.getState().setSelection([free.id, reserved.id]);
  expect(executeCommand('toolbar.assemblyUtility.interferenceSelection').status).toBe('executed');
  expect(kernel.bridge.checkInterference.mock.calls[1][1]?.pairs).toEqual([[free.id, reserved.id]]);
});

function overlapPair(aComponentId: string, bComponentId: string, volume: number): AssemblyInterferencePair {
  return { aComponentId, bComponentId, volume, mesh: {
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    indices: new Uint32Array([0, 1, 2]), triangleCount: 1,
  } };
}

it('干渉の2組は区切りを含む配置IDでも各行を選べ、閉じると両方の重なりを解放する', async () => {
  const ids = ['!', 'occurrence:["a/b"]', '!:occurrence', '["a/b"]'];
  openFixture(ids);
  const kernel = deferredBridge();
  kernel.bridge.checkInterference.mockImplementation((input) => {
    expect(input.components.map((component) => component.id)).toEqual(ids);
    return Promise.resolve({ requestId: input.requestId, kind: 'checked', failure: null,
      pairs: [overlapPair(ids[0], ids[1], 2), overlapPair(ids[3], ids[2], 1)], failures: [], skips: [],
      totalPairCount: 6, checkedPairCount: 6, skippedPairCount: 0, pendingPairCount: 0, cancelled: false });
  });
  detach = attachAssemblyInterference(kernel.bridge);
  const layer = createInterferenceLayer();
  const unsubscribe = useAppStore.subscribe((state) => {
    layer.update(state.assemblyInterferenceResult, state.assemblyInterferenceSelectedKey);
  });
  try {
    expect(executeCommand('toolbar.assemblyUtility.interference').status).toBe('executed');
    await settle();
    const result = useAppStore.getState().assemblyInterferenceResult;
    if (result === null) throw new Error('interference result');
    const rows = interferenceRows(result);
    expect(rows.map((row) => row.pair.volume)).toEqual([2, 1]);
    expect(new Set(rows.map((row) => row.key)).size).toBe(2);
    const meshes = rows.map((row) => {
      const mesh = layer.group.getObjectByName(row.key);
      if (!(mesh instanceof Mesh)) throw new Error('interference mesh');
      const geometry: unknown = mesh.geometry;
      if (!(geometry instanceof BufferGeometry)) throw new Error('interference mesh geometry');
      const dispose = vi.fn<() => void>();
      geometry.addEventListener('dispose', dispose);
      return {
        dispose,
        // Selection swaps the material on this same mesh.
        get material(): MeshBasicMaterial {
          const material: unknown = mesh.material;
          if (!(material instanceof MeshBasicMaterial)) throw new Error('interference mesh material');
          return material;
        },
      };
    });
    for (const row of [...rows].reverse()) {
      useAppStore.getState().selectAssemblyInterference(row.key);
      expect(useAppStore.getState().assemblyInterferenceSelectedKey).toBe(row.key);
      expect(meshes.map(({ material }) => material)).toMatchObject(rows.map((candidate) => ({
        opacity: candidate.key === row.key ? 0.9 : 0.5,
      })));
    }
    useAppStore.getState().closeAssemblyInterference();
    expect(useAppStore.getState().assemblyInterferenceSelectedKey).toBeNull();
    expect(layer.group.children).toHaveLength(0);
    for (const { dispose } of meshes) expect(dispose).toHaveBeenCalledTimes(1);
  } finally {
    unsubscribe();
    layer.dispose();
  }
});

describe('2 部品の隙間の自動測定', () => {
  it('所有だけの差し替えでは測り直さない(ループを作らない)。測っている間に差し替わっても結果を出す', async () => {
    openFixture();
    const kernel = deferredBridge();
    detach = attachAssemblyInterference(kernel.bridge);
    useAppStore.getState().setSelection(['a', 'b']);
    expect(kernel.measure).toHaveBeenCalledTimes(1);
    republishOwnerOnly();
    expect(kernel.measure).toHaveBeenCalledTimes(1);
    kernel.answer();
    await settle();
    expect(useAppStore.getState().measurement?.result.value).toBe(30);
    republishOwnerOnly();
    republishOwnerOnly();
    expect(kernel.measure).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().measurement?.result.value).toBe(30);
  });

  it('中身が変わると測り直す(動かした・形を直した・単位を替えた)。片方を消すと測らずに隙間を消す', async () => {
    const document = openFixture();
    const kernel = deferredBridge();
    detach = attachAssemblyInterference(kernel.bridge);
    useAppStore.getState().setSelection(['a', 'b']);
    kernel.answer();
    await settle();
    const view = useAppStore.getState().assemblyView;
    if (view === null) throw new Error('view');
    // 動かした: 動きの配置が変わる。
    const moved = new Map<string, RigidPlacement>(view.resolved.placements);
    moved.set('b', { ...IDENTITY_PLACEMENT, position: [80, 0, 0] });
    useAppStore.setState({ assemblyMotionSourceDocument: document, assemblyMotionPlacements: moved });
    expect(kernel.measure).toHaveBeenCalledTimes(2);
    expect(useAppStore.getState().measurement).toBeNull();
    kernel.answer();
    await settle();
    // 形を直した: 同じ文書の解き直しで bodies と resolved が替わる。
    publishView(document);
    expect(kernel.measure).toHaveBeenCalledTimes(3);
    kernel.answer();
    await settle();
    // 単位を替えた。
    useAppStore.setState({ displaySettings: { ...useAppStore.getState().displaySettings, lengthUnit: 'inch' } });
    expect(kernel.measure).toHaveBeenCalledTimes(4);
    kernel.answer();
    await settle();
    expect(useAppStore.getState().measurement).not.toBeNull();
    // 片方を消した: 2 部品の選択でなくなるので測らず、出していた隙間を消す。
    const without = { ...document, components: document.components.filter((component) => component.id !== 'b') };
    publishView(without);
    expect(kernel.measure).toHaveBeenCalledTimes(4);
    expect(useAppStore.getState().measurement).toBeNull();
  });

  it('測る頼みは同時に 1 本。測っている間の選び直しは最新の 1 件だけを控え、古い結果は出さない', async () => {
    openFixture();
    const kernel = deferredBridge();
    detach = attachAssemblyInterference(kernel.bridge);
    useAppStore.getState().setSelection(['a', 'b']);
    useAppStore.getState().setSelection(['a', 'c']);
    useAppStore.getState().setSelection(['b', 'c']);
    expect(kernel.measure).toHaveBeenCalledTimes(1);
    kernel.answer();
    await settle();
    expect(useAppStore.getState().measurement).toBeNull();
    expect(kernel.measure).toHaveBeenCalledTimes(2);
    kernel.answer({ ...GAP, distance: 12 });
    await settle();
    expect(useAppStore.getState().measurement?.result.value).toBe(12);
  });

  it('待ちの上限(10 秒)を超えたら文を出し、前の測定が終わるまで次を流さない。組立を閉じた後の結果は出さない', async () => {
    vi.useFakeTimers();
    openFixture();
    const kernel = deferredBridge();
    detach = attachAssemblyInterference(kernel.bridge);
    useAppStore.getState().setSelection(['a', 'b']);
    // 上限の値は solid/measure.ts の MEASURE_TIMEOUT_MS(実測の最も遅い 0.47 秒の約 20 倍)。
    vi.advanceTimersByTime(9_999);
    expect(useAppStore.getState().measureErrorKey).toBeNull();
    vi.advanceTimersByTime(1);
    expect(useAppStore.getState().measureErrorKey).toBe('measureError.gapTimeout');
    expect(useAppStore.getState().assemblyGapRequestId).toBeNull();
    useAppStore.getState().setSelection(['a', 'c']);
    expect(kernel.measure).toHaveBeenCalledTimes(1);
    kernel.answer();
    await settle();
    expect(useAppStore.getState().measurement).toBeNull();
    expect(kernel.measure).toHaveBeenCalledTimes(2);
    detach();
    detach = null;
    kernel.answer();
    await settle();
    expect(useAppStore.getState().measurement).toBeNull();
    expect(kernel.measure).toHaveBeenCalledTimes(2);
  });
});
