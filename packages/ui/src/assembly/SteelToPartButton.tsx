/**
 * 部品の節の釦「部品にして直す」(W-08)。鋼材の規格部品(寸法表の鋼材の行に当たる物)にだけ出す。押せる条件は
 * 「組立内で編集」の釦と同じ(partEditViewReady)。押した時の中身は steelToPart.ts で、断った時は理由の文を出す。
 * 梁の解析の入力が指している鋼材では、替えるとその解析が解けなくなる事を、押す前に釦の下で知らせる。
 */
import { steelProductFromSource, type StandardPartSource } from '@pointercad/model';

import { t, type MessageKey } from '../i18n/t.js';
import { assemblyPartEditRefusal } from '../store/partEditActions.js';
import { useAppStore } from '../store/useAppStore.js';
import { partEditViewReady } from './documentModeSwitch.js';
import { convertSteelComponentToPart, steelBeamInputCount, type SteelToPartOutcome } from './steelToPart.js';

const REFUSAL_KEYS: Readonly<Partial<Record<SteelToPartOutcome, MessageKey>>> = {
  busy: 'propertyPanel.steelToPart.reason.busy', notSteel: 'propertyPanel.steelToPart.reason.notSteel',
  accessories: 'propertyPanel.steelToPart.reason.accessories', failed: 'propertyPanel.steelToPart.reason.failed',
  stale: 'propertyPanel.steelToPart.reason.stale',
};

interface SteelProps {
  readonly componentId: string;
  readonly source: StandardPartSource;
}

export function SteelToPartButton({ componentId, source }: SteelProps): React.JSX.Element | null {
  const ready = useAppStore(state => partEditViewReady(state, componentId));
  const beamInputs = useAppStore(state => state.assembly === null ? 0 : steelBeamInputCount(state.assembly, componentId));
  if (steelProductFromSource(source) === undefined) return null;
  return <>
    <button type="button" className="pcad-button" data-testid="assembly-steel-to-part" disabled={!ready}
      title={t('propertyPanel.steelToPart.guide')} onClick={() => {
        void convertSteelComponentToPart(componentId).then((outcome) => {
          const state = useAppStore.getState();
          // 替えたが組立内で編集に入れなかった時は、組立内で編集の断る理由(W-01)を出す(替えたのは元に戻す 1 回で戻る)。
          const key = outcome === 'converted' ? assemblyPartEditRefusal(state, componentId) ?? 'assembly.partEdit.unavailable'
            : REFUSAL_KEYS[outcome];
          if (key !== undefined) state.setFileMessage({ key, failed: true });
        });
      }}>{t('propertyPanel.steelToPart.label')}</button>
    {beamInputs === 0 ? null : <p className="pcad-panel__note" role="note" data-testid="assembly-steel-to-part-beam">
      {t('propertyPanel.steelToPart.beamNotice').replace('{count}', String(beamInputs))}</p>}
  </>;
}
