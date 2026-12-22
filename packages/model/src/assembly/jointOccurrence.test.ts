import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';
import { appendSolid, createEmptyPartDocument } from '../part/createPartDocument.js';
import type { ImportedMeshFeature, PrimitiveFeature } from '../part/types.js';
import { absoluteCoordinate } from '../sketch/createSketchDocument.js';
import { createAssemblyDocument, DEFAULT_COMPONENT_PLACEMENT } from './createAssemblyDocument.js';
import { jointOccurrencePath, resolveJointOccurrence, resolveJointOccurrenceLeaf, type JointOccurrenceInputs,
  type JointOccurrenceFailureCode, type JointOccurrenceView } from './jointOccurrence.js';
import { embedPart, EMPTY_PART_LIBRARY } from './partLibrary.js';
import { applyPlacementToDirection, applyPlacementToPoint, type Quaternion, type RigidPlacement } from './placementMath.js';
import { resolveAssembly } from './resolveAssembly.js';
import type { AssemblyComponent, AssemblyDocument, ComponentSource, Placement } from './types.js';

const HALF = Math.SQRT1_2;
const TURN_Z: Quaternion = [0, 0, HALF, HALF];
const TURN_X: Quaternion = [HALF, 0, 0, HALF];

function placement(x: number, y: number, z: number, rotation: Quaternion = [0, 0, 0, 1]): Placement {
  return { position: [expressionValueFromNumber(x), expressionValueFromNumber(y), expressionValueFromNumber(z)], rotation };
}

function component(id: string, source: ComponentSource,
  at: Placement = DEFAULT_COMPONENT_PLACEMENT): AssemblyComponent {
  return { id, name: id, source, placement: at, fixed: false, visible: true, suppressed: false };
}

function assembly(components: readonly AssemblyComponent[]): AssemblyDocument {
  return { ...createAssemblyDocument('test assembly'), components };
}

function view(source: JointOccurrenceInputs): JointOccurrenceView {
  return { source, resolved: resolveAssembly(source.document,
    { library: source.library, subAssemblies: source.subAssemblies }) };
}

async function fixture(leafId = 'plate', aId = 'A', bId = 'B') {
  const size = expressionValueFromNumber(4);
  const box: PrimitiveFeature = { id: 'solid-1', name: 'box', suppressed: false, kind: 'primitive',
    origin: { kind: 'coordinate', value: absoluteCoordinate(0, 0, 0) },
    axis: { kind: 'world', axis: 'z' }, shape: { kind: 'box', sizeX: size, sizeY: size, sizeZ: size } };
  const part = appendSolid(createEmptyPartDocument(), box);
  const embedded = await embedPart(EMPTY_PART_LIBRARY, part, 'plate.pcad', 'plate.pcad',
    { importedAt: '2026-10-16T00:00:00.000Z' });
  const leaf = component(leafId, { kind: 'part', partRef: embedded.partRef }, placement(2, 0, 0));
  const child = assembly([leaf]);
  const subAssemblies = new Map([['child', child]]);
  const library = { ...embedded.library, assemblies: subAssemblies };
  const document = assembly([
    component(aId, { kind: 'subAssembly', assemblyRef: 'child' }, placement(10, 20, 0, TURN_Z)),
    component(bId, { kind: 'subAssembly', assemblyRef: 'child' }, placement(0, 0, 10)),
  ]);
  const inputs: JointOccurrenceInputs = { document, library, subAssemblies };
  return { inputs, solved: view(inputs), child, leaf, partRef: embedded.partRef };
}

describe('exact nested joint occurrence resolution', () => {
  it('distinguishes repeated child occurrences without copying their geometry or document', async () => {
    const f = await fixture();
    const before = JSON.stringify(f.inputs.document);
    const a = resolveJointOccurrence(f.inputs, ['A', 'plate'], f.solved);
    const b = resolveJointOccurrence(f.inputs, ['B', 'plate'], f.solved);
    expect(a.ok).toBe(true); expect(b.ok).toBe(true);
    if (!a.ok || !b.ok) throw new Error('fixture must resolve');
    expect(a.occurrence.motionOwnerId).toBe('A');
    expect(b.occurrence.motionOwnerId).toBe('B');
    expect(a.occurrence.occurrenceKey).not.toBe(b.occurrence.occurrenceKey);
    expect(a.occurrence.leafDocument).toBe(f.child);
    expect(b.occurrence.leafComponent).toBe(f.leaf);
    expect(a.occurrence.partKey).toBe(f.partRef);
    expect(a.occurrence.sourceKey).toBe(b.occurrence.sourceKey);
    expect(a.occurrence.worldPlacement).toBe(f.solved.resolved.subAssemblies?.get('A')?.resolved.placements.get('plate'));
    expect(JSON.stringify(f.inputs.document)).toBe(before);
    expect(f.inputs.subAssemblies.get('child')).toBe(f.child);
  });

  it('retains slash, comma, quotes and Unicode IDs as array elements', async () => {
    const leaf = 'plate/面,"β';
    const f = await fixture(leaf, 'A/子', 'A');
    const ids = ['A/子', leaf];
    const result = resolveJointOccurrence(f.inputs, ids, f.solved);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('special IDs must resolve');
    expect(result.occurrence.path).toEqual(['A/子', leaf]);
    expect(JSON.parse(result.occurrence.occurrenceKey)).toEqual(['A/子', leaf]);
    ids[0] = 'changed';
    expect(result.occurrence.path[0]).toBe('A/子');
    expect(resolveJointOccurrence(f.inputs, ['A', '子', leaf], f.solved).ok).toBe(false);
  });

  it('uses the solved world placement once: Rz90([2,0,0]+[1,0,0])+[10,20,0]', async () => {
    const f = await fixture();
    const result = resolveJointOccurrence(f.inputs, ['A', 'plate'], f.solved);
    if (!result.ok) throw new Error('fixture must resolve');
    const point = applyPlacementToPoint(result.occurrence.worldPlacement, [1, 0, 0]);
    point.forEach((value, index) => expect(value).toBeCloseTo([10, 23, 0][index] ?? NaN, 12));
    const direction = applyPlacementToDirection(result.occurrence.worldPlacement, [1, 0, 0]);
    direction.forEach((value, index) => expect(value).toBeCloseTo([0, 1, 0][index] ?? NaN, 12));
  });

  it('keeps noncommuting Rz90 then Rx90 at two ancestor levels', async () => {
    const f = await fixture();
    const leaf = { ...f.leaf, placement: placement(0, 2, 0) };
    const inner = assembly([leaf]);
    const child = assembly([component('turn', { kind: 'subAssembly', assemblyRef: 'inner' }, placement(2, 0, 0, TURN_X))]);
    const subAssemblies = new Map([['child', child], ['inner', inner]]);
    const inputs = { ...f.inputs, subAssemblies, library: { ...f.inputs.library, assemblies: subAssemblies } };
    const result = resolveJointOccurrence(inputs, ['A', 'turn', 'plate'], view(inputs));
    if (!result.ok) throw new Error('nested fixture must resolve');
    // Rx90 maps [1,2,0] to [1,0,2]; add [2,0,0], then Rz90 and [10,20,0].
    const point = applyPlacementToPoint(result.occurrence.worldPlacement, [1, 0, 0]);
    point.forEach((value, index) => expect(value).toBeCloseTo([10, 23, 2][index] ?? NaN, 12));
    const direction = applyPlacementToDirection(result.occurrence.worldPlacement, [0, 1, 0]);
    direction.forEach((value, index) => expect(value).toBeCloseTo([0, 0, 1][index] ?? NaN, 12));
  });

  it('retains a solved placement differing from the saved leaf placement', async () => {
    const f = await fixture();
    const inputs = { ...f.inputs, document: assembly([f.leaf]) };
    const solved = view(inputs);
    const world: RigidPlacement = { position: [30, 40, 50], rotation: [0, 0, 0, 1] };
    const result = resolveJointOccurrence(inputs, ['plate'], { ...solved,
      resolved: { ...solved.resolved, placements: new Map([['plate', world]]) } });
    if (!result.ok) throw new Error('solved placement must resolve');
    expect(result.occurrence.worldPlacement).toBe(world);
    expect(result.occurrence.motionOwnerId).toBe('plate');
    expect(f.leaf.placement.position[0].value).toBe(2);
  });

  it('rejects empty paths and missing, duplicate or suppressed occurrences', async () => {
    const f = await fixture();
    expect(jointOccurrencePath([])).toBeNull();
    expect(jointOccurrencePath(['A', ''])).toBeNull();
    const sparse: string[] = ['A'];
    sparse.length = 2;
    expect(jointOccurrencePath(sparse)).toBeNull();
    expect(resolveJointOccurrence(f.inputs, [], f.solved)).toEqual({ ok: false, code: 'invalid-path', index: 0 });
    expect(resolveJointOccurrence(f.inputs, ['A', 'absent'], f.solved)).toEqual({ ok: false, code: 'missing-component', index: 1 });
    for (const components of [[f.leaf, f.leaf], [{ ...f.leaf, suppressed: true }]]) {
      const child = assembly(components);
      const subAssemblies = new Map([['child', child]]);
      const inputs = { ...f.inputs, subAssemblies, library: { ...f.inputs.library, assemblies: subAssemblies } };
      expect(resolveJointOccurrence(inputs, ['A', 'plate'], view(inputs))).toEqual({ ok: false,
        code: components.length === 2 ? 'ambiguous-component' : 'suppressed-component', index: 1 });
    }
    const root = f.inputs.document.components[0];
    if (root === undefined) throw new Error('root missing');
    const inputs = { ...f.inputs, document: assembly([{ ...root, suppressed: true }]) };
    expect(resolveJointOccurrence(inputs, ['A', 'plate'], view(inputs))).toEqual({ ok: false, code: 'suppressed-component', index: 0 });
    const duplicate = { ...f.inputs, document: assembly([root, root]) };
    expect(resolveJointOccurrence(duplicate, ['A', 'plate'], view(duplicate))).toEqual({ ok: false, code: 'ambiguous-component', index: 0 });
  });

  it('rejects changed source snapshots and mismatched child documents', async () => {
    const f = await fixture();
    for (const inputs of [{ ...f.inputs, document: { ...f.inputs.document } },
      { ...f.inputs, library: { ...f.inputs.library } }, { ...f.inputs, subAssemblies: new Map(f.inputs.subAssemblies) }]) {
      expect(resolveJointOccurrence(inputs, ['A', 'plate'], f.solved)).toEqual({ ok: false, code: 'stale-view', index: 0 });
    }
    const nested = f.solved.resolved.subAssemblies?.get('A');
    if (nested === undefined) throw new Error('nested missing');
    for (const broken of [{ ...nested, assembly: { ...f.child } }, { ...nested, componentId: 'B' },
      { ...nested, assemblyRef: 'elsewhere' }, { ...nested, placement: { ...nested.placement, position: [0, 0, 0] satisfies readonly [number, number, number] } }]) {
      const solved = { ...f.solved, resolved: { ...f.solved.resolved, subAssemblies: new Map([['A', broken]]) } };
      expect(resolveJointOccurrence(f.inputs, ['A', 'plate'], solved)).toEqual({ ok: false, code: 'inconsistent-tree', index: 0 });
    }
  });

  it('refuses non-subassembly ancestors, subassembly leaves and missing child libraries', async () => {
    const f = await fixture();
    expect(resolveJointOccurrence(f.inputs, ['A'], f.solved)).toEqual({ ok: false, code: 'unsupported-leaf', index: 0 });
    expect(resolveJointOccurrence(f.inputs, ['A', 'plate', 'extra'], f.solved)).toEqual({ ok: false, code: 'not-subassembly', index: 1 });
    const inputs = { ...f.inputs, subAssemblies: new Map<string, AssemblyDocument>() };
    expect(resolveJointOccurrence(inputs, ['A', 'plate'], { ...f.solved, source: inputs })).toEqual({ ok: false, code: 'missing-subassembly', index: 0 });
  });

  it('refuses absent/ambiguous source metadata and empty leaf geometry', async () => {
    const f = await fixture();
    const file = f.inputs.library.partFiles[0];
    if (file === undefined) throw new Error('embedded metadata missing');
    for (const files of [[], [file, file]]) {
      const inputs = { ...f.inputs, library: { ...f.inputs.library, partFiles: files } };
      expect(resolveJointOccurrence(inputs, ['A', 'plate'], { ...f.solved, source: inputs })).toEqual({ ok: false,
        code: files.length === 0 ? 'missing-source' : 'ambiguous-source', index: 1 });
    }
    const inputs = { ...f.inputs, document: assembly([f.leaf]) };
    const solved = view(inputs);
    const part = solved.resolved.parts.get(f.partRef);
    if (part === undefined) throw new Error('resolved part missing');
    const empty = { ...solved, resolved: { ...solved.resolved,
      parts: new Map([[f.partRef, { ...part, steps: [], liveBodyIds: [] }]]) } };
    expect(resolveJointOccurrence(inputs, ['plate'], empty)).toEqual({ ok: false, code: 'unsupported-geometry', index: 0 });
  });

  it('refuses missing tree entries, bad keys and invalid raw or solved rotations without repair', async () => {
    const f = await fixture();
    const inputs = { ...f.inputs, document: assembly([f.leaf]) };
    const solved = view(inputs);
    for (const resolved of [{ ...solved.resolved, placements: new Map() },
      { ...solved.resolved, partKeys: new Map([['plate', 'wrong']]) }]) {
      expect(resolveJointOccurrence(inputs, ['plate'], { ...solved, resolved })).toEqual({ ok: false, code: 'inconsistent-tree', index: 0 });
    }
    const badPlacement = placement(2, 0, 0, [0, 0, 0, 0]);
    const invalid = { ...inputs, document: assembly([{ ...f.leaf, placement: badPlacement }]) };
    const before = JSON.stringify(invalid.document);
    expect(resolveJointOccurrence(invalid, ['plate'], view(invalid))).toEqual({ ok: false, code: 'invalid-placement', index: 0 });
    expect(JSON.stringify(invalid.document)).toBe(before);
    const badWorld: RigidPlacement = { position: [0, 0, 0], rotation: [0, 0, 0, 0] };
    expect(resolveJointOccurrence(inputs, ['plate'], { ...solved, resolved: { ...solved.resolved,
      placements: new Map([['plate', badWorld]]) } })).toEqual({ ok: false, code: 'invalid-placement', index: 0 });
  });

  it('refuses excessive depth, unresolved source results and conflicting library trees', async () => {
    const f = await fixture();
    expect(resolveJointOccurrence(f.inputs, Array.from({ length: 10 }, () => 'A'), f.solved))
      .toEqual({ ok: false, code: 'depth-exceeded', index: 8 });
    const failed: JointOccurrenceView = { ...f.solved, resolved: { ...f.solved.resolved,
      errors: [{ componentId: 'A', code: 'invalidValue', text: { key: 'assembly.error.invalidPlacement', parameters: {} } }] } };
    expect(resolveJointOccurrence(f.inputs, ['A', 'plate'], failed))
      .toEqual({ ok: false, code: 'unresolved-view', index: 0 });
    const inputs = { ...f.inputs, library: { ...f.inputs.library,
      assemblies: new Map([['child', { ...f.child }]]) } };
    expect(resolveJointOccurrence(inputs, ['A', 'plate'], { ...f.solved, source: inputs }))
      .toEqual({ ok: false, code: 'inconsistent-tree', index: 0 });
  });

  it('binds attached geometry revisions consistently with public bolt and weld drafts', async () => {
    const f = await fixture();
    const file = f.inputs.library.partFiles[0];
    if (file === undefined) throw new Error('embedded metadata missing');
    const keys: string[] = [];
    for (const digest of ['a'.repeat(64), 'b'.repeat(64)]) {
      const inputs = { ...f.inputs, library: { ...f.inputs.library,
        partFiles: [{ ...file, attachmentsDigest: digest }] } };
      const result = resolveJointOccurrence(inputs, ['A', 'plate'], view(inputs));
      if (!result.ok) throw new Error('attachment revision fixture must resolve');
      expect(result.occurrence.sourceKey).toBe(`part:${f.partRef}@${file.contentHash}:${digest}`);
      keys.push(result.occurrence.sourceKey);
    }
    expect(keys[0]).not.toBe(keys[1]);
    expect(f.inputs.library.partFiles[0]).toBe(file);
  });
});

const MESH: ImportedMeshFeature = { id: 'mesh-1', name: 'scan', kind: 'importedMesh', meshRef: 'payload',
  suppressed: false, triangleCount: 12, source: { format: 'stl', fileName: 'scan.stl', unit: 'mm', byteLength: 684 } };

/** A mesh-only leaf and a leaf holding the exact box plus a mesh, placed flat and under one child assembly. */
async function meshFixture() {
  const f = await fixture();
  const exact = f.inputs.library.parts.get(f.partRef);
  if (exact === undefined) throw new Error('exact part missing');
  const stamp = { importedAt: '2026-10-16T00:00:00.000Z' };
  const scan = await embedPart(EMPTY_PART_LIBRARY, appendSolid(createEmptyPartDocument(), MESH), 'scan.pcad', 'scan.pcad', stamp);
  const mixed = await embedPart(scan.library, appendSolid(exact, MESH), 'mixed.pcad', 'mixed.pcad', stamp);
  const leaves = [component('scan', { kind: 'part', partRef: scan.partRef }),
    component('mixed', { kind: 'part', partRef: mixed.partRef }, placement(30, 0, 0))];
  const subAssemblies = new Map([['child', assembly(leaves)]]);
  const library = { ...mixed.library, assemblies: subAssemblies };
  const flat: JointOccurrenceInputs = { document: assembly(leaves), library, subAssemblies };
  const nested: JointOccurrenceInputs = { document: assembly([
    component('A', { kind: 'subAssembly', assemblyRef: 'child' }, placement(0, 0, 10))]), library, subAssemblies };
  return { flat, nested, scanRef: scan.partRef, mixedRef: mixed.partRef };
}

describe('joint occurrence leaves holding triangle meshes', () => {
  it('resolves mesh-only and mixed leaves by path while the analytic lookup still refuses mesh-only geometry', async () => {
    const f = await meshFixture();
    const cases: readonly (readonly [JointOccurrenceInputs, readonly string[]])[] = [[f.flat, []], [f.nested, ['A']]];
    for (const [inputs, prefix] of cases) {
      const solved = view(inputs);
      const scanPath = [...prefix, 'scan'], mixedPath = [...prefix, 'mixed'];
      const scan = resolveJointOccurrenceLeaf(inputs, scanPath, solved);
      if (!scan.ok) throw new Error('mesh-only leaf must resolve by path');
      expect(scan.occurrence.path).toEqual(scanPath);
      expect(scan.occurrence.partKey).toBe(f.scanRef);
      expect(scan.occurrence.resolvedPart.steps).toEqual([]);
      expect(scan.occurrence.resolvedPart.meshBodies.map(body => [body.featureId, body.visible])).toEqual([['mesh-1', true]]);
      expect(scan.occurrence.resolvedPart.liveBodyIds).toEqual(['mesh-1']);
      expect(resolveJointOccurrence(inputs, scanPath, solved)).toEqual({ ok: false, code: 'unsupported-geometry', index: prefix.length });
      const mixed = resolveJointOccurrenceLeaf(inputs, mixedPath, solved);
      expect(resolveJointOccurrence(inputs, mixedPath, solved)).toEqual(mixed);
      if (!mixed.ok) throw new Error('mixed leaf must resolve by path');
      expect(mixed.occurrence.partKey).toBe(f.mixedRef);
      expect(mixed.occurrence.resolvedPart.steps.map(step => step.featureId)).toEqual(['solid-1']);
      expect(mixed.occurrence.resolvedPart.meshBodies.map(body => [body.featureId, body.visible])).toEqual([['mesh-1', true]]);
      expect(mixed.occurrence.resolvedPart.liveBodyIds).toEqual(['solid-1', 'mesh-1']);
    }
  });

  it('shares every identity refusal between the leaf lookup and the analytic lookup', async () => {
    const f = await meshFixture();
    const solved = view(f.nested);
    expect(resolveJointOccurrenceLeaf({ ...f.nested, document: { ...f.nested.document } }, ['A', 'scan'], solved))
      .toEqual({ ok: false, code: 'stale-view', index: 0 });
    for (const ids of [[], ['A'], ['A', 'absent'], ['A', 'scan', 'extra']]) {
      expect(resolveJointOccurrenceLeaf(f.nested, ids, solved)).toEqual(resolveJointOccurrence(f.nested, ids, solved));
    }
  });
});

interface Refusal {
  readonly ids: readonly string[];
  readonly inputs: JointOccurrenceInputs;
  readonly view: JointOccurrenceView;
  readonly index: number;
}

/** The smallest input reaching each failure code of the shared walk, plus the analytic check of resolveJointOccurrence. */
async function refusals(): Promise<Record<JointOccurrenceFailureCode, Refusal>> {
  const f = await fixture();
  const root = f.inputs.document.components[0], file = f.inputs.library.partFiles[0];
  if (root === undefined || file === undefined) throw new Error('fixture metadata missing');
  const viewed = (inputs: JointOccurrenceInputs, ids: readonly string[], index: number): Refusal =>
    ({ ids, inputs, view: view(inputs), index });
  const listed = (partFiles: typeof f.inputs.library.partFiles, index: number): Refusal => {
    const inputs = { ...f.inputs, library: { ...f.inputs.library, partFiles } };
    return { ids: ['A', 'plate'], inputs, view: { ...f.solved, source: inputs }, index };
  };
  const flat = { ...f.inputs, document: assembly([f.leaf]) };
  const flatView = view(flat);
  const part = flatView.resolved.parts.get(f.partRef);
  if (part === undefined) throw new Error('resolved part missing');
  // A child placing itself. resolveAssembly records the cycle as a view error, which the walk would refuse first as
  // unresolved-view at index 0, so the view drops that error to reach the walk's own cycle guard.
  const loops = new Map([['child', assembly([component('loop', { kind: 'subAssembly', assemblyRef: 'child' })])]]);
  const cyclic = { ...f.inputs, subAssemblies: loops, library: { ...f.inputs.library, assemblies: loops } };
  const cyclicView = view(cyclic);
  const orphan = { ...f.inputs, subAssemblies: new Map<string, AssemblyDocument>() };
  return {
    'invalid-path': { ids: [], inputs: f.inputs, view: f.solved, index: 0 },
    'stale-view': { ids: ['A', 'plate'], inputs: { ...f.inputs, document: { ...f.inputs.document } }, view: f.solved, index: 0 },
    'depth-exceeded': { ids: Array.from({ length: 10 }, () => 'A'), inputs: f.inputs, view: f.solved, index: 8 },
    'missing-component': { ids: ['A', 'absent'], inputs: f.inputs, view: f.solved, index: 1 },
    'ambiguous-component': viewed({ ...f.inputs, document: assembly([root, root]) }, ['A', 'plate'], 0),
    'suppressed-component': viewed({ ...f.inputs, document: assembly([{ ...root, suppressed: true }]) }, ['A', 'plate'], 0),
    'invalid-placement': viewed({ ...f.inputs, document: assembly([{ ...f.leaf, placement: placement(2, 0, 0, [0, 0, 0, 0]) }]) },
      ['plate'], 0),
    'inconsistent-tree': { ids: ['plate'], inputs: flat,
      view: { ...flatView, resolved: { ...flatView.resolved, placements: new Map() } }, index: 0 },
    'not-subassembly': { ids: ['A', 'plate', 'extra'], inputs: f.inputs, view: f.solved, index: 1 },
    'cyclic-path': { ids: ['A', 'loop', 'plate'], inputs: cyclic,
      view: { ...cyclicView, resolved: { ...cyclicView.resolved, errors: [] } }, index: 1 },
    'missing-subassembly': { ids: ['A', 'plate'], inputs: orphan, view: { ...f.solved, source: orphan }, index: 0 },
    'unresolved-view': { ids: ['A', 'plate'], inputs: f.inputs, index: 0, view: { ...f.solved, resolved: { ...f.solved.resolved,
      errors: [{ componentId: 'A', code: 'invalidValue', text: { key: 'assembly.error.invalidPlacement', parameters: {} } }] } } },
    'unsupported-leaf': { ids: ['A'], inputs: f.inputs, view: f.solved, index: 0 },
    'ambiguous-source': listed([file, file], 1),
    'missing-source': listed([], 1),
    'unsupported-geometry': { ids: ['plate'], inputs: flat, index: 0, view: { ...flatView, resolved: { ...flatView.resolved,
      parts: new Map([[f.partRef, { ...part, steps: [], liveBodyIds: [] }]]) } } },
  };
}

describe('joint occurrence failure codes', () => {
  it('refuses every code at its index in both lookups, except that the leaf lookup accepts unanalysable geometry', async () => {
    const cases = Object.entries(await refusals());
    expect(cases).toHaveLength(16);
    for (const [code, { ids, inputs, view: solved, index }] of cases) {
      expect(resolveJointOccurrence(inputs, ids, solved), code).toEqual({ ok: false, code, index });
      const leaf = resolveJointOccurrenceLeaf(inputs, ids, solved);
      if (code === 'unsupported-geometry') expect(leaf.ok, code).toBe(true);
      else expect(leaf, code).toEqual({ ok: false, code, index });
    }
  });
});
