/**
 * 部分組立の中の部品へ固定した部品(組立の版 36)が、中だけの動きの表示にも付いて動き、直接動かしても画面の位置から部分組立ごと動く。
 *
 * 部分組立 unit(固定の受け base と、原点の z 軸のスライダー slide で動く腕 arm)を B(0, 100, 50)に置き、板 plate を腕の 10 上に
 * 固定する。板に保存した配置は、中の相手が動いた後に残る古い値として、わざと離れた所にする。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import {
  absoluteCoordinate, appendSolid, createAssemblyDocument, createEmptyPartDocument, embedPart, EMPTY_PART_LIBRARY, resolveAssembly,
  type AssemblyComponent, type AssemblyDocument, type ComponentSource, type InterferenceKernelBridge, type JointOccurrenceInputs, type Placement,
  type PrimitiveFeature, type RigidPlacement,
} from '@pointercad/model';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { shownOccurrencePlacements } from '../store/assemblyOccurrenceDriveSlice.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { flattenAssemblyGeometry } from '../viewport/createAssemblyLayer.js';
import { assemblyDimensionViewOf } from './assemblyDimensionActions.js';
import { interferenceGeometry } from './assemblyInterferenceInput.js';
import { attachAssemblyInterference } from './attachAssemblyInterference.js';
import { commitComponentPose, componentPoseDraft, poseDocument } from './componentPose.js';
import { previewComponentRotation } from './componentRotation.js';
import { componentDragDocument } from './dragComponentActions.js';

type Point = readonly [number, number, number];
const at = ([x, y, z]: Point): Placement => ({ rotation: [0, 0, 0, 1],
  position: [expressionValueFromNumber(x), expressionValueFromNumber(y), expressionValueFromNumber(z)] });
const rigid = (position: Point): RigidPlacement => ({ position, rotation: [0, 0, 0, 1] });
function component(id: string, source: ComponentSource, position: Point, fixed = false): AssemblyComponent {
  return { id, name: id, source, placement: at(position), fixed, visible: true, suppressed: false };
}

/** 組立を開き、解いた表示を出す。`withOther` の時は、どこにも固定しない同じ形の部品 other を原点に足す。 */
async function open(withOther = false) {
  const size = expressionValueFromNumber(2);
  const box: PrimitiveFeature = { id: 'solid-1', name: 'box', suppressed: false, kind: 'primitive',
    origin: { kind: 'coordinate', value: absoluteCoordinate(0, 0, 0) }, axis: { kind: 'world', axis: 'z' },
    shape: { kind: 'box', sizeX: size, sizeY: size, sizeZ: size } };
  const embedded = await embedPart(EMPTY_PART_LIBRARY, appendSolid(createEmptyPartDocument(), box), 'block.pcad', 'block.pcad',
    { importedAt: '2026-12-22T00:00:00.000Z' });
  const part = { kind: 'part', partRef: embedded.partRef } as const;
  const unit: AssemblyDocument = { ...createAssemblyDocument('unit'),
    components: [component('base', part, [0, 0, 0], true), component('arm', part, [0, 0, 0])],
    joints: [{ id: 'slide', name: 'slide', kind: 'slider', a: { kind: 'origin', componentId: 'arm', element: 'z' },
      b: { kind: 'origin', componentId: 'base', element: 'z' }, minValue: null, maxValue: null, suppressed: false }] };
  const subAssemblies = new Map([['unit', unit]]);
  const library = { ...embedded.library, assemblies: subAssemblies };
  const document: AssemblyDocument = { ...createAssemblyDocument('root'), components: [
    component('B', { kind: 'subAssembly', assemblyRef: 'unit' }, [0, 100, 50]),
    { ...component('plate', part, [99, 99, 99]), attachedTo: { path: ['B', 'arm'], placement: at([0, 0, 10]) } },
    ...(withOther ? [component('other', part, [0, 0, 0])] : [])] };
  useAppStore.getState().openAssembly(document, library);
  const source: JointOccurrenceInputs = { document, library, subAssemblies };
  const resolved = resolveAssembly(document, { library, subAssemblies });
  const view = { sourceDocument: document, source, resolved, bodies: new Map(), appearances: new Map(), diagnosis: null,
    mateTargetErrors: new Map(), mateTargets: new Map(), jointFrames: new Map() };
  useAppStore.setState({ assemblyView: view, isComputing: false, requestedGeneration: 1, completedGeneration: 1, recomputeCancelled: false });
  return { document, view, resolved };
}

function expectAt(placement: RigidPlacement | undefined, expected: Point): void {
  expected.forEach((value, axis) => { expect(placement?.position[axis]).toBeCloseTo(value, 9); });
}
/** 文書に保存した、部品の位置。 */
function savedAt(document: AssemblyDocument | null, id: string): RigidPlacement | undefined {
  const placement = document?.components.find((entry) => entry.id === id)?.placement;
  if (placement === undefined) return undefined;
  const [x, y, z] = placement.position;
  return { position: [x.value, y.value, z.value], rotation: placement.rotation };
}

/** 測定の返事まで進める。 */
async function settle(): Promise<void> {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
}

let detach: (() => void) | null = null;
beforeEach(resetTestStore);
afterEach(() => { detach?.(); detach = null; resetTestStore(); });

describe('部分組立の中だけの動きの表示と、中の部品へ固定した部品', () => {
  it('中の相手を動かすと、描く所・干渉を調べる所・寸法を測る所が相手に付いて動く', async () => {
    const { document, resolved } = await open();
    const shown = (root = resolved.placements) =>
      flattenAssemblyGeometry(document, resolved, root, shownOccurrencePlacements(useAppStore.getState())).placements;
    expectAt(shown().get('plate'), [0, 100, 60]);
    expect(useAppStore.getState().driveAssemblyOccurrenceJoint(['B'], 'slide', 'translation', 5)).toBe(true);

    const state = useAppStore.getState();
    expectAt(shown().get('B/arm'), [0, 100, 55]);
    expectAt(shown().get('plate'), [0, 100, 65]);
    expectAt(interferenceGeometry(document, resolved, state).placements.get('plate'), [0, 100, 65]);
    const measured = assemblyDimensionViewOf(state);
    expectAt(measured?.resolved.placements.get('plate'), [0, 100, 65]);
    expectAt(measured?.resolved.subAssemblies?.get('B')?.resolved.placements.get('arm'), [0, 100, 55]);
    expect(assemblyDimensionViewOf(state)).toBe(measured);
    // 部分組立も動きの表示で動いた時は、両方の動きを重ねる。
    const moved = shown(new Map([...resolved.placements, ['B', rigid([20, 100, 50])], ['plate', rigid([20, 100, 60])]]));
    expectAt(moved.get('B/arm'), [20, 100, 55]);
    expectAt(moved.get('plate'), [20, 100, 65]);
    expect(state.assembly).toBe(document);
  });

  it('選んだ 2 部品の隙間は、中の相手が動くと動いた所で測り直す', async () => {
    // 部分組立そのものは測る形を持たないので、動かない根の部品を測る相手にする。
    await open(true);
    useAppStore.setState({ selection: ['plate', 'other'] });
    const measured: (RigidPlacement | undefined)[] = [];
    const measure: InterferenceKernelBridge['measure'] = (_steps, targets) => {
      measured.push(targets[0].placement);
      return Promise.resolve({ kind: 'distance', distance: 8, pointA: [0, 100, 52], pointB: [0, 100, 60], inner: false });
    };
    detach = attachAssemblyInterference({ measure, checkInterference: () => Promise.reject(new Error('unused')) });
    await settle();
    expect(measured).toHaveLength(1);
    expectAt(measured[0], [0, 100, 60]);

    expect(useAppStore.getState().driveAssemblyOccurrenceJoint(['B'], 'slide', 'translation', 5)).toBe(true);
    await settle();
    expect(measured).toHaveLength(2);
    expectAt(measured[1], [0, 100, 65]);
  });
});

describe('中の相手が動いた後に、固定した部品を直接動かす', () => {
  it('引っぱって離すと、離した所に残り、部分組立も同じだけ動く', async () => {
    const { document, resolved } = await open();
    expectAt(resolved.placements.get('plate'), [0, 100, 60]);
    const released = componentDragDocument(document, resolved.placements,
      new Map([['B', rigid([7, 100, 50])], ['plate', rigid([7, 100, 60])]]));
    expectAt(savedAt(released, 'B'), [7, 100, 50]);
    expectAt(savedAt(released, 'plate'), [7, 100, 60]);
    expect(componentDragDocument(document, resolved.placements, resolved.placements)).toBe(document);
  });

  it('位置の欄は画面の位置から始まり、打った所へ部分組立ごと動く', async () => {
    const { document, view } = await open();
    const plate = poseDocument(document, view).components[1];
    if (plate === undefined) throw new Error('板が必要');
    const draft = componentPoseDraft(plate);
    expect(draft.position).toEqual(['0', '100', '60']);
    expect(commitComponentPose(document, 'plate', { ...draft, position: ['7', '100', '60'] })).toBe(true);
    const { assembly } = useAppStore.getState();
    expectAt(savedAt(assembly, 'B'), [7, 100, 50]);
    expectAt(savedAt(assembly, 'plate'), [7, 100, 60]);
  });

  it('部品の原点で回す時の中心は、画面に出ている原点', async () => {
    const { document, view } = await open();
    const { center, plan } = previewComponentRotation(document, view, 'plate', { axis: 2, pivot: 'origin', angle: '90' });
    expectAt(center === null ? undefined : rigid([center.point[0], center.point[1], center.point[2]]), [0, 100, 60]);
    if (plan?.ok !== true) throw new Error('計画が必要');
    expect(plan.movedIds).toEqual(['B', 'plate']);
    expectAt(savedAt(plan.document, 'B'), [0, 100, 50]);
    expectAt(savedAt(plan.document, 'plate'), [0, 100, 60]);
  });
});
