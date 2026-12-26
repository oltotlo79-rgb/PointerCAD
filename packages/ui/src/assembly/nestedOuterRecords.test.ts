/**
 * 外側の組立の記録が道で指す、部分組立の中の部品の扱い。記録の種類は model の occurrenceReferences の一覧から読むので、
 * どの種類でも「外側の記録に使われている」と分かり、形の表し方の切り替えは作業面の結び付けの元の部品を替えずに残す。
 */
import {
  createAssemblyDocument, createCatalogItemSource, DEFAULT_COMPONENT_PLACEMENT, EMPTY_PART_LIBRARY, occurrenceReferences, PRODUCT_CATALOG_REGISTRY,
  type AssemblyComponent, type AssemblyDocument, type ComponentSource, type ContextReferenceLink, type MateTarget, type SubShapeRef,
} from '@pointercad/model';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { outerRecordsUseComponent } from './nestedComponentEdit.js';
import { startRepresentationChangeEverywhere } from './nestedRepresentationChange.js';

const HEX = 'hex-bolt-main';
const FACE: SubShapeRef = { bodyFeatureId: 'body', index: 0,
  fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1, position: [0, 0, 0], axis: [0, 0, 1], radius: null } };
const NESTED: MateTarget = { kind: 'subShape', componentId: 'A', path: ['bolt-1'], ref: FACE };
const ORIGIN: MateTarget = { kind: 'origin', componentId: 'plate', element: 'origin' };
const LINK: ContextReferenceLink = { id: 'link-1', targetComponentId: 'plate', targetReferenceId: 'plane-1', sourceComponentId: 'A',
  sourcePath: ['bolt-1'], source: FACE };

function component(id: string, source: ComponentSource, change: Partial<AssemblyComponent> = {}): AssemblyComponent {
  return { id, name: id, source, placement: DEFAULT_COMPONENT_PLACEMENT, fixed: false, visible: true, suppressed: false, ...change };
}

const PLATE: ComponentSource = { kind: 'part', partRef: 'plate' };
const UNIT: ComponentSource = { kind: 'subAssembly', assemblyRef: 'unit' };
const root = (change: Partial<AssemblyDocument> = {}): AssemblyDocument => ({ ...createAssemblyDocument('parent'),
  components: [component('plate', PLATE), component('A', UNIT)], ...change });

const RECORDS: readonly (readonly [string, Partial<AssemblyDocument>])[] = [
  ['mate', { mates: [{ id: 'mate-1', name: 'mate-1', kind: 'coincident', a: NESTED, b: ORIGIN, flipped: false, suppressed: false }] }],
  ['joint', { joints: [{ id: 'joint-1', name: 'joint-1', kind: 'ball', a: ORIGIN, b: NESTED, minValue: null, maxValue: null, suppressed: false }] }],
  ['bolt', { jointOccurrenceConnections: [{ kind: 'bolt', firstPath: ['plate'], secondPath: ['A', 'bolt-1'], componentIds: [] }] }],
  ['weld', { jointOccurrenceConnections: [{ kind: 'weld', firstPath: ['A', 'bolt-1'], secondPath: ['plate'], componentIds: [],
    bodyWeld: { shape: 'straight', firstFace: FACE, edge: FACE, secondFace: FACE } }] }],
  ['drive', { drives: [{ id: 'drive-1', kind: 'vBelt', members: [{ componentId: 'plate' }, { componentId: 'A', path: ['bolt-1'] }],
    designation: { profile: 'v-a' }, selection: 900, componentIds: ['belt'] }] }],
  ['contextSource', { contextReferences: [LINK] }],
  ['contextTarget', { contextReferences: [{ id: 'link-1', targetComponentId: 'A', targetPath: ['bolt-1'],
    targetReferenceId: 'plane-1', sourceComponentId: 'plate', source: FACE }] }],
  ['attachment', { components: [component('plate', PLATE, { attachedTo: { path: ['A', 'bolt-1'], placement: DEFAULT_COMPONENT_PLACEMENT } }),
    component('A', UNIT)] }],
];

beforeEach(async () => { resetTestStore(); await PRODUCT_CATALOG_REGISTRY.ensure([HEX]); });
afterEach(() => { resetTestStore(); });

/** ボルト bolt-1・bolt-2 の部分組立。 */
function library() {
  const family = PRODUCT_CATALOG_REGISTRY.loaded(HEX);
  const row = family?.rows[0];
  if (family === undefined || row === undefined) throw new Error('ボルトの行が必要');
  const source = createCatalogItemSource(family, row, {});
  const unit: AssemblyDocument = { ...createAssemblyDocument('unit'), components: [component('bolt-1', source), component('bolt-2', source)] };
  return { ...EMPTY_PART_LIBRARY, assemblies: new Map([['unit', unit]]) };
}

describe('外側の組立の記録が道で指す、部分組立の中の部品', () => {
  it.each(RECORDS)('%s の記録が指す部品だけを、外側の記録に使われていると数える', (kind, change) => {
    const document = root(change);
    expect(occurrenceReferences(document).filter(({ path }) => path.length > 1)).toEqual([{ kind, path: ['A', 'bolt-1'], suppressed: false }]);
    expect(outerRecordsUseComponent(document, library(), ['A', 'bolt-1'])).toBe(true);
    expect(outerRecordsUseComponent(document, library(), ['A', 'bolt-2'])).toBe(false);
  });

  it('「組立の全部」の切り替えは、作業面の結び付けの元の部品を残して理由の種類を返す', async () => {
    const parts = library();
    const [first] = parts.assemblies.get('unit')?.components ?? [];
    if (first === undefined) throw new Error('ボルトが必要');
    const unit: AssemblyDocument = { ...createAssemblyDocument('unit'), components: [first] };
    useAppStore.getState().openAssembly(root({ contextReferences: [LINK] }), { ...parts, assemblies: new Map([['unit', unit]]) });
    useAppStore.setState({ assemblyReplacementRunner: { resolve: () => Promise.reject(new Error('形を計算しない')) } });
    expect(await startRepresentationChangeEverywhere('modeled')).toEqual({ result: 'referenced', held: 1, kinds: ['contextReference'] });
    expect(useAppStore.getState().assemblyLibrary.assemblies?.get('unit')).toBe(unit);
  });
});
