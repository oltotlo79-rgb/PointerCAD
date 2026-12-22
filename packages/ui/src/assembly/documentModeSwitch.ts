/**
 * 組立と、組立の中で直す部品を 1 回の押下で行き来する「アセンブリ／部品」のタブ(X-01。一覧の X-05)と、
 * 命令「アセンブリと部品を切り替える」の中身。
 * 「部品」は右の区画の「組立内で編集」と同じ道(beginAssemblyPartEdit)で、選んだ 1 つの部品を組立の中で直し始める。
 * 「アセンブリ」は「組立に戻る」と同じ道(endAssemblyPartEdit)で組立へ戻る。保存の形は変えない(表示と操作の入口だけ)。
 * 断る時は理由の文を返す(部品を直すのを断る文〔W-01〕を使い回す)。
 */
import { findComponent, type JointOccurrencePath } from '@pointercad/model';
import type { ToolbarCommandExecutionResult } from '../commands/toolbarCommandExecution.js';
import type { MessageKey } from '../i18n/t.js';
import type { AppState } from '../store/appState.js';
import { activeDocumentKind } from '../store/documentKind.js';
import { assemblyPartEditRefusal } from '../store/partEditActions.js';
import { useAppStore } from '../store/useAppStore.js';
import { nestedPartOccurrencePath } from './nestedPartRows.js';

export type DocumentMode = 'assembly' | 'part';

/** 今のタブ。組立を開いていない時(部品だけ・図面)は null で、タブを出さない。 */
export function currentDocumentMode(state: AppState): DocumentMode | null {
  if (activeDocumentKind(state) !== 'assembly') return null;
  return state.partEdit === null ? 'assembly' : 'part';
}

/** 「部品」で直す部品の行 ID と、部分組立の中の部品なら置いた部品までの道(根の部品は undefined)。 */
interface DocumentModePartTarget {
  readonly id: string;
  readonly path: JointOccurrencePath | undefined;
}

/**
 * 「部品」で直す部品: 選択が 1 つで、組立の一番上の部品か、部分組立の中に在る部品のファイルの行(X-07)の時。ほかは null。
 * 一番上に同じ id の部品が在れば、その部品を先に取る(今までと同じ)。
 */
function documentModePartTarget(state: AppState): DocumentModePartTarget | null {
  const document = state.assembly;
  const id = state.selection.length === 1 ? state.selection[0] : undefined;
  if (document === null || id === undefined) return null;
  if (findComponent(document, id) !== undefined) return { id, path: undefined };
  const path = nestedPartOccurrencePath(state, id);
  return path === null ? null : { id, path };
}

/**
 * 形の計算が終わり、その部品の位置と網が今の組立の物か(右の区画の「組立内で編集」を押せる時と同じ条件。
 * AssemblyPropertyPanel.tsx の釦もこれを使う)。部分組立の中の部品は、今の表示の展開に行が在る時(X-07)。
 */
export function partEditViewReady(state: AppState, componentId: string): boolean {
  const view = state.assemblyView;
  return !state.isComputing && view !== null && view.sourceDocument === state.assembly
    && (view.resolved.placements.has(componentId) || nestedPartOccurrencePath(state, componentId) !== null)
    && view.meshOwnership?.publicationCurrent() !== false;
}

/**
 * すぐ分かる断りの理由(組立を開いていない・強度計算を開いている・部品を選んでいない・形の計算の途中)。タブの見た目
 * (aria-disabled とツールチップ)は描くたびにこれだけを見る。部品の共有の数と添付の照らしは押した時だけ(documentModeRefusal)。
 */
export function documentModeQuickRefusal(state: AppState, mode: DocumentMode): MessageKey | null {
  const current = currentDocumentMode(state);
  if (current === null) return 'command.unavailable.assembly';
  if (mode === current || mode === 'assembly') return null;
  if (state.strengthSession !== null) return 'assembly.modeTabs.refusal.strength';
  const target = documentModePartTarget(state);
  if (target === null) return 'assembly.modeTabs.refusal.noPart';
  return partEditViewReady(state, target.id) ? null : 'assembly.partEdit.refusal.assemblyChanging';
}

/** そのタブへ移れない理由の文。移れる時(今のタブを押した時を含む)は null。 */
function documentModeRefusal(state: AppState, mode: DocumentMode): MessageKey | null {
  const quick = documentModeQuickRefusal(state, mode);
  if (quick !== null || mode === 'assembly' || currentDocumentMode(state) === 'part') return quick;
  const target = documentModePartTarget(state);
  return target === null ? 'assembly.modeTabs.refusal.noPart' : assemblyPartEditRefusal(state, target.id, target.path);
}

/** そのタブへ移る。今のタブなら何もせず成功。断った時は理由の文を返す(出すのは呼び手)。 */
function switchDocumentMode(mode: DocumentMode): ToolbarCommandExecutionResult {
  const state = useAppStore.getState();
  const refusal = documentModeRefusal(state, mode);
  if (refusal !== null) return { ready: false, reasonKey: refusal };
  if (currentDocumentMode(state) === mode) return { ready: true, reasonKey: null };
  if (mode === 'assembly') {
    state.endAssemblyPartEdit();
    return { ready: true, reasonKey: null };
  }
  const target = documentModePartTarget(state);
  if (target !== null && state.beginAssemblyPartEdit(target.id, target.path)) return { ready: true, reasonKey: null };
  // 照らした後に状態が替わった時だけ。理由を決められなければ、右の区画の釦と同じ今までの文。
  const after = target === null ? null : assemblyPartEditRefusal(useAppStore.getState(), target.id, target.path);
  return { ready: false, reasonKey: after ?? 'assembly.partEdit.unavailable' };
}

/** 命令「アセンブリと部品を切り替える」: 今と逆のタブへ移る(組立を開いていない時は断る)。 */
export function toggleDocumentMode(): ToolbarCommandExecutionResult {
  return switchDocumentMode(currentDocumentMode(useAppStore.getState()) === 'part' ? 'assembly' : 'part');
}

/** タブを押した時。断ったら理由の文を出す(右の区画の「組立内で編集」と同じ出し方)。移れた時は true。 */
export function chooseDocumentModeTab(mode: DocumentMode): boolean {
  const result = switchDocumentMode(mode);
  if (!result.ready) useAppStore.getState().setFileMessage({ key: result.reasonKey ?? 'assembly.partEdit.unavailable', failed: true });
  return result.ready;
}
