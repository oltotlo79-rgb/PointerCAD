/*
 * 共締めの計画が置くボルト・ナットの形の表し方(X-15e)。指定なしと省いた形は今までの保存の形、実際の形の時だけ両方に欄を書く。
 * 板と穴の作りは planBoltedJoint.test.ts の通し穴どうしの共締めと同じ(期待は欄の有無だけで、長さや位置は今の検査に任せる)。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import { addComponent, createComponentFor } from '../assemblyEdit.js';
import { createAssemblyDocument } from '../createAssemblyDocument.js';
import type { AssemblyDocument, Placement } from '../types.js';
import type { Vec3 } from '../../sketch/vec3.js';
import { planBoltedJoint } from './planBoltedJoint.js';
import type { BoltedJointRequest, FasteningHoleSelection, FasteningHoleSpec } from './types.js';

const REVISIONS = new Map([['plateA', 'rev-a'], ['plateB', 'rev-b']]);
const ORIGIN: Placement = { position: [expressionValueFromNumber(0), expressionValueFromNumber(0), expressionValueFromNumber(0)],
  rotation: [0, 0, 0, 1] };

function assembly(): AssemblyDocument {
  let document = createAssemblyDocument('組立1');
  document = addComponent(document, createComponentFor(document, { kind: 'part', partRef: 'plateA' }, { placement: ORIGIN, partName: '板A' }));
  return addComponent(document, createComponentFor(document, { kind: 'part', partRef: 'plateB' }, { placement: ORIGIN, partName: '板B' }));
}

function selection(componentId: string, partRef: string, hole: FasteningHoleSpec, into: Vec3): FasteningHoleSelection {
  return {
    componentId, sourceKey: `part:${partRef}@${REVISIONS.get(partRef) ?? ''}`, holeFeatureId: 'hole-1',
    matingFace: { bodyFeatureId: 'extrude-1', index: 0, fingerprint: {
      kind: 'face', surfaceKind: 'plane', area: 100, position: [0, 0, 0], axis: into, radius: null } },
    hole, axisOrigin: [0, 0, 0], axisDirection: into, matingFaceNormal: [-into[0], -into[1], -into[2]],
  };
}

function request(representation?: 'modeled' | 'simplified'): BoltedJointRequest {
  return {
    first: selection('component-1', 'plateA', { kind: 'clearance', diameter: 9, length: 10 }, [0, 0, -1]),
    second: selection('component-2', 'plateB', { kind: 'clearance', diameter: 9, length: 12 }, [0, 0, 1]),
    dimensionSeries: 'annexJA', explicitBolt: { nominal: 'M8', threadSeries: 'coarse' },
    minimumProtrusion: 0, headWashers: [], nutWashers: [],
    lengthAvailability: [{ boltRowKey: 'JIS-B-1180:2014:M8:P1.25:annexJA', lengths: [20, 25, 30, 35, 40],
      basis: 'perDiameterEvidence', verified: true, source: 'test fixture (not a JIS value)' }],
    ...(representation === undefined ? {} : { representation }),
  };
}

function operationOptions(representation?: 'modeled' | 'simplified'): readonly Readonly<Record<string, string>>[] {
  const result = planBoltedJoint(assembly(), request(representation), REVISIONS);
  if (!result.ok) throw new Error(JSON.stringify(result.rejections));
  return result.plan.operations.map((operation) => operation.options);
}

describe('共締めの計画の形の表し方', () => {
  it('指定なしと省いた形は欄を書かず、実際の形はボルトとナットの両方に欄を書く', () => {
    const plain = operationOptions();
    expect(plain).toHaveLength(2);
    expect(plain.some((options) => 'representation' in options)).toBe(false);
    expect(operationOptions('simplified')).toEqual(plain);
    expect(operationOptions('modeled')).toEqual(plain.map((options) => ({ ...options, representation: 'modeled' })));
  });
});
