/**
 * 選ぶ画面で族の分類(機械要素・アルミフレーム)を選んだ時に、その分類の族の表だけを登録口から読み込み、
 * 「読み込み中・済み・失敗」を窓に出す。従来の分類(六角ボルト・鋼材など)では族を 1 つも読まない。
 * その分類に登録された族が無い時は何も出さない(今の窓の見た目を変えない)。
 */
import { PRODUCT_CATALOG_REGISTRY, type CatalogRegistry } from '@pointercad/model';
import { useEffect, useState } from 'react';

import { t } from '../i18n/t.js';
import { loadRegisteredCatalogFamilies, type CatalogLoadState } from './catalogFamilyLoading.js';

const MESSAGES = {
  loading: 'catalog.loading.inProgress',
  ready: 'catalog.loading.ready',
  failed: 'catalog.loading.failed',
  internal: 'assembly.error.internal',
} as const satisfies Readonly<Record<Exclude<CatalogLoadState, 'none'>, Parameters<typeof t>[0]>>;

/**
 * 窓を開いていて族の分類を選んでいる間に、その分類の族の表を読み込み、その状態を返す。族の分類でない時(`group` が null)は
 * 読まずに なし。閉じた・分類を替えた後に終わった読み込みは状態を書かない。
 */
export function useCatalogFamilies(open: boolean, group: string | null,
  registry: CatalogRegistry = PRODUCT_CATALOG_REGISTRY): CatalogLoadState {
  const [state, setState] = useState<CatalogLoadState>('none');
  useEffect(() => {
    if (!open || group === null) return undefined;
    let alive = true;
    void loadRegisteredCatalogFamilies(registry, setState, () => alive, group);
    return () => { alive = false; };
  }, [open, group, registry]);
  return group === null ? 'none' : state;
}

/** 族の表の状態の文。なしの時は undefined(行を出さない)。1 行に切り詰めて出す所は、この文を title にも出す。 */
export function catalogLoadMessage(state: CatalogLoadState): string | undefined {
  return state === 'none' ? undefined : t(MESSAGES[state]);
}

/** 族の表の状態の 1 行。失敗は警告として読み上げる。 */
export function CatalogLoadStatus({ state }: { readonly state: CatalogLoadState }): React.JSX.Element | null {
  const message = catalogLoadMessage(state);
  if (message === undefined) return null;
  return <p className="pcad-popover__hint" role={state === 'failed' || state === 'internal' ? 'alert' : 'status'}>{message}</p>;
}

/**
 * 族の表の状態の 1 行を、状態によらず常に置く形(なしの時は空の 1 行)。行の出入りと長い文の折り返しで下の欄と釦を動かさない
 * (.pcad-status-line。長い文は 1 行に切り詰め、全文を title に出す)。
 */
export function CatalogLoadLine({ state }: { readonly state: CatalogLoadState }): React.JSX.Element {
  const message = catalogLoadMessage(state);
  return <p className="pcad-popover__hint pcad-status-line" role={state === 'failed' || state === 'internal' ? 'alert' : 'status'}
    title={message}>{message ?? ''}</p>;
}
