/**
 * 規格部品の選ぶ窓(フォーム)の操作の受け口。今の規格部品・鋼材の窓と、機械要素(登録口の族)の窓が同じ物を使う。
 * Enter で置き、Esc で閉じる。IME の変換中(と、変換を確定した Enter の直後の暗黙の送信)は置かず閉じない。
 */
import type { FormHTMLAttributes, MutableRefObject } from 'react';

import { isCompositionKey } from '../commands/compositionKey.js';
import { activeComponentPick } from '../store/componentPickActions.js';
import { useAppStore } from '../store/useAppStore.js';

/** 選ぶ窓の入力が変わったら、変更前の指定で置く頼みを閉じる。 */
export function cancelPickerPlacementPoint(): void {
  const state = useAppStore.getState();
  const pick = state.assemblyComponentPick;
  if (pick?.purpose === 'placementMount' || (pick?.purpose === 'placementPoint' && pick.placement?.kind !== 'partFile')) state.cancelComponentPick();
}

export interface PickerComposition {
  /** IME の変換中。 */
  readonly composing: MutableRefObject<boolean>;
  /** 最後のキーが変換に使われた。新しいキーか指の操作でだけ消す。 */
  readonly compositionKey: MutableRefObject<boolean>;
}

type CompositionFormProps = Required<Pick<FormHTMLAttributes<HTMLFormElement>,
  'onCompositionStart' | 'onCompositionEnd' | 'onPointerDownCapture' | 'onSubmit' | 'onKeyDown'>>;
type PickerFormProps = CompositionFormProps & Required<Pick<FormHTMLAttributes<HTMLFormElement>, 'onChangeCapture'>>;

/** 数値を扱う配置の窓では、IME 確定時に文書の確定へ進めず、Esc も変換に渡す。 */
export function compositionFormProps(refs: PickerComposition, submit: () => void, cancel: () => void): CompositionFormProps {
  return {
    onCompositionStart: () => { refs.composing.current = true; },
    onCompositionEnd: () => {
      refs.composing.current = false;
      refs.compositionKey.current = true;
    },
    onPointerDownCapture: () => { refs.compositionKey.current = false; },
    onSubmit: (event) => {
      event.preventDefault();
      // The confirming Enter may submit after compositionend; only a new key/pointer clears it.
      if (!refs.composing.current && !refs.compositionKey.current) submit();
    },
    onKeyDown: (event) => {
      refs.compositionKey.current = refs.composing.current || isCompositionKey(event.nativeEvent);
      if (refs.compositionKey.current || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    },
  };
}

export function pickerFormProps(refs: PickerComposition, submit: () => void): PickerFormProps {
  return {
    ...compositionFormProps(refs, () => {
      const state = useAppStore.getState();
      if (activeComponentPick(state)?.placementAdjustment !== undefined) state.confirmAdjustedPlacement();
      else submit();
    }, () => useAppStore.getState().closeStandardPartPicker()),
    onChangeCapture: (event) => {
      const target = event?.target;
      if (target !== undefined && target instanceof HTMLElement && target.closest('[data-placement-adjustment]')) return;
      cancelPickerPlacementPoint();
    },
  };
}
