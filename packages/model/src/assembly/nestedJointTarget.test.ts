/** 部分組立の中の部品を相手にするジョイント(組立の版 36)を、中を解いた後の位置で解く。 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import type { SubShapeRef } from '../geometry/subShapeRef.js';
import type { SolidBody } from '../kernelBridge.js';
import { appendSolid, createEmptyPartDocument, createPrimitiveFeature } from '../part/createPartDocument.js';
import type { Vec3 } from '../sketch/vec3.js';
import { removeComponent } from './assemblyEdit.js';
import { resolveMateTarget } from './constraints/mateTargets.js';
import { createAssemblyDocument } from './createAssemblyDocument.js';
import { mateTargetForOccurrence, nestedMateTargetRoots, usesNestedMateTarget, usesNestedOccurrence } from './nestedMateTargets.js';
import { EMPTY_PART_LIBRARY, type PartLibrary } from './partLibrary.js';
import { IDENTITY_QUATERNION } from './placementMath.js';
import { rematchReplacedOccurrence } from './replaceComponent.js';
import { resolveConstrainedAssembly } from './resolveConstrainedAssembly.js';
import type { AssemblyComponent, AssemblyDocument, ComponentSource, Joint, MateTarget } from './types.js';

const PART: ComponentSource = { kind: 'part', partRef: 'part-1' };
const UNIT: ComponentSource = { kind: 'subAssembly', assemblyRef: 'unit' };
/** 部品の中の (0, 0, 10) の頂点。 */
const TIP: SubShapeRef = { bodyFeatureId: 'body', index: 0, fingerprint: { kind: 'vertex', position: [0, 0, 10] } };
const BODY: SolidBody = {
  featureId: 'body', volume: 1000, isValid: true, faces: [], edges: [], threadMarks: [],
  vertices: [{ index: 0, position: [0, 0, 10] }],
  mesh: { positions: new Float32Array([-10, -10, -10, 10, 10, 10]), normals: new Float32Array(), indices: new Uint32Array(),
    edgePositions: new Float32Array(), triangleCount: 0 },
};

function component(id: string, source: ComponentSource, position: Vec3, fixed = false): AssemblyComponent {
  return { id, name: id, source, fixed, visible: true, suppressed: false, placement: { rotation: IDENTITY_QUATERNION, position: [
    expressionValueFromNumber(position[0]), expressionValueFromNumber(position[1]), expressionValueFromNumber(position[2])] } };
}

const origin = (componentId: string): MateTarget => ({ kind: 'origin', componentId, element: 'origin' });
const nestedTip = mateTargetForOccurrence(['unit-1', 'leaf'], TIP);
/** 固定した台の原点と、部分組立の中の部品の頂点を球の関節でつなぐ。 */
const BALL: Joint = { id: 'joint-1', name: 'joint-1', kind: 'ball', a: origin('base'), b: nestedTip,
  minValue: null, maxValue: null, suppressed: false };
const ROOT: AssemblyDocument = { ...createAssemblyDocument('root'), joints: [BALL],
  components: [component('base', PART, [0, 0, 0], true), component('unit-1', UNIT, [40, 0, 0])] };

/** 固定した受け(原点)に、離して置いた部品の原点を一致させる部分組立。解くと部品は受けに重なる。 */
function library(): PartLibrary {
  const unit: AssemblyDocument = { ...createAssemblyDocument('unit'),
    components: [component('anchor', PART, [0, 0, 0], true), component('leaf', PART, [5, 7, 0])],
    mates: [{ id: 'inner', name: 'inner', kind: 'coincident', a: origin('leaf'), b: origin('anchor'), flipped: false, suppressed: false }] };
  const empty = createEmptyPartDocument();
  const part = appendSolid(empty, { ...createPrimitiveFeature(empty, 'box'), id: 'body' });
  return { ...EMPTY_PART_LIBRARY, parts: new Map([['part-1', part]]), assemblies: new Map([['unit', unit]]) };
}

describe('部分組立の中の部品を相手にするジョイント', () => {
  it('中の合致で動いた後の位置を、相手の位置に合わせて部分組立ごと動かす', () => {
    const parts = library();
    const solved = resolveConstrainedAssembly(ROOT, new Map([['part-1', [BODY]]]), { library: parts, subAssemblies: parts.assemblies });
    if (!solved.ok) throw new Error(`the constrained assembly was refused: ${solved.reason}`);
    const tip = resolveMateTarget(nestedTip, solved.resolved);
    if (!tip.ok) throw new Error(tip.message);
    for (const axis of [0, 1, 2] as const) expect(tip.target.point[axis]).toBeCloseTo(0, 6);
  });

  it('先に中を解く部分組立と保存の版に、抑制していないジョイントの相手を数える', () => {
    expect([...nestedMateTargetRoots(ROOT)]).toEqual(['unit-1']);
    const suppressed: AssemblyDocument = { ...ROOT, joints: [{ ...BALL, suppressed: true }] };
    expect(nestedMateTargetRoots(suppressed).size).toBe(0);
    // 抑制したジョイントも保存されるので、保存の版は上がる。
    expect(usesNestedOccurrence(suppressed)).toBe(true);
    expect(usesNestedMateTarget(ROOT)).toBe(false);
    expect(usesNestedOccurrence({ ...ROOT, joints: [{ ...BALL, b: origin('unit-1') }] })).toBe(false);
  });

  it('中の部品を差し替えるとジョイントの相手を選び直し、部分組立を消すとジョイントも消える', () => {
    const result = rematchReplacedOccurrence(ROOT, ['unit-1', 'leaf'], { bodies: [{ ...BODY, featureId: 'body-2' }] });
    expect(result).toMatchObject({ matchedCount: 1, unmatchedCount: 0, unresolvedIds: [] });
    expect(result.document.joints[0].b).toMatchObject({ componentId: 'unit-1', path: ['leaf'], ref: { bodyFeatureId: 'body-2' } });
    expect(removeComponent(ROOT, 'unit-1').joints).toEqual([]);
  });
});
