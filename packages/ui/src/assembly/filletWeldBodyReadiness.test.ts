import { placement } from './weldPlacement.testSupport.js';
import { expressionValueFromNumber as number } from '@pointercad/expression';
import {
  absoluteCoordinate, addComponent, appendSolid, createAssemblyDocument, createComponentFor, createEmptyPartDocument,
  embedPart, EMPTY_PART_LIBRARY, resolveAssembly, type AssemblyDocument, type PartLibrary, type PrimitiveFeature, type SolidBody,
} from '@pointercad/model';
import { beforeEach, expect, it } from 'vitest';

import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { assemblyBuildReadiness, chooseAssemblyBuild } from '../shell/menus/assemblyToolActions.js';
import { jointOccurrenceInputsOf } from '../viewport/pickJointOccurrence.js';
import { planeBody } from './filletWeldBodies.testSupport.js';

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
