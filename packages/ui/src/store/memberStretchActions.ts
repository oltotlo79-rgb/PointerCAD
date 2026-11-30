/**
 * 伸縮(E-13)の打ちかけの店の操作。状態の欄(assemblyMemberStretchDraft・assemblyMemberStretchPreview)は `AssemblySlice` に置き、
 * 動作だけをここに置く(締結部品の自動判別の操作と同じ形)。
 *
 * - 始める: 今の選択(部材 1 本なら、その軸と中央)で打ちかけを作り、ほかの打ちかけ(溝の締結・ボルト締結・板の自動判別)を閉じる。
 * - 欄を替える: 予告を作り直す(計画は同期で、表示の形の外接箱から作る)。
 * - 確定: 予告と同じ入力で計画を作り直し、通った時だけ applyAssembly を 1 回(Undo 1 回)。伸び縮みした部材を選んだ状態にする。
 * - 外形を目標の値に(N-30 の F17): 予告が「測っている」の時は、今の表示の外形を譲りながら測り(memberStretchOutline.ts)、測り終えた時に
 *   窓が開いていて表示が同じなら予告を作り直す。窓を閉じた・表示が替わった時は測りを止める(結果は保存しない)。
 */
import {
  createMemberStretchDraft, memberStretchReady, previewMemberStretch, type MemberStretchDraft, type MemberStretchDraftPatch,
  type MemberStretchPreview,
} from '../assembly/memberStretchDraft.js';
import { measuredStretchOutline, requestStretchOutline, UNMEASURED_STRETCH_OUTLINE } from '../assembly/memberStretchOutline.js';
import type { AppState } from './appState.js';
import type { AssemblyView } from './assemblySlice.js';

type SetState = (patch: Partial<AppState>) => void;

export interface MemberStretchSlice {
  readonly assemblyMemberStretchDraft: MemberStretchDraft | null;
  readonly assemblyMemberStretchPreview: MemberStretchPreview | null;
  readonly beginMemberStretch: () => boolean;
  readonly updateMemberStretchDraft: (patch: MemberStretchDraftPatch) => void;
  readonly commitMemberStretch: () => boolean;
  readonly cancelMemberStretch: () => void;
}

type MemberStretchFields = 'assemblyMemberStretchDraft' | 'assemblyMemberStretchPreview';

/** 組立を閉じる・開き直す・編集した時に戻す欄(打ちかけと予告を捨てる)。assemblySlice の片付けが広げて使う。 */
export function emptyMemberStretchState(): Pick<MemberStretchSlice, MemberStretchFields> {
  return { assemblyMemberStretchDraft: null, assemblyMemberStretchPreview: null };
}

function previewFor(state: AppState, draft: MemberStretchDraft): MemberStretchPreview {
  const view = state.assemblyView;
  if (state.assembly === null || view === null) return { kind: 'issue', issue: 'stale' };
  return previewMemberStretch(state.assembly, view, draft, measuredStretchOutline(view));
}

export function createMemberStretchActions(set: SetState, get: () => AppState): Omit<MemberStretchSlice, MemberStretchFields> {
  /**
   * 今の表示の外形を譲りながら測り、測り終えた時に窓が開いていて表示が同じなら予告を作り直す。途中で表示が替わって止めた時は、
   * 予告がまだ「測っている」なら今の表示で予告し直す(要れば測り直す)。
   */
  const measure = (view: AssemblyView): void => {
    const document = get().assembly;
    if (document === null) return;
    const current = (): boolean => get().assemblyMemberStretchDraft !== null && get().assemblyView === view;
    requestStretchOutline(document, view, {
      isCurrent: current,
      measured: () => {
        const draft = get().assemblyMemberStretchDraft;
        if (draft !== null && current()) set({ assemblyMemberStretchPreview: previewFor(get(), draft) });
      },
      stopped: () => {
        const draft = get().assemblyMemberStretchDraft;
        if (draft !== null && get().assemblyMemberStretchPreview?.kind === 'measuring') refresh(draft);
      },
      failed: () => {
        // 測れなかった(表示の形が読めない): 形のある部品が無い時と同じ理由('noOutline')を出す。次に欄を替えた時に測り直す。
        const draft = get().assemblyMemberStretchDraft;
        if (draft !== null && current()) {
          set({ assemblyMemberStretchPreview: previewMemberStretch(document, view, draft, UNMEASURED_STRETCH_OUTLINE) });
        }
      },
    });
  };
  const refresh = (draft: MemberStretchDraft): void => {
    const preview = previewFor(get(), draft);
    set({ assemblyMemberStretchDraft: draft, assemblyMemberStretchPreview: preview });
    const view = get().assemblyView;
    if (preview.kind === 'measuring' && view !== null) measure(view);
  };
  return {
    beginMemberStretch: () => {
      const state = get();
      const view = state.assemblyView;
      if (state.assembly === null || view === null || view.sourceDocument !== state.assembly || state.assemblyPlacement !== null
        || state.assemblyMateDraft !== null || state.assemblyDrag !== null || state.isComputing) return false;
      set({ assemblyFrameSlotDraft: null, assemblyFrameSlotPreview: null, assemblyBoltedJointDraft: null, assemblyBoltedJointPreview: null,
        assemblyJointBracketDraft: null, assemblyJointBracketPreview: null, standardPartPickerOpen: false, assemblyDragNotice: null });
      refresh(createMemberStretchDraft(state.activeDocumentId, state.assembly, view, state.selection));
      return true;
    },
    updateMemberStretchDraft: (patch) => {
      const state = get();
      const draft = state.assemblyMemberStretchDraft;
      if (draft === null || draft.documentId !== state.activeDocumentId) return;
      refresh({ ...draft, ...patch });
    },
    commitMemberStretch: () => {
      const state = get();
      const draft = state.assemblyMemberStretchDraft;
      if (draft === null || draft.documentId !== state.activeDocumentId || state.assembly === null || state.isComputing
        || !memberStretchReady(state.assemblyMemberStretchPreview)) return false;
      const preview = previewFor(state, draft);
      if (preview.kind !== 'plan' || !preview.plan.ok || !memberStretchReady(preview)) {
        // 予告の後に形・配置が変わった。文書は変えず、いまの状態で予告し直して理由を見せる(表示が替わって外形がまだなら測る)。
        set({ assemblyMemberStretchPreview: preview });
        if (preview.kind === 'measuring' && state.assemblyView !== null) measure(state.assemblyView);
        return false;
      }
      get().applyAssembly(preview.plan.document);
      get().setSelection(preview.plan.stretched.map((member) => member.componentId));
      set(emptyMemberStretchState());
      return true;
    },
    cancelMemberStretch: () => {
      // 取消は文書も履歴も変えない。
      set(emptyMemberStretchState());
    },
  };
}
