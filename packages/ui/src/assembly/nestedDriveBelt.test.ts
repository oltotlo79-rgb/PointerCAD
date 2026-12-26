/** 部品の一覧で選んだ、部分組立の中の部品の行からベルトの打ちかけを作り、記録へ道のまま渡す。 */
import { expressionValueFromNumber } from '@pointercad/expression';
import {
  createAssemblyDocument, type AssemblyComponent, type AssemblyDocument, type ComponentSource, type DriveCatalog, type DriveProfile,
  type DriveRecord, type ResolvedAssembly, type RigidPlacement,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import type { AssemblyView } from '../store/assemblySlice.js';
import { createDriveBeltDraft, driveBeltPaths, patchDriveBeltDraft, previewDriveBelt, recordedDriveBeltDraft } from './driveBeltDraft.js';
import { driveBeltPair } from './driveBeltSelection.js';

const CATALOG: DriveCatalog = {
  profiles: [{
    kind: 'vBelt',
    // 族は、長さを選ぶ前の予告では読まない(driveBeltDraft.test.ts と同じ形)。
    family: {} as DriveProfile['family'],
    row: { key: 'v-a', size: 'V-A', standardLabel: '仮', dims: { topWidth: 11, height: 7, angle: 30, lineDepth: 2.5 },
      evidence: { title: '仮の値(検査だけ)', edition: null, locator: '—', reference: 'test' }, verification: 'unverified', verified: false, note: '仮の値' },
  }],
  wheel: () => null,
};

function component(id: string, source: ComponentSource, x: number, suppressed = false): AssemblyComponent {
  return { id, name: `輪 ${id}`, source, fixed: false, visible: true, suppressed,
    placement: { position: [expressionValueFromNumber(x), expressionValueFromNumber(0), expressionValueFromNumber(0)], rotation: [0, 0, 0, 1] } };
}

const PART: ComponentSource = { kind: 'part', partRef: 'part-1' };
const INNER: AssemblyDocument = { ...createAssemblyDocument('組'), components: [component('leaf', PART, 10), component('leaf-2', PART, 310)] };
const DOCUMENT: AssemblyDocument = { ...createAssemblyDocument('組立'), components: [component('a', PART, 0),
  component('unit', { kind: 'subAssembly', assemblyRef: 'unit' }, 290), component('off', PART, 900, true)] };

function resolvedOf(document: AssemblyDocument, offset: number): ResolvedAssembly {
  const placements = new Map(document.components.map((item): readonly [string, RigidPlacement] =>
    [item.id, { position: [item.placement.position[0].value + offset, 0, 0], rotation: [0, 0, 0, 1] }]));
  return { parts: new Map(), placements, partKeys: new Map(), errors: [] };
}

const VIEW: AssemblyView = {
  sourceDocument: DOCUMENT,
  resolved: { ...resolvedOf(DOCUMENT, 0), subAssemblies: new Map([['unit', { componentId: 'unit', assemblyRef: 'unit', assembly: INNER,
    placement: { position: [290, 0, 0], rotation: [0, 0, 0, 1] }, resolved: resolvedOf(INNER, 290) }]]) },
  bodies: new Map(), appearances: new Map(), diagnosis: null, mateTargetErrors: new Map(),
};

describe('部分組立の中の部品に掛けるベルトの打ちかけ', () => {
  it('中の部品の行を含む組は道を持ち、根の部品どうしの組は道を持たない', () => {
    expect(driveBeltPair(DOCUMENT, VIEW, ['a', 'unit'])).toEqual({ componentIds: ['a', 'unit'] });
    expect(driveBeltPair(DOCUMENT, VIEW, ['unit/leaf', 'a'])).toEqual({ componentIds: ['unit/leaf', 'a'], paths: [['unit', 'leaf'], ['a']] });
    expect(driveBeltPair(DOCUMENT, VIEW, ['unit/leaf', 'unit/leaf-2'])?.paths).toEqual([['unit', 'leaf'], ['unit', 'leaf-2']]);
    for (const selection of [['unit/leaf'], ['unit/leaf', 'unit/leaf'], ['unit/leaf', 'off'], ['unit/leaf', 'missing'], ['a', 'unit/leaf', 'unit/leaf-2']]) {
      expect(driveBeltPair(DOCUMENT, VIEW, selection)).toBeNull();
    }
    expect(driveBeltPair(DOCUMENT, null, ['a', 'unit/leaf'])).toBeNull();
  });

  it('予告は、中の部品の世界の位置で中心距離を出す', () => {
    const pair = driveBeltPair(DOCUMENT, VIEW, ['a', 'unit/leaf']);
    if (pair === null) throw new Error('組が必要');
    const draft = patchDriveBeltDraft(createDriveBeltDraft('doc-1', pair.componentIds, CATALOG, pair.paths),
      { wheels: [{ axis: 'z', size: '100' }, { axis: 'z', size: '100' }] }, CATALOG);
    expect(driveBeltPaths(draft)).toEqual([['a'], ['unit', 'leaf']]);
    const preview = previewDriveBelt(DOCUMENT, VIEW, CATALOG, draft);
    if (preview.kind !== 'command' || !preview.result.ok) throw new Error('予告が必要');
    expect(preview.result.plan.centerDistance).toBeCloseTo(300, 9);
  });

  it('掛けたベルトを選び直すと、記録の道から同じ打ちかけに戻る', () => {
    const record: DriveRecord = { id: 'drive-1', kind: 'vBelt', designation: { profile: 'v-a' }, selection: 900, componentIds: ['belt'],
      members: [{ componentId: 'a' }, { componentId: 'unit', path: ['leaf'], axis: { kind: 'origin', componentId: 'unit', element: 'z' } }] };
    const document: AssemblyDocument = { ...DOCUMENT, components: [...DOCUMENT.components, component('belt', PART, 0)], drives: [record] };
    expect(recordedDriveBeltDraft(document, 'doc-1', ['belt'], CATALOG)).toMatchObject({ componentIds: ['a', 'unit/leaf'],
      paths: [['a'], ['unit', 'leaf']], wheels: [{ axis: 'catalog' }, { axis: 'z' }], selection: '900', editingRecord: record });
  });
});
