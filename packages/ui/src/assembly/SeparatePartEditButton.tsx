/**
 * 部品の節の釦「この配置だけ別の部品にして直す」(W-07)。同じ部品の定義をほかの配置も使う時だけ出す(数え切れない時は出さない)。
 * 押せる条件は「組立内で編集」の釦と同じ(partEditViewReady)。押した時の中身は separatePartEdit.ts で、断った時は
 * その理由の文(写しに替えた後の照らしで断った時は、その理由。組立内で編集と同じ文)を出す。
 */
import { useMemo } from 'react';

import { t } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import { partEditViewReady } from './documentModeSwitch.js';
import { sharedPartOccurrenceCount } from './partOccurrenceCount.js';
import { beginSeparatedPartEdit } from './separatePartEdit.js';

interface SeparateProps {
  readonly componentId: string;
  readonly partRef: string;
}

export function SeparatePartEditButton({ componentId, partRef }: SeparateProps): React.JSX.Element | null {
  const assembly = useAppStore(state => state.assembly);
  const library = useAppStore(state => state.assemblyLibrary);
  const ready = useAppStore(state => partEditViewReady(state, componentId));
  const shared = useMemo(() => {
    if (assembly === null) return false;
    const occurrences = sharedPartOccurrenceCount(assembly, library, partRef);
    return occurrences.complete && occurrences.count > 1;
  }, [assembly, library, partRef]);
  if (!shared) return null;
  return <button type="button" className="pcad-button" data-testid="assembly-separate-part-edit" disabled={!ready}
    title={t('propertyPanel.separatePart.guide')} onClick={() => {
      const refusal = beginSeparatedPartEdit(componentId);
      if (refusal !== null) useAppStore.getState().setFileMessage({ key: refusal, failed: true });
    }}>{t('propertyPanel.separatePart.label')}</button>;
}
