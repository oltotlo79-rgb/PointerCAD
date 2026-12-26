/**
 * 置いた部分組立を、元のファイルの今の中身で取り込み直す命令(X-17)。
 *
 * ファイルを選ぶ → 読む → 計画(refreshSubAssembly.ts)→ 確認の窓 → 1 回の applyAssembly。部分組立には元のファイルの印が
 * 保存されていないので、同じファイルかは道具では決めず、毎回の窓で対応の数と消える相手の名を見せて利用者が確かめる。
 */
import { readDocumentBundle } from '@pointercad/io';
import { findComponent, type AssemblyDocument, type PartLibrary } from '@pointercad/model';

import { openErrorMessage } from '../file/partFile.js';
import { showPlaneLinkNotice } from '../file/planeLinkNotice.js';
import { t } from '../i18n/t.js';
import type { AppState } from '../store/appState.js';
import { activeAssemblyDocument } from '../store/documentKind.js';
import { beginDocumentRequest } from '../store/documentRequest.js';
import { useAppStore } from '../store/useAppStore.js';
import { planSubAssemblyRefresh } from './refreshSubAssembly.js';
import type { PlaceSubAssemblyDeps } from './replaceActions.js';

/** 選び方・読み方は置く時と同じ(Web 版とデスクトップ版の違いは gateway の中だけ)。 */
const REFRESH_DEPS: PlaceSubAssemblyDeps = {
  choose: (gateway) => gateway.openPcad('assembly'),
  read: (bytes) => readDocumentBundle(bytes, 'assembly'),
};

/** 根の行の部分組立を取り込み直せるか。条件は部品の取り込み直しと同じ。 */
export function refreshSubAssemblyReadiness(
  state: AppState, componentId: string,
): { readonly ready: boolean; readonly reasonKey: 'assembly.refresh.busy' | 'assembly.refreshSub.missing' | null } {
  const document = activeAssemblyDocument(state);
  const source = document === null ? undefined : findComponent(document, componentId)?.source;
  if (source?.kind !== 'subAssembly' || state.assemblyLibrary.assemblies?.has(source.assemblyRef) !== true) {
    return { ready: false, reasonKey: 'assembly.refreshSub.missing' };
  }
  if (state.assemblyReplacementBusy || state.assemblyReplacementPreview !== null
    || state.assemblyPlacement !== null || state.assemblyMateDraft !== null
    || state.assemblyDrag !== null || state.isComputing) {
    return { ready: false, reasonKey: 'assembly.refresh.busy' };
  }
  return { ready: true, reasonKey: null };
}

/** ファイルを選んで計画を立て、確認の窓を開く。文書はまだ変えない。 */
export async function startRefreshSubAssembly(componentId: string, deps: PlaceSubAssemblyDeps = REFRESH_DEPS): Promise<void> {
  const before = useAppStore.getState();
  const document = before.assembly;
  if (document === null || !refreshSubAssemblyReadiness(before, componentId).ready) return;
  const library = before.assemblyLibrary;
  const documentId = before.activeDocumentId;
  // 待つ前に共通の判定を始め、選ぶ・読む待ちの後は、文書の切り替え・編集・取り消し・同じ操作の後の始めが無い時だけ続ける。
  const request = beginDocumentRequest('assembly.refreshSubAssembly', before);
  const requestId = crypto.randomUUID();
  const isCurrent = (): boolean => request.isCurrent() && useAppStore.getState().assemblyReplacementRequestId === requestId;
  useAppStore.setState({ assemblyReplacementBusy: true, assemblyReplacementRequestId: requestId, assemblySubRefresh: null });
  try {
    const picked = await deps.choose(before.fileGateway);
    if (!isCurrent() || picked === null) return;
    const read = await deps.read(picked.bytes);
    if (!isCurrent()) return;
    if (!read.ok || read.bundle.kind !== 'assembly') {
      useAppStore.getState().setFileMessage({
        ...(read.ok ? { key: 'file.openFailed' as const } : openErrorMessage(read.error)), failed: true,
      });
      return;
    }
    const currentFileDocument = before.assemblyFileName !== null && before.assemblyFileName === picked.name
      ? before.savedAssembly?.document : undefined;
    const planned = planSubAssemblyRefresh(document, library, componentId, read.bundle, currentFileDocument);
    if (planned === null) return;
    if (!planned.ok) {
      useAppStore.setState({ errorMessage: planned.message });
      return;
    }
    const componentName = findComponent(document, componentId)?.name ?? '';
    if (planned.plan.unchanged) {
      useAppStore.getState().setFileMessage({ key: 'assembly.refreshSub.unchanged', parameters: { name: componentName }, failed: false });
      return;
    }
    useAppStore.setState({ assemblySubRefresh: { stage: 'confirm', documentId, document, library, componentId, componentName,
      fileName: picked.name, plan: planned.plan, droppedPlaneLinks: read.droppedPlaneLinks } });
  } catch {
    if (isCurrent()) useAppStore.getState().setFileMessage({ key: 'file.openFailed', failed: true });
  } finally {
    if (useAppStore.getState().assemblyReplacementRequestId === requestId) {
      useAppStore.setState({ assemblyReplacementBusy: false, assemblyReplacementRequestId: null });
    }
  }
}

/** 窓を閉じる(文書は変えない)。 */
export function dismissSubAssemblyRefresh(): void {
  useAppStore.setState({ assemblySubRefresh: null });
}

function unresolvedReferences(state: AppState, document: AssemblyDocument): { readonly mates: ReadonlySet<string>; readonly joints: ReadonlySet<string> } {
  const view = state.assemblyView?.sourceDocument === document ? state.assemblyView : null;
  return { mates: new Set(view?.mateTargetErrors.keys()), joints: new Set(view?.jointTargetErrors?.keys()) };
}

/** 窓で確かめた計画を入れる(元に戻す 1 回)。計画を立てた時から文書・一式が変わっていれば、入れずに閉じて false。 */
export function confirmSubAssemblyRefresh(): boolean {
  const state = useAppStore.getState();
  const pending = state.assemblySubRefresh;
  if (pending?.stage !== 'confirm') return false;
  if (state.activeDocumentId !== pending.documentId || activeAssemblyDocument(state) !== pending.document
    || state.assemblyLibrary !== pending.library || state.assemblyReplacementBusy) {
    dismissSubAssemblyRefresh();
    return false;
  }
  const before = unresolvedReferences(state, pending.document);
  state.applyAssembly(pending.document, pending.plan.library);
  const applied = useAppStore.getState();
  applied.setSelection([pending.componentId]);
  showPlaneLinkNotice(pending.droppedPlaneLinks,
    { key: 'assembly.refreshSub.done', parameters: { name: pending.componentName }, failed: false });
  useAppStore.setState({ assemblySubRefresh: applied.assembly === null ? null
    : { stage: 'applied', documentId: pending.documentId, document: applied.assembly, library: applied.assemblyLibrary, before } });
  return true;
}

/**
 * 入れた後の形の計算が済んだ時、前は見つかっていた相手が無くなった合致・ジョイントの名。入れる前から見つからなかった物は
 * 数えない。画面に並べる 1 つの文字列で返す(無い時・計算がまだの時・文書や一式が変わった後〔元に戻した後も〕は空)。
 */
export function lostReferenceNames(state: AppState): string {
  const refresh = state.assemblySubRefresh;
  if (refresh?.stage !== 'applied' || state.activeDocumentId !== refresh.documentId || state.assembly !== refresh.document
    || state.assemblyLibrary !== refresh.library || !sameSolvedInputs(state, refresh.document, refresh.library)) return '';
  const { mates, joints } = unresolvedReferences(state, refresh.document);
  return [
    ...refresh.document.mates.filter(({ id }) => mates.has(id) && !refresh.before.mates.has(id)),
    ...refresh.document.joints.filter(({ id }) => joints.has(id) && !refresh.before.joints.has(id)),
  ].map(({ name }) => name).join(t('inspection.listSeparator'));
}

/** 今の形が、この文書とこの一式を解いた物か。 */
function sameSolvedInputs(state: AppState, document: AssemblyDocument, library: PartLibrary): boolean {
  const source = state.assemblyView?.source;
  return source?.document === document && source.library === library;
}
