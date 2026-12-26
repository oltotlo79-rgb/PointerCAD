import {
  createAssemblyDocument, neutralWorkerPose, type AssemblyComponent, type AssemblyDimension, type AssemblyDocument,
  type ComponentSource, type DriveRecord, type Joint, type Mate, type MateTarget, type SubShapeRef,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { readAssemblyDocument, writeAssemblyDocument } from './assemblyJson.js';

const OPTIONS = { savedAt: '2026-12-22T00:00:00.000Z' };
const FACE: SubShapeRef = { bodyFeatureId: 'extrude-1', index: 3,
  fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1200, position: [0, 0, 10], axis: [0, 0, 1], radius: null } };
const PLANE: MateTarget = { kind: 'origin', componentId: 'component-2', element: 'xy' };
/** 部分組立 component-1 の中の、id に '/' を含む部分組立の中の部品の面。 */
const NESTED: MateTarget = { kind: 'subShape', componentId: 'component-1', path: ['row/1', 'leaf'], ref: FACE };
const DIRECT: MateTarget = { kind: 'subShape', componentId: 'component-1', ref: FACE };

function component(id: string, source: ComponentSource): AssemblyComponent {
  const zero = { source: '0', value: 0, display: '0' };
  return { id, name: `${id}:1`, source, placement: { position: [zero, zero, zero], rotation: [0, 0, 0, 1] },
    fixed: false, visible: true, suppressed: false };
}

function mate(a: MateTarget): Mate {
  return { id: 'mate-1', name: '合致1', kind: 'coincident', a, b: PLANE, flipped: false, suppressed: false };
}

function dimension(a: MateTarget): AssemblyDimension {
  return { id: 'dimension-1', name: '寸法1', kind: 'planeDistance', a, b: PLANE, leader: [0, 0, 25] };
}

const BASE: AssemblyDocument = { ...createAssemblyDocument('組立'), components: [
  component('component-1', { kind: 'subAssembly', assemblyRef: 'unit' }), component('component-2', { kind: 'part', partRef: 'part-1' })] };

function write(document: AssemblyDocument): string {
  return writeAssemblyDocument(document, OPTIONS);
}

function reopened(text: string): AssemblyDocument {
  const result = readAssemblyDocument(text);
  if (!result.ok) throw new Error(result.error.message);
  return result.document;
}

/** 保存の版だけを書き替えた文字列(封筒と文書の両方)。 */
function declared(text: string, version: number): string {
  return text.replace('"schema": 35', `"schema": ${String(version)}`).replace('"schemaVersion": 35', `"schemaVersion": ${String(version)}`);
}

/** `path` の欄の値だけを書き替えた文字列。 */
function withPath(text: string, path: unknown): string {
  return JSON.stringify(JSON.parse(text, (key: string, item: unknown): unknown => key === 'path' ? path : item));
}

/** `kind` が一致する相手の全部に path を足した文字列。 */
function addPath(text: string, kind: MateTarget['kind']): string {
  return JSON.stringify(JSON.parse(text, (_key: string, item: unknown): unknown =>
    typeof item === 'object' && item !== null && Reflect.get(item, 'kind') === kind ? { ...item, path: ['leaf'] } : item));
}

function expectRefusedAt(text: string, field: string): void {
  const result = readAssemblyDocument(text);
  if (result.ok) throw new Error('the assembly was accepted');
  expect(result.error.code).toBe('invalidField');
  expect(result.error.message).toContain(field);
}

describe('部分組立の中の部品を指す合致・寸法の保存(組立の版 35)', () => {
  it('合致の相手の道を版 35 で書き、開き直して同じ相手と同じバイトに戻る', () => {
    const text = write({ ...BASE, mates: [mate(NESTED)] });
    expect(JSON.parse(text)).toMatchObject({ schema: 35, document: { schemaVersion: 35 } });
    const document = reopened(text);
    expect(document.mates).toEqual([mate(NESTED)]);
    expect(write(document)).toBe(text);
  });

  it('寸法の記入だけが中の部品を指す組立も版 35 で書き、往復する', () => {
    const text = write({ ...BASE, assemblyDimensions: [dimension(NESTED)] });
    const document = reopened(text);
    expect(document.schemaVersion).toBe(35);
    expect(document.assemblyDimensions).toEqual([dimension(NESTED)]);
    expect(write(document)).toBe(text);
  });

  it('根の部品だけを指す組立は path の欄も版 35 も書かず、中を指す相手を外して書くと元の版とバイトに戻る', () => {
    const plain: AssemblyDocument = { ...BASE, mates: [mate(DIRECT)] };
    const text = write(plain);
    expect(JSON.parse(text)).toMatchObject({ schema: 22, document: { schemaVersion: 22 } });
    expect(text).not.toContain('"path"');
    expect(Object.hasOwn(reopened(text).mates[0].a, 'path')).toBe(false);
    const nested = reopened(write({ ...BASE, mates: [mate(NESTED)] }));
    expect(write({ ...nested, mates: [mate(DIRECT)] })).toBe(text);
  });

  it('作業員も置いた組立は版 35 のまま、作業員を除いた版も 35 で読む', () => {
    const workerPoses = [{ id: 'worker-1', pose: neutralWorkerPose(1000) }];
    const text = write({ ...BASE, mates: [mate(NESTED)], workerPoses });
    expect(JSON.parse(text)).toMatchObject({ schema: 35, workerBaseSchemaVersion: 35 });
    expect(reopened(text)).toMatchObject({ schemaVersion: 35, mates: [mate(NESTED)], workerPoses });
  });

  it.each([34, 32, 22])('版 %i を名乗る組立に 合致の path が在れば読まずに断る', (version) => {
    expectRefusedAt(declared(write({ ...BASE, mates: [mate(NESTED)] }), version), 'document.mates');
  });

  it('版 34 を名乗る組立の寸法の path も断る', () => {
    expectRefusedAt(declared(write({ ...BASE, assemblyDimensions: [dimension(NESTED)] }), 34), 'document.assemblyDimensions');
  });

  it.each([['空の列', [], 'document.mates[0].a.path'], ['空の id', ['row/1', ''], 'document.mates[0].a.path[1]'],
    ['文字でない id', [1], 'document.mates[0].a.path[0]'], ['列でない', 'leaf', 'document.mates[0].a.path'],
    ['null', null, 'document.mates[0].a.path']])('壊れた path(%s)は断る', (_name, path, field) => {
    expectRefusedAt(withPath(write({ ...BASE, mates: [mate(NESTED)] }), path), field);
  });

  it('原点・軸・基準面を指す相手の path は断る', () => {
    expectRefusedAt(addPath(write({ ...BASE, mates: [mate(NESTED)] }), 'origin'), 'document.mates[0].b.path');
  });

  it('幅の合致の 2 面目は、1 面目と道の全体が同じ部品だけを受ける', () => {
    const width = (oppositeA: MateTarget): Mate => ({ ...mate(NESTED), kind: 'width', oppositeA, oppositeB: PLANE });
    const same = width({ ...NESTED, ref: { ...FACE, index: 4 } });
    expect(reopened(write({ ...BASE, mates: [same] })).mates).toEqual([same]);
    expectRefusedAt(write({ ...BASE, mates: [width(DIRECT)] }), 'document.mates[0].oppositeB');
  });

  it('ジョイントの相手が中の部品を指す組立は版 36 で書いて同じ相手に戻り、版に満たない文書は断る', () => {
    const joint: Joint = { id: 'joint-1', name: 'ジョイント1', kind: 'revolute', a: DIRECT,
      b: { kind: 'origin', componentId: 'component-2', element: 'z' }, minValue: null, maxValue: null, suppressed: false };
    const text = write({ ...BASE, joints: [{ ...joint, a: NESTED }] });
    expect(reopened(text)).toMatchObject({ schemaVersion: 36, joints: [{ ...joint, a: NESTED }] });
    expect(write(reopened(text))).toBe(text);
    expectRefusedAt(addPath(write({ ...BASE, joints: [joint] }), 'subShape'), 'document.joints[0].a.path');
  });

  it('ベルト・チェーンの輪が中の部品の組立は版 36 で書いて同じ記録に戻り、輪と軸の道が違う記録は断る', () => {
    const drive = (axis: MateTarget, path?: readonly [string, ...string[]]): DriveRecord => ({ id: 'drive-1', kind: 'timingBelt',
      members: [{ componentId: 'component-1', ...(path === undefined ? {} : { path }), axis }, { componentId: 'component-2' }],
      designation: { profile: 'profile-a', width: 'width-a' }, selection: 100, componentIds: ['belt-1'] });
    const withDrive = (axis: MateTarget, path?: readonly [string, ...string[]]): AssemblyDocument =>
      ({ ...BASE, schemaVersion: 30, drives: [drive(axis, path)] });
    const text = write(withDrive(NESTED, ['row/1', 'leaf']));
    expect(reopened(text)).toMatchObject({ schemaVersion: 36, drives: [drive(NESTED, ['row/1', 'leaf'])] });
    expect(write(reopened(text))).toBe(text);
    expect(() => write(withDrive(NESTED))).toThrow(RangeError);
    expectRefusedAt(addPath(write(withDrive(DIRECT)), 'subShape'), 'document.drives[0].members[0].axis.path');
  });
});
