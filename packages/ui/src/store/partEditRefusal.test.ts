/**
 * 組立の中で部品を直し始めるのを断った時の理由の文(W-01)。beginAssemblyPartEdit が断る理由(capture の 3 理由と
 * targetUnavailable の中身・途中の操作・別の部品の編集中・保存できない添付)ごとに違う文になり、始められる時は null。
 */
import {
  addComponent, createAssemblyDocument, createComponentFor, createEmptyPartDocument, embedPart, EMPTY_PART_LIBRARY,
  emptyEmbeddedPartAttachments, type PartDocument,
} from '@pointercad/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { t, type MessageKey } from '../i18n/t.js';
import { assemblyPartEditRefusal } from './partEditActions.js';
import { resetTestStore } from './testing/createTestStore.js';
import { useAppStore } from './useAppStore.js';

beforeEach(resetTestStore);

async function fixture(part: PartDocument = createEmptyPartDocument()) {
  const embedded = await embedPart(EMPTY_PART_LIBRARY, part, 'part.pcad', './part.pcad',
    { importedAt: '2026-12-07T00:00:00.000Z', attachments: emptyEmbeddedPartAttachments() });
  const base = createAssemblyDocument('assembly');
  const component = createComponentFor(base, { kind: 'part', partRef: embedded.partRef });
  const assembly = addComponent(base, component);
  useAppStore.getState().openAssembly(assembly, embedded.library);
  return { assembly, component, embedded };
}

const refusal = (componentId: string): MessageKey | null => assemblyPartEditRefusal(useAppStore.getState(), componentId);

describe('組立の中で部品を直すのを断る理由の文(W-01)', () => {
  it('始められる部品は null で、beginAssemblyPartEdit も通る', async () => {
    const { component } = await fixture();
    expect(refusal(component.id)).toBeNull();
    expect(useAppStore.getState().beginAssemblyPartEdit(component.id)).toBe(true);
  });

  it('共有している・共有の数が分からない(capture の 2 理由)', async () => {
    const { assembly, component, embedded } = await fixture();
    const store = useAppStore.getState();
    store.openAssembly(addComponent(assembly, createComponentFor(assembly, component.source)), embedded.library);
    expect(refusal(component.id)).toBe('assembly.partEdit.refusal.targetPartShared');
    store.openAssembly(addComponent(assembly, createComponentFor(assembly, { kind: 'subAssembly', assemblyRef: 'missing' })),
      embedded.library);
    expect(refusal(component.id)).toBe('assembly.partEdit.refusal.targetCountUnknown');
  });

  it('targetUnavailable の中身: 部品が無い・抑制・部品のファイルでない・中身が無い・組立の更新の途中', async () => {
    const { assembly, component, embedded } = await fixture();
    const store = useAppStore.getState();
    expect(refusal('no-such-component')).toBe('assembly.partEdit.refusal.componentMissing');
    store.openAssembly({ ...assembly, components: [{ ...component, suppressed: true }] }, embedded.library);
    expect(refusal(component.id)).toBe('assembly.partEdit.refusal.suppressed');
    const nested = createComponentFor(assembly, { kind: 'subAssembly', assemblyRef: 'missing' });
    store.openAssembly(addComponent(assembly, nested), embedded.library);
    expect(refusal(nested.id)).toBe('assembly.partEdit.refusal.notPart');
    const orphan = createComponentFor(assembly, { kind: 'part', partRef: 'no-such-part' });
    store.openAssembly(addComponent(assembly, orphan), embedded.library);
    expect(refusal(orphan.id)).toBe('assembly.partEdit.refusal.definitionMissing');
    store.openAssembly(assembly, embedded.library);
    // 履歴の今の文書と、開いている文書が食い違う間(読み込み・更新の途中)。
    useAppStore.setState({ assembly: { ...assembly } });
    expect(refusal(component.id)).toBe('assembly.partEdit.refusal.assemblyChanging');
  });

  it('組立のほかの操作の途中と、別の部品を直している間', async () => {
    const { component } = await fixture();
    useAppStore.setState({ assemblyMotionPlaying: true });
    expect(refusal(component.id)).toBe('assembly.partEdit.refusal.busy');
    expect(useAppStore.getState().beginAssemblyPartEdit(component.id)).toBe(false);
    useAppStore.setState({ assemblyMotionPlaying: false, assemblyReplacementBusy: true });
    expect(refusal(component.id)).toBe('assembly.partEdit.refusal.busy');
    useAppStore.setState({ assemblyReplacementBusy: false });
    expect(useAppStore.getState().beginAssemblyPartEdit(component.id)).toBe(true);
    expect(refusal(component.id)).toBe('assembly.partEdit.refusal.editing');
  });

  it('組立のファイルへ保存できない添付(参照している取り込みの形が無い)', async () => {
    const part: PartDocument = { ...createEmptyPartDocument(), solids: [
      { kind: 'importedSolid', id: 'importedSolid-1', name: 'shape', shapeRef: 'shape', suppressed: true, bodyKind: 'solid',
        source: { format: 'step', fileName: 'shape.step', unit: 'mm', byteLength: 3 } },
    ] };
    const { assembly, component, embedded } = await fixture();
    const partRef = component.source.kind === 'part' ? component.source.partRef : '';
    const library = { ...embedded.library, parts: new Map([...embedded.library.parts, [partRef, part]]) };
    useAppStore.getState().openAssembly(assembly, library);
    expect(refusal(component.id)).toBe('assembly.partEdit.refusal.attachments');
    expect(useAppStore.getState().beginAssemblyPartEdit(component.id)).toBe(false);
  });

  it('理由の文はどれも違う', () => {
    const keys: readonly MessageKey[] = [
      'assembly.partEdit.refusal.editing', 'assembly.partEdit.refusal.busy', 'assembly.partEdit.refusal.assemblyChanging',
      'assembly.partEdit.refusal.componentMissing', 'assembly.partEdit.refusal.suppressed', 'assembly.partEdit.refusal.notPart',
      'assembly.partEdit.refusal.definitionMissing', 'assembly.partEdit.refusal.targetCountUnknown',
      'assembly.partEdit.refusal.targetPartShared', 'assembly.partEdit.refusal.attachments', 'assembly.partEdit.unavailable',
    ];
    expect(new Set(keys.map((key) => t(key))).size).toBe(keys.length);
  });
});
