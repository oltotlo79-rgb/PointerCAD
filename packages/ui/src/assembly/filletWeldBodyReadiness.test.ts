import { placement } from './weldPlacement.testSupport.js';
import { expressionValueFromNumber as number } from '@pointercad/expression';
import { writeDocumentBundle } from '@pointercad/io';
import {
  absoluteCoordinate, addComponent, appendSolid, createAssemblyDocument, createComponentFor, createEmptyPartDocument,
  createPartDocumentBundle, embedPart, EMPTY_PART_LIBRARY, resolveAssembly, type AssemblyComponent, type AssemblyDocument,
  type ImportedMeshFeature, type PartLibrary, type PrimitiveFeature, type SolidBody,
} from '@pointercad/model';
import { weldTestBox } from '@pointercad/model/testing/ui-fixtures';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { AssemblyView } from '../store/assemblySlice.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { assemblyBuildReadiness, chooseAssemblyBuild } from '../shell/menus/assemblyToolActions.js';
import { jointOccurrenceInputsOf } from '../viewport/pickJointOccurrence.js';
import { planeBody } from './filletWeldBodies.testSupport.js';
import { chooseWeldMeshReplacement, confirmWeldMeshReplacement, showWeldMeshGuide } from './weldMeshReplacement.js';

beforeEach(resetTestStore);

it('一つの配置でも別の実ボディか子の別配置に届く時だけ溶接を始める', async () => {
  const box = (id: string, x: number): PrimitiveFeature => ({ id, name: id, kind: 'primitive', suppressed: false,
    origin: { kind: 'coordinate', value: absoluteCoordinate(x, 0, 0) }, axis: { kind: 'world', axis: 'z' },
    shape: { kind: 'box', sizeX: number(10), sizeY: number(20), sizeZ: number(30) } });
  const firstPart = appendSolid(createEmptyPartDocument(), box('box-a', 0));
  const both = await embedPart(EMPTY_PART_LIBRARY, appendSolid(firstPart, box('box-b', 10)), 'both.pcad', 'both');
  const one = await embedPart(both.library, firstPart, 'one.pcad', 'one');
  const first = { ...planeBody([[10, 0, 0], [10, 20, 0], [10, 20, 30], [10, 0, 30]], [1, 0, 0]), featureId: 'box-a' };
  const second = { ...planeBody([[10, 0, 0], [10, 20, 0], [10, 20, 30], [10, 0, 30]], [-1, 0, 0]), featureId: 'box-b' };
  const single = createAssemblyDocument('一つ');
  const document = addComponent(single, createComponentFor(single, { kind: 'part', partRef: both.partRef }, {}));
  const show = (assembly: AssemblyDocument, library: PartLibrary, bodies: ReadonlyMap<string, readonly SolidBody[]>): void => {
    useAppStore.getState().openAssembly(assembly, library);
    const state = useAppStore.getState();
    if (state.assembly === null) throw new Error('no assembly');
    const source = jointOccurrenceInputsOf(state.assembly, state.assemblyLibrary);
    const resolved = resolveAssembly(state.assembly, { library: source.library, subAssemblies: source.subAssemblies });
    useAppStore.setState({ isComputing: false, assemblyView: { sourceDocument: state.assembly, source, resolved, bodies,
      appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() } });
  };
  const denied = { ready: false, reasonKey: 'assembly.filletWeld.needTwoComponents' };
  for (const unavailable of [[first], [first, first], [first, { ...second, bodyKind: 'mesh' as const }]]) {
    show(document, both.library, new Map([[both.partRef, unavailable]]));
    for (const mode of ['filletWeld', 'circularFilletWeld'] as const) {
      expect(assemblyBuildReadiness(useAppStore.getState(), mode)).toEqual(denied);
    }
  }
  show(document, both.library, new Map([[both.partRef, [first, second]]]));
  const before = useAppStore.getState().assembly;
  for (const mode of ['filletWeld', 'circularFilletWeld'] as const) {
    expect(assemblyBuildReadiness(useAppStore.getState(), mode)).toEqual({ ready: true, reasonKey: null });
    chooseAssemblyBuild(mode);
    const state = useAppStore.getState();
    if (mode === 'filletWeld') {
      expect(state.assemblyFilletWeldDraft?.picks).toEqual([]);
      expect(state.commitFilletWeld()).toBe(false);
      state.cancelFilletWeld();
    } else {
      expect(state.assemblyCircularWeldDraft?.picks).toEqual([]);
      expect(state.assemblyCircularWeldPreview).toBeNull();
      state.cancelCircularWeld(state.assemblyCircularWeldDraft);
    }
    expect([useAppStore.getState().assembly, useAppStore.getState().canUndo]).toEqual([before, false]);
  }

  const child = createAssemblyDocument('子');
  const left = createComponentFor(child, { kind: 'part', partRef: one.partRef }, {});
  const childWithOne = addComponent(child, left);
  const right = createComponentFor(childWithOne, { kind: 'part', partRef: one.partRef }, { placement: placement([10, 0, 0]) });
  const childWithBoth = addComponent(childWithOne, right);
  const wrapped = addComponent(single, createComponentFor(single, { kind: 'subAssembly', assemblyRef: 'child' }, {}));
  const childBodies = new Map([[one.partRef, [first]]]);
  show(wrapped, { ...one.library, assemblies: new Map([['child', childWithBoth]]) }, childBodies);
  expect(assemblyBuildReadiness(useAppStore.getState(), 'filletWeld').ready).toBe(true);
  expect(assemblyBuildReadiness(useAppStore.getState(), 'circularFilletWeld').ready).toBe(true);
  const hidden = { ...childWithBoth, components: [left, { ...right, visible: false }] };
  show(wrapped, { ...one.library, assemblies: new Map([['child', hidden]]) }, childBodies);
  expect(assemblyBuildReadiness(useAppStore.getState(), 'filletWeld')).toEqual(denied);
  const suppressed = { ...childWithBoth, components: [left, { ...right, suppressed: true }] };
  show(wrapped, { ...one.library, assemblies: new Map([['child', suppressed]]) }, childBodies);
  expect(assemblyBuildReadiness(useAppStore.getState(), 'circularFilletWeld')).toEqual(denied);
  show(wrapped, one.library, childBodies);
  expect(assemblyBuildReadiness(useAppStore.getState(), 'filletWeld')).toEqual(denied);
  const cyclic = addComponent(childWithBoth, createComponentFor(childWithBoth, { kind: 'subAssembly', assemblyRef: 'child' }, {}));
  show(wrapped, { ...one.library, assemblies: new Map([['child', cyclic]]) }, childBodies);
  expect(assemblyBuildReadiness(useAppStore.getState(), 'circularFilletWeld')).toEqual(denied);
});

const MESH: ImportedMeshFeature = { id: 'mesh-1', name: 'scan', kind: 'importedMesh', meshRef: 'payload',
  suppressed: false, triangleCount: 12, source: { format: 'stl', fileName: 'scan.stl', unit: 'mm', byteLength: 684 } };
const BOX: PrimitiveFeature = { id: 'box-1', name: 'box', kind: 'primitive', suppressed: false,
  origin: { kind: 'coordinate', value: absoluteCoordinate(0, 0, 0) }, axis: { kind: 'world', axis: 'z' },
  shape: { kind: 'box', sizeX: number(20), sizeY: number(20), sizeZ: number(20) } };
// Display bodies as the recompute publishes them: a triangle body carries no exact faces or edges.
const MESH_BODY: SolidBody = { ...weldTestBox([-10, -10, -10], [10, 10, 10]), featureId: MESH.id, bodyKind: 'mesh', faces: [], edges: [] };
const BOX_BODY: SolidBody = { ...weldTestBox([-10, -10, -10], [10, 10, 10]), featureId: BOX.id, bodyKind: 'solid' };

/**
 * A mesh-only placement and a placement whose part holds an exact box and a mesh, with the solved view published.
 * Nested places both under one child assembly placement 'A'.
 */
async function openMeshAssembly(nested = false) {
  const stamp = { importedAt: '2026-10-16T00:00:00.000Z' };
  const scan = await embedPart(EMPTY_PART_LIBRARY, appendSolid(createEmptyPartDocument(), MESH), 'scan.pcad', 'scan', stamp);
  const mixed = await embedPart(scan.library, appendSolid(appendSolid(createEmptyPartDocument(), BOX), MESH), 'mixed.pcad', 'mixed', stamp);
  const component = (id: string, source: AssemblyComponent['source'], x: number): AssemblyComponent => ({ id, name: id, source,
    placement: placement([x, 0, 0]), fixed: true, visible: true, suppressed: false });
  const leaves = [component('mesh', { kind: 'part', partRef: scan.partRef }, 0),
    component('mixed', { kind: 'part', partRef: mixed.partRef }, 40)];
  const child = { ...createAssemblyDocument('child'), components: leaves };
  const document = { ...createAssemblyDocument('mesh weld'),
    components: nested ? [component('A', { kind: 'subAssembly', assemblyRef: 'child' }, 0)] : leaves };
  const library: PartLibrary = nested ? { ...mixed.library, assemblies: new Map([['child', child]]) } : mixed.library;
  useAppStore.getState().openAssembly(document, library);
  const source = jointOccurrenceInputsOf(document, library);
  const view: AssemblyView = { sourceDocument: document, source,
    resolved: resolveAssembly(document, { library, subAssemblies: source.subAssemblies }),
    bodies: new Map([[scan.partRef, [MESH_BODY]], [mixed.partRef, [BOX_BODY, MESH_BODY]]]),
    appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() };
  useAppStore.setState({ isComputing: false, assemblyView: view });
  expect(useAppStore.getState().beginFilletWeld()).toBe(true);
  return { mesh: scan.partRef, mixed: mixed.partRef };
}

describe('weld mesh guide target lookup', () => {
  it.each([{ id: 'mesh', meshOnly: true }, { id: 'mixed', meshOnly: false }] as const)(
    'opens the guide for the picked triangles of the $id placement', async ({ id, meshOnly }) => {
      const refs = await openMeshAssembly(), before = useAppStore.getState();
      expect(showWeldMeshGuide(before, { occurrencePath: [id], partKey: refs[id], bodyFeatureId: MESH.id })).toBe(true);
      const after = useAppStore.getState(), guide = after.assemblyWeldMeshGuide;
      expect(guide?.phase).toBe('choose');
      expect(guide?.target).toMatchObject({ path: [id], partKey: refs[id], hostPartRef: refs[id],
        bodyFeatureId: MESH.id, name: id, meshOnly });
      expect(after.assemblyFilletWeldDraft).toBe(before.assemblyFilletWeldDraft);
      expect(after.selection).toBe(before.selection);
      expect(after.assembly).toBe(before.assembly);
      expect(after.assemblyUndoStack).toBe(before.assemblyUndoStack);
    });

  it('leaves exact bodies, a mismatched part and unrouted hits to the weld picks', async () => {
    const refs = await openMeshAssembly(), state = useAppStore.getState();
    expect(showWeldMeshGuide(state, { occurrencePath: ['mixed'], partKey: refs.mixed, bodyFeatureId: BOX.id })).toBe(false);
    expect(showWeldMeshGuide(state, { occurrencePath: ['mesh'], partKey: refs.mixed, bodyFeatureId: MESH.id })).toBe(false);
    expect(showWeldMeshGuide(state, { partKey: refs.mesh, bodyFeatureId: MESH.id })).toBe(false);
    expect(useAppStore.getState().assemblyWeldMeshGuide).toBeNull();
  });

  it('opens the guide for a nested mesh-only placement, which its own subassembly scope can replace', async () => {
    const refs = await openMeshAssembly(true), before = useAppStore.getState();
    expect(showWeldMeshGuide(before, { occurrencePath: ['A', 'mesh'], partKey: refs.mesh, bodyFeatureId: MESH.id })).toBe(true);
    const after = useAppStore.getState();
    expect(after.assemblyWeldMeshGuide).toMatchObject({ phase: 'choose', target: { path: ['A', 'mesh'], meshOnly: true } });
    expect(after.assemblyFilletWeldDraft).toBe(before.assemblyFilletWeldDraft);
    expect(after.selection).toBe(before.selection);
    expect(after.assembly).toBe(before.assembly);
    // The nested mixed part reaches the same lookup but offers no replacement, only the way back to its exact faces.
    expect(showWeldMeshGuide(before, { occurrencePath: ['A', 'mixed'], partKey: refs.mixed, bodyFeatureId: MESH.id })).toBe(true);
    expect(useAppStore.getState().assemblyWeldMeshGuide?.target).toMatchObject({ path: ['A', 'mixed'], meshOnly: false });
  });

  it('replaces the nested mesh-only placement in its subassembly definition and leaves the root rows alone', async () => {
    const refs = await openMeshAssembly(true), before = useAppStore.getState();
    const bytes = await writeDocumentBundle(createPartDocumentBundle(appendSolid(createEmptyPartDocument(), BOX)));
    useAppStore.setState({
      fileGateway: { ...before.fileGateway, openFile: () => Promise.resolve({ kind: 'pcad', fileName: 'box.pcad', bytes }) },
      assemblyReplacementRunner: { resolve: vi.fn(() => Promise.resolve([BOX_BODY])) },
    });
    expect(showWeldMeshGuide(useAppStore.getState(), { occurrencePath: ['A', 'mesh'], partKey: refs.mesh, bodyFeatureId: MESH.id }))
      .toBe(true);
    const choose = useAppStore.getState().assemblyWeldMeshGuide;
    if (choose?.phase !== 'choose') throw new Error('Missing nested mesh guide');
    await chooseWeldMeshReplacement(choose);
    // The exact-face scope refuses this leaf; only the triangle-tolerant scope prepares the copy, so a refusal shows up here.
    expect(useAppStore.getState().assemblyWeldMeshGuide).toMatchObject({ phase: 'confirm', target: { path: ['A', 'mesh'] } });
    const confirm = useAppStore.getState().assemblyWeldMeshGuide;
    if (confirm?.phase !== 'confirm') throw new Error('Missing nested replacement preview');
    confirmWeldMeshReplacement(confirm);
    const after = useAppStore.getState(), child = after.assemblyLibrary.assemblies?.get('child');
    const added = [...after.assemblyLibrary.parts.keys()].filter(ref => !before.assemblyLibrary.parts.has(ref));
    expect(after.assemblyWeldMeshGuide?.phase).toBe('done');
    expect(added).toHaveLength(1);
    expect(child?.components.find(row => row.id === 'mesh')?.source).toMatchObject({ kind: 'part', partRef: added[0] });
    expect(child?.components.find(row => row.id === 'mixed')?.source).toEqual({ kind: 'part', partRef: refs.mixed });
    expect(after.assembly?.components).toEqual(before.assembly?.components);
    expect(after.canUndo).toBe(true);
  });
});
