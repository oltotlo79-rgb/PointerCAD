/**
 * 部分組立の中の部品へ固定した部品(組立の版 36)を端に持つ根のジョイントが、段をまたぐ歯車の親の時、中だけの動きの間も見えている角度で連動する。
 *
 * 部分組立 unit(固定の受け base と、z 軸で回る腕 arm)を A(100, 0, 0)と B(0, 0, 0)に置き、板 plate を B の腕に固定する。
 * 根の回転 drive は板と、原点に固定した台 ground の間。歯車は drive と、A の中の turn を比 -2 で連動する。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import {
  absoluteCoordinate, appendSolid, createAssemblyDocument, createEmptyPartDocument, createJointFrame, embedPart, EMPTY_PART_LIBRARY, resolveAssembly,
  type AssemblyComponent, type AssemblyDocument, type ComponentSource, type Joint, type JointOccurrenceInputs, type Placement, type PrimitiveFeature,
} from '@pointercad/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { t } from '../i18n/t.js';
import { currentOccurrenceDrive } from '../store/assemblyOccurrenceDriveSlice.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { zDegrees } from '../store/testing/zDegrees.testSupport.js';
import { useAppStore } from '../store/useAppStore.js';
import { assemblyPlacementNotices } from './assemblyPlacementNotices.js';
import { jointValueKey } from './jointSlider.js';

const at = (x: number): Placement => ({ rotation: [0, 0, 0, 1],
  position: [expressionValueFromNumber(x), expressionValueFromNumber(0), expressionValueFromNumber(0)] });
function component(id: string, source: ComponentSource, x: number, fixed = false): AssemblyComponent {
  return { id, name: id, source, placement: at(x), fixed, visible: true, suppressed: false };
}
function revolute(id: string, moving: string, base: string): Joint {
  return { id, name: id, kind: 'revolute', a: { kind: 'origin', componentId: moving, element: 'z' }, b: { kind: 'origin', componentId: base, element: 'z' },
    minValue: null, maxValue: null, suppressed: false };
}

/** 組立を開き、解いた表示を出す。板は `host` の腕に固定し、`host` を原点に、もう 1 つを x = 100 に置く。 */
async function open(host: 'A' | 'B' = 'B'): Promise<void> {
  const size = expressionValueFromNumber(2);
  const box: PrimitiveFeature = { id: 'solid-1', name: 'box', suppressed: false, kind: 'primitive',
    origin: { kind: 'coordinate', value: absoluteCoordinate(0, 0, 0) }, axis: { kind: 'world', axis: 'z' },
    shape: { kind: 'box', sizeX: size, sizeY: size, sizeZ: size } };
  const embedded = await embedPart(EMPTY_PART_LIBRARY, appendSolid(createEmptyPartDocument(), box), 'block.pcad', 'block.pcad',
    { importedAt: '2026-12-22T00:00:00.000Z' });
  const part = { kind: 'part', partRef: embedded.partRef } as const;
  const unit = { kind: 'subAssembly', assemblyRef: 'unit' } as const;
  const subAssemblies = new Map([['unit', { ...createAssemblyDocument('unit'), joints: [revolute('turn', 'arm', 'base')],
    components: [component('base', part, 0, true), component('arm', part, 0)] }]]);
  const library = { ...embedded.library, assemblies: subAssemblies };
  const document: AssemblyDocument = { ...createAssemblyDocument('root'), joints: [revolute('drive', 'plate', 'ground')],
    components: [component('ground', part, 0, true), component('A', unit, host === 'A' ? 0 : 100), component('B', unit, host === 'A' ? 100 : 0),
      { ...component('plate', part, 0), attachedTo: { path: [host, 'arm'], placement: at(0) } }],
    crossLevelGearCouplings: [{ id: 'cross-gear-1', kind: 'crossLevelGear', parentJointId: 'drive', childPath: ['A'], childJointId: 'turn',
      ratio: expressionValueFromNumber(-2), phaseDeg: expressionValueFromNumber(0), suppressed: false }] };
  useAppStore.getState().openAssembly(document, library);
  const source: JointOccurrenceInputs = { document, library, subAssemblies };
  const frame = createJointFrame([0, 0, 0], [0, 0, 1]);
  if (frame === null) throw new Error('枠が必要');
  useAppStore.setState({ assemblyView: { sourceDocument: document, source, resolved: resolveAssembly(document, { library, subAssemblies }),
    bodies: new Map(), appearances: new Map(), diagnosis: null, mateTargetErrors: new Map(), mateTargets: new Map(),
    jointFrames: new Map([['drive', { a: frame, b: frame }]]) } });
}

beforeEach(resetTestStore);

describe('固定した部品を端に持つ、段をまたぐ歯車の親', () => {
  it('B の腕を 20 度動かした所から親を 30 度にすると、残りの 10 度だけ B が回り、A の中は -60 度になる', async () => {
    await open();
    const store = () => useAppStore.getState();
    expect(store().driveAssemblyOccurrenceJoint(['B'], 'turn', 'angle', 20)).toBe(true);
    expect(store().driveAssemblyCrossLevelGear('cross-gear-1', 'parent', 30)).toBe(true);
    const state = store();
    expect(Math.abs(zDegrees(state.assemblyMotionPlacements?.get('B')?.rotation))).toBeCloseTo(10, 6);
    expect(state.assemblyMotionJointValues.get(jointValueKey('drive', 'angle'))).toBeCloseTo(30, 6);
    expect(currentOccurrenceDrive(state, ['A'])?.values.get(jointValueKey('turn', 'angle'))).toBeCloseTo(-60, 6);
  });

  it('中の動きで親が動いて見えるのに A の中が動かない間は知らせ、親の角度を入れて合わせると消える', async () => {
    await open();
    const store = () => useAppStore.getState();
    const text = t('assembly.motion.crossLevelChildBeforeMotion');
    expect(store().driveAssemblyCrossLevelGear('cross-gear-1', 'parent', 10)).toBe(true);
    expect(assemblyPlacementNotices(store())).toBe('');
    expect(store().driveAssemblyOccurrenceJoint(['B'], 'turn', 'angle', 20)).toBe(true);
    expect(assemblyPlacementNotices(store())).toBe(text);
    expect(store().driveAssemblyCrossLevelGear('cross-gear-1', 'parent', 40)).toBe(true);
    expect(assemblyPlacementNotices(store())).toBe('');
  });

  it('親の端が、連動で動く子の組そのものの中に在ると、頼んだ角度に見えないので断り、何も動かさない', async () => {
    await open('A');
    const before = useAppStore.getState();
    expect(before.driveAssemblyCrossLevelGear('cross-gear-1', 'parent', 30)).toBe(false);
    const after = useAppStore.getState();
    expect(after.assemblyCrossLevelGearNotice).toEqual({ couplingId: 'cross-gear-1', code: 'parent-solve-failed' });
    expect(after.assemblyMotionPlacements).toBe(before.assemblyMotionPlacements);
    expect(after.assemblyOccurrenceDrives).toBe(before.assemblyOccurrenceDrives);
  });
});
