import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';
import type { SubShapeRef } from '../geometry/subShapeRef.js';
import { appendSolid, createEmptyPartDocument, replaceSketch } from '../part/createPartDocument.js';
import type { HoleFeature, PrimitiveFeature } from '../part/types.js';
import { absoluteCoordinate, appendFeature, createPointFeature } from '../sketch/createSketchDocument.js';
import { createAssemblyDocument, DEFAULT_COMPONENT_PLACEMENT } from './createAssemblyDocument.js';
import { prepareJointOccurrencePair, type JointOccurrenceCommandContext } from './jointOccurrenceSelection.js';
import { embedPart, EMPTY_PART_LIBRARY } from './partLibrary.js';
import { resolveAssembly } from './resolveAssembly.js';
import type { AssemblyComponent, AssemblyDocument, Mate, Placement } from './types.js';
import { commitOccurrenceFilletWeld, previewOccurrenceFilletWeld, type OccurrenceWeldPicks } from './welding/bindWeldSelection.js';
import { BASE_BOX, STANDING_BOX, teeRequest, weldTestPlacement } from './welding/filletWeld.testSupport.js';
import { filletWeldSegmentOptions } from './welding/filletWeldPart.js';
import { commitOccurrenceBoltedJoint, previewOccurrenceBoltedJoint, type BoltedJointChoices, type OccurrenceHolePick } from './fastening/boltedJointCommand.js';

const A = 'A/子,"α', B = 'B/子,"β';

function leaf(id: string, ref: string, placement: Placement): AssemblyComponent {
  return { id, name: id, source: { kind: 'part', partRef: ref }, placement,
    fixed: false, visible: true, suppressed: false };
}

async function fixture(rootPlacement = DEFAULT_COMPONENT_PLACEMENT) {
  const box = (name: string, x: number, y: number, z: number) => {
    const feature: PrimitiveFeature = { id: 'extrude-1', name, kind: 'primitive', suppressed: false,
      origin: { kind: 'coordinate', value: absoluteCoordinate(0, 0, 0) }, axis: { kind: 'world', axis: 'z' },
      shape: { kind: 'box', sizeX: expressionValueFromNumber(x), sizeY: expressionValueFromNumber(y), sizeZ: expressionValueFromNumber(z) } };
    return appendSolid(createEmptyPartDocument(), feature);
  };
  const standing = await embedPart(EMPTY_PART_LIBRARY, box('standing', 100, 8, 50), 's.pcad', 's.pcad');
  const base = await embedPart(standing.library, box('base', 100, 60, 10), 'b.pcad', 'b.pcad');
  const child: AssemblyDocument = { ...createAssemblyDocument('shared child'), components: [
    leaf('standing', standing.partRef, weldTestPlacement([0, 26, 10])),
    leaf('base', base.partRef, DEFAULT_COMPONENT_PLACEMENT),
  ] };
  const owner = (id: string): AssemblyComponent => ({ id, name: id,
    source: { kind: 'subAssembly', assemblyRef: 'child' }, placement: rootPlacement,
    fixed: false, visible: true, suppressed: false });
  const document = { ...createAssemblyDocument('root'), components: [owner(A), owner(B)] };
  const subAssemblies = new Map([['child', child]]);
  const inputs = { document, library: { ...base.library, assemblies: subAssemblies }, subAssemblies };
  const request = teeRequest();
  const picks: OccurrenceWeldPicks = { first: { path: [A, 'standing'], ref: request.first.face },
    edge: { path: [A, 'standing'], ref: request.edge.edge }, second: { path: [B, 'base'], ref: request.second.face } };
  const context: JointOccurrenceCommandContext = { inputs,
    view: { source: inputs, resolved: resolveAssembly(document, { library: inputs.library, subAssemblies }) },
    partDocument: occurrence => occurrence.leafComponent.source.kind === 'part'
      ? inputs.library.parts.get(occurrence.leafComponent.source.partRef) ?? null : null,
    resolveFace: () => ({ status: 'missing' }),
    resolveWeldGeometry: (occurrence, ref) => ref.fingerprint.kind === 'edge'
      ? { kind: 'edge', curveKind: 'line', length: 100, position: [50, 8, 0], axis: [1, 0, 0], radius: null }
      : occurrence.leafComponent.id === 'standing'
        ? { kind: 'face', surfaceKind: 'plane', area: 5000, position: [50, 8, 25], axis: [0, 1, 0], radius: null }
        : { kind: 'face', surfaceKind: 'plane', area: 6000, position: [50, 30, 10], axis: [0, 0, 1], radius: null },
    bodiesOf: occurrence => [occurrence.leafComponent.id === 'standing' ? STANDING_BOX : BASE_BOX],
  };
  const choices = { legOnFirst: 8, legOnSecond: 6, materialId: 'aluminum', segments: [{ start: 10, length: 20 }] };
  return { context, child, picks, choices };
}

function replaceRoot(context: JointOccurrenceCommandContext, document: AssemblyDocument): JointOccurrenceCommandContext {
  const inputs = { ...context.inputs, document };
  return { ...context, inputs, view: { source: inputs,
    resolved: resolveAssembly(document, { library: inputs.library, subAssemblies: inputs.subAssemblies }) } };
}

/** 根の部品 frame と持ち主 A の原点を合わせる合致(今の配置のままで満たされている)。X-07 の入れ子の締結で止める拘束。 */
const FRAME_MATE: Mate = { id: 'mate-1', name: 'frame mate', kind: 'coincident', flipped: false, suppressed: false,
  a: { kind: 'origin', componentId: A, element: 'origin' }, b: { kind: 'origin', componentId: 'frame', element: 'origin' } };

/**
 * 厚さ10の板の通し穴 9 を、2 つの部分組立の葉として向かい合わせる(M8・長さ 30 の既知の組)。`withFrameMate` の時は、
 * 根に固定の板の部品 frame を足し、持ち主 A と frame を FRAME_MATE で結ぶ。
 */
async function boltFixture(withFrameMate = false) {
  const value = expressionValueFromNumber;
  const ref = (bodyFeatureId: string, index: number): SubShapeRef => ({ bodyFeatureId, index,
    fingerprint: { kind: 'face', surfaceKind: 'plane', area: 800, position: [20, 10, 0], axis: [0, 0, 1], radius: null } });
  let part = createEmptyPartDocument();
  const sketch = part.sketches[0];
  if (sketch === undefined) throw new Error('initial sketch missing');
  const point = createPointFeature(sketch, absoluteCoordinate(20, 10, 0));
  part = replaceSketch(part, appendFeature(sketch, point));
  const box: PrimitiveFeature = { id: 'base-1', name: 'plate', kind: 'primitive', suppressed: false,
    origin: { kind: 'coordinate', value: absoluteCoordinate(0, 0, -10) }, axis: { kind: 'world', axis: 'z' },
    shape: { kind: 'box', sizeX: value(40), sizeY: value(20), sizeZ: value(10) } };
  const hole: HoleFeature = { id: 'hole-1', name: 'clearance', kind: 'hole', suppressed: false,
    targetFeatureId: box.id, face: ref(box.id, 0), centers: [{ sketchId: sketch.id, pointFeatureId: point.id }],
    diameter: value(9), depth: { kind: 'through' }, tiltAngle: value(0), tiltAzimuth: value(0) };
  part = appendSolid(appendSolid(part, box), hole);
  const embedded = await embedPart(EMPTY_PART_LIBRARY, part, 'plate.pcad', 'plate.pcad');
  const child: AssemblyDocument = { ...createAssemblyDocument('plate child'),
    components: [leaf('plate', embedded.partRef, DEFAULT_COMPONENT_PLACEMENT)] };
  const owner = (id: string, placement: Placement): AssemblyComponent => ({ id, name: id, placement,
    source: { kind: 'subAssembly', assemblyRef: 'child' }, fixed: false, visible: true, suppressed: false });
  const root = { ...createAssemblyDocument('root'), components: [owner(A, DEFAULT_COMPONENT_PLACEMENT),
    owner(B, weldTestPlacement([0, 20, 0], [1, 0, 0, 0]))] };
  const document: AssemblyDocument = withFrameMate ? { ...root, mates: [FRAME_MATE],
    components: [...root.components, { ...leaf('frame', embedded.partRef, DEFAULT_COMPONENT_PLACEMENT), fixed: true }] } : root;
  const subAssemblies = new Map([['child', child]]);
  const inputs = { document, library: { ...embedded.library, assemblies: subAssemblies }, subAssemblies };
  const context: JointOccurrenceCommandContext = { inputs,
    view: { source: inputs, resolved: resolveAssembly(document, { library: inputs.library, subAssemblies }) },
    partDocument: () => part, bodiesOf: () => null, resolveWeldGeometry: () => null,
    resolveFace: (_occurrence, reference) => reference.index === 1
      ? { status: 'matched', geometry: { kind: 'face', surfaceKind: 'cylinder', area: 90 * Math.PI,
        position: [20, 10, -5], axis: [0, 0, 1], axisOrigin: [20, 10, -5], cylinderSpan: [-5, 5], radius: 4.5 },
        wall: { status: 'hole', origin: { kind: 'hole-face', featureId: hole.id,
          center: { sketchId: sketch.id, producer: { kind: 'point', featureId: point.id } },
          placement: { kind: 'original' }, stage: 'bore', role: 'wall' } } }
      : { status: 'matched', geometry: { kind: 'face', surfaceKind: 'plane', area: 800,
        position: [20, 10, 0], axis: [0, 0, 1], radius: null }, wall: { status: 'unnamed' } },
  };
  const pick = { componentId: 'plate', holeFeatureId: hole.id, holeFace: ref(hole.id, 1), matingFace: ref(hole.id, 2) };
  const first: OccurrenceHolePick = { path: [A, 'plate'], pick }, second: OccurrenceHolePick = { path: [B, 'plate'], pick };
  const choices: BoltedJointChoices = { explicitBolt: { nominal: 'M8', threadSeries: 'coarse' },
    dimensionSeries: 'annexJA', headWashers: [], nutWashers: [], minimumProtrusion: 2,
    engagement: 12, blindBottomClearance: 2, lengthAvailability: [{ boltRowKey: 'JIS-B-1180:2014:M8:P1.25:annexJA',
      lengths: [30], basis: 'perDiameterEvidence', verified: true, source: 'independent test fixture, not JIS availability' }] };
  return { context, document, child, part, first, second, choices };
}

describe('nested joint commands: zero-motion adapter', () => {
  it('commits a through bolt and nut between repeated child plates at independently known seats', async () => {
    const { context, document, child, part, first, second, choices } = await boltFixture();
    const before = JSON.stringify([document, child, part]);
    const preview = previewOccurrenceBoltedJoint(context, first, second, choices);
    if (!preview.ok) throw new Error(JSON.stringify(preview));
    expect(preview.plan.boltLength).toBe(30);
    const result = commitOccurrenceBoltedJoint(context, first, second, choices, preview);
    if (!result.ok) throw new Error(result.reason);
    expect(result.componentIds).toHaveLength(2);
    const hardware = result.document.components.filter(component => result.componentIds.includes(component.id));
    expect(hardware.map(component => component.placement.position.map(entry => entry.value))).toEqual([[20, 10, -10], [20, 10, 10]]);
    expect(result.document.components.map(component => component.id)).toEqual([A, B, ...result.componentIds]);
    expect(result.document.components.slice(0, 2).map(component => component.placement)).toEqual(document.components.map(component => component.placement));
    expect(result.connection).toEqual({ kind: 'bolt', firstPath: [A, 'plate'], secondPath: [B, 'plate'], componentIds: result.componentIds });
    expect(JSON.stringify([document, child, part])).toBe(before);
    const changed = replaceRoot(context, { ...document, name: 'changed ancestor snapshot' });
    const refused = commitOccurrenceBoltedJoint(changed, first, second, choices, preview);
    expect(refused).toEqual({ ok: false, document: changed.inputs.document, reason: 'preview-changed' });
    expect(refused.document).toBe(changed.inputs.document);
  });

  it('bolts owners held by a mate only after the user selects the mate, which is suppressed and kept (X-07)', async () => {
    const { context, document, first, second, choices } = await boltFixture(true);
    const refused = previewOccurrenceBoltedJoint(context, first, second, choices);
    // 溶接と同じく、持ち主を決める拘束を消さずに断り、止める拘束を選ぶための計画(今の文書・持ち主・当たる拘束の行)を添える。
    expect(refused).toEqual({ ok: false, reason: 'owner-constrained', rejections: [], conflictPlan: {
      document, owners: [A, B], conflicts: [{ kind: 'mate', id: 'mate-1', names: ['frame mate'] }] } });
    if (refused.ok || refused.conflictPlan === undefined) throw new Error('the frame mate must be offered');
    const plan = refused.conflictPlan;
    expect(plan.document).toBe(context.inputs.document);
    const unselected = previewOccurrenceBoltedJoint({ ...context, weldConstraintChoice: { plan, selected: [] } }, first, second, choices);
    expect(unselected.ok ? null : unselected.reason).toBe('owner-constrained');
    const chosen: JointOccurrenceCommandContext = { ...context,
      weldConstraintChoice: { plan, selected: [{ kind: 'mate', id: 'mate-1' }] } };
    const preview = previewOccurrenceBoltedJoint(chosen, first, second, choices);
    if (!preview.ok) throw new Error(JSON.stringify(preview));
    const result = commitOccurrenceBoltedJoint(chosen, first, second, choices, preview);
    if (!result.ok) throw new Error(result.reason);
    expect(result.document.mates).toEqual([{ ...FRAME_MATE, suppressed: true }]);
    expect(result.componentIds).toHaveLength(2);
    expect(result.connection).toEqual({ kind: 'bolt', firstPath: [A, 'plate'], secondPath: [B, 'plate'], componentIds: result.componentIds });
    expect(document.mates[0]).toBe(FRAME_MATE);
    expect(FRAME_MATE.suppressed).toBe(false);
  });

  it('穴がずれた入れ子の部品は、固定でなく入れ子が理由の印で断る(根の部品との組・同じ部分組立の中も。X-07)', async () => {
    const f = await boltFixture();
    const plateRef = f.child.components[0]?.source;
    if (plateRef?.kind !== 'part') throw new Error('plate');
    const blocked = (context: JointOccurrenceCommandContext, first: OccurrenceHolePick, second: OccurrenceHolePick) => {
      const before = JSON.stringify(context.inputs.document);
      const result = previewOccurrenceBoltedJoint(context, first, second, f.choices);
      if (result.ok) throw new Error('shifted holes must be refused');
      expect(JSON.stringify(context.inputs.document)).toBe(before);
      return result.rejections.map(rejection => [rejection.code, rejection.alignmentBlockedBy]);
    };
    const expected = [['alignmentBlocked', 'nestedComponent'], ['axesNotCoaxial', undefined]];
    const shifted = weldTestPlacement([1, 20, 0], [1, 0, 0, 0]);
    const separate = replaceRoot(f.context, { ...f.document, components: f.document.components.map(component =>
      component.id === B ? { ...component, placement: shifted } : component) });
    expect(blocked(separate, f.first, f.second)).toEqual(expected);
    const withRootPlate = replaceRoot(f.context, { ...f.document, components: [
      ...f.document.components.filter(component => component.id === A), leaf('plate', plateRef.partRef, shifted)] });
    expect(blocked(withRootPlate, f.first, { ...f.second, path: ['plate'] })).toEqual(expected);
    // 同じ部分組立の中の 2 枚。
    const pair: AssemblyDocument = { ...f.child, components: [...f.child.components, leaf('plate-2', plateRef.partRef, shifted)] };
    const subAssemblies = new Map([['child', pair]]);
    const inputs = { ...f.context.inputs, subAssemblies, library: { ...f.context.inputs.library, assemblies: subAssemblies } };
    const together: JointOccurrenceCommandContext = { ...f.context, inputs, view: { source: inputs,
      resolved: resolveAssembly(inputs.document, { library: inputs.library, subAssemblies }) } };
    expect(blocked(together, f.first, { path: [A, 'plate-2'], pick: { ...f.second.pick, componentId: 'plate-2' } })).toEqual(expected);
  });

  it('持ち主を利用者が両方固定している時は、今までの固定の断りのまま(入れ子の印を付けない)', async () => {
    const f = await boltFixture();
    const fixed = replaceRoot(f.context, { ...f.document, components: f.document.components.map(component => ({ ...component, fixed: true,
      placement: component.id === B ? weldTestPlacement([1, 20, 0], [1, 0, 0, 0]) : component.placement })) });
    const result = previewOccurrenceBoltedJoint(fixed, f.first, f.second, f.choices);
    if (result.ok) throw new Error('shifted holes must be refused');
    expect(result.rejections.map(rejection => rejection.code)).toEqual(['alignmentBlocked', 'axesNotCoaxial']);
    expect(result.rejections.every(rejection => rejection.alignmentBlockedBy === undefined)).toBe(true);
  });

  it('composes noncommuting ancestor rotations in order before committing the world-space bead', async () => {
    const f = await fixture(weldTestPlacement([5, -7, 3], [0, 0, Math.SQRT1_2, Math.SQRT1_2]));
    const turn: AssemblyComponent = { id: 'turn', name: 'turn', source: { kind: 'subAssembly', assemblyRef: 'inner' },
      placement: weldTestPlacement([0, 0, 0], [Math.SQRT1_2, 0, 0, Math.SQRT1_2]), fixed: false, visible: true, suppressed: false };
    const wrapper = { ...createAssemblyDocument('wrapper'), components: [turn] };
    const subAssemblies = new Map([['child', wrapper], ['inner', f.child]]);
    const inputs = { ...f.context.inputs, subAssemblies, library: { ...f.context.inputs.library, assemblies: subAssemblies } };
    const context = { ...f.context, inputs, view: { source: inputs,
      resolved: resolveAssembly(inputs.document, { library: inputs.library, subAssemblies }) } };
    const picks: OccurrenceWeldPicks = { first: { ...f.picks.first, path: [A, 'turn', 'standing'] },
      edge: { ...f.picks.edge, path: [A, 'turn', 'standing'] }, second: { ...f.picks.second, path: [B, 'turn', 'base'] } };
    const preview = previewOccurrenceFilletWeld(context, picks, f.choices);
    if (!preview.ok) throw new Error(JSON.stringify(preview));
    // Rx90: (0,34,10)->(0,-10,34); Rz90 then translation: (15,-7,37).
    preview.plan.frame.origin.forEach((entry, index) => expect(entry).toBeCloseTo([15, -7, 37][index] ?? NaN, 10));
    const result = commitOccurrenceFilletWeld(context, picks, f.choices, preview);
    if (!result.ok) throw new Error(result.reason);
    const bead = result.document.components.find(component => result.componentIds.includes(component.id));
    expect(bead).toBeDefined();
    bead?.placement.position.forEach((entry, index) => expect(entry.value).toBeCloseTo([15, 3, 37][index] ?? NaN, 10));
    expect(inputs.subAssemblies.get('inner')).toBe(f.child);
    expect(result.connection.firstPath).toEqual([A, 'turn', 'standing']);
  });

  it('uses a solved leaf pose different from its saved pose without changing the child', async () => {
    const f = await fixture();
    const child = { ...f.child, components: f.child.components.map(component => component.id === 'standing'
      ? { ...component, placement: DEFAULT_COMPONENT_PLACEMENT } : component) };
    const subAssemblies = new Map([['child', child]]);
    const inputs = { ...f.context.inputs, subAssemblies, library: { ...f.context.inputs.library, assemblies: subAssemblies } };
    const saved = resolveAssembly(inputs.document, { library: inputs.library, subAssemblies });
    const nested = saved.subAssemblies?.get(A);
    if (nested === undefined) throw new Error('nested solve missing');
    // Inject an independently specified completed constraint-solver pose, not a saved placement.
    const placements = new Map(nested.resolved.placements);
    placements.set('standing', { position: [0, 26, 10], rotation: [0, 0, 0, 1] });
    const solvedChildren = new Map(saved.subAssemblies);
    solvedChildren.set(A, { ...nested, resolved: { ...nested.resolved, placements } });
    const context = { ...f.context, inputs, view: { source: inputs, resolved: { ...saved, subAssemblies: solvedChildren } } };
    const before = JSON.stringify(child);
    const preview = previewOccurrenceFilletWeld(context, f.picks, f.choices);
    if (!preview.ok) throw new Error(JSON.stringify(preview));
    expect(preview.plan.frame.origin).toEqual([0, 34, 10]);
    const result = commitOccurrenceFilletWeld(context, f.picks, f.choices, preview);
    if (!result.ok) throw new Error(result.reason);
    expect(result.document.components.find(component => result.componentIds.includes(component.id))?.placement.position.map(entry => entry.value))
      .toEqual([10, 34, 10]);
    expect(JSON.stringify(child)).toBe(before);
  });

  it('inserts a real weld at the independently known frame, with only root-owned generated IDs', async () => {
    const f = await fixture();
    const beforeChild = JSON.stringify(f.child);
    const preview = previewOccurrenceFilletWeld(f.context, f.picks, f.choices);
    expect(preview.ok).toBe(true);
    if (!preview.ok) throw new Error(JSON.stringify(preview));
    expect(preview.plan.frame.origin).toEqual([0, 34, 10]);
    expect(preview.plan.nominalVolume).toBe(480);
    const result = commitOccurrenceFilletWeld(f.context, f.picks, f.choices, preview);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.reason);
    expect(result.connection.firstPath).toEqual([A, 'standing']);
    expect(result.connection.secondPath).toEqual([B, 'base']);
    expect(result.componentIds).toHaveLength(1);
    const bead = result.document.components.find(component => result.componentIds.includes(component.id));
    expect(bead?.placement.position.map(value => value.value)).toEqual([10, 34, 10]);
    expect(result.document.components.map(component => component.id)).toEqual([A, B, ...result.componentIds]);
    expect(result.document.components.every(component => !component.id.startsWith('['))).toBe(true);
    expect(bead?.source.kind).toBe('standardPart');
    if (bead?.source.kind !== 'standardPart') throw new Error('generated weld missing');
    expect(filletWeldSegmentOptions(bead.source.options)?.parts).toEqual([A, B]);
    expect(JSON.stringify(f.child)).toBe(beforeChild);
    expect(f.context.inputs.subAssemblies.get('child')).toBe(f.child);
    expect(f.context.inputs.document.components).toHaveLength(2);
  });

  it('rotates world geometry once and retains distinct repeated leaf identities', async () => {
    const f = await fixture(weldTestPlacement([5, -7, 3], [0, 0, Math.SQRT1_2, Math.SQRT1_2]));
    const preview = previewOccurrenceFilletWeld(f.context, f.picks, f.choices);
    if (!preview.ok) throw new Error(JSON.stringify(preview));
    preview.plan.frame.origin.forEach((value, index) => expect(value).toBeCloseTo([-29, -7, 13][index] ?? NaN, 10));
    const pair = prepareJointOccurrencePair(f.context, [A, 'standing'], [B, 'standing']);
    if (!pair.ok) throw new Error(pair.reason);
    expect(pair.pair.first.sourceKey).toBe(pair.pair.second.sourceKey);
    expect(pair.pair.first.occurrenceKey).not.toBe(pair.pair.second.occurrenceKey);
    expect(pair.pair.first.motionOwnerId).toBe(A);
    expect(pair.pair.second.motionOwnerId).toBe(B);
  });

  it.each<'contentHash' | 'attachmentsDigest'>(['contentHash', 'attachmentsDigest'])('refuses stale %s changes atomically', async field => {
    const f = await fixture();
    const preview = previewOccurrenceFilletWeld(f.context, f.picks, f.choices);
    if (!preview.ok) throw new Error(JSON.stringify(preview));
    const inputs = { ...f.context.inputs, library: { ...f.context.inputs.library,
      partFiles: f.context.inputs.library.partFiles.map(file => ({ ...file, [field]: `${file[field]}-changed` })) } };
    const context = { ...f.context, inputs, view: { ...f.context.view, source: inputs } };
    const result = commitOccurrenceFilletWeld(context, f.picks, f.choices, preview);
    expect(result).toEqual({ ok: false, document: inputs.document, reason: 'preview-changed' });
    expect(result.document).toBe(inputs.document);
    expect(inputs.document.components).toHaveLength(2);
  });

  it('stores a weld inside only the selected occurrence of a repeated child at a rotated pose', async () => {
    const rootPlacement = weldTestPlacement([30, 20, 10], [0.5, 0.5, 0.5, 0.5]);
    const { context, child, picks, choices } = await fixture(rootPlacement);
    const siblings: OccurrenceWeldPicks = { ...picks, second: { ...picks.second, path: [A, 'base'] } };
    const preview = previewOccurrenceFilletWeld(context, siblings, choices);
    if (!preview.ok) throw new Error(JSON.stringify(preview));
    const result = commitOccurrenceFilletWeld(context, siblings, choices, preview);
    if (!result.ok || result.library === undefined) throw new Error('expected an isolated child assembly');
    expect(result.document.components).toHaveLength(2);
    expect(result.document.components[1]).toBe(context.inputs.document.components[1]);
    const origin = result.document.components[0];
    expect(origin.placement).toBe(rootPlacement);
    if (origin.source.kind !== 'subAssembly') throw new Error('selected occurrence must remain a subassembly');
    expect(origin.source.assemblyRef).not.toBe('child');
    expect(result.library.assemblies?.get('child')).toBe(child);
    const updated = result.library.assemblies?.get(origin.source.assemblyRef);
    expect(updated?.jointOccurrenceConnections).toEqual([
      { kind: 'weld', firstPath: ['standing'], secondPath: ['base'], componentIds: result.componentIds },
    ]);
    const bead = updated?.components.find(component => component.id === result.componentIds[0]);
    expect(bead?.source.kind).toBe('standardPart');
    expect(bead?.placement.position.map(value => value.value)).toEqual([10, 34, 10]);
    expect(updated?.components.slice(0, 2).map(component => component.rigidGroupId)).toEqual([bead?.rigidGroupId, bead?.rigidGroupId]);
    const stale = replaceRoot(context, { ...context.inputs.document });
    expect(commitOccurrenceFilletWeld(stale, siblings, choices, preview))
      .toEqual({ ok: false, document: stale.inputs.document, reason: 'preview-changed' });
  });

  it('refuses same-owner leaves, suppression and a root solved pose its child solve does not match', async () => {
    const f = await fixture();
    expect(prepareJointOccurrencePair(f.context, [A, 'standing'], [A, 'base']))
      .toEqual({ ok: false, reason: 'same-owner-unsupported' });
    const suppressed = replaceRoot(f.context, { ...f.context.inputs.document,
      components: f.context.inputs.document.components.map(component => ({ ...component, suppressed: true })) });
    expect(previewOccurrenceFilletWeld(suppressed, f.picks, f.choices).ok).toBe(false);
    // 根の解だけを動かし、子の組の解を合わせていない(食い違った)解は、経路が解けずに断る。
    const resolved = { ...f.context.view.resolved, placements: new Map(f.context.view.resolved.placements) };
    resolved.placements.set(A, { position: [10, 0, 0], rotation: [0, 0, 0, 1] });
    expect(previewOccurrenceFilletWeld({ ...f.context, view: { ...f.context.view, resolved } }, f.picks, f.choices))
      .toEqual({ ok: false, reason: 'occurrence-unavailable', rejections: [] });
  });

  // W-05(利用者の指示 2026-12-07「アセンブリ内の部品で溶接できないなどの制限を私は許容してない」で「断る」から「通る」へ替えた):
  // 解いた根の位置が保存した位置と違う時は、解いた位置を保存した位置へ書いてから置く(同じ 1 つの文書。元の文書は変えない)。
  it('writes a solved root pose that differs from the saved one into the same committed document (W-05)', async () => {
    const f = await fixture();
    // 両方の持ち主を +10 mm(x)動かした解(子の組の解も合わせた、食い違いの無い解)。保存した文書は原点のまま。
    // 互いの位置は変わらないので、溶接の形は x へ 10 ずれるだけ。
    const { document, library, subAssemblies } = f.context.inputs;
    const solvedDocument = { ...document, components: document.components.map(component =>
      ({ ...component, placement: weldTestPlacement([10, 0, 0]) })) };
    const resolved = resolveAssembly(solvedDocument, { library, subAssemblies });
    const context = { ...f.context, view: { ...f.context.view, resolved } };
    const pair = prepareJointOccurrencePair(context, [A, 'standing'], [B, 'base']);
    if (!pair.ok) throw new Error(pair.reason);
    expect([...pair.pair.ownerPlacements.keys()]).toEqual([A, B]);
    const preview = previewOccurrenceFilletWeld(context, f.picks, f.choices);
    if (!preview.ok) throw new Error(JSON.stringify(preview));
    expect(preview.plan.frame.origin).toEqual([10, 34, 10]);
    const before = JSON.stringify(f.context.inputs.document);
    const result = commitOccurrenceFilletWeld(context, f.picks, f.choices, preview);
    if (!result.ok) throw new Error(result.reason);
    const owners = result.document.components.filter(component => component.id === A || component.id === B);
    expect(owners.map(component => [component.placement.position.map(entry => entry.value), component.placement.rotation]))
      .toEqual([[[10, 0, 0], [0, 0, 0, 1]], [[10, 0, 0], [0, 0, 0, 1]]]);
    expect(result.document.components.find(component => result.componentIds.includes(component.id))?.placement.position
      .map(entry => entry.value)).toEqual([20, 34, 10]);
    expect(JSON.stringify(f.context.inputs.document)).toBe(before);
    // 保存した位置が解と合う持ち主は書かない(同じ部品のまま)。
    const agreed = prepareJointOccurrencePair(f.context, [A, 'standing'], [B, 'base']);
    if (!agreed.ok) throw new Error(agreed.reason);
    expect(agreed.pair.ownerPlacements.size).toBe(0);
  });

  it('keeps fixed owners fixed and rejects an affected mate without deleting it', async () => {
    const f = await fixture();
    const fixed = replaceRoot(f.context, { ...f.context.inputs.document,
      components: f.context.inputs.document.components.map(component => ({ ...component, fixed: true, rigidGroupId: 'existing' })) });
    const preview = previewOccurrenceFilletWeld(fixed, f.picks, f.choices);
    if (!preview.ok) throw new Error(JSON.stringify(preview));
    const result = commitOccurrenceFilletWeld(fixed, f.picks, f.choices, preview);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.reason);
    expect(result.document.components.slice(0, 2).every(component => component.fixed)).toBe(true);
    expect(result.document.components[2]?.fixed).toBe(false);
    const mate: Mate = { id: 'mate-1', name: 'existing mate', kind: 'coincident', flipped: false, suppressed: false,
      a: { kind: 'origin', componentId: A, element: 'origin' },
      b: { kind: 'origin', componentId: B, element: 'origin' } };
    const constrained = replaceRoot(f.context, { ...f.context.inputs.document, mates: [mate] });
    const refused = previewOccurrenceFilletWeld(constrained, f.picks, f.choices);
    // X-07: 溶接は拘束を消さずに断り、止める拘束を利用者が選ぶための計画(今の文書・持ち主・当たる拘束の行)を添える。
    expect(refused).toEqual({ ok: false, reason: 'owner-constrained', rejections: [], conflictPlan: {
      document: constrained.inputs.document, owners: [A, B],
      conflicts: [{ kind: 'mate', id: 'mate-1', names: ['existing mate'] }] } });
    expect(refused.ok ? null : refused.conflictPlan?.document).toBe(constrained.inputs.document);
    const noCommit = commitOccurrenceFilletWeld(constrained, f.picks, f.choices, preview);
    expect(noCommit.ok).toBe(false);
    expect(noCommit.document).toBe(constrained.inputs.document);
    expect(noCommit.document.mates[0]).toBe(mate);
  });

  it('routes nested bolt picks through the real binder and refuses absent hole geometry without mutation', async () => {
    const f = await fixture();
    const ref: SubShapeRef = f.picks.first.ref;
    const first: OccurrenceHolePick = { path: [A, 'standing'], pick: { componentId: 'standing',
      holeFeatureId: 'missing-hole', holeFace: ref, matingFace: ref } };
    const second: OccurrenceHolePick = { path: [B, 'base'], pick: { componentId: 'base',
      holeFeatureId: 'missing-hole', holeFace: ref, matingFace: ref } };
    const result = previewOccurrenceBoltedJoint(f.context, first, second,
      { dimensionSeries: 'annexJA', headWashers: [], nutWashers: [], engagement: 12, blindBottomClearance: 2, lengthAvailability: [] });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('absent holes must fail');
    expect(result.reason).toBe('geometry-rejected');
    expect(result.rejections.length).toBeGreaterThan(0);
    expect(f.context.inputs.document.components).toHaveLength(2);
  });
});
