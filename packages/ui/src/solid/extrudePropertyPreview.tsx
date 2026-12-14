import { useCallback, useLayoutEffect, useRef } from 'react';

import { findSolid } from '@pointercad/model';
import type { PartDocument } from '@pointercad/model';

import { t, type MessageKey } from '../i18n/t.js';
import { currentStagedSolid } from '../store/recomputeSlice.js';
import type { StagedSolidOwnership, StagedSolidState } from '../store/recomputeSlice.js';
import type { AppState } from '../store/appState.js';
import { useAppStore } from '../store/useAppStore.js';

type PropertyOwner = NonNullable<StagedSolidOwnership['propertyEdit']>;

/** プロパティの押し出しのプレビューを始めた結果。staged(始めた)と unchanged(値が変わらない)は失敗ではない。 */
export type ExtrudePreviewStart = 'staged' | 'unchanged' | 'stale' | 'missing' | 'inputOpen' | 'unavailable';

/**
 * 理由の文を出す道。mathWindow は数式の窓(釦「この式を使う」)、panel はプロパティの欄(つまみと値の欄。釦が無い)。
 * 文が名指す釦を、その場の釦と合わせるために道ごとに鍵を分ける(作る流れの釦「決定」の文は使わない)。
 */
type ExtrudePreviewRoute = 'mathWindow' | 'panel';

const REFUSAL_MESSAGE_KEYS = {
  mathWindow: {
    stale: 'solidError.extrudeStaleMathWindow',
    missing: 'solidError.extrudePreviewMissing',
    inputOpen: 'solidError.extrudePreviewInputOpen',
    unavailable: 'solidError.extrudeUnavailableMathWindow',
  },
  panel: {
    stale: 'solidError.extrudeStalePanel',
    missing: 'solidError.extrudePreviewMissing',
    inputOpen: 'solidError.extrudePreviewInputOpen',
    unavailable: 'solidError.extrudeUnavailablePanel',
  },
} as const satisfies Record<ExtrudePreviewRoute, Record<Exclude<ExtrudePreviewStart, 'staged' | 'unchanged'>, MessageKey>>;

/** 始めなかった理由の、その道の文。始めた時と値が変わらない時は null。 */
export function extrudePreviewRefusalMessage(start: ExtrudePreviewStart, route: ExtrudePreviewRoute): string | null {
  return start === 'staged' || start === 'unchanged' ? null : t(REFUSAL_MESSAGE_KEYS[route][start]);
}

/** 始める前の照らし(店の今の値だけを読む)。始めてよい時は null。 */
export function extrudePreviewBlock(
  state: Pick<AppState, 'document' | 'partStager' | 'numericInput'>, featureId: string, base: PartDocument, candidate: PartDocument,
): Exclude<ExtrudePreviewStart, 'staged'> | null {
  if (candidate === base) return 'unchanged';
  if (base !== state.document) return 'stale';
  if (findSolid(base, featureId)?.kind !== 'extrude') return 'missing';
  if (state.numericInput !== null) return 'inputOpen';
  return state.partStager === null ? 'unavailable' : null;
}

/**
 * 予告の行の文と、同じ行の「決定」が押せるか。文が釦を名指すのは、その釦が押せる時だけ
 * (確定を頼んだ間と失敗の間は「決定」が押せないので、釦を名指さない文を出す)。
 */
const PREVIEW_ROWS = {
  computing: { messageKey: 'numericInput.extrudePreviewComputing', commitEnabled: false },
  ready: { messageKey: 'numericInput.extrudePreviewReady', commitEnabled: true },
  confirming: { messageKey: 'numericInput.extrudePreviewConfirming', commitEnabled: false },
  failed: { messageKey: 'solidError.extrudePreviewFailed', commitEnabled: false },
} as const satisfies Record<string, { readonly messageKey: MessageKey; readonly commitEnabled: boolean }>;

/** 段階計算の状態から、予告の行(文と「決定」)を 1 か所で決める。 */
export function extrudePreviewRow(
  staged: Pick<StagedSolidState, 'status' | 'confirmRequested'>,
): { readonly messageKey: MessageKey; readonly commitEnabled: boolean } {
  if (staged.status === 'failed') return PREVIEW_ROWS.failed;
  if (staged.confirmRequested) return PREVIEW_ROWS.confirming;
  return staged.status === 'ready' ? PREVIEW_ROWS.ready : PREVIEW_ROWS.computing;
}

export function useExtrudePropertyPreview(featureId: string, restoreEditor: () => void) {
  const owner = useRef<PropertyOwner | null>(null);
  const staged = useAppStore(currentStagedSolid);
  const cancel = useCallback(() => {
    const token = owner.current;
    owner.current = null;
    const state = useAppStore.getState();
    if (token !== null && state.stagedSolid?.ownership.propertyEdit === token) state.partStager?.cancel();
  }, []);
  const dismiss = useCallback(() => {
    if (owner.current === null) return;
    cancel();
    restoreEditor();
  }, [cancel, restoreEditor]);
  useLayoutEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') dismiss(); };
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('keydown', escape);
      cancel();
    };
  }, [cancel, dismiss, featureId]);

  const stage = (base: PartDocument, candidate: PartDocument): ExtrudePreviewStart => {
    cancel();
    const state = useAppStore.getState();
    const blocked = extrudePreviewBlock(state, featureId, base, candidate);
    if (blocked !== null || state.partStager === null) return blocked ?? 'unavailable';
    const token: PropertyOwner = { isCurrent: () => owner.current === token };
    owner.current = token;
    const next = state.partStager.stage({ base, candidate, finalFeatureId: featureId,
      propertyEdit: token, fingerprint: featureId });
    if (next !== null) return 'staged';
    owner.current = null;
    return 'unavailable';
  };
  const own = staged !== null && staged.ownership.propertyEdit === owner.current ? staged : null;
  const confirm = (): void => {
    const state = useAppStore.getState();
    const latest = currentStagedSolid(state);
    if (latest === null || latest.ownership.propertyEdit !== owner.current || latest.status !== 'ready') return;
    state.partStager?.confirm(latest.ownership.inputRevision);
  };
  const row = own === null ? null : extrudePreviewRow(own);
  return { stage, cancel, controls: row === null ? null : (
    <div className="pcad-section">
      <p role="status">{t(row.messageKey)}</p>
      <button type="button" className="pcad-button" title={t('numericInput.commit')}
        disabled={!row.commitEnabled} onClick={confirm}>{t('numericInput.commit')}</button>
      <button type="button" className="pcad-button" title={t('numericInput.cancelTooltip')}
        onClick={dismiss}>{t('numericInput.cancel')}</button>
    </div>
  ) };
}
