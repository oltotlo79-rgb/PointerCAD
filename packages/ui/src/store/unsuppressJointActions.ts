/**
 * 溶接・締結の打ちかけで、選んだ部品が抑制されていて予告が断った時の「抑制を外して続ける」(W-06)。
 *
 * 抑制を外すのは文書の変更 1 回(`applyAssembly`。元に戻す 1 回で抑制へ戻る)。`applyAssembly` は打ちかけを全部消すので、
 * 押す前の溶接・締結の打ちかけ(欄・選んだ面と辺・入れ子の選び・子の定義の直し)を戻し、いまの文書で予告し直す。
 * 表示の形は形の計算が終わるまで古いので、予告はいったん「計算し直しています」になり、窓が計算の後に予告し直す
 * (FilletWeldPopover・BoltedJointPopover)。入れ子の部品の中(部分組立のファイルの中)の抑制は、ここでは外さない。
 */
import { findComponent, setComponentSuppressed, type AssemblyDocument } from '@pointercad/model';

import type { BoltedJointDraftPreview } from '../assembly/boltedJointDraft.js';
import type { FilletWeldDraftPreview } from '../assembly/filletWeldDraft.js';
import type { AppState } from './appState.js';

/** 溶接・締結の計画の断り(理由の符号と、調べた部品の id などの値)。 */
interface JointRejection {
  readonly code: string;
  readonly detail: Readonly<Record<string, string | number>>;
}

/** 溶接の窓と締結の窓。 */
export type JointPopoverKind = 'filletWeld' | 'boltedJoint';

export interface UnsuppressJointSlice {
  /** 打ちかけの溶接・締結の予告が抑制で断った根の部品の抑制を外し、同じ打ちかけで選びを続ける。外せない時は何も変えない。 */
  readonly unsuppressJointComponent: (componentId: string) => boolean;
  /** 「計算し直しています」の予告のまま今の文書の形が届いた時に、欄を変えた時と同じ道で予告し直す。届いていない時は何もしない。 */
  readonly refreshJointPreview: (joint: JointPopoverKind) => void;
}

/** 断りのうち「抑制した部品」が指す、いまの組立で抑制している根の部品の id(重ねず、断りの順)。 */
function suppressedIds(document: AssemblyDocument | null, rejections: readonly JointRejection[]): readonly string[] {
  if (document === null) return [];
  const ids: string[] = [];
  for (const rejection of rejections) {
    const id = rejection.code === 'componentSuppressed' ? rejection.detail.componentId : undefined;
    if (typeof id === 'string' && !ids.includes(id) && findComponent(document, id)?.suppressed === true) ids.push(id);
  }
  return ids;
}

/** 溶接の予告が抑制で断った根の部品(窓の釦と、押した時の確かめが同じ判定を使う)。 */
export function filletWeldSuppressedIds(document: AssemblyDocument | null, preview: FilletWeldDraftPreview | null): readonly string[] {
  return suppressedIds(document, preview?.kind === 'plan' && !preview.result.ok ? preview.result.rejections : []);
}

/** 締結の予告(1 組・直す時の 1 組・穴の組の全体と組ごと)が抑制で断った根の部品。 */
export function boltedJointSuppressedIds(document: AssemblyDocument | null, preview: BoltedJointDraftPreview | null): readonly string[] {
  if (preview === null || preview.kind === 'issue' || preview.result.ok) return [];
  const result = preview.result;
  return suppressedIds(document, [...result.rejections, ...('holes' in result ? result.holes.flatMap((hole) => hole.rejections) : [])]);
}

/** 形の計算の途中に作った「計算し直しています」の予告のまま、今の文書の形が届いたか(予告し直す時)。 */
export function jointPreviewRefreshDue(state: AppState, joint: JointPopoverKind): boolean {
  const preview = joint === 'filletWeld' ? state.assemblyFilletWeldPreview : state.assemblyBoltedJointPreview;
  const view = state.assemblyView;
  return preview?.kind === 'issue' && preview.issue.kind === 'stale' && state.assembly !== null && view !== null
    && view.sourceDocument === state.assembly;
}

type KeptDrafts = Pick<AppState, 'assemblyFilletWeldDraft' | 'assemblyNestedWeldDraft' | 'assemblyChildWeldEdit'
  | 'assemblyBoltedJointDraft' | 'assemblyNestedBoltDraft'>;

/** 抑制を外す前の打ちかけ(applyAssembly が消す欄のうち、選びを続けるのに要る物)。 */
function keptDrafts(state: AppState): KeptDrafts {
  return { assemblyFilletWeldDraft: state.assemblyFilletWeldDraft, assemblyNestedWeldDraft: state.assemblyNestedWeldDraft,
    assemblyChildWeldEdit: state.assemblyChildWeldEdit, assemblyBoltedJointDraft: state.assemblyBoltedJointDraft,
    assemblyNestedBoltDraft: state.assemblyNestedBoltDraft };
}

export function createUnsuppressJointActions(set: (patch: Partial<AppState>) => void, get: () => AppState): UnsuppressJointSlice {
  return {
    unsuppressJointComponent: (componentId) => {
      const state = get();
      const document = state.assembly;
      // いまの予告がその部品の抑制で断っている時だけ(押す前に予告・文書が変わっていたら何もしない)。
      const refused = [...filletWeldSuppressedIds(document, state.assemblyFilletWeldPreview),
        ...boltedJointSuppressedIds(document, state.assemblyBoltedJointPreview)];
      if (document === null || state.isComputing || !refused.includes(componentId)) return false;
      const kept = keptDrafts(state);
      get().applyAssembly(setComponentSuppressed(document, componentId, false));
      if (get().assembly === document) return false;
      set(kept);
      // 欄を変えた時と同じ道で予告し直す(平ら・入れ子・子の定義・保存した溶接の直しのどれも、その道のまま)。
      if (kept.assemblyFilletWeldDraft !== null) get().updateFilletWeldDraft({});
      if (kept.assemblyBoltedJointDraft !== null) get().updateBoltedJointDraft({});
      return true;
    },
    refreshJointPreview: (joint) => {
      const state = get();
      if (!jointPreviewRefreshDue(state, joint)) return;
      // 平ら・入れ子・子の定義・保存した物の直しのどれも、欄を変えた時の道のまま。
      if (joint === 'filletWeld') state.updateFilletWeldDraft({}); else state.updateBoltedJointDraft({});
    },
  };
}
