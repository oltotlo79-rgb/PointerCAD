/**
 * 置く前に回す角度を数で入れる欄(R-03)の店の操作。欄が開いている事は、置く前の回しに途中の回し(pending。R-01)が在る事と同じで、
 * 新しい状態は持たない(頼みが閉じれば途中の回しも消え、欄も閉じる)。
 * - 開く(輪の「角度を数で」・部品の窓の釦・割り当てたキー): 途中の回しを、最後に回した軸(無ければ Z)のまわりの 0° にする。向きは変わらない。
 * - 打つ・軸を替える: 打った式を読み、読めれば途中の回しをその角度にする(仮の姿がその向きに動く)。読めなければ 0° にして理由を返す。
 *   式の読み方は置いた後に回す欄(componentRotation.ts の previewComponentRotation)と同じ(度。組立のパラメータが使える)。
 * - 決める(Enter・回す): 読んだ角度を途中の回しにしてから決める。360° の倍は断る(途中の回しは残り、欄も開いたまま)。
 *   決まると途中の回しが消え、欄は閉じる。
 * - やめる(Esc・やめる): 途中の回しを消す。決めた回しと置く頼みは残る。
 */
import { evaluateExpression } from '@pointercad/expression';
import { assemblyExpressionContext, type AssemblyDocument } from '@pointercad/model';

import { placementRotationOf } from '../store/componentPickActions.js';
import { useAppStore } from '../store/useAppStore.js';
import type { ComponentRotationAxis } from './componentRotation.js';

/** 欄の入力の理由: 角度を読めない(空を含む。決める時)・360° の倍で向きが変わらない。 */
export type PlacementAngleIssue = 'expression' | 'noChange';

/** 打った式の角度(度)。空・読めない・有限でない時は null。 */
function angleOf(source: string, document: AssemblyDocument | null): number | null {
  if (document === null || source.trim() === '') return null;
  const result = evaluateExpression(source, assemblyExpressionContext(document));
  return result.ok && Number.isFinite(result.value.value) ? result.value.value : null;
}

/** 欄を開く。回せる頼みが無ければ false。もう開いていれば何も変えずに true。 */
export function openPlacementAngleEntry(): boolean {
  const state = useAppStore.getState();
  const rotation = placementRotationOf(state);
  if (rotation === null) return false;
  if (rotation.pending !== null) return true;
  return state.previewPlacementTurn({ axis: rotation.turns.at(-1)?.axis ?? 2, angleDeg: 0 });
}

/** 打った式と軸で途中の回しを置き換える(仮の姿が動く)。式が空でなく読めない時は 'expression'(途中の回しは 0°)。 */
export function previewPlacementAngle(axis: ComponentRotationAxis, source: string): PlacementAngleIssue | null {
  const state = useAppStore.getState();
  const angle = angleOf(source, state.assembly);
  state.previewPlacementTurn({ axis, angleDeg: angle ?? 0 });
  return angle === null && source.trim() !== '' ? 'expression' : null;
}

/** 打った式と軸の回しを決める。読めない時は 'expression'、360° の倍は 'noChange'(どちらも欄は開いたまま)。決まれば null。 */
export function commitPlacementAngle(axis: ComponentRotationAxis, source: string): PlacementAngleIssue | null {
  const state = useAppStore.getState();
  const angle = angleOf(source, state.assembly);
  if (angle === null) return 'expression';
  state.previewPlacementTurn({ axis, angleDeg: angle });
  return useAppStore.getState().commitPlacementTurn() ? null : 'noChange';
}

/** 欄を閉じる(途中の回しを消す)。決めた回しと置く頼みは残る。 */
export function closePlacementAngleEntry(): void {
  useAppStore.getState().previewPlacementTurn(null);
}
