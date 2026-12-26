/**
 * 部分組立の中の部品へ固定した部品(組立の版 36)を端に持つ、根のジョイントの値・範囲外の知らせ・駆動が、中だけの動きの間も見えている所を読む。
 *
 * 部分組立 unit(固定の受け base と、z 軸のスライダー slide で動く腕 arm)を B(0, 100, 50)に置き、板 plate を腕の 10 上に固定する。
 * 根のスライダー lift は、板と、(0, 100, 50)に固定した柱 rail の間の距離(上限 12)。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import {
  absoluteCoordinate, appendSolid, createAssemblyDocument, createEmptyPartDocument, createJointFrame, embedPart, EMPTY_PART_LIBRARY, resolveAssembly,
  WORK_PLANES,
  type AssemblyComponent, type AssemblyDocument, type ComponentSource, type Joint, type JointOccurrenceInputs, type Placement, type PrimitiveFeature,
} from '@pointercad/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { t } from '../i18n/t.js';
import { shownOccurrencePlacements } from '../store/assemblyOccurrenceDriveSlice.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { renderCurrentStore } from '../store/testing/renderCurrentStore.testSupport.js';
import { useAppStore } from '../store/useAppStore.js';
import { flattenAssemblyGeometry } from '../viewport/createAssemblyLayer.js';
import { assemblyPlacementNotices } from './assemblyPlacementNotices.js';
import { beginComponentDrag, cancelComponentDrag } from './dragComponentActions.js';
import { jointValueKey } from './jointSlider.js';
import { OccurrenceMotionNote } from './OccurrenceMotionNote.js';
import { shownJointFrames, shownResolvedAssembly } from './shownJointFrames.js';

type Point = readonly [number, number, number];
const at = ([x, y, z]: Point): Placement => ({ rotation: [0, 0, 0, 1],
  position: [expressionValueFromNumber(x), expressionValueFromNumber(y), expressionValueFromNumber(z)] });
function component(id: string, source: ComponentSource, position: Point, fixed = false): AssemblyComponent {
  return { id, name: id, source, placement: at(position), fixed, visible: true, suppressed: false };
}
function slider(id: string, moving: string, base: string, max: number | null): Joint {
  return { id, name: id, kind: 'slider', a: { kind: 'origin', componentId: moving, element: 'z' }, b: { kind: 'origin', componentId: base, element: 'z' },
    minValue: null, maxValue: max === null ? null : expressionValueFromNumber(max), suppressed: false };
}

/** 組立を開き、解いた表示を出す。`presentation` は時間軸の段。 */
async function open(presentation: AssemblyDocument['presentation'] = []) {
  const size = expressionValueFromNumber(2);
  const box: PrimitiveFeature = { id: 'solid-1', name: 'box', suppressed: false, kind: 'primitive',
    origin: { kind: 'coordinate', value: absoluteCoordinate(0, 0, 0) }, axis: { kind: 'world', axis: 'z' },
    shape: { kind: 'box', sizeX: size, sizeY: size, sizeZ: size } };
  const embedded = await embedPart(EMPTY_PART_LIBRARY, appendSolid(createEmptyPartDocument(), box), 'block.pcad', 'block.pcad',
    { importedAt: '2026-12-22T00:00:00.000Z' });
  const part = { kind: 'part', partRef: embedded.partRef } as const;
  const subAssemblies = new Map([['unit', { ...createAssemblyDocument('unit'), joints: [slider('slide', 'arm', 'base', null)],
    components: [component('base', part, [0, 0, 0], true), component('arm', part, [0, 0, 0])] }]]);
  const library = { ...embedded.library, assemblies: subAssemblies };
  const document: AssemblyDocument = { ...createAssemblyDocument('root'), presentation, joints: [slider('lift', 'plate', 'rail', 12)], components: [
    component('rail', part, [0, 100, 50], true), component('B', { kind: 'subAssembly', assemblyRef: 'unit' }, [0, 100, 50]),
    { ...component('plate', part, [0, 100, 60]), attachedTo: { path: ['B', 'arm'], placement: at([0, 0, 10]) } }] };
  useAppStore.getState().openAssembly(document, library);
  const source: JointOccurrenceInputs = { document, library, subAssemblies };
  const resolved = resolveAssembly(document, { library, subAssemblies });
  const frame = createJointFrame([0, 0, 0], [0, 0, 1]);
  if (frame === null) throw new Error('枠が必要');
  const jointFrames = new Map([['lift', { a: frame, b: frame }]]);
  const view = { sourceDocument: document, source, resolved, bodies: new Map(), appearances: new Map(), diagnosis: null,
    mateTargetErrors: new Map(), mateTargets: new Map(), jointFrames };
  useAppStore.setState({ assemblyView: view, isComputing: false, requestedGeneration: 1, completedGeneration: 1, recomputeCancelled: false });
  return { document, resolved, jointFrames };
}
const driveArm = (value: number): boolean => useAppStore.getState().driveAssemblyOccurrenceJoint(['B'], 'slide', 'translation', value);

beforeEach(resetTestStore);

describe('固定した部品を端に持つ根のジョイントと、部分組立の中だけの動き', () => {
  it('枠は中の動きの分だけ動き、同じ動きの間は同じ物を返す', async () => {
    const { jointFrames } = await open();
    expect(shownJointFrames(useAppStore.getState())).toBe(jointFrames);
    expect(driveArm(5)).toBe(true);
    const frames = shownJointFrames(useAppStore.getState());
    expect(frames?.get('lift')?.a.origin[2]).toBeCloseTo(5, 9);
    expect(frames?.get('lift')?.b).toBe(jointFrames.get('lift')?.b);
    expect(shownJointFrames(useAppStore.getState())).toBe(frames);
  });

  it('動いて見える所が範囲を超えると知らせ、戻すと知らせが消える', async () => {
    await open();
    expect(assemblyPlacementNotices(useAppStore.getState())).toBe('');
    expect(driveArm(5)).toBe(true);
    expect(assemblyPlacementNotices(useAppStore.getState())).toBe('lift 可動範囲の外です(−∞〜12mm、いま 15mm)。');
    expect(driveArm(1)).toBe(true);
    expect(assemblyPlacementNotices(useAppStore.getState())).toBe('');
  });

  it('根のジョイントを駆動すると、見えている板が、打った値の所へ動く', async () => {
    const { document, resolved } = await open();
    expect(driveArm(5)).toBe(true);
    expect(useAppStore.getState().driveAssemblyJoint('lift', 'translation', 8)).toBe(true);
    const state = useAppStore.getState();
    expect(state.assemblyMotionPlacements?.get('B')?.position[2]).toBeCloseTo(43, 6);
    expect(state.assemblyMotionJointValues.get(jointValueKey('lift', 'translation'))).toBeCloseTo(8, 6);
    const shown = flattenAssemblyGeometry(document, resolved, state.assemblyMotionPlacements ?? undefined, shownOccurrencePlacements(state)).placements;
    expect(shown.get('plate')?.position[2]).toBeCloseTo(58, 6);
    expect(assemblyPlacementNotices(state)).toBe('');
  });

  it('時間軸の段も、見えている板を、段の値の所へ動かす', async () => {
    await open([{ id: 'step-1', name: 'step-1', start: 0, end: 1, body: { kind: 'joint', jointId: 'lift', coordinate: 'translation',
      from: expressionValueFromNumber(10), to: expressionValueFromNumber(8) } }]);
    expect(driveArm(5)).toBe(true);
    expect(useAppStore.getState().setAssemblyMotionTime(1)).toBe(true);
    const state = useAppStore.getState();
    expect(state.assemblyMotionPlacements?.get('B')?.position[2]).toBeCloseTo(43, 6);
    expect(assemblyPlacementNotices(state)).toBe('');
  });

  it('見えている解いた組立は、中の動きが無ければ解いた物そのもの、在れば板を付けた同じ物を返す', async () => {
    const { resolved } = await open();
    expect(shownResolvedAssembly(useAppStore.getState())).toBe(resolved);
    expect(driveArm(5)).toBe(true);
    const shown = shownResolvedAssembly(useAppStore.getState());
    expect(shown?.placements.get('plate')?.position[2]).toBeCloseTo(65, 9);
    expect(shownResolvedAssembly(useAppStore.getState())).toBe(shown);
  });

  it('動く前の位置で計算する操作の横と、引っぱりの間の状態の行に、その事を知らせる', async () => {
    await open();
    const text = t('assembly.motion.beforeOccurrenceMotion');
    useAppStore.setState({ selectionKind: 'body' });
    expect(renderCurrentStore(OccurrenceMotionNote)).toBe('');
    expect(driveArm(1)).toBe(true);
    expect(renderCurrentStore(OccurrenceMotionNote)).toContain(text);
    expect(assemblyPlacementNotices(useAppStore.getState())).toBe('');
    expect(beginComponentDrag('B', WORK_PLANES.xy, [0, 0, 0])).toBe(true);
    expect(assemblyPlacementNotices(useAppStore.getState())).toBe(text);
    cancelComponentDrag();
    expect(assemblyPlacementNotices(useAppStore.getState())).toBe('');
    useAppStore.getState().clearAssemblyOccurrenceDrives();
    expect(renderCurrentStore(OccurrenceMotionNote)).toBe('');
  });
});
