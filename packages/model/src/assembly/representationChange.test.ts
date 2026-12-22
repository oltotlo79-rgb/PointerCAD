import { expressionValueFromNumber } from '@pointercad/expression';
import { beforeAll, describe, expect, it } from 'vitest';

import type { SolidBody } from '../kernelBridge.js';
import type { SubShapeRef } from '../geometry/subShapeRef.js';
import { withRepresentationValue } from './catalog/lengthOption.js';
import { PRODUCT_CATALOG_REGISTRY } from './catalog/registry.js';
import { createCatalogItemSource } from './catalog/source.js';
import { createAssemblyDocument, DEFAULT_COMPONENT_PLACEMENT } from './createAssemblyDocument.js';
import type { ContextReferenceLink } from './contextReference.js';
import type { BoltedJointRecord } from './fastening/boltedJointEdit.js';
import {
  componentRepresentation, planRepresentationChange, representationChanges, splitRepresentationChanges,
} from './representationChange.js';
import type { StandardPartSource } from './resolveAssembly.js';
import type {
  AssemblyComponent, AssemblyDocument, ComponentSource, Joint, JointOccurrenceConnection, Mate, MateTarget, OccurrenceBodyWeld,
} from './types.js';

// 族の id は registry の族の表(hexBoltMain.ts・socketHeadCapScrew.ts)。行と長さは族の最初の行と既定の長さ(値を推し量らない)。
const HEX = 'hex-bolt-main';
const SOCKET = 'socket-head-cap-screw';

beforeAll(async () => { await PRODUCT_CATALOG_REGISTRY.ensure([HEX, SOCKET]); });

function boltSource(familyId: string, representation?: 'modeled' | 'simplified'): StandardPartSource {
  const family = PRODUCT_CATALOG_REGISTRY.loaded(familyId);
  const row = family?.rows[0];
  if (family === undefined || row === undefined) throw new Error(`fixture: ${familyId}`);
  return createCatalogItemSource(family, row, representation === undefined ? {} : withRepresentationValue({}, representation));
}

function component(id: string, source: ComponentSource): AssemblyComponent {
  return { id, name: id, source, placement: DEFAULT_COMPONENT_PLACEMENT, fixed: false, visible: true, suppressed: false };
}

// 面の指紋と、それに合う形(replaceComponent.test.ts の faceRef・body と同じ作り)。
function faceRef(): SubShapeRef {
  return {
    bodyFeatureId: 'solid-1', index: 0,
    fingerprint: { kind: 'face', surfaceKind: 'plane', area: 100, position: [5, 5, 0], axis: [0, 0, 1], radius: null },
  };
}

function body(includeFace = true): SolidBody {
  return {
    featureId: 'solid-1', volume: 1000, area: 600, bodyKind: 'solid', isValid: true,
    mesh: {
      positions: new Float32Array([0, 0, 0, 10, 10, 10]), normals: new Float32Array(6),
      indices: new Uint32Array(), edgePositions: new Float32Array(), triangleCount: 1,
    },
    faces: includeFace ? [{
      index: 0, surfaceKind: 'plane', area: 100, centroid: [5, 5, 0],
      axis: [0, 0, 1], radius: null, triangleOffset: 0, triangleCount: 1,
    }] : [],
    edges: [], vertices: [], threadMarks: [],
  };
}

const face = (componentId: string): MateTarget => ({ kind: 'subShape', componentId, ref: faceRef() });
const origin = (componentId: string): MateTarget => ({ kind: 'origin', componentId, element: 'origin' });

function mate(id: string, a: MateTarget, b: MateTarget): Mate {
  return { id, name: id, kind: 'coincident', a, b, value: expressionValueFromNumber(0), flipped: false, suppressed: false };
}

function joint(id: string, a: MateTarget, b: MateTarget): Joint {
  return { id, name: id, kind: 'revolute', a, b, minValue: null, maxValue: null, suppressed: false };
}

// 記録の形は types.ts・boltedJointEdit.ts:35-50・contextReference.ts:28-40 のまま(選んだ面は faceRef)。
function boltedJoint(first: string, second: string, componentIds: readonly string[]): BoltedJointRecord {
  const pick = (componentId: string) => ({ componentId, holeFeatureId: 'hole-1', holeFace: faceRef(), matingFace: faceRef() });
  return { id: 'bolted-1', first: pick(first), second: pick(second), componentIds,
    choices: { dimensionSeries: 'annexJA', headWashers: [], nutWashers: [] } };
}

function contextReference(sourceComponentId: string, targetComponentId: string): ContextReferenceLink {
  return { id: 'ctx-1', targetComponentId, targetReferenceId: 'ref-1', sourceComponentId, source: faceRef() };
}

function weld(firstPath: readonly [string], secondPath: readonly [string], onBody: boolean): JointOccurrenceConnection {
  const edge: SubShapeRef = { bodyFeatureId: 'solid-1', index: 0, fingerprint: { kind: 'edge', curveKind: 'line', length: 10,
    position: [0, 0, 0], axis: [1, 0, 0], radius: null } };
  const connection: JointOccurrenceConnection = { kind: 'weld', firstPath, secondPath, componentIds: [] };
  const bodyWeld: OccurrenceBodyWeld = { shape: 'straight', firstFace: faceRef(), edge,
    secondFace: { ...faceRef(), bodyFeatureId: 'solid-2' } };
  return onBody ? { ...connection, bodyWeld } : connection;
}

/** 省いた形のボルト 2 本(六角・六角穴付き)、実際の形の六角穴付き 1 本、部品 1 つ。座面の合致はボルトと部品の間。 */
function document(): AssemblyDocument {
  return {
    ...createAssemblyDocument('組立1'),
    components: [
      component('bolt-1', boltSource(HEX)),
      component('bolt-2', boltSource(SOCKET)),
      component('bolt-3', boltSource(SOCKET, 'modeled')),
      component('plate', { kind: 'part', partRef: 'part-1' }),
    ],
    mates: [mate('mate-1', face('bolt-1'), origin('plate')), mate('mate-2', face('bolt-1'), face('bolt-2'))],
  };
}

describe('置いた部品の形の表し方を替える(X-15c)', () => {
  it('今の表し方は、保存に欄が無ければ族の既定(ねじ山を持つ族は省いた形)。欄の無い部品は null', () => {
    const [bolt1, , bolt3, plate] = document().components;
    if (bolt1 === undefined || bolt3 === undefined || plate === undefined) throw new Error('fixture');
    expect(componentRepresentation(bolt1)).toBe('simplified');
    expect(componentRepresentation(bolt3)).toBe('modeled');
    expect(componentRepresentation(plate)).toBeNull();
  });

  it('組立の全部を実際の形にすると、省いた形の部品の欄だけが替わり、ほかの欄・部品・既に実際の形の部品は替わらない', () => {
    const changes = representationChanges(document(), null, 'modeled');
    expect(changes.map(({ componentId }) => componentId)).toEqual(['bolt-1', 'bolt-2']);
    expect(changes[0]?.source).toEqual(boltSource(HEX, 'modeled'));
    expect(changes[0]?.source.options).toEqual({ ...boltSource(HEX).options, representation: 'modeled' });
  });

  it('省いた形へ戻すと欄を書き出さず、欄を足す前と同じ保存の元になる(保存のバイトが変わらない)', () => {
    const changes = representationChanges(document(), null, 'simplified');
    expect(changes.map(({ componentId }) => componentId)).toEqual(['bolt-3']);
    expect(changes[0]?.source).toEqual(boltSource(SOCKET));
    expect(Object.hasOwn(changes[0]?.source.options ?? {}, 'representation')).toBe(false);
  });

  it('選んだ部品だけを替える。替える物が無ければ空', () => {
    expect(representationChanges(document(), ['bolt-2'], 'modeled').map(({ componentId }) => componentId)).toEqual(['bolt-2']);
    expect(representationChanges(document(), ['bolt-3', 'plate'], 'modeled')).toEqual([]);
  });

  it('座面の合致は新しい形の上で選び直し、部品の id・名前・位置は変えない。2 本をつなぐ合致は 1 本と数える', () => {
    const before = document();
    const changes = representationChanges(before, null, 'modeled');
    const plan = planRepresentationChange(before, changes, [{ bodies: [body()] }, { bodies: [body()] }]);
    expect(plan).toMatchObject({ componentId: 'bolt-1', affectedCount: 2, matchedCount: 2, unmatchedCount: 0, unresolvedIds: [] });
    expect(plan?.after.components.map(({ id, name, placement }) => ({ id, name, placement })))
      .toEqual(before.components.map(({ id, name, placement }) => ({ id, name, placement })));
    expect(plan?.after.components.map(({ source }) => source))
      .toEqual([changes[0]?.source, changes[1]?.source, before.components[2]?.source, before.components[3]?.source]);
    expect(plan?.after.mates.map(({ id }) => id)).toEqual(['mate-1', 'mate-2']);
  });

  it('選び直せない参照は消さずに古い指紋のまま残し、確かめの数に出す', () => {
    const before = document();
    const changes = representationChanges(before, ['bolt-1'], 'modeled');
    const plan = planRepresentationChange(before, changes, [{ bodies: [body(false)] }]);
    expect(plan).toMatchObject({ affectedCount: 2, matchedCount: 0, unmatchedCount: 2, unresolvedIds: ['mate-1', 'mate-2'] });
    expect(plan?.after.mates).toEqual(before.mates);
    expect(before.components[0]?.source).toEqual(boltSource(HEX));
  });

  it('面などの指紋を持つ記録の種類ごとに、指される部品だけを残す(ボルト締結の穴・アセンブリの中の参照の元・すみ肉溶接の配置)', () => {
    const before = document();
    const changes = representationChanges(before, null, 'modeled');
    const ids = (list: readonly { readonly componentId: string }[]): readonly string[] => list.map(({ componentId }) => componentId);
    const cases: readonly (readonly [AssemblyDocument, string])[] = [
      [{ ...before, boltedJoints: [boltedJoint('bolt-2', 'plate', [])] }, 'boltedJoint'],
      [{ ...before, contextReferences: [contextReference('bolt-2', 'plate')] }, 'contextReference'],
      // 溶接の 2 つの道は別の部品を指す(片方の道の照らしを外すと、どちらかの組が落ちる)。
      [{ ...before, jointOccurrenceConnections: [weld(['bolt-2'], ['plate'], true)] }, 'weld'],
      [{ ...before, jointOccurrenceConnections: [weld(['plate'], ['bolt-2'], true)] }, 'weld'],
    ];
    for (const [linked, kind] of cases) {
      const split = splitRepresentationChanges(linked, changes);
      expect([ids(split.free), ids(split.held), split.kinds]).toEqual([['bolt-1'], ['bolt-2'], [kind]]);
    }
    const all = splitRepresentationChanges({ ...before, boltedJoints: [boltedJoint('plate', 'bolt-1', [])],
      contextReferences: [contextReference('bolt-2', 'plate')] }, changes);
    expect([ids(all.free), ids(all.held), all.kinds]).toEqual([[], ['bolt-1', 'bolt-2'], ['boltedJoint', 'contextReference']]);
  });

  it('部品の id だけを持つ記録(締結・溶接が足した部品・参照の先・分解の段・手動の直交・合致・ジョイント)は数えない', () => {
    const before = document();
    const changes = representationChanges(before, null, 'modeled');
    const idOnly: AssemblyDocument = {
      ...before,
      joints: [joint('joint-1', face('bolt-1'), face('bolt-2'))],
      boltedJoints: [boltedJoint('plate', 'plate', ['bolt-1', 'bolt-2'])],
      contextReferences: [contextReference('plate', 'bolt-1')],
      jointOccurrenceConnections: [weld(['bolt-1'], ['bolt-2'], false), { ...weld(['plate'], ['plate'], true), componentIds: ['bolt-2'] }],
      manualOrthogonalJoints: [{ through: { componentId: 'bolt-1', end: 'start', setback: 1 },
        inserted: { componentId: 'bolt-2', end: 'end', setback: 1 } }],
      presentation: [{
        id: 'step-1', name: 'step-1', start: 0, end: 1,
        body: { kind: 'explode', componentIds: ['bolt-1', 'bolt-2'], direction: { kind: 'world', axis: 'z' },
          distance: expressionValueFromNumber(10) },
      }],
    };
    expect(splitRepresentationChanges(idOnly, changes)).toEqual({ free: changes, held: [], kinds: [] });
  });

  it('組立の全部を替える時は、指されていない部品だけの計画になり、指されている部品の元と参照は替わらない', () => {
    const before = { ...document(), contextReferences: [contextReference('bolt-2', 'plate')] };
    const { free, held } = splitRepresentationChanges(before, representationChanges(before, null, 'modeled'));
    const plan = planRepresentationChange(before, free, [{ bodies: [body()] }]);
    expect([free.length, held.length]).toEqual([1, 1]);
    expect(plan?.after.components.map(({ source }) => source))
      .toEqual([free[0]?.source, before.components[1]?.source, before.components[2]?.source, before.components[3]?.source]);
    expect(plan?.after.contextReferences).toEqual(before.contextReferences);
  });

  it('形の数が替える部品の数と合わない・替える部品が無い時は計画を作らない', () => {
    const before = document();
    expect(planRepresentationChange(before, representationChanges(before, null, 'modeled'), [{ bodies: [body()] }])).toBeNull();
    expect(planRepresentationChange(before, [], [])).toBeNull();
  });
});
