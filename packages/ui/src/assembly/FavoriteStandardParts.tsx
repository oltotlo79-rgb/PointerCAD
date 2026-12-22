import { PRODUCT_CATALOG_REGISTRY } from '@pointercad/model';
import { useEffect, useMemo, useState } from 'react';

import { t } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import { CatalogLoadStatus, catalogLoadMessage } from './CatalogLoadStatus.js';
import type { CatalogLoadState } from './catalogFamilyLoading.js';
import { pickerPreferenceKey, pickerSearchEntries, type PickerJumpTarget } from './catalogSearch.js';

const EMPTY_KEYS: readonly string[] = [];

function useFavoriteStandardPartKeys(): readonly string[] {
  return useAppStore((state) => state.displaySettings.favoriteStandardPartKeys) ?? EMPTY_KEYS;
}

/**
 * お気に入りの鍵を足す・外す。在れば外し(並びはそのまま)、無ければ先頭に足す。保存する鍵は pickerPreferenceKey で揃え、重ねない。
 * 選択中の部品の星の釦と、お気に入りの行の星の釦が、この 1 つの式を使う。
 */
function toggleFavoriteKey(entryKey: string): void {
  const app = useAppStore.getState();
  const keys = [...new Set((app.displaySettings.favoriteStandardPartKeys ?? EMPTY_KEYS).map(pickerPreferenceKey))];
  const favoriteStandardPartKeys = keys.includes(entryKey) ? keys.filter((key) => key !== entryKey) : [entryKey, ...keys];
  app.setDisplaySettings({ ...app.displaySettings, favoriteStandardPartKeys });
}

/**
 * 選択中の部品のお気に入りの釦。選択中の部品が決まる前(族の表を読む前・絞り込みで行が無い時。entryKey が無い時)も同じ所に
 * 押せない形で置き(理由は title)、族の表を読み終えた時に下の欄と釦を動かさない。
 */
export function FavoriteStandardPartButton({ entryKey }: { readonly entryKey: string | undefined }): React.JSX.Element {
  const pressed = useFavoriteStandardPartKeys().some((key) => pickerPreferenceKey(key) === entryKey);
  const toggle = (): void => {
    if (entryKey !== undefined) toggleFavoriteKey(entryKey);
  };
  return <button type="button" className="pcad-button" aria-pressed={pressed} aria-disabled={entryKey === undefined ? true : undefined}
    title={t(entryKey === undefined ? 'assembly.standardPart.favorite.toggleWaitGuide' : 'assembly.standardPart.favorite.toggleGuide')}
    onClick={toggle}>
    <span aria-hidden="true">{pressed ? '\u2605' : '\u2606'}</span>{' '}{t('assembly.standardPart.favorite.toggle')}
  </button>;
}

type FavoriteEntry = ReturnType<typeof pickerSearchEntries>[number];

/**
 * お気に入りの 1 行。読み込む前の行(pending)と、読み込んでも見つからない行(entry なし)は、押せない行として同じ高さの場所を持つ。
 * favorite は、その鍵が今お気に入りに在るか(行の星の釦で外しても、この欄を描いている間は行を残す)。
 */
interface FavoriteRow {
  readonly key: string;
  readonly entry: FavoriteEntry | undefined;
  readonly pending: boolean;
  readonly favorite: boolean;
}

/** 鍵(`族|行`)の族が登録口に在る時はその族の id。族でない部品(規格品・鋼材)と、登録口に無い族は undefined。 */
function registeredFamilyOf(key: string): string | undefined {
  if (!key.includes('|')) return undefined;
  const family = key.split('|', 1)[0];
  return PRODUCT_CATALOG_REGISTRY.entries.some(({ id }) => id === family) ? family : undefined;
}

/** まだ読み込んでいない、お気に入りの族。描画(行の場所と知らせ)と effect(読み込み)が、この 1 つの式を使う。 */
function unloadedFamilies(keys: readonly string[]): readonly string[] {
  const families = new Set(keys.map(registeredFamilyOf));
  return PRODUCT_CATALOG_REGISTRY.entries
    .filter(({ id }) => families.has(id) && PRODUCT_CATALOG_REGISTRY.loaded(id) === undefined).map(({ id }) => id);
}

/** 行の釦。読み込み中の行の字は、見出しの読み込みの知らせと同じ文(catalog.loading.inProgress。言い方を 1 通りにする)。 */
function favoriteRowButton({ entry, pending }: FavoriteRow, onPick: (target: PickerJumpTarget) => void): React.JSX.Element {
  if (entry === undefined) {
    return <button type="button" className="pcad-button pcad-picker-search__result" disabled
      title={t(pending ? 'catalog.loading.inProgress' : 'assembly.standardPart.favorite.unavailableGuide')}>
      <span className="pcad-picker-search__label">
        {t(pending ? 'catalog.loading.inProgress' : 'assembly.standardPart.favorite.unavailable')}</span>
    </button>;
  }
  return <button type="button" className="pcad-button pcad-picker-search__result"
    title={t('assembly.standardPart.favorite.guide')} onClick={() => { onPick(entry.target); }}>
    <span className="pcad-picker-search__label">{entry.label}</span>
    {entry.detail === '' ? null : <span className="pcad-picker-search__detail">{entry.detail}</span>}
  </button>;
}

/**
 * 行の星の釦の名前。部品が分かる行は、行の釦と同じ呼び(種類と呼び・添え書き)を入れ、読み上げでどの行の星かを分ける。
 * 部品が分かる前の行(読み込む前・見つからない行)は、行の釦の字も同じなので、今の名前のまま。
 */
function rowToggleName({ entry }: FavoriteRow): string {
  if (entry === undefined) return t('assembly.standardPart.favorite.rowToggle');
  const name = entry.detail === '' ? entry.label : `${entry.label} ${entry.detail}`;
  return t('assembly.standardPart.favorite.rowToggleNamed').replace('{name}', () => name);
}

/**
 * お気に入りの 1 行: 行の釦と、その鍵を足す・外す星の釦(選択中の部品の星の釦と同じ操作・同じ図柄。押した状態は aria-pressed)。
 * 星の釦はどの行にも同じ大きさで置く(読み込みの前後で行の中の物を動かさない。pickerSearch.css の .pcad-picker-search__favorite-row)。
 */
function favoriteRow(row: FavoriteRow, onPick: (target: PickerJumpTarget) => void): React.JSX.Element {
  return <div key={row.key} className="pcad-picker-search__favorite-row">
    {favoriteRowButton(row, onPick)}
    <button type="button" className="pcad-button pcad-button--icon" aria-pressed={row.favorite}
      aria-label={rowToggleName(row)} title={t('assembly.standardPart.favorite.rowToggleGuide')}
      onClick={() => { toggleFavoriteKey(row.key); }}>
      <span aria-hidden="true">{row.favorite ? '\u2605' : '\u2606'}</span>
    </button>
  </div>;
}

/**
 * 窓の先頭のお気に入り。族の表の読み込みの前後で欄の高さを変えない(押す途中の下の釦を動かさない)。
 * 欄を出すかと行の数は、登録口に族が在るかだけで描画の中で同期に決める。読み込み前の行は押せない行として場所を持つ。
 * 読み込みの知らせは見出しと同じ 1 行に置く(pickerSearch.css の .pcad-picker-search__recent-head)。
 */
export function FavoriteStandardParts({ onPick }: {
  readonly onPick: (target: PickerJumpTarget) => void;
}): React.JSX.Element | null {
  const storedKeys = useFavoriteStandardPartKeys();
  // 置く時の形の表し方(X-15h): 族の行の名前を、検索の行・選ぶ窓の呼びの欄と揃える(早く返す所より上で読む)。
  const setting = useAppStore((state) => state.displaySettings.placementThreadRepresentation);
  const keys = useMemo(() => [...new Set(storedKeys.map(pickerPreferenceKey))], [storedKeys]);
  // 出す行の鍵: この欄を描き始めてから出した鍵を全部、出した順に残す(行の星の釦で外した鍵も同じ場所に残し、下の行と釦を
  // 動かさない。窓を閉じる・分類を替える・族の窓で行へ選び直すと欄は作り直され、その時の保存の並びから始める)。新しく足された鍵
  // (選択中の部品の星の釦)は、保存の並びと同じく先頭に足す。足す直しは描画の中で行う(前の描画の値に合わせて状態を直す React の形。
  // React はこの描画を捨てて直した値で描き直すので、足した鍵の行が無い形を画面に出さない)。
  const [shownKeys, setShownKeys] = useState(keys);
  const added = keys.filter((key) => !shownKeys.includes(key));
  if (added.length > 0) setShownKeys([...added, ...shownKeys]);
  const [progress, setProgress] = useState<{
    readonly keys: readonly string[];
    readonly pending: number;
    readonly failed: boolean;
  } | null>(null);
  useEffect(() => {
    const missing = unloadedFamilies(shownKeys);
    if (missing.length === 0) return undefined;
    let alive = true;
    setProgress({ keys: shownKeys, pending: missing.length, failed: false });
    const settle = (failed: boolean): void => {
      if (!alive) return;
      setProgress((current) => current?.keys !== shownKeys ? current : {
        keys: shownKeys, pending: current.pending - 1, failed: current.failed || failed,
      });
    };
    for (const id of missing) {
      void PRODUCT_CATALOG_REGISTRY.ensure([id]).then(() => { settle(false); }, () => { settle(true); });
    }
    return () => { alive = false; };
  }, [shownKeys]);

  if (shownKeys.length === 0) return null;
  const unloaded = new Set(unloadedFamilies(shownKeys));
  const failed = progress?.keys === shownKeys && progress.pending === 0 ? progress.failed : undefined;
  const load: CatalogLoadState = unloaded.size === 0 ? 'none' : failed === undefined ? 'loading' : failed ? 'failed' : 'none';
  const stored = new Set(keys);
  const wanted = new Set(shownKeys);
  const indexed = new Map(pickerSearchEntries(PRODUCT_CATALOG_REGISTRY, setting).filter(({ key }) => wanted.has(key)).map((entry) => [entry.key, entry]));
  const rows = shownKeys.flatMap((key): FavoriteRow[] => {
    const entry = indexed.get(key);
    const family = registeredFamilyOf(key);
    if (entry === undefined && family === undefined) return [];
    return [{ key, entry, pending: load === 'loading' && family !== undefined && unloaded.has(family), favorite: stored.has(key) }];
  });
  if (rows.length === 0) return null;
  return <div className="pcad-picker-search__recent" role="group" aria-label={t('assembly.standardPart.favorite.label')}>
    <div className="pcad-picker-search__recent-head" title={catalogLoadMessage(load)}>
      <span className="pcad-picker-search__recent-title">{t('assembly.standardPart.favorite.label')}</span>
      <CatalogLoadStatus state={load} />
    </div>
    <div className="pcad-picker-search__results">{rows.map((row) => favoriteRow(row, onPick))}</div>
  </div>;
}
