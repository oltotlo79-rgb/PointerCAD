/**
 * 店の applyAssembly が、掛けたベルト・チェーンの追従(Q-05。model の syncDrives)を通す事の単体。
 * 記録の呼び test-none は製品の目録に無いので、その記録を持つ文書は作り直せない。その時に記録とベルトを消さず、そのまま入れる事を確かめる
 * (作り直す計算そのものは model の syncDrives.test.ts が、検査だけの目録で確かめる)。
 */
import { addComponent, createAssemblyDocument, createComponentFor, removeComponent, type DriveRecord } from '@pointercad/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { resetTestStore } from './testing/createTestStore.js';
import { useAppStore } from './useAppStore.js';

beforeEach(resetTestStore);

/** 輪 2 つとベルト 1 つ(component-1〜3)と、呼びが製品の目録に無い記録を持つ文書。 */
function beltDocument() {
  let document = createAssemblyDocument('組立');
  for (const partRef of ['wheel-a', 'wheel-b', 'belt']) {
    document = addComponent(document, createComponentFor(document, { kind: 'part', partRef }, { partName: partRef }));
  }
  const [first, second, belt] = document.components;
  if (first === undefined || second === undefined || belt === undefined) throw new Error('fixture');
  const record: DriveRecord = {
    id: 'drive-1', kind: 'vBelt', members: [{ componentId: first.id }, { componentId: second.id }],
    designation: { profile: 'test-none' }, selection: 900, componentIds: [belt.id],
  };
  return { document: { ...document, drives: [record] }, record, belt };
}

describe('店の追従(ベルト・チェーン)', () => {
  it('作り直せない記録を持つ文書は、記録とベルトを消さずにそのまま入れる(取り消し 1 段)', () => {
    const { document, record } = beltDocument();
    useAppStore.getState().openAssembly(createAssemblyDocument('組立'));
    useAppStore.getState().applyAssembly(document);
    const state = useAppStore.getState();
    expect(state.assembly?.drives).toEqual([record]);
    expect(state.assembly?.components).toEqual(document.components);
    expect(state.assemblyUndoStack?.past).toHaveLength(1);
  });

  it('輪を消した文書も、記録とベルトを残して入れる。その文書からベルトを消すと記録も消える', () => {
    const { document, record, belt } = beltDocument();
    useAppStore.getState().openAssembly(document);
    // 輪を消しても、閉包と絞りは作った部品(componentIds)だけを見る(model drivePrune.ts:10-12・:15-17・:20-22)ので、記録とベルトは残る。
    // 追従は輪の部品が前の文書と違うので作り直しを試み(syncDrives.ts:144)、呼びが目録に無いので断って(applyDrive.ts:151・syncDrives.ts:104)
    // 元のまま入れる(syncDrives.ts:147・:150)。
    useAppStore.getState().applyAssembly(removeComponent(document, 'component-2'));
    const withoutWheel = useAppStore.getState().assembly;
    if (withoutWheel === null) throw new Error('fixture');
    expect(withoutWheel.drives).toEqual([record]);
    expect(withoutWheel.components.map((component) => component.id)).toEqual(['component-1', belt.id]);
    // 輪を消した後の文書からベルトを消すと、記録を外す(assemblyEdit.ts:228・:251)。残るのは輪 1 つだけ(assemblyEdit.ts:252)。
    useAppStore.getState().applyAssembly(removeComponent(withoutWheel, belt.id));
    expect(useAppStore.getState().assembly?.drives).toEqual([]);
    expect(useAppStore.getState().assembly?.components.map((component) => component.id)).toEqual(['component-1']);
  });
});
