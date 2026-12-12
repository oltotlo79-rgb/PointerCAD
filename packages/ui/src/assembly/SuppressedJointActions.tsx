import { findComponent } from '@pointercad/model';
import { useEffect } from 'react';

import { t } from '../i18n/t.js';
import { boltedJointSuppressedIds, filletWeldSuppressedIds, jointPreviewRefreshDue, type JointPopoverKind } from '../store/unsuppressJointActions.js';
import { useAppStore } from '../store/useAppStore.js';

/**
 * 溶接・締結の窓の、抑制した部品の断りへの操作(W-06)。予告が抑制した根の部品で断った時に「抑制を外して続ける」を出す。
 * 押すとその部品の抑制を外し(元に戻す 1 回で抑制へ戻る)、選んだ面・辺と欄はそのままで同じ打ちかけを続ける。
 * 外した後の形の計算が終わったら、窓を開いたまま予告し直す(選び直さなくてよい)。
 */
export function SuppressedJointActions({ joint }: { readonly joint: JointPopoverKind }): React.JSX.Element | null {
  const document = useAppStore((state) => state.assembly);
  const weld = useAppStore((state) => state.assemblyFilletWeldPreview);
  const bolt = useAppStore((state) => state.assemblyBoltedJointPreview);
  const due = useAppStore((state) => jointPreviewRefreshDue(state, joint));
  useEffect(() => { if (due) useAppStore.getState().refreshJointPreview(joint); }, [due, joint]);
  const ids = joint === 'filletWeld' ? filletWeldSuppressedIds(document, weld) : boltedJointSuppressedIds(document, bolt);
  if (document === null || ids.length === 0) return null;
  const testId = joint === 'filletWeld' ? 'fillet-weld-unsuppress' : 'bolted-joint-unsuppress';
  return <div className="pcad-popover__actions">
    {ids.map((id) => <button key={id} type="button" className="pcad-button" data-testid={testId} data-component-id={id}
      title={t('assembly.joint.unsuppress.tooltip')} onClick={() => { useAppStore.getState().unsuppressJointComponent(id); }}>
      {t('assembly.joint.unsuppress.action').replace('{name}', findComponent(document, id)?.name ?? id)}</button>)}
  </div>;
}
