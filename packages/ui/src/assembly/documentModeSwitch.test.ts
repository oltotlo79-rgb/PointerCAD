/**
 * X-01「アセンブリ／部品」のタブと命令「アセンブリと部品を切り替える」。選んだ部品 1 つを 1 回の押下で組立の中で直し始め、
 * もう 1 回で組立へ戻る(右の区画の「組立内で編集」とツールバーの「組立に戻る」と同じ道)。断る時は理由ごとに違う文を出し、
 * 文書も編集の状態も変えない。タブは組立を開いている時だけ出る。
 */
import {
  addComponent, createAssemblyDocument, createComponentFor, createEmptyPartDocument, embedPart, EMPTY_PART_LIBRARY,
  emptyEmbeddedPartAttachments, resolveAssembly,
} from '@pointercad/model';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { executeCommand } from '../commands/commandRegistry.js';
import { t, type MessageKey } from '../i18n/t.js';
import { editingDocumentKind } from '../store/documentKind.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { chooseDocumentModeTab, currentDocumentMode, documentModeQuickRefusal } from './documentModeSwitch.js';

beforeEach(resetTestStore);
afterEach(resetTestStore);

async function openAssemblyWithPart() {
  const embedded = await embedPart(EMPTY_PART_LIBRARY, createEmptyPartDocument(), 'part.pcad', './part.pcad',
    { importedAt: '2026-12-07T00:00:00.000Z', attachments: emptyEmbeddedPartAttachments() });
  const base = createAssemblyDocument('assembly');
  const component = createComponentFor(base, { kind: 'part', partRef: embedded.partRef });
  const assembly = addComponent(base, component);
  useAppStore.getState().openAssembly(assembly, embedded.library);
  publishView();
  return { assembly, component, embedded };
}

/** 形の計算が終わり、いまの組立の位置を表示が持った状態(右の区画の「組立内で編集」が押せる時)。 */
function publishView(): void {
  const document = useAppStore.getState().assembly;
  if (document === null) throw new Error('no assembly');
  useAppStore.setState({ isComputing: false, assemblyView: { sourceDocument: document,
    resolved: { ...resolveAssembly(document), partKeys: new Map() }, bodies: new Map(), appearances: new Map(), diagnosis: null,
    mateTargetErrors: new Map() } });
}

const quickRefusal = (): MessageKey | null => documentModeQuickRefusal(useAppStore.getState(), 'part');

describe('X-01 アセンブリ／部品のタブ', () => {
  it('部品だけを開いている時はタブを出さず、切り替えの命令は理由を出して断る', () => {
    const before = useAppStore.getState().document;
    expect(currentDocumentMode(useAppStore.getState())).toBeNull();
    expect(quickRefusal()).toBe('command.unavailable.assembly');
    expect(chooseDocumentModeTab('part')).toBe(false);
    expect(useAppStore.getState().fileMessage).toEqual({ key: 'command.unavailable.assembly', failed: true });
    useAppStore.getState().setFileMessage(null);
    expect(executeCommand('assembly.switchMode')).toMatchObject({ status: 'disabled', reasonKey: 'command.unavailable.assembly' });
    expect(useAppStore.getState().fileMessage).toEqual({ key: 'command.unavailable.assembly', failed: true });
    expect(useAppStore.getState().document).toBe(before);
    expect(useAppStore.getState().partEdit).toBeNull();
  });

  it('「部品」の 1 回で選んだ部品を組立の中で直し始め、「アセンブリ」の 1 回で組立へ戻る(戻ると直した部品を選ぶ)', async () => {
    const { assembly, component } = await openAssemblyWithPart();
    useAppStore.getState().setSelection([component.id]);
    expect(currentDocumentMode(useAppStore.getState())).toBe('assembly');
    expect(quickRefusal()).toBeNull();
    expect(chooseDocumentModeTab('part')).toBe(true);
    expect(useAppStore.getState().partEdit?.componentId).toBe(component.id);
    expect(currentDocumentMode(useAppStore.getState())).toBe('part');
    expect(editingDocumentKind(useAppStore.getState())).toBe('part');
    // 今のタブを押しても何もしない。
    const editing = useAppStore.getState().partEdit;
    expect(chooseDocumentModeTab('part')).toBe(true);
    expect(useAppStore.getState().partEdit).toBe(editing);
    expect(chooseDocumentModeTab('assembly')).toBe(true);
    expect(useAppStore.getState().partEdit).toBeNull();
    expect(currentDocumentMode(useAppStore.getState())).toBe('assembly');
    expect(useAppStore.getState().selection).toEqual([component.id]);
    expect(useAppStore.getState().assembly).toBe(assembly);
    expect(useAppStore.getState().fileMessage).toBeNull();
  });

  it('命令「アセンブリと部品を切り替える」は今と逆のタブへ移る(既定のキーは持たない)', async () => {
    const { component } = await openAssemblyWithPart();
    useAppStore.getState().setSelection([component.id]);
    expect(executeCommand('assembly.switchMode')).toMatchObject({ status: 'executed' });
    expect(useAppStore.getState().partEdit?.componentId).toBe(component.id);
    expect(executeCommand('assembly.switchMode')).toMatchObject({ status: 'executed' });
    expect(useAppStore.getState().partEdit).toBeNull();
  });

  it('断る理由: 部品を選んでいない・強度計算を開いている・形の計算の途中・直せない部品。文書も編集の状態も変えない', async () => {
    const { assembly, component, embedded } = await openAssemblyWithPart();
    const store = useAppStore.getState();
    // quick: タブの見た目(aria-disabled とツールチップ)にも出る理由。部品の共有の数は押した時だけ照らす。
    const refuses = (key: MessageKey, quick: boolean): void => {
      expect(quickRefusal()).toBe(quick ? key : null);
      expect(chooseDocumentModeTab('part')).toBe(false);
      expect(useAppStore.getState().fileMessage).toEqual({ key, failed: true });
      expect(useAppStore.getState().partEdit).toBeNull();
    };
    refuses('assembly.modeTabs.refusal.noPart', true);
    store.setSelection([component.id, 'component-99']);
    refuses('assembly.modeTabs.refusal.noPart', true);
    store.setSelection([component.id]);
    store.toggleStrength();
    refuses('assembly.modeTabs.refusal.strength', true);
    store.closeStrength();
    useAppStore.setState({ isComputing: true });
    refuses('assembly.partEdit.refusal.assemblyChanging', true);
    useAppStore.setState({ isComputing: false });
    expect(useAppStore.getState().assembly).toBe(assembly);
    // 同じ部品のファイルを 2 か所で使う組立(W-01 の理由をそのまま出す)。
    store.openAssembly(addComponent(assembly, createComponentFor(assembly, component.source)), embedded.library);
    publishView();
    useAppStore.getState().setSelection([component.id]);
    refuses('assembly.partEdit.refusal.targetPartShared', false);
  });

  it('タブの断りの文は、部品を直すのを断るほかの文と違う', () => {
    const keys: readonly MessageKey[] = [
      'assembly.modeTabs.refusal.noPart', 'assembly.modeTabs.refusal.strength', 'assembly.partEdit.refusal.editing',
      'assembly.partEdit.refusal.busy', 'assembly.partEdit.refusal.assemblyChanging', 'assembly.partEdit.refusal.componentMissing',
      'assembly.partEdit.refusal.suppressed', 'assembly.partEdit.refusal.notPart', 'assembly.partEdit.refusal.definitionMissing',
      'assembly.partEdit.refusal.targetCountUnknown', 'assembly.partEdit.refusal.targetPartShared', 'assembly.partEdit.refusal.attachments',
      'assembly.partEdit.unavailable', 'command.unavailable.assembly',
    ];
    expect(new Set(keys.map((key) => t(key))).size).toBe(keys.length);
  });
});
