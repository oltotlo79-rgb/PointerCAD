import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import type { SubShapeRef } from '../geometry/subShapeRef.js';
import type { SolidBody } from '../kernelBridge.js';
import { appendSolid, createEmptyPartDocument, createPrimitiveFeature } from '../part/createPartDocument.js';
import type { Vec3 } from '../sketch/vec3.js';
import { removeComponent, setComponentSuppressed } from './assemblyEdit.js';
import { resolveMatePair, resolveMateTarget } from './constraints/mateTargets.js';
import { createAssemblyDocument } from './createAssemblyDocument.js';
import type { JointOccurrencePath } from './jointOccurrence.js';
import { mateTargetForOccurrence, mateTargetOccurrencePath, nestedMateTargetRoots, usesNestedMateTarget } from './nestedMateTargets.js';
import { EMPTY_PART_LIBRARY, type PartLibrary } from './partLibrary.js';
import { IDENTITY_QUATERNION, quaternionFromAxisAngle, type Quaternion } from './placementMath.js';
import { planReplacement, rematchReplacedOccurrence } from './replaceComponent.js';
import { resolveAssembly, type ResolvedAssembly } from './resolveAssembly.js';
import { resolveConstrainedAssembly } from './resolveConstrainedAssembly.js';
import type { AssemblyComponent, AssemblyDocument, ComponentSource, Mate, MateTarget } from './types.js';
import { nestedComponentEditScope } from './welding/scopedAssemblyCommit.js';

const QUARTER_TURN = quaternionFromAxisAngle([0, 0, 1], Math.PI / 2);
const PART: ComponentSource = { kind: 'part', partRef: 'part-1' };
const UNIT: ComponentSource = { kind: 'subAssembly', assemblyRef: 'unit' };

/** 部品の中の (0, 0, 10) の頂点。部品の配置だけで世界の位置が決まる。 */
const TIP: SubShapeRef = { bodyFeatureId: 'body', index: 0, fingerprint: { kind: 'vertex', position: [0, 0, 10] } };

const BODY: SolidBody = {
  featureId: 'body', volume: 1000, isValid: true, faces: [], edges: [], threadMarks: [],
  vertices: [{ index: 0, position: [0, 0, 10] }],
  mesh: { positions: new Float32Array([-10, -10, -10, 10, 10, 10]), normals: new Float32Array(), indices: new Uint32Array(),
    edgePositions: new Float32Array(), triangleCount: 0 },
};

function component(id: string, source: ComponentSource, position: Vec3 = [0, 0, 0],
  rotation: Quaternion = IDENTITY_QUATERNION, fixed = false): AssemblyComponent {
  return { id, name: id, source, fixed, visible: true, suppressed: false, placement: { rotation, position: [
    expressionValueFromNumber(position[0]), expressionValueFromNumber(position[1]), expressionValueFromNumber(position[2])] } };
}

function assembly(name: string, components: readonly AssemblyComponent[], mates: readonly Mate[] = []): AssemblyDocument {
  return { ...createAssemblyDocument(name), components, mates };
}

function mate(id: string, a: MateTarget, b: MateTarget): Mate {
  return { id, name: id, kind: 'coincident', a, b, flipped: false, suppressed: false };
}

function origin(componentId: string): MateTarget {
  return { kind: 'origin', componentId, element: 'origin' };
}

function libraryWith(assemblies: Readonly<Record<string, AssemblyDocument>>): PartLibrary {
  const empty = createEmptyPartDocument();
  const part = appendSolid(empty, { ...createPrimitiveFeature(empty, 'box'), id: 'body' });
  return { ...EMPTY_PART_LIBRARY, parts: new Map([['part-1', part]]), assemblies: new Map(Object.entries(assemblies)) };
}

function resolve(document: AssemblyDocument, library: PartLibrary): ResolvedAssembly {
  return resolveAssembly(document, { library, subAssemblies: library.assemblies });
}

function tipAt(path: JointOccurrencePath, resolved: ResolvedAssembly): Vec3 {
  const outcome = resolveMateTarget(mateTargetForOccurrence(path, TIP), resolved);
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome.target.point;
}

function expectPoint(actual: Vec3, expected: Vec3): void {
  for (const axis of [0, 1, 2] as const) expect(actual[axis]).toBeCloseTo(expected[axis], 6);
}

/** 部品 1 つの部分組立 `unit` を 2 か所に置いた組立。2 か所目は Z 軸まわりに 90° 回す。 */
const INNER = assembly('unit', [component('leaf', PART, [10, 0, 0])]);
const TWO_UNITS = assembly('root', [component('unit-1', UNIT, [100, 0, 0]), component('unit-2', UNIT, [0, 200, 0], QUARTER_TURN),
  component('base', PART, [0, 0, 0], IDENTITY_QUATERNION, true)]);

describe('部分組立の中の部品を指す合致の相手', () => {
  it('根の部品を指す相手は path を持たず、中の部品を指す相手は道の全体を往復する', () => {
    expect(mateTargetForOccurrence(['base'], TIP)).toEqual({ kind: 'subShape', componentId: 'base', ref: TIP });
    expect(Object.hasOwn(mateTargetForOccurrence(['base'], TIP), 'path')).toBe(false);
    const nested = mateTargetForOccurrence(['unit-1', 'a/b', 'leaf'], TIP);
    expect(nested).toEqual({ kind: 'subShape', componentId: 'unit-1', path: ['a/b', 'leaf'], ref: TIP });
    expect(mateTargetOccurrencePath(nested)).toEqual(['unit-1', 'a/b', 'leaf']);
    expect(mateTargetOccurrencePath(origin('base'))).toEqual(['base']);
  });

  it('同じ部分組立を 2 か所に置くと、同じ部品の同じ頂点を配置ごとの世界の位置で読む', () => {
    const resolved = resolve(TWO_UNITS, libraryWith({ unit: INNER }));
    expectPoint(tipAt(['unit-1', 'leaf'], resolved), [110, 0, 10]);
    // 中の (10, 0, 10) を 90° 回して (0, 10, 10)。それに配置の (0, 200, 0) を足す。
    expectPoint(tipAt(['unit-2', 'leaf'], resolved), [0, 210, 10]);
  });

  it('道の部品が無い・抑制されている・部分組立でない時は、部品が見つからない断りを返す', () => {
    const library = libraryWith({ unit: INNER });
    const missing = { ok: false, code: 'missingComponent', message: 'missingComponent' };
    const read = (path: JointOccurrencePath, document: AssemblyDocument, from: PartLibrary) =>
      resolveMateTarget(mateTargetForOccurrence(path, TIP), resolve(document, from));
    expect(read(['unit-1', 'gone'], TWO_UNITS, library)).toEqual(missing);
    expect(read(['base', 'leaf'], TWO_UNITS, library)).toEqual(missing);
    expect(read(['unit-1', 'leaf'], setComponentSuppressed(TWO_UNITS, 'unit-1', true), library)).toEqual(missing);
    expect(read(['unit-1', 'leaf'], TWO_UNITS, libraryWith({ unit: setComponentSuppressed(INNER, 'leaf', true) }))).toEqual(missing);
  });

  it('根の配置だけを差し替えた解決結果でも、今の根の配置に合わせて読む', () => {
    const resolved = resolve(TWO_UNITS, libraryWith({ unit: INNER }));
    const moved: ResolvedAssembly = { ...resolved, placements: new Map([...resolved.placements,
      ['unit-2', { position: [0, 0, 5], rotation: IDENTITY_QUATERNION }]]) };
    expectPoint(tipAt(['unit-2', 'leaf'], moved), [10, 0, 15]);
    expectPoint(tipAt(['unit-1', 'leaf'], moved), [110, 0, 10]);
  });

  it('片方の配置だけ中の部品を動かした後も、道でそれぞれの配置の位置を読む', () => {
    const scope = nestedComponentEditScope(TWO_UNITS, libraryWith({ unit: INNER }), ['unit-2', 'leaf']);
    const edited = scope?.commit(assembly('unit', [component('leaf', PART, [30, 0, 0])])) ?? null;
    if (edited === null) throw new Error('the nested edit was refused');
    const resolved = resolve(edited.document, edited.library);
    expectPoint(tipAt(['unit-1', 'leaf'], resolved), [110, 0, 10]);
    expectPoint(tipAt(['unit-2', 'leaf'], resolved), [0, 230, 10]);
  });

  it('対称の 2 面目は、1 面目と道の全体が同じ部品だけを受ける', () => {
    const face = (z: number): SubShapeRef => ({ bodyFeatureId: 'body', index: 0, fingerprint: {
      kind: 'face', surfaceKind: 'plane', area: 100, position: [0, 0, z], axis: [0, 0, 1], radius: null } });
    const resolved = resolve(TWO_UNITS, libraryWith({ unit: INNER }));
    const pair = (path: JointOccurrencePath) => resolveMatePair({ ...mate('mate-1', origin('base'),
      mateTargetForOccurrence(['unit-1', 'leaf'], face(0))), kind: 'symmetric', oppositeB: mateTargetForOccurrence(path, face(10)) },
    (target) => resolveMateTarget(target, resolved)).b;
    const middle = pair(['unit-1', 'leaf']);
    if (!middle.ok) throw new Error(middle.message);
    expectPoint(middle.target.point, [110, 0, 5]);
    expect(pair(['unit-2', 'leaf']).ok).toBe(false);
    expect(pair(['unit-1']).ok).toBe(false);
  });
});

describe('部分組立の中の部品を指す合致を解く', () => {
  it('中の合致で動いた後の位置に合わせて、部分組立ごと動かす', () => {
    const unit = assembly('unit', [component('anchor', PART, [0, 0, 0], IDENTITY_QUATERNION, true), component('leaf', PART, [5, 7, 0])],
      [mate('inner', origin('leaf'), origin('anchor'))]);
    const root = assembly('root', [component('base', PART, [0, 0, 0], IDENTITY_QUATERNION, true), component('unit-1', UNIT, [40, 0, 0])],
      [mate('outer', origin('base'), mateTargetForOccurrence(['unit-1', 'leaf'], TIP))]);
    const library = libraryWith({ unit });
    const saved = JSON.stringify(root);
    const solved = resolveConstrainedAssembly(root, new Map([['part-1', [BODY]]]), { library, subAssemblies: library.assemblies });
    if (!solved.ok) throw new Error(`the constrained assembly was refused: ${solved.reason}`);
    expectPoint(tipAt(['unit-1', 'leaf'], solved.resolved), [0, 0, 0]);
    // 中の合致も解けたまま(leaf と anchor の頂点の間隔ではなく、原点どうしが重なる)。
    const placed = solved.resolved.subAssemblies?.get('unit-1')?.resolved.placements;
    const leaf = placed?.get('leaf'), anchor = placed?.get('anchor');
    if (leaf === undefined || anchor === undefined) throw new Error('the nested placements are missing');
    expectPoint(leaf.position, anchor.position);
    expect(JSON.stringify(root)).toBe(saved);
  });

  it('先に中を解くのは、抑制していない合致が中の部品を指す部分組立だけ', () => {
    const nested = mate('mate-1', origin('base'), mateTargetForOccurrence(['unit-1', 'leaf'], TIP));
    const direct = mate('mate-2', origin('unit-2'), mateTargetForOccurrence(['base'], TIP));
    expect([...nestedMateTargetRoots({ ...TWO_UNITS, mates: [nested, direct] })]).toEqual(['unit-1']);
    expect(nestedMateTargetRoots({ ...TWO_UNITS, mates: [{ ...nested, suppressed: true }, direct] }).size).toBe(0);
    // 抑制した合致も保存されるので、保存の版は上がる。
    expect(usesNestedMateTarget({ ...TWO_UNITS, mates: [{ ...nested, suppressed: true }] })).toBe(true);
    expect(usesNestedMateTarget({ ...TWO_UNITS, mates: [direct] })).toBe(false);
  });
});

describe('部分組立の中の部品を指す合致と、部品の削除・差し替え', () => {
  const inUnit1 = mate('mate-1', origin('base'), mateTargetForOccurrence(['unit-1', 'leaf'], TIP));
  const inUnit2 = mate('mate-2', origin('base'), mateTargetForOccurrence(['unit-2', 'leaf'], TIP));
  const document: AssemblyDocument = { ...TWO_UNITS, mates: [inUnit1, inUnit2] };

  it('根の部分組立を消すと、その中を指す合致だけが消える', () => {
    expect(removeComponent(document, 'unit-1').mates).toEqual([inUnit2]);
  });

  it('中の部品を差し替えると、その道を指す相手だけを新しい形で選び直す', () => {
    const next: SolidBody = { ...BODY, featureId: 'body-2' };
    const result = rematchReplacedOccurrence(document, ['unit-1', 'leaf'], { bodies: [next] });
    expect(result).toMatchObject({ matchedCount: 1, unmatchedCount: 0, unresolvedIds: [], unresolvedDimensionIds: [] });
    expect(result.document.mates[0].b).toMatchObject({ kind: 'subShape', componentId: 'unit-1', path: ['leaf'], ref: { ...TIP, bodyFeatureId: 'body-2' } });
    expect(result.document.mates[1]).toBe(inUnit2);
    expect(result.document.components).toBe(document.components);
  });

  it('部分組立ごと差し替えると、中を指していた相手を消さずに、選び直せない合致として数える', () => {
    const plan = planReplacement(document, 'unit-1', PART, { bodies: [BODY] });
    expect(plan).toMatchObject({ matchedCount: 0, unmatchedCount: 1, affectedCount: 1, unresolvedIds: ['mate-1'] });
    expect(plan?.after.mates).toEqual([inUnit1, inUnit2]);
  });
});
