/** 部分組立の中の部品へ固定した部品(組立の版 36)が、中と外の合致を実際に解いた後も相手に付いて動く。 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import { appendSolid, createEmptyPartDocument, createPrimitiveFeature } from '../part/createPartDocument.js';
import type { Vec3 } from '../sketch/vec3.js';
import { moveComponent, removeComponent } from './assemblyEdit.js';
import { pruneAttachedComponents, releaseAttachedComponent, settleAttachedPlacements } from './attachedComponents.js';
import { createAssemblyDocument } from './createAssemblyDocument.js';
import { nestedMateTargetRoots, usesNestedOccurrence } from './nestedMateTargets.js';
import { EMPTY_PART_LIBRARY, type PartLibrary } from './partLibrary.js';
import { IDENTITY_QUATERNION, type RigidPlacement } from './placementMath.js';
import { resolveAssembly, type ResolvedAssembly } from './resolveAssembly.js';
import { resolveConstrainedAssembly } from './resolveConstrainedAssembly.js';
import { relativePlacement, rigidGroupMemberIds } from './rigidGroups.js';
import type { AssemblyComponent, AssemblyDocument, ComponentSource, Mate, MateTarget, Placement } from './types.js';

const PART: ComponentSource = { kind: 'part', partRef: 'part-1' };
const UNIT: ComponentSource = { kind: 'subAssembly', assemblyRef: 'unit' };

const at = ([x, y, z]: Vec3): Placement => ({ rotation: IDENTITY_QUATERNION,
  position: [expressionValueFromNumber(x), expressionValueFromNumber(y), expressionValueFromNumber(z)] });
function component(id: string, source: ComponentSource, position: Vec3, fixed = false): AssemblyComponent {
  return { id, name: id, source, fixed, visible: true, suppressed: false, placement: at(position) };
}
const origin = (componentId: string): MateTarget => ({ kind: 'origin', componentId, element: 'origin' });
function joined(first: string, second: string): Mate {
  return { id: `${first}-${second}`, name: 'mate', kind: 'coincident', a: origin(first), b: origin(second), flipped: false, suppressed: false };
}

/** 部分組立は、固定した受け(原点)に leaf の原点を合わせる。解くと leaf は (5, 7, 0) から原点へ動く。 */
const INNER: AssemblyDocument = { ...createAssemblyDocument('unit'), mates: [joined('leaf', 'anchor')],
  components: [component('anchor', PART, [0, 0, 0], true), component('leaf', PART, [5, 7, 0])] };
/** 板は leaf の 10 上に固定する。板そのものに保存した配置は、わざと離れた所。 */
const ROOT: AssemblyDocument = { ...createAssemblyDocument('root'), components: [component('base', PART, [0, 0, 0], true),
  component('unit-1', UNIT, [40, 0, 0]),
  { ...component('plate', PART, [99, 99, 99]), attachedTo: { path: ['unit-1', 'leaf'], placement: at([0, 0, 10]) } }] };

function library(inner: AssemblyDocument = INNER): PartLibrary {
  const empty = createEmptyPartDocument();
  const part = appendSolid(empty, { ...createPrimitiveFeature(empty, 'box'), id: 'body' });
  return { ...EMPTY_PART_LIBRARY, parts: new Map([['part-1', part]]), assemblies: new Map([['unit', inner]]) };
}
function solve(document: AssemblyDocument): ResolvedAssembly {
  const parts = library();
  const solved = resolveConstrainedAssembly(document, new Map(), { library: parts, subAssemblies: parts.assemblies });
  if (!solved.ok) throw new Error(`the constrained assembly was refused: ${solved.reason}`);
  return solved.resolved;
}
function placed(resolved: ResolvedAssembly | undefined, id: string): RigidPlacement {
  const placement = resolved?.placements.get(id);
  if (placement === undefined) throw new Error(`placement of ${id}`);
  return placement;
}
function expectAt(placement: RigidPlacement, expected: Vec3): void {
  for (const axis of [0, 1, 2] as const) expect(placement.position[axis]).toBeCloseTo(expected[axis], 6);
}

describe('部分組立の中の部品へ固定した部品', () => {
  it('中の合致で相手が動いた後の位置に付く', () => {
    const parts = library();
    // 合致を解かない結果でも、相手の保存した位置に付く。
    expectAt(placed(resolveAssembly(ROOT, { library: parts, subAssemblies: parts.assemblies }), 'plate'), [45, 7, 10]);
    expect([...nestedMateTargetRoots(ROOT)]).toEqual(['unit-1']);
    expectAt(placed(solve(ROOT), 'plate'), [40, 0, 10]);
  });

  it('部分組立を動かすと付いて動き、固定した部品を動かすと部分組立ごと動く', () => {
    expect(rigidGroupMemberIds(ROOT, 'plate')).toEqual(['unit-1', 'plate']);
    expect(rigidGroupMemberIds(ROOT, 'base')).toEqual(['base']);
    expectAt(placed(solve(moveComponent(ROOT, 'unit-1', at([60, 5, 0]))), 'plate'), [60, 5, 10]);
    const moved = solve(moveComponent(ROOT, 'plate', at([109, 99, 99])));
    expectAt(placed(moved, 'unit-1'), [50, 0, 0]);
    expectAt(placed(moved, 'plate'), [50, 0, 10]);
  });

  it('固定した部品の合致は、部分組立と 1 つの剛体として解く', () => {
    const solved = solve({ ...ROOT, mates: [joined('plate', 'base')] });
    expectAt(placed(solved, 'plate'), [0, 0, 0]);
    const leaf = placed(solved.subAssemblies?.get('unit-1')?.resolved, 'leaf');
    expectAt(relativePlacement(leaf, placed(solved, 'plate')), [0, 0, 10]);
  });

  it('保存した配置を画面の位置へ直してから動かすと、固定した部品は動かした所に着く', () => {
    const solved = solve(ROOT);
    const settled = settleAttachedPlacements(ROOT, solved.placements);
    [40, 0, 10].forEach((value, axis) => { expect(settled.components[2]?.placement.position[axis]?.value).toBeCloseTo(value, 6); });
    expect(settled.components.slice(0, 2)).toEqual(ROOT.components.slice(0, 2));
    expect(settleAttachedPlacements(settled, solved.placements)).toBe(settled);
    const moved = solve(moveComponent(settled, 'plate', at([50, 3, 10])));
    expectAt(placed(moved, 'plate'), [50, 3, 10]);
    expectAt(placed(moved, 'unit-1'), [50, 3, 0]);
    // 部分組立そのものが外の合致で保存した所と違う所に解けた時も、保存した部分組立から見た所へ直す。
    const mated: AssemblyDocument = { ...ROOT, mates: [joined('unit-1', 'base')] };
    const beside = settleAttachedPlacements(mated, solve(mated).placements).components[2];
    [40, 0, 10].forEach((value, axis) => { expect(beside?.placement.position[axis]?.value).toBeCloseTo(value, 6); });
    const plain: AssemblyDocument = { ...ROOT, components: ROOT.components.slice(0, 2) };
    expect(settleAttachedPlacements(plain, new Map())).toBe(plain);
  });

  it('相手の部分組立かその中の部品が無くなると、部品を残して固定だけを外す', () => {
    expect(pruneAttachedComponents(ROOT, library())).toBe(ROOT);
    for (const document of [pruneAttachedComponents(removeComponent(ROOT, 'unit-1'), library()),
      pruneAttachedComponents(ROOT, library(createAssemblyDocument('unit')))]) {
      const plate = document.components.find(({ id }) => id === 'plate');
      expect(plate).toMatchObject({ id: 'plate', placement: at([99, 99, 99]) });
      expect(plate?.attachedTo).toBeUndefined();
      expect(usesNestedOccurrence(document)).toBe(false);
    }
  });

  it('固定を外すと、画面に出ていた所に残る', () => {
    const released = releaseAttachedComponent(ROOT, 'plate', placed(solve(ROOT), 'plate'));
    expect(released.components[2]?.attachedTo).toBeUndefined();
    expectAt(placed(solve(moveComponent(released, 'unit-1', at([60, 5, 0]))), 'plate'), [40, 0, 10]);
    expect(releaseAttachedComponent(released, 'plate')).toBe(released);
  });
});
