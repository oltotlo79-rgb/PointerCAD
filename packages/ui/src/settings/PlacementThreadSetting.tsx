import { useId } from 'react';
import type { ThreadRepresentation } from '@pointercad/model';
import { t } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';

/** 選べる形(既定の実際の形を先に置く)。文言は「形の表し方」の欄と同じ鍵を使う。 */
const CHOICES: readonly ThreadRepresentation[] = ['modeled', 'simplified'];

function isThreadRepresentation(value: string): value is ThreadRepresentation {
  return CHOICES.some(choice => choice === value);
}

/**
 * 規格部品を置く時のねじ山の形(X-15。設定の「道具の初期値」の見出しの中)。テーマと同じく選んだ時にすぐ反映し、下書きを持たない。
 * 置いた部品と保存したファイルは変えない(部品ごとの「形の表し方」で切り替える)。
 */
export function PlacementThreadSetting(): React.JSX.Element {
  const id = useId();
  const current = useAppStore(state => state.displaySettings.placementThreadRepresentation);
  return <div className="pcad-settings__group" data-help-topic="standard-parts">
    <label className="pcad-settings__label" htmlFor={id}>{t('settings.placementThread.label')}</label>
    <select id={id} className="pcad-field__input" value={current} title={t('settings.placementThread.guide')}
      onChange={event => {
        const next = event.currentTarget.value;
        if (!isThreadRepresentation(next) || next === current) return;
        const state = useAppStore.getState();
        state.setDisplaySettings({ ...state.displaySettings, placementThreadRepresentation: next });
      }}>
      {CHOICES.map(choice => <option key={choice} value={choice}>{t(`catalog.representation.${choice}`)}</option>)}
    </select>
  </div>;
}
