/**
 * 合致・寸法のほかで部分組立の中の部品を指す記録(ジョイント・ベルトとチェーンの輪・作業面の結び付け・部品の固定)の保存。
 * 使った組立だけが版 36 を名乗り、使わない組立の版とバイトは変わらない。
 */
import {
  createAssemblyDocument, neutralWorkerPose, type AssemblyComponent, type AssemblyDocument, type ComponentSource,
  type ContextReferenceLink, type DriveRecord, type DriveRecordMember, type Joint, type Mate, type MateTarget, type SubShapeRef,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { readAssemblyDocument, writeAssemblyDocument } from './assemblyJson.js';

const FACE: SubShapeRef = { bodyFeatureId: 'box-1', index: 0,
  fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1, position: [0, 0, 0], axis: [0, 0, 1], radius: null },
  origin: { version: 1, shapeKind: 'face', identity: { kind: 'box-face', featureId: 'box-1', role: 'top' } } };
const NESTED: MateTarget = { kind: 'subShape', componentId: 'component-1', path: ['row/1', 'leaf'], ref: FACE };
const BASE_AXIS: MateTarget = { kind: 'origin', componentId: 'component-2', element: 'z' };
const ZERO = { source: '0', value: 0, display: '0' };

function component(id: string, source: ComponentSource): AssemblyComponent {
  return { id, name: `${id}:1`, source, placement: { position: [ZERO, ZERO, ZERO], rotation: [0, 0, 0, 1] },
    fixed: false, visible: true, suppressed: false };
}

const UNIT = component('component-1', { kind: 'subAssembly', assemblyRef: 'unit' });
const PLATE = component('component-2', { kind: 'part', partRef: 'part-1' });
const BASE: AssemblyDocument = { ...createAssemblyDocument('組立'), components: [UNIT, PLATE] };

const JOINT: Joint = { id: 'joint-1', name: 'ジョイント1', kind: 'revolute', a: NESTED, b: BASE_AXIS,
  minValue: null, maxValue: null, suppressed: false };
const ATTACHED: AssemblyDocument = { ...BASE, components: [UNIT, { ...PLATE, attachedTo: { path: ['component-1', 'row/1', 'leaf'],
  placement: { position: [ZERO, { source: '12.5', value: 12.5, display: '12.5' }, ZERO], rotation: [0, 0, 0, 1] } } }] };

function driven(...members: readonly DriveRecordMember[]): AssemblyDocument {
  const drive: DriveRecord = { id: 'drive-1', kind: 'timingBelt', members, designation: { profile: 'profile-a', width: 'width-a' },
    selection: 100, componentIds: ['belt-1'] };
  return { ...BASE, drives: [drive] };
}

/** 板 component-2 の作図面を、部分組立の中の部品の面に結び付ける。 */
function linked(change: Partial<ContextReferenceLink> = {}): AssemblyDocument {
  return { ...BASE, contextReferences: [{ id: 'link-1', targetComponentId: 'component-2', targetReferenceId: 'plane-1',
    sourceComponentId: 'component-1', sourcePath: ['row/1', 'leaf'], source: FACE,
    plane: { targetPartRef: 'part-1', targetPartId: 'plate', sourcePartRef: 'part-2', sourcePartId: 'base', pointIds: ['p1', 'p2', 'p3'] },
    ...change }] };
}

const write = (document: AssemblyDocument): string => writeAssemblyDocument(document, { savedAt: '2026-12-22T00:00:00.000Z' });

function reopened(text: string): AssemblyDocument {
  const result = readAssemblyDocument(text);
  if (!result.ok) throw new Error(result.error.message);
  return result.document;
}

/** 保存の版だけを書き替えた文字列(封筒と文書の両方)。 */
function declared(text: string, version: number): string {
  return text.replace('"schema": 36', `"schema": ${String(version)}`).replace('"schemaVersion": 36', `"schemaVersion": ${String(version)}`);
}

function expectRefusedAt(text: string, field: string): void {
  const result = readAssemblyDocument(text);
  if (result.ok) throw new Error('the assembly was accepted');
  expect(result.error.message).toContain(field);
}

const USES: readonly (readonly [string, AssemblyDocument, string])[] = [
  ['ジョイントの相手', { ...BASE, joints: [JOINT] }, 'document.joints[0].a.path'],
  ['2 本目のジョイントの 2 つ目の相手', { ...BASE, joints: [{ ...JOINT, a: { ...BASE_AXIS, componentId: 'component-1' } },
    { ...JOINT, id: 'joint-2', a: BASE_AXIS, b: NESTED }] }, 'document.joints[1].b.path'],
  ['ベルトの輪', driven({ componentId: 'component-1', path: ['row/1', 'leaf'] }, { componentId: 'component-2' }), 'document.drives[0].members[0].path'],
  ['作業面の結び付けの元', linked(), 'document.contextReferences[0].sourcePath'],
  ['作業面の結び付けの先', linked({ targetComponentId: 'component-1', targetPath: ['other'] }), 'document.contextReferences[0].targetPath'],
  ['部品の固定', ATTACHED, 'document.components[1].attachedTo'],
];

describe('部分組立の中の部品を指す記録の保存(組立の版 36)', () => {
  it.each(USES)('%sを版 36 で書き、開き直して同じ記録と同じバイトに戻る', (_name, document) => {
    const text = write(document);
    expect(JSON.parse(text)).toMatchObject({ schema: 36, document: { schemaVersion: 36 } });
    const read = reopened(text);
    expect(read).toEqual({ ...document, schemaVersion: 36 });
    expect(write(read)).toBe(text);
  });

  it.each(USES)('%sが在る版 35 の組立は、読まずに断る', (_name, document, field) => {
    expectRefusedAt(declared(write(document), 35), field);
  });

  it('中の部品を指す記録を外して書くと、元の版とバイトに戻る', () => {
    const plain = write(BASE);
    expect(JSON.parse(plain)).toMatchObject({ schema: 22, document: { schemaVersion: 22 } });
    expect(write({ ...reopened(write({ ...BASE, joints: [JOINT] })), joints: [] })).toBe(plain);
    expect(write({ ...reopened(write(ATTACHED)), components: BASE.components })).toBe(plain);
  });

  it('合致だけが中の部品を指す組立は版 35 のまま、ジョイントも指すと版 36 になる', () => {
    const mate: Mate = { id: 'mate-1', name: '合致1', kind: 'coincident', a: NESTED,
      b: { kind: 'origin', componentId: 'component-2', element: 'xy' }, flipped: false, suppressed: false };
    expect(reopened(write({ ...BASE, mates: [mate] })).schemaVersion).toBe(35);
    expect(reopened(write({ ...BASE, mates: [mate], joints: [JOINT] }))).toMatchObject({ schemaVersion: 36, mates: [mate], joints: [JOINT] });
  });

  it('作業員も置いた組立は、作業員を除いた版も 36 で読む', () => {
    const workerPoses = [{ id: 'worker-1', pose: neutralWorkerPose(1000) }];
    const text = write({ ...BASE, joints: [JOINT], workerPoses });
    expect(JSON.parse(text)).toMatchObject({ schema: 36, workerBaseSchemaVersion: 36 });
    expect(reopened(text)).toMatchObject({ schemaVersion: 36, joints: [JOINT], workerPoses });
  });
});

describe('部分組立の中の部品を指す記録の確かめ', () => {
  it('同じ部分組立の中の別の部品どうしにベルトを掛けられ、道の全体が同じ部品は断る', () => {
    const document = driven({ componentId: 'component-1', path: ['row/1', 'leaf'] }, { componentId: 'component-1', path: ['row/2', 'leaf'] });
    expect(reopened(write(document)).drives).toEqual(document.drives);
    const twice: DriveRecordMember = { componentId: 'component-1', path: ['row/1', 'leaf'] };
    expect(() => write(driven(twice, twice))).toThrow(RangeError);
  });

  it('原点の軸を選んだ輪は、輪の道の先の部品の原点の軸として往復する', () => {
    const document = driven({ componentId: 'component-1', path: ['row/1', 'leaf'], size: { type: 'toothedPulley', toothCount: 20, pitch: 5 },
      axis: { kind: 'origin', componentId: 'component-1', element: 'z' } }, { componentId: 'component-2' });
    expect(reopened(write(document)).drives).toEqual(document.drives);
  });

  it('輪の軸の道が、輪の部品の道と違う記録は書かない', () => {
    expect(() => write(driven({ componentId: 'component-1', path: ['row/2', 'leaf'], axis: NESTED }, { componentId: 'component-2' })))
      .toThrow(RangeError);
  });

  it('道を持つ結び付けは、平面の結び付けだけを受ける', () => {
    const point = JSON.stringify(JSON.parse(write(linked()), (key: string, item: unknown): unknown => key === 'plane' ? undefined : item));
    expectRefusedAt(point, 'document.contextReferences[0].plane');
  });

  it('部分組立の中の部品を通って部品の単位で循環する結び付けは、輪を閉じる 1 本だけを外して開く', () => {
    const back: ContextReferenceLink = { id: 'link-2', targetComponentId: 'component-1', targetPath: ['row/1', 'leaf'],
      targetReferenceId: 'plane-1', sourceComponentId: 'component-2', source: FACE,
      plane: { targetPartRef: 'part-2', targetPartId: 'base', sourcePartRef: 'part-1', sourcePartId: 'plate', pointIds: ['p1', 'p2', 'p3'] } };
    const kept = linked().contextReferences ?? [];
    expect(readAssemblyDocument(write({ ...linked(), contextReferences: [...kept, back] }))).toMatchObject({ ok: true,
      document: { schemaVersion: 36, contextReferences: kept },
      detachedPlaneLinks: [{ componentName: 'component-1:1', targetReferenceId: 'plane-1', targetPartId: 'base', partRefs: ['part-2'] }] });
  });

  it('同じ部分組立の中の別の部品どうしの結び付けは残り、端の部分組立が部品に替わった物と、両端が同じ部品の物だけを外す', () => {
    const inside = { targetComponentId: 'component-1', targetPath: ['other'] } as const;
    expect(reopened(write(linked(inside))).contextReferences).toEqual(linked(inside).contextReferences);
    const broken: readonly Partial<ContextReferenceLink>[] = [{ ...inside, targetPath: ['row/1', 'leaf'] },
      { targetComponentId: 'component-2', targetPath: ['leaf'] }, { sourceComponentId: 'component-2', sourcePath: ['leaf'] }];
    for (const change of broken) expect(reopened(write(linked(change))).contextReferences).toEqual([]);
  });

  it.each<readonly [string, readonly [string, ...string[]]]>([
    ['根の部品だけ', ['component-1']], ['文書に無い部分組立', ['component-9', 'leaf']], ['自分自身', ['component-2', 'leaf']],
  ])('固定の道が%sを指す部品は断る', (_name, path) => {
    const placement = PLATE.placement;
    expectRefusedAt(write({ ...BASE, components: [UNIT, { ...PLATE, attachedTo: { path, placement } }] }), 'document.components[1].attachedTo.path');
  });
});
