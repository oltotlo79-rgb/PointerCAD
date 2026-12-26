/**
 * ベルト・チェーンを掛ける(Q-04)の打ちかけの店の操作。状態の欄(assemblyDriveBeltDraft・assemblyDriveBeltPreview)は `AssemblySlice` に置き、
 * 動作だけをここに置く(伸縮の操作と同じ形)。規格の表は製品の口(PRODUCT_DRIVE_CATALOG)から読む(表が入った時の置き換え所は model の 1 か所)。
 *
 * - 始める: 選んでいる部品 2 つで打ちかけを作り、ほかの打ちかけ(溝の締結・ボルト締結・板の自動判別・伸縮・寸法移動)を閉じる。
 * - 欄を替える: 予告を作り直す(命令は同期の純関数)。
 * - 確定: 予告と同じ入力で命令を作り直し、通った時だけ applyAssembly を 1 回(Undo 1 回)。作ったベルト・チェーンの部品を選んだ状態にする。
 */
import { PRODUCT_DRIVE_CATALOG } from '@pointercad/model';

import {
  createDriveBeltDraft, driveBeltKinds, driveBeltReady, patchDriveBeltDraft, previewDriveBelt, recordedDriveBeltDraft, type DriveBeltDraft,
  type DriveBeltDraftPatch, type DriveBeltPreview,
} from '../assembly/driveBeltDraft.js';
import { driveBeltPair } from '../assembly/driveBeltSelection.js';
import type { MessageKey } from '../i18n/t.js';
import type { AppState } from './appState.js';
import { emptyDimensionMoveState } from './dimensionMoveActions.js';
import { emptyMemberStretchState } from './memberStretchActions.js';

type SetState = (patch: Partial<AppState>) => void;

export interface DriveBeltSlice {
  readonly assemblyDriveBeltDraft: DriveBeltDraft | null;
  readonly assemblyDriveBeltPreview: DriveBeltPreview | null;
  readonly beginDriveBelt: () => boolean;
  readonly updateDriveBeltDraft: (patch: DriveBeltDraftPatch) => void;
  readonly commitDriveBelt: () => boolean;
  readonly cancelDriveBelt: () => void;
}

type DriveBeltFields = 'assemblyDriveBeltDraft' | 'assemblyDriveBeltPreview';

/** 組立を閉じる・開き直す・編集した時に戻す欄(打ちかけと予告を捨てる)。assemblySlice の片付けが広げて使う。 */
export function emptyDriveBeltState(): Pick<DriveBeltSlice, DriveBeltFields> {
  return { assemblyDriveBeltDraft: null, assemblyDriveBeltPreview: null };
}

/** 「ベルト・チェーン」を押せるか(組む道具の手すきは呼ぶ側が確かめる)。規格の表・今の表示・選んだ部品 2 つが要る。 */
export function driveBeltReadiness(state: AppState): { readonly ready: boolean; readonly reasonKey: MessageKey | null } {
  if (state.assembly === null) return { ready: false, reasonKey: 'command.unavailable.assembly' };
  if (driveBeltKinds(PRODUCT_DRIVE_CATALOG).length === 0) return { ready: false, reasonKey: 'assembly.drive.noCatalog' };
  if (state.assemblyView?.sourceDocument !== state.assembly) return { ready: false, reasonKey: 'command.unavailable.geometry' };
  return driveBeltPair(state.assembly, state.assemblyView, state.selection) === null
    && recordedDriveBeltDraft(state.assembly, state.activeDocumentId, state.selection, PRODUCT_DRIVE_CATALOG) === null
    ? { ready: false, reasonKey: 'assembly.drive.selectTwo' } : { ready: true, reasonKey: null };
}

function previewFor(state: AppState, draft: DriveBeltDraft): DriveBeltPreview {
  const view = state.assemblyView;
  if (state.assembly === null || view === null || (draft.editingRecord !== undefined
    && (state.selection.length !== 1 || state.selection[0] !== draft.editingRecord.componentIds[0]))) {
    return { kind: 'issue', issue: 'stale' };
  }
  return previewDriveBelt(state.assembly, view, PRODUCT_DRIVE_CATALOG, draft);
}

export function createDriveBeltActions(set: SetState, get: () => AppState): Omit<DriveBeltSlice, DriveBeltFields> {
  const refresh = (draft: DriveBeltDraft): void => {
    set({ assemblyDriveBeltDraft: draft, assemblyDriveBeltPreview: previewFor(get(), draft) });
  };
  return {
    beginDriveBelt: () => {
      const state = get();
      const view = state.assemblyView;
      const pair = state.assembly === null ? null : driveBeltPair(state.assembly, view, state.selection);
      const edit = state.assembly === null ? null
        : recordedDriveBeltDraft(state.assembly, state.activeDocumentId, state.selection, PRODUCT_DRIVE_CATALOG);
      if (state.assembly === null || view === null || view.sourceDocument !== state.assembly || (pair === null && edit === null) || state.assemblyPlacement !== null
        || state.assemblyMateDraft !== null || state.assemblyDrag !== null || state.isComputing) return false;
      set({ assemblyFrameSlotDraft: null, assemblyFrameSlotPreview: null, assemblyBoltedJointDraft: null, assemblyBoltedJointPreview: null,
        assemblyJointBracketDraft: null, assemblyJointBracketPreview: null, ...emptyMemberStretchState(), ...emptyDimensionMoveState(),
        standardPartPickerOpen: false, assemblyDragNotice: null, assemblyComponentPick: null });
      if (edit !== null) refresh(edit);
      else if (pair !== null) refresh(createDriveBeltDraft(state.activeDocumentId, pair.componentIds, PRODUCT_DRIVE_CATALOG, pair.paths));
      return true;
    },
    updateDriveBeltDraft: (patch) => {
      const state = get();
      const draft = state.assemblyDriveBeltDraft;
      if (draft === null || draft.documentId !== state.activeDocumentId) return;
      refresh(patchDriveBeltDraft(draft, patch, PRODUCT_DRIVE_CATALOG));
    },
    commitDriveBelt: () => {
      const state = get();
      const draft = state.assemblyDriveBeltDraft;
      if (draft === null || draft.documentId !== state.activeDocumentId || state.assembly === null || state.isComputing
        || !driveBeltReady(state.assemblyDriveBeltPreview)) return false;
      const preview = previewFor(state, draft);
      if (preview.kind !== 'command' || !preview.result.ok || preview.result.document === null) {
        // 予告の後に形・配置が変わった。文書は変えず、いまの状態で予告し直して理由を見せる。
        set({ assemblyDriveBeltPreview: preview });
        return false;
      }
      get().applyAssembly(preview.result.document);
      get().setSelection([...preview.result.componentIds]);
      set(emptyDriveBeltState());
      return true;
    },
    cancelDriveBelt: () => {
      // 取消は文書も履歴も変えない。
      set(emptyDriveBeltState());
    },
  };
}
