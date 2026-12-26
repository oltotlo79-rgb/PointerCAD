/** 部分組立の中の部品を相手にする根のジョイントの枠が、中だけの動きの分だけ動く(組立の版 36)。 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import { appendSolid, createEmptyPartDocument, createPrimitiveFeature } from '../../part/createPartDocument.js';
import type { Vec3 } from '../../sketch/vec3.js';
import { createAssemblyDocument } from '../createAssemblyDocument.js';
import { mateTargetForOccurrence } from '../nestedMateTargets.js';
import { EMPTY_PART_LIBRARY } from '../partLibrary.js';
import type { RigidPlacement } from '../placementMath.js';
import { resolveAssembly, type ResolvedAssembly } from '../resolveAssembly.js';
import type { AssemblyComponent, AssemblyDocument, ComponentSource, Joint, MateTarget } from '../types.js';
import { drivenJointFrames } from './drivenJointFrames.js';
import { createJointFrame, type JointFrame, type JointFramePair } from './jointFrames.js';

const PART: ComponentSource = { kind: 'part', partRef: 'part-1' };
function component(id: string, source: ComponentSource, x: number): AssemblyComponent {
  return { id, name: id, source, fixed: false, visible: true, suppressed: false, placement: { rotation: [0, 0, 0, 1],
    position: [expressionValueFromNumber(x), expressionValueFromNumber(0), expressionValueFromNumber(0)] } };
}
const origin = (componentId: string): MateTarget => ({ kind: 'origin', componentId, element: 'z' });
const LEAF = mateTargetForOccurrence(['unit-1', 'leaf'], { bodyFeatureId: 'body', index: 0,
  fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1, position: [1, 0, 3], axis: [0, 0, 1], radius: null } });
const joint = (id: string, a: MateTarget): Joint =>
  ({ id, name: id, kind: 'cylindrical', a, b: origin('base'), minValue: null, maxValue: null, suppressed: false });

/** 部分組立 unit-1 は x = 10 に置く。中の部品 leaf は、部分組立の原点に在る。 */
const UNITS = new Map([['unit', { ...createAssemblyDocument('unit'), components: [component('leaf', PART, 0)] }]]);
const ROOT: AssemblyDocument = { ...createAssemblyDocument('root'), joints: [joint('nested', LEAF), joint('root', origin('unit-1'))],
  components: [component('base', PART, 0), component('unit-1', { kind: 'subAssembly', assemblyRef: 'unit' }, 10)] };

function resolved(): ResolvedAssembly {
  const part = createEmptyPartDocument();
  const parts = new Map([['part-1', appendSolid(part, { ...createPrimitiveFeature(part, 'box'), id: 'body' })]]);
  return resolveAssembly(ROOT, { library: { ...EMPTY_PART_LIBRARY, parts, assemblies: UNITS }, subAssemblies: UNITS });
}
/** 中の部品 leaf だけを、世界の `placement` へ動かした物。 */
function driven(solved: ResolvedAssembly, placement: RigidPlacement): ResolvedAssembly {
  const nested = solved.subAssemblies?.get('unit-1');
  if (nested === undefined) throw new Error('部分組立が必要');
  const placements = new Map([...nested.resolved.placements, ['leaf', placement] as const]);
  return { ...solved, subAssemblies: new Map([['unit-1', { ...nested, resolved: { ...nested.resolved, placements } }]]) };
}
function frame(at: Vec3): JointFrame {
  const made = createJointFrame(at, [0, 0, 1]);
  if (made === null) throw new Error('枠が必要');
  return made;
}
const FRAMES: ReadonlyMap<string, JointFramePair> = new Map([
  ['nested', { a: frame([1, 0, 3]), b: frame([0, 0, 0]) }], ['root', { a: frame([0, 0, 0]), b: frame([0, 0, 0]) }]]);

describe('部分組立の中だけの動きの間の、根のジョイントの枠', () => {
  it('中の部品の端だけが、部分組立から見た動きの分だけ動く', () => {
    const solved = resolved();
    // 部分組立の原点の周りに +Z で 90 度回し、5 上げる。(1, 0, 3) は (0, 1, 8) へ行く。
    const moved = drivenJointFrames(ROOT, solved, driven(solved, { position: [10, 0, 5], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] }), FRAMES);
    const pair = moved.get('nested');
    if (pair === undefined) throw new Error('ジョイントの枠が必要');
    const expected: Vec3 = [0, 1, 8];
    for (const axis of [0, 1, 2] as const) expect(pair.a.origin[axis]).toBeCloseTo(expected[axis], 9);
    expect(pair.a.z[2]).toBeCloseTo(1, 9);
    expect(pair.b).toBe(FRAMES.get('nested')?.b);
    expect(moved.get('root')).toBe(FRAMES.get('root'));
  });

  it('中の部品が動いていなければ、渡した枠をそのまま返す', () => {
    const solved = resolved();
    expect(drivenJointFrames(ROOT, solved, driven(solved, { position: [10, 0, 0], rotation: [0, 0, 0, 1] }), FRAMES)).toBe(FRAMES);
  });
});
