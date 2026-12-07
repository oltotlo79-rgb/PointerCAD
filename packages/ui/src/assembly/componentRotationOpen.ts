/**
 * 置いた後の回し(右の欄の部品の節の「部品を回す」。ComponentRotationForm.tsx)を、3D の右クリックの輪とキーの命令
 * 「選んだ部品を回す」から開く(R-04。FR-1173)。欄は React の部品の中にあるので、ここはストアの焦点の頼み(viewSlice の
 * focusRequest)に「この部品の回す欄を開く」を出すだけ。欄の作りと中身の計算(componentRotation.ts)は使い回す。
 */
import type { AppState } from '../store/appState.js';
import { panelComponentId } from '../store/componentPickActions.js';
import { useAppStore } from '../store/useAppStore.js';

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

/** 回す欄を開く頼みの通し番号と、それがこの部品を指すか。頼みが無い・ほかの欄を指す時は null。 */
export function componentRotationRequest(request: AppState['focusRequest'],
  componentId: string): { readonly serial: number; readonly mine: boolean } | null {
  if (request === null || request.target.kind !== 'componentRotation') return null;
  return { serial: request.serial, mine: request.target.componentId === componentId };
}
