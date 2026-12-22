/**
 * 置いた規格部品の形の表し方の欄(X-15c。2026-12-07 の利用者の指示「個別もしくは全体で簡易表示かリアルな表示を切り替えれるように
 * すること」)。プロパティ区画の部品の節に置く。選ぶと、その部品だけを替える。「組立の全部を…」の釦は、組立の直下で表し方の欄を
 * 持つ部品の全部を替える。合致の面は新しい形の上で選び直し、選び直せない合致が在る時だけ表し方の切り替えの予告で確かめる
 * (replaceActions.ts)。面・辺・点を選んでおいた記録(ボルト締結・アセンブリの中の参照・すみ肉溶接)が指す部品は替えずに残し、
 * 残した数と、何が指しているか、次に何をすれば替えられるかを知らせる。
 * 族に表し方の欄が無い部品では何も出さない。ほかの操作の途中(計算・置く・合わせる・引っぱる・差し替え)は押せない。
 */
import { useId, useState } from 'react';
import { componentRepresentation, type AssemblyComponent, type ThreadRepresentation } from '@pointercad/model';

import { t, type MessageKey } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import { componentRotationBusy } from './componentRotationOpen.js';
import { startRepresentationChange } from './replaceActions.js';
import { representationNoticeText } from './representationNotice.js';

const CHOICES: readonly ThreadRepresentation[] = ['modeled', 'simplified'];
const CHOICE_KEYS = {
  modeled: 'catalog.representation.modeled', simplified: 'catalog.representation.simplified',
} as const satisfies Record<ThreadRepresentation, MessageKey>;
const ALL_KEYS = {
  modeled: 'assembly.representation.allModeled', simplified: 'assembly.representation.allSimplified',
} as const satisfies Record<ThreadRepresentation, MessageKey>;

export function ComponentRepresentationControls({ component }: { readonly component: AssemblyComponent }): React.JSX.Element | null {
  const busy = useAppStore((state) => componentRotationBusy(state) || state.assemblyReplacementBusy
    || state.assemblyReplacementPreview !== null);
  const drawingNoticeId = useId();
  const [notice, setNotice] = useState<string | null>(null);
  const current = componentRepresentation(component);
  if (current === null) return null;
  const change = (componentIds: readonly string[] | null, next: ThreadRepresentation): void => {
    setNotice(null);
    void startRepresentationChange(componentIds, next).then((outcome) => { setNotice(representationNoticeText(outcome)); });
  };
  return (
    <div className="pcad-coupling-form" role="group" aria-label={t('catalog.representation.label')}>
      <p id={drawingNoticeId} className="pcad-popover__hint">{t('assembly.representation.drawingReferenceNotice')}</p>
      <label className="pcad-field">
        <span className="pcad-field__label">{t('catalog.representation.label')}</span>
        <select className="pcad-field__input" data-testid="assembly-component-representation" disabled={busy}
          title={t('assembly.representation.guide')} value={current} aria-describedby={drawingNoticeId}
          onChange={(event) => {
            const next = CHOICES.find((choice) => choice === event.currentTarget.value);
            if (next !== undefined) change([component.id], next);
          }}>
          {CHOICES.map((choice) => <option key={choice} value={choice}>{t(CHOICE_KEYS[choice])}</option>)}
        </select>
      </label>
      {CHOICES.map((choice) => <button key={choice} type="button" className="pcad-button"
        data-testid={`assembly-representation-all-${choice}`} disabled={busy} title={t('assembly.representation.allGuide')}
        aria-describedby={drawingNoticeId} onClick={() => { change(null, choice); }}>{t(ALL_KEYS[choice])}</button>)}
      {notice === null ? null : <p role="alert">{notice}</p>}
    </div>
  );
}
