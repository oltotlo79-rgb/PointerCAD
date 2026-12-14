import { describe, expect, it } from 'vitest';
import { createAssemblyDocument } from '../createAssemblyDocument.js';
import type { RigidPlacement } from '../placementMath.js';
import type { AssemblyDocument, Joint } from '../types.js';
import type { CrossLevelGearCoupling } from './crossLevelGear.js';
import { movedCrossLevelParentJoints } from './crossLevelGearFollow.js';

// 噛み合いの連動を外した後の基準の関節(supportedSpurGearMesh.ts が作る形)を、段をまたぐ歯車の親にした組立。
const datumJoint: Joint = { id: 'joint-1', name: '歯車1', kind: 'revolute',
  a: { kind: 'origin', componentId: 'gear', element: 'z' },
  b: { kind: 'origin', componentId: 'joint-datum-1', element: 'z' }, fixedDatumId: 'joint-datum-1',
  minValue: null, maxValue: null, suppressed: false };
const document: AssemblyDocument = { ...createAssemblyDocument('組立'), joints: [datumJoint] };
const coupling: CrossLevelGearCoupling = { id: 'cross-1', parentJointId: 'joint-1',
  child: { path: ['sub'], jointId: 'joint-1' }, ratio: 2, phaseDeg: 0 };
/** z 軸まわりに angle(ラジアン)回した置き場所。四元数は [x, y, z, w]。 */
const turned = (angle: number): RigidPlacement => ({ position: [10, 20, 0], rotation: [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)] });

describe('段をまたぐ歯車の親が基準の関節の時の「動いた」の判定', () => {
  it('部品が回っていなければ、基準の側に置き場所が無くても動いたと数えない', () => {
    expect(movedCrossLevelParentJoints(document, [coupling], new Map([['gear', turned(0.5)]]),
      new Map([['gear', turned(0.5)]]))).toEqual([]);
  });

  it('部品が基準のまわりに回れば、動いたと数える', () => {
    expect(movedCrossLevelParentJoints(document, [coupling], new Map([['gear', turned(0)]]),
      new Map([['gear', turned(0.5)]]))).toEqual(['joint-1']);
  });

  it('部品の置き場所が欠けた時は、何も仮定せず動いたと数える', () => {
    expect(movedCrossLevelParentJoints(document, [coupling], new Map([['gear', turned(0)]]), new Map())).toEqual(['joint-1']);
  });
});
