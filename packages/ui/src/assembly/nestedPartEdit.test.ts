/**
 * X-07 R5: 部分組立の中に置いた部品を、組立の中で直す。部品の一覧・3D で選んだ入れ子の行(例 `A/plate`)から「部品」のタブで
 * 直し始め、確定しても直す状態が続き、「アセンブリ」で戻ると同じ行を選び直す。直す間も背景の組立を描く。同じ部品が 2 か所に
 * 在る時は今までと同じ理由で断る。道は表示の展開から取り、保存しない(文書の形は変えない)。
 * 固定の時刻は検査用の資料の値で、実行の時計ではない。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import {
  createAssemblyDocument, createEmptyPartDocument, embedPart, EMPTY_PART_LIBRARY, emptyEmbeddedPartAttachments, resolveAssembly,
  type AssemblyComponent, type AssemblyDocument, type ComponentSource, type JointOccurrenceInputs, type Placement,
} from '@pointercad/model';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prepareDocumentEdit } from '../store/documentDerived.js';
import { assemblyPartEditRefusal } from '../store/partEditActions.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { assemblyBundleOf } from '../viewport/viewportCanvasStoreViews.js';
import { chooseDocumentModeTab, currentDocumentMode, documentModeQuickRefusal } from './documentModeSwitch.js';
import { nestedPartOccurrencePath } from './nestedPartRows.js';

beforeEach(resetTestStore);
afterEach(resetTestStore);

function placement(x: number): Placement {
  return { position: [expressionValueFromNumber(x), expressionValueFromNumber(0), expressionValueFromNumber(0)], rotation: [0, 0, 0, 1] };
}
function component(id: string, source: ComponentSource, x = 0, fixed = false): AssemblyComponent {
  return { id, name: id, source, placement: placement(x), fixed, visible: true, suppressed: false };
}

/** 根 = 部分組立 `child` を A に置く(twice なら B にも)。child = 部品 `plate` 1 つ。plate の定義は library に 1 つだけ。 */
async function openNested(twice = false) {
  const part = createEmptyPartDocument();
  const embedded = await embedPart(EMPTY_PART_LIBRARY, part, 'plate.pcad', './plate.pcad',
    { importedAt: '2026-12-20T00:00:00.000Z', attachments: emptyEmbeddedPartAttachments() });
  const child: AssemblyDocument = { ...createAssemblyDocument('child'),
    components: [component('plate', { kind: 'part', partRef: embedded.partRef }, 0, true)] };
  const subAssemblies = new Map([['child', child]]);
  const library = { ...embedded.library, assemblies: subAssemblies };
  const sub = { kind: 'subAssembly', assemblyRef: 'child' } as const;
  const document: AssemblyDocument = { ...createAssemblyDocument('parent'),
    components: twice ? [component('A', sub, 10), component('B', sub, 30)] : [component('A', sub, 10)] };
  useAppStore.getState().openAssembly(document, library);
  publishView();
  return { part, document, library };
}

/** 形の計算が終わり、今の組立の位置を表示が持った状態(「部品」のタブが押せる時)。 */
function publishView(): void {
  const { assembly: document, assemblyLibrary: library } = useAppStore.getState();
  if (document === null) throw new Error('no assembly');
  const subAssemblies = library.assemblies ?? new Map<string, AssemblyDocument>();
  const source: JointOccurrenceInputs = { document, library, subAssemblies };
  useAppStore.setState({ isComputing: false, requestedGeneration: 1, completedGeneration: 1, recomputeCancelled: false,
    assemblyView: { sourceDocument: document, source, resolved: resolveAssembly(document, { library, subAssemblies }),
      bodies: new Map(), appearances: new Map(), diagnosis: null, mateTargetErrors: new Map(), mateTargets: new Map(),
      jointFrames: new Map() } });
}

describe('X-07 R5 部分組立の中の部品を組立の中で直す', () => {
  it('入れ子の部品の行だけに、置いた部品までの道を引く(根・部分組立の行・知らない行・古い表示は引かない)', async () => {
    await openNested();
    const state = useAppStore.getState();
    expect(nestedPartOccurrencePath(state, 'A/plate')).toEqual(['A', 'plate']);
    for (const row of ['A', 'plate', 'A/missing', 'B/plate']) expect(nestedPartOccurrencePath(state, row)).toBeNull();
    const view = state.assemblyView;
    if (view === null) throw new Error('view');
    const stale = { ...state, assemblyView: { ...view, sourceDocument: createAssemblyDocument('other') } };
    expect(nestedPartOccurrencePath(stale, 'A/plate')).toBeNull();
  });

  it('入れ子の部品の行を選んで「部品」で直し始め、確定しても直し続け、「アセンブリ」で同じ行へ戻る', async () => {
    const { part, document } = await openNested();
    useAppStore.getState().setSelection(['A/plate']);
    expect(documentModeQuickRefusal(useAppStore.getState(), 'part')).toBeNull();
    expect(assemblyPartEditRefusal(useAppStore.getState(), 'A/plate', ['A', 'plate'])).toBeNull();
    expect(chooseDocumentModeTab('part')).toBe(true);
    const editing = useAppStore.getState();
    expect(currentDocumentMode(editing)).toBe('part');
    expect(editing.partEdit).toMatchObject({ componentId: 'A/plate', occurrencePath: ['A', 'plate'] });
    expect(editing.document).toBe(part);
    // 直す間も背景の組立を描く(直す部品の世界の位置は、入れ子の展開の行から引く)。
    expect(assemblyBundleOf(editing).sourceDocument).toBe(document);

    const updated = { ...part, name: 'nested edit' };
    expect(await editing.commitAssemblyPartPlacement(prepareDocumentEdit(editing, updated, false))).toBe('applied');
    const committed = useAppStore.getState();
    // 確定の後も、同じ道で同じ部品を直し続ける(部品の定義だけが替わり、組立の文書の形は変わらない)。
    expect(committed.partEdit).toMatchObject({ componentId: 'A/plate', occurrencePath: ['A', 'plate'] });
    expect(committed.document).toBe(updated);
    expect(committed.assembly?.components).toEqual(document.components);

    expect(chooseDocumentModeTab('assembly')).toBe(true);
    const exited = useAppStore.getState();
    expect(exited.partEdit).toBeNull();
    expect(exited.selection).toEqual(['A/plate']);
  });

  it('同じ部品が部分組立の 2 か所に在る時は、今までと同じ理由で断り、何も変えない', async () => {
    await openNested(true);
    useAppStore.getState().setSelection(['A/plate']);
    const before = useAppStore.getState();
    expect(nestedPartOccurrencePath(before, 'A/plate')).toEqual(['A', 'plate']);
    expect(assemblyPartEditRefusal(before, 'A/plate', ['A', 'plate'])).toBe('assembly.partEdit.refusal.targetPartShared');
    expect(chooseDocumentModeTab('part')).toBe(false);
    expect(useAppStore.getState().fileMessage).toEqual({ key: 'assembly.partEdit.refusal.targetPartShared', failed: true });
    expect(useAppStore.getState().partEdit).toBeNull();
    expect(useAppStore.getState().assembly).toBe(before.assembly);
  });
});
