import { expressionValueFromNumber } from '@pointercad/expression';
import {
  createAssemblyDocument, createAssemblyDocumentBundle, createEmptyPartDocument, emptyEmbeddedPartAttachments,
  EMPTY_PART_LIBRARY, mateTargetForOccurrence,
  type AssemblyComponent, type AssemblyDocument, type AssemblyDocumentBundle, type ComponentSource,
  type CrossLevelGearCouplingDefinition, type Joint, type Mate, type MateTarget, type PartLibrary, type SubShapeRef,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { planSubAssemblyRefresh, type SubAssemblyRefreshPlan } from './refreshSubAssembly.js';

const TIP: SubShapeRef = { bodyFeatureId: 'body', index: 0, fingerprint: { kind: 'vertex', position: [0, 0, 10] } };

function component(id: string, source: ComponentSource): AssemblyComponent {
  return { id, name: id, source, placement: { position: [expressionValueFromNumber(0), expressionValueFromNumber(0),
    expressionValueFromNumber(0)], rotation: [0, 0, 0, 1] }, fixed: false, visible: true, suppressed: false };
}
const part = (partRef: string): ComponentSource => ({ kind: 'part', partRef });
const unit = (assemblyRef: string): ComponentSource => ({ kind: 'subAssembly', assemblyRef });

function assembly(name: string, components: readonly AssemblyComponent[]): AssemblyDocument {
  return { ...createAssemblyDocument(name), components };
}

function mate(name: string, a: MateTarget, b: MateTarget): Mate {
  return { id: name, name, kind: 'coincident', a, b, flipped: false, suppressed: false };
}

/** 部品の参照 → [元の部品の文書の id, 内容のハッシュ]。 */
function library(parts: Readonly<Record<string, readonly [string, string]>>,
  assemblies: Readonly<Record<string, AssemblyDocument>> = {}): PartLibrary {
  const refs = Object.entries(parts);
  return {
    parts: new Map(refs.map(([ref, [id]]) => [ref, { ...createEmptyPartDocument(), id }])),
    attachments: new Map(refs.map(([ref]) => [ref, emptyEmbeddedPartAttachments()])),
    partFiles: refs.map(([ref, [id, contentHash]]) => ({ ref, fileName: `${id}.pcad`, path: '', contentHash,
      attachmentsDigest: 'none', importedAt: '2026-01-01T00:00:00.000Z' })),
    assemblies: new Map(Object.entries(assemblies)),
  };
}

/** 選んだファイル。中の参照は、親の一式の参照と重なる名前にする。 */
function file(components: readonly AssemblyComponent[], parts: Readonly<Record<string, readonly [string, string]>>,
  assemblies: Readonly<Record<string, AssemblyDocument>> = {}): AssemblyDocumentBundle {
  return createAssemblyDocumentBundle(assembly('unit', components), library(parts, assemblies));
}

/** 親: 根の部品 base と、部分組立 A(定義 assembly-1 = arm・cap)。base と A/arm、base と A/cap を合致で結ぶ。 */
function parent(): { readonly document: AssemblyDocument; readonly library: PartLibrary } {
  const base = mateTargetForOccurrence(['base'], TIP);
  return {
    document: { ...assembly('parent', [component('base', part('part-1')), component('A', unit('assembly-1'))]), mates: [
      mate('to arm', base, mateTargetForOccurrence(['A', 'arm'], TIP)),
      mate('to cap', base, mateTargetForOccurrence(['A', 'cap'], TIP)),
    ] },
    library: library({ 'part-1': ['base-id', 'h-base'], 'part-2': ['arm-id', 'h-arm'], 'part-3': ['cap-id', 'h-cap'] },
      { 'assembly-1': assembly('unit', [component('arm', part('part-2')), component('cap', part('part-3'))]) }),
  };
}

function planned(result: ReturnType<typeof planSubAssemblyRefresh>): SubAssemblyRefreshPlan {
  if (result?.ok !== true) throw new Error('the refresh was not planned');
  return result.plan;
}

const ARM_AND_CAP = [component('arm', part('part-1')), component('cap', part('part-2'))];

describe('planSubAssemblyRefresh', () => {
  it('replaces the shared definition under the same ref and drops the parts only the old one used', () => {
    const p = parent();
    const plan = planned(planSubAssemblyRefresh(p.document, p.library, 'A',
      file(ARM_AND_CAP, { 'part-1': ['arm-id', 'h-arm-2'], 'part-2': ['cap-id', 'h-cap'] })));
    expect(plan).toMatchObject({ assemblyRef: 'assembly-1', fileAssemblyName: 'unit', unchanged: false, occurrenceCount: 1,
      keptCount: 2, addedCount: 0, removedCount: 0, innerSubAssemblyCount: 0, losses: [] });
    const hashes = plan.library.assemblies?.get('assembly-1')?.components.map(({ source }) =>
      plan.library.partFiles.find((entry) => source.kind === 'part' && entry.ref === source.partRef)?.contentHash);
    expect(hashes).toEqual(['h-arm-2', 'h-cap']);
    expect([...plan.library.parts.values()].map((document) => document.id).sort()).toEqual(['arm-id', 'base-id', 'cap-id']);
    expect(plan.library.attachments.size).toBe(3);
    expect(plan.library.partFiles).toHaveLength(3);
    expect(plan.library.parts.get('part-1')?.id).toBe('base-id');
  });

  it('leaves the input document and library as they were', () => {
    const p = parent();
    const before = p.library.assemblies?.get('assembly-1');
    planned(planSubAssemblyRefresh(p.document, p.library, 'A', file([], {})));
    expect(p.library.assemblies?.get('assembly-1')).toBe(before);
    expect(p.library.parts.size).toBe(3);
    expect(p.document.mates).toHaveLength(2);
  });

  it('names only the mate whose component is gone', () => {
    const p = parent();
    const plan = planned(planSubAssemblyRefresh(p.document, p.library, 'A',
      file([component('arm', part('part-1'))], { 'part-1': ['arm-id', 'h-arm'] })));
    expect(plan.losses).toEqual([{ kind: 'mate', name: 'to cap', reason: 'gone' }]);
    expect(plan).toMatchObject({ keptCount: 1, addedCount: 0, removedCount: 1 });
  });

  it('does not take a different part that reuses the id for the same component', () => {
    const p = parent();
    const plan = planned(planSubAssemblyRefresh(p.document, p.library, 'A',
      file(ARM_AND_CAP, { 'part-1': ['arm-id', 'h-arm'], 'part-2': ['lid-id', 'h-lid'] })));
    expect(plan.losses).toEqual([{ kind: 'mate', name: 'to cap', reason: 'changed' }]);
    expect(plan).toMatchObject({ keptCount: 1, addedCount: 1, removedCount: 1 });
  });

  it('does not take a standard part of another family for the same component, but keeps another size of the same family', () => {
    const p = parent();
    const catalogItem = (family: string, item: string): ComponentSource => ({ kind: 'standardPart', catalog: 'catalogItem', size: item,
      options: { family, item }, catalogRevision: '1', generatorRevision: '1' });
    const source: PartLibrary = { ...p.library, assemblies: new Map([['assembly-1', assembly('unit',
      [component('arm', catalogItem('family-a', 'item-1')), component('cap', catalogItem('family-a', 'item-1'))])]]) };
    const plan = planned(planSubAssemblyRefresh(p.document, source, 'A',
      file([component('arm', catalogItem('family-a', 'item-2')), component('cap', catalogItem('family-b', 'item-1'))], {})));
    expect(plan.losses).toEqual([{ kind: 'mate', name: 'to cap', reason: 'changed' }]);
    expect(plan).toMatchObject({ keptCount: 1, addedCount: 1, removedCount: 1 });
  });

  it('compares the file name too when the part document id is not a lineage id', () => {
    const p = parent();
    const lineage = 'part-uuid:11111111-1111-4111-8111-111111111111';
    // 前の版の部品は、別のファイルでも文書の id が全部 part-1。
    const named = (parts: Readonly<Record<string, readonly [id: string, fileName: string]>>): PartLibrary => {
      const base = library(Object.fromEntries(Object.entries(parts).map(([ref, [id]]) => [ref, [id, `h-${ref}`] as const])));
      return { ...base, partFiles: base.partFiles.map((entry) => ({ ...entry, fileName: parts[entry.ref][1] })) };
    };
    const own: PartLibrary = { ...named({ 'part-1': ['part-1', 'base.pcad'], 'part-2': ['part-1', 'arm.pcad'],
      'part-3': ['part-1', 'cap.pcad'], 'part-4': [lineage, 'pin.pcad'] }), assemblies: new Map([['assembly-1', assembly('unit',
      [component('arm', part('part-2')), component('cap', part('part-3')), component('pin', part('part-4'))])]]) };
    const chosen = createAssemblyDocumentBundle(assembly('unit', [...ARM_AND_CAP, component('pin', part('part-3'))]),
      named({ 'part-1': ['part-1', 'arm.pcad'], 'part-2': ['part-1', 'lid.pcad'], 'part-3': [lineage, 'pin-2.pcad'] }));
    const plan = planned(planSubAssemblyRefresh(p.document, own, 'A', chosen));
    expect(plan.losses).toEqual([{ kind: 'mate', name: 'to cap', reason: 'changed' }]);
    expect(plan).toMatchObject({ keptCount: 2, addedCount: 1, removedCount: 1 });
  });

  it('names the couplings whose inner joint is gone or became another joint under the same id', () => {
    const p = parent();
    const inner = (id: string, kind: Joint['kind'], a: string, b: string): Joint => ({ id, name: id, kind,
      a: { kind: 'origin', componentId: a, element: 'z' }, b: { kind: 'origin', componentId: b, element: 'z' },
      minValue: null, maxValue: null, suppressed: false });
    const joints = ['j-same', 'j-gone', 'j-kind', 'j-part'].map((id) => inner(id, 'revolute', 'arm', 'cap'));
    const gears = joints.map(({ id }): CrossLevelGearCouplingDefinition => ({ id: `gear ${id}`, kind: 'crossLevelGear',
      parentJointId: 'drive', childPath: ['A'], childJointId: id, ratio: expressionValueFromNumber(2),
      phaseDeg: expressionValueFromNumber(0), suppressed: false }));
    const old = { ...assembly('unit', [component('arm', part('part-2')), component('cap', part('part-3'))]), joints };
    const chosen = file(ARM_AND_CAP, { 'part-1': ['arm-id', 'h-arm-2'], 'part-2': ['cap-id', 'h-cap'] });
    const plan = planned(planSubAssemblyRefresh({ ...p.document, crossLevelGearCouplings: gears },
      { ...p.library, assemblies: new Map([['assembly-1', old]]) }, 'A', { ...chosen, document: { ...chosen.document,
        joints: [joints[0], inner('j-kind', 'slider', 'arm', 'cap'), inner('j-part', 'revolute', 'cap', 'arm')] } }));
    expect(plan.changedCouplings).toEqual(['gear j-gone', 'gear j-kind', 'gear j-part']);
    expect(plan.losses).toEqual([]);
  });

  it('names the joint, the dimension and the weld that point at a component that is gone', () => {
    const p = parent();
    const base = mateTargetForOccurrence(['base'], TIP), cap = mateTargetForOccurrence(['A', 'cap'], TIP);
    const document: AssemblyDocument = { ...p.document, mates: [],
      components: [...p.document.components, component('bead', { kind: 'standardPart', catalog: 'filletWeld', size: '5',
        options: {}, catalogRevision: '1', generatorRevision: '1' })],
      joints: [{ id: 'joint-1', name: 'hinge', kind: 'revolute', a: base, b: cap, minValue: null, maxValue: null, suppressed: false }],
      assemblyDimensions: [{ id: 'dimension-1', name: 'gap', kind: 'pointDistance', a: base, b: cap, leader: [0, 0, 0] }],
      jointOccurrenceConnections: [{ kind: 'weld', firstPath: ['base'], secondPath: ['A', 'cap'], componentIds: ['bead'] }] };
    const plan = planned(planSubAssemblyRefresh(document, p.library, 'A',
      file([component('arm', part('part-1'))], { 'part-1': ['arm-id', 'h-arm'] })));
    expect(plan.losses).toEqual([
      { kind: 'joint', name: 'hinge', reason: 'gone' }, { kind: 'dimension', name: 'gap', reason: 'gone' },
      { kind: 'connection', name: 'bead', reason: 'gone' },
    ]);
  });

  it('reports the same content as unchanged although the file uses other refs', () => {
    const p = parent();
    const same = planSubAssemblyRefresh(p.document, p.library, 'A',
      file(ARM_AND_CAP, { 'part-1': ['arm-id', 'h-arm'], 'part-2': ['cap-id', 'h-cap'] }));
    expect(planned(same).unchanged).toBe(true);
    const edited = planSubAssemblyRefresh(p.document, p.library, 'A',
      file([ARM_AND_CAP[0], { ...ARM_AND_CAP[1], visible: false }], { 'part-1': ['arm-id', 'h-arm'], 'part-2': ['cap-id', 'h-cap'] }));
    expect(planned(edited).unchanged).toBe(false);
  });

  it('takes the inner subassembly saved in the file, keeps a part used elsewhere and counts every placement', () => {
    const p = parent();
    const outer = assembly('outer', [component('U', unit('assembly-1')), component('spare', part('part-3'))]);
    const document = { ...p.document, components: [...p.document.components,
      component('B', unit('assembly-1')), component('O', unit('assembly-2'))] };
    const old = assembly('unit', [component('arm', part('part-2')), component('cap', part('part-3'))]);
    const source: PartLibrary = { ...p.library, assemblies: new Map([['assembly-1', old], ['assembly-2', outer]]) };
    const plan = planned(planSubAssemblyRefresh(document, source, 'A',
      file([component('arm', part('part-1')), component('inner', unit('assembly-1'))], { 'part-1': ['arm-id', 'h-arm'] },
        { 'assembly-1': assembly('inner', [component('pin', part('part-1'))]) })));
    expect(plan).toMatchObject({ occurrenceCount: 3, innerSubAssemblyCount: 1 });
    expect([...plan.library.assemblies?.keys() ?? []].sort()).toEqual(['assembly-1', 'assembly-2', 'assembly-3']);
    expect(plan.library.assemblies?.get('assembly-1')?.components[1].source).toEqual(unit('assembly-3'));
    expect(plan.library.parts.has('part-3')).toBe(true);
    expect(plan.library.parts.has('part-2')).toBe(false);
  });

  it('refuses the file of the open assembly itself, and rows that are not a placed subassembly', () => {
    const p = parent();
    const document = { ...p.document, mates: [] };
    const own = createAssemblyDocumentBundle({ ...document }, p.library);
    expect(planSubAssemblyRefresh(document, p.library, 'A', own, document))
      .toEqual({ ok: false, message: 'このアセンブリは自分自身を含んでいます。' });
    expect(planSubAssemblyRefresh(p.document, p.library, 'base', file([], {}))).toBeNull();
    expect(planSubAssemblyRefresh(p.document, EMPTY_PART_LIBRARY, 'A', file([], {}))).toBeNull();
  });
});
