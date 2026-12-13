import { useSyncExternalStore } from 'react';

import { chooseDocumentModeTab, currentDocumentMode, documentModeQuickRefusal, type DocumentMode } from '../assembly/documentModeSwitch.js';
import { t, type MessageKey } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import { BoxIcon, CubeIcon } from './icons.js';

const TABS = [
  { mode: 'assembly', labelKey: 'assembly.mode', tooltipKey: 'assembly.modeTabs.assemblyTooltip', Icon: CubeIcon },
  { mode: 'part', labelKey: 'assembly.modeTabs.part', tooltipKey: 'assembly.modeTabs.partTooltip', Icon: BoxIcon },
] as const satisfies readonly { mode: DocumentMode; labelKey: MessageKey; tooltipKey: MessageKey; Icon: typeof CubeIcon }[];

/**
 * 1 つの釦に畳む幅。appShell.css の `@media (max-width: 1299px)`(.pcad-toolbar__mode-choices と .pcad-toolbar__mode-toggle の
 * display の入れ替え)と同じ境で、描く方をここで 1 つに決める。幅で隠すだけだと、隠れた方の釦(aria-disabled を持つ時もある)が
 * DOM に残り、焦点を当てられないのに DOM を総なめする選び方に当たる(外部検査 run 48963382905 の T2)。
 * appShell.css の display の規則は、幅が変わってから、この判定で描き直すまでの間(次の描画まで)だけ古い方を隠す守りとして残す。
 */
const COMPACT_MODE_QUERY = '(max-width: 1299px)';

/** 今の幅が畳む幅か。matchMedia の無い所(検査の node・サーバーの描画)は広い方(従来の 2 つの札)。 */
function compactModeMatches(): boolean {
  return typeof matchMedia === 'function' && matchMedia(COMPACT_MODE_QUERY).matches;
}

function subscribeCompactMode(onChange: () => void): () => void {
  if (typeof matchMedia !== 'function') return () => undefined;
  const query = matchMedia(COMPACT_MODE_QUERY);
  query.addEventListener('change', onChange);
  return () => { query.removeEventListener('change', onChange); };
}

function wideModeOnServer(): boolean {
  return false;
}

/**
 * ツールバーの、今の文書の種類を示す所(X-05)。部品だけを開いている時は今までどおり押せない札。
 * 組立を開いている時は「アセンブリ／部品」のタブで、1 回押すと組立と「組立の中で直す部品」を行き来する
 * (documentModeSwitch.ts。右の区画の「組立内で編集」とツールバーの「組立に戻る」と同じ道)。
 * すぐ分かる理由(部品を選んでいない・形の計算の途中など)で移れない間の「部品」は aria-disabled にし、理由をツールチップに
 * 足す(押すと同じ理由の文を出す)。
 * 窓が狭い時(1299px 以下)は、今のモードの図柄と切替を 1 つの釦(document-mode-toggle)にまとめ、広い時は 2 つの札を出す。
 * 描くのはどちらか一方だけ(COMPACT_MODE_QUERY。同じ操作の釦を幅で隠して 2 つ置かない)。
 */
export function DocumentModeTabs({ documentKind }: { readonly documentKind: string }): React.JSX.Element {
  const mode = useAppStore(currentDocumentMode);
  const partRefusal = useAppStore((state) => documentModeQuickRefusal(state, 'part'));
  const compact = useSyncExternalStore(subscribeCompactMode, compactModeMatches, wideModeOnServer);
  if (mode === null) {
    const label = t(documentKind === 'assembly' ? 'assembly.mode' : 'toolbar.mode.modeling');
    return <span className="pcad-toolbar__mode" role="img"
      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minHeight: 24, whiteSpace: 'nowrap' }}
      aria-label={label} title={label}>
      <CubeIcon className="pcad-toolbar__mode-icon" />
      <span className="pcad-toolbar__mode-label" style={{ padding: '0 var(--pcad-space-2)' }}>{label}</span>
    </span>;
  }
  if (compact) {
    const current = mode === 'assembly' ? TABS[0] : TABS[1];
    const next = mode === 'assembly' ? TABS[1] : TABS[0];
    const refusal = next.mode === 'part' ? partRefusal : null;
    const compactLabel = `${t(current.labelKey)}. ${t(next.tooltipKey)}`;
    return <button type="button" className="pcad-tab pcad-toolbar__mode pcad-toolbar__mode-toggle"
      data-testid="document-mode-toggle" data-current-mode={mode}
      aria-label={compactLabel} aria-disabled={refusal === null ? undefined : true}
      title={refusal === null ? compactLabel : `${compactLabel} ${t(refusal)}`}
      onClick={() => { chooseDocumentModeTab(next.mode); }}>
      <current.Icon className="pcad-toolbar__mode-icon" />
    </button>;
  }
  return <div className="pcad-toolbar__mode-choices" role="group" aria-label={t('assembly.modeTabs.label')}>
    {TABS.map(({ mode: tab, labelKey, tooltipKey, Icon }) => {
      const selected = tab === mode;
      const refusal = tab === 'part' && !selected ? partRefusal : null;
      const refused = refusal !== null;
      const title = refusal === null ? t(tooltipKey) : `${t(tooltipKey)} ${t(refusal)}`;
      return <button key={tab} type="button" className="pcad-tab pcad-toolbar__mode" data-testid={`document-mode-${tab}`}
        aria-pressed={selected} aria-disabled={refused ? true : undefined} aria-label={t(labelKey)} title={title}
        onClick={() => { if (!selected) chooseDocumentModeTab(tab); }}>
        <Icon className="pcad-toolbar__mode-icon" />
        <span className="pcad-toolbar__mode-label">{t(labelKey)}</span>
      </button>;
    })}
    </div>;
}
