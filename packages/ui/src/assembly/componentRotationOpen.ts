/**
 * 置いた後の回し(右の欄の部品の節の「部品を回す」。ComponentRotationForm.tsx)を、3D の右クリックの輪とキーの命令
 * 「選んだ部品を回す」から開く(R-04。FR-1173)。欄は React の部品の中にあるので、ここはストアの焦点の頼み(viewSlice の
 * focusRequest)に「この部品の回す欄を開く」を出すだけ。欄の作りと中身の計算(componentRotation.ts)は使い回す。
 * R-07: 置いた後も、選んだ部品を置く前と同じキー(X・Y・Z、逆は Shift)で世界の軸のまわりに 90° 回す(turnSelectedComponent)。
 * 欄の確定と同じ計画(部品の中心。形の無い部品は部品の原点)を作り、通った時だけ文書を 1 回入れる(元に戻す 1 回で戻る)。
 */
import type { ToolbarCommandExecutionResult } from '../commands/toolbarCommandExecution.js';
import type { MessageKey } from '../i18n/t.js';
import type { AppState } from '../store/appState.js';
import { panelComponentId } from '../store/componentPickActions.js';
import { useAppStore } from '../store/useAppStore.js';
import { INITIAL_COMPONENT_ROTATION_DRAFT, previewComponentRotation, type ComponentRotationRejection } from './componentRotation.js';
import type { PlacementTurn } from './placementRotation.js';

/** 断る理由の文(欄の予告とキーの回しで同じ文)。 */
export const COMPONENT_ROTATION_REASON_KEYS: Readonly<Record<ComponentRotationRejection, MessageKey>> = {
  unknownComponent: 'propertyPanel.assemblyRotate.reason.unknownComponent', nonFinite: 'propertyPanel.assemblyRotate.reason.nonFinite',
  noChange: 'propertyPanel.assemblyRotate.reason.noChange', referenced: 'propertyPanel.assemblyRotate.reason.referenced',
};

/** ほかの操作の途中(計算・置く・合わせる・引っぱる)か。途中は回さない(欄の「回す」とキーの回しで同じ)。 */
export const componentRotationBusy = (state: AppState): boolean => state.isComputing || state.assemblyPlacement !== null
  || state.assemblyMateDraft !== null || state.assemblyDrag !== null;

/**
 * 回す欄を開ける部品の id。右の区画に部品の節(とその回す欄)が出ている部品(componentPickActions.ts の panelComponentId。
 * 複写して置く釦〔R-05〕と同じ条件)で、出ない欄への頼みを作らない。ほかは null。
 */
export function componentRotationTarget(state: AppState): string | null {
  return panelComponentId(state);
}

/** 選んだ部品の回す欄を開く頼みを出す。開ける部品が無い時は何もせず false。 */
export function openComponentRotation(): boolean {
  const state = useAppStore.getState();
  const componentId = componentRotationTarget(state);
  if (componentId === null) return false;
  state.requestFocus({ kind: 'componentRotation', componentId });
  return true;
}

/**
 * 選んだ部品を世界の軸のまわりに回す(R-07。置いた後のキー X・Y・Z と、輪・割当てのキーから)。回す中心は部品の中心で、形が無く
 * 中心を測れない部品(部分組立)は部品の原点。断る時は理由の文を出し(合致に指されている時は数も入れる)、文書を変えない。
 */
export function turnSelectedComponent(turn: PlacementTurn): ToolbarCommandExecutionResult {
  const state = useAppStore.getState();
  const componentId = componentRotationTarget(state);
  const document = state.assembly, view = state.assemblyView;
  if (componentId === null || document === null || view === null) return { ready: false, reasonKey: 'command.unavailable.componentRotation' };
  if (state.isComputing) return { ready: false, reasonKey: 'command.unavailable.computing' };
  if (componentRotationBusy(state)) return { ready: false, reasonKey: 'command.unavailable.finishInput' };
  const draft = { ...INITIAL_COMPONENT_ROTATION_DRAFT, axis: turn.axis, angle: String(turn.angleDeg) };
  const centered = previewComponentRotation(document, view, componentId, draft);
  const preview = centered.issue === 'noCenter' ? previewComponentRotation(document, view, componentId, { ...draft, pivot: 'origin' }) : centered;
  if (preview.issue === 'stale') return { ready: false, reasonKey: 'command.unavailable.computing' };
  const plan = preview.plan;
  if (plan === null) return { ready: false, reasonKey: 'command.unavailable.componentRotation' };
  if (!plan.ok) {
    const key = COMPONENT_ROTATION_REASON_KEYS[plan.reason];
    state.setFileMessage({ key, failed: true, parameters: { count: String(plan.count) } });
    return { ready: false, reasonKey: key, feedback: 'handled' };
  }
  state.applyAssembly(plan.document);
  useAppStore.getState().setSelection([componentId]);
  return { ready: true, reasonKey: null };
}

/** 回す欄を開く頼みの通し番号と、それがこの部品を指すか。頼みが無い・ほかの欄を指す時は null。 */
export function componentRotationRequest(request: AppState['focusRequest'],
  componentId: string): { readonly serial: number; readonly mine: boolean } | null {
  if (request === null || request.target.kind !== 'componentRotation') return null;
  return { serial: request.serial, mine: request.target.componentId === componentId };
}
