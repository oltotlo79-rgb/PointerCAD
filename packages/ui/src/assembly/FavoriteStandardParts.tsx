import { PRODUCT_CATALOG_REGISTRY } from '@pointercad/model';
import { useEffect, useMemo, useState } from 'react';

import { t } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import { CatalogLoadStatus } from './CatalogLoadStatus.js';
import type { CatalogLoadState } from './catalogFamilyLoading.js';
import { pickerPreferenceKey, pickerSearchEntries, type PickerJumpTarget } from './catalogSearch.js';

const EMPTY_KEYS: readonly string[] = [];

function useFavoriteStandardPartKeys(): readonly string[] {
  return useAppStore((state) => state.displaySettings.favoriteStandardPartKeys) ?? EMPTY_KEYS;
}

export function FavoriteStandardPartButton({ entryKey }: { readonly entryKey: string }): React.JSX.Element {
  const pressed = useFavoriteStandardPartKeys().some((key) => pickerPreferenceKey(key) === entryKey);
  const toggle = (): void => {
    const app = useAppStore.getState();
    const keys = [...new Set((app.displaySettings.favoriteStandardPartKeys ?? EMPTY_KEYS).map(pickerPreferenceKey))];
    const favoriteStandardPartKeys = keys.includes(entryKey) ? keys.filter((key) => key !== entryKey) : [entryKey, ...keys];
    app.setDisplaySettings({ ...app.displaySettings, favoriteStandardPartKeys });
  };
  return <button type="button" className="pcad-button" aria-pressed={pressed} title={t('assembly.standardPart.favorite.toggleGuide')} onClick={toggle}>
    <span aria-hidden="true">{pressed ? '\u2605' : '\u2606'}</span>{' '}{t('assembly.standardPart.favorite.toggle')}
  </button>;
}

export function FavoriteStandardParts({ onPick }: {
  readonly onPick: (target: PickerJumpTarget) => void;
}): React.JSX.Element | null {
  const storedKeys = useFavoriteStandardPartKeys();
  const keys = useMemo(() => [...new Set(storedKeys.map(pickerPreferenceKey))], [storedKeys]);
  const [progress, setProgress] = useState<{
    readonly keys: readonly string[];
    readonly pending: number;
    readonly failed: boolean;
  } | null>(null);
  useEffect(() => {
    const families = new Set(keys.filter((key) => key.includes('|')).map((key) => key.split('|', 1)[0]));
    const missing = PRODUCT_CATALOG_REGISTRY.entries.filter(({ id }) =>
      families.has(id) && PRODUCT_CATALOG_REGISTRY.loaded(id) === undefined);
    if (missing.length === 0) return undefined;
    let alive = true;
    setProgress({ keys, pending: missing.length, failed: false });
    const settle = (failed: boolean): void => {
      if (!alive) return;
      setProgress((current) => current?.keys !== keys ? current : {
        keys, pending: current.pending - 1, failed: current.failed || failed,
      });
    };
    for (const { id } of missing) {
      void PRODUCT_CATALOG_REGISTRY.ensure([id]).then(() => { settle(false); }, () => { settle(true); });
    }
    return () => { alive = false; };
  }, [keys]);

  if (keys.length === 0) return null;
  const load: CatalogLoadState = progress?.keys !== keys ? 'none'
    : progress.pending > 0 ? 'loading' : progress.failed ? 'failed' : 'none';
  const wanted = new Set(keys);
  const indexed = new Map(pickerSearchEntries().filter(({ key }) => wanted.has(key)).map((entry) => [entry.key, entry]));
  const entries = keys.flatMap((key) => indexed.get(key) ?? []);
  if (entries.length === 0 && load === 'none') return null;
  return <div className="pcad-picker-search__recent" role="group" aria-label={t('assembly.standardPart.favorite.label')}>
    <span className="pcad-picker-search__recent-title">{t('assembly.standardPart.favorite.label')}</span>
    <CatalogLoadStatus state={load} />
    {entries.length === 0 ? null : <div className="pcad-picker-search__results">
      {entries.map((entry) => <button key={entry.key} type="button" className="pcad-button pcad-picker-search__result"
        title={t('assembly.standardPart.favorite.guide')} onClick={() => { onPick(entry.target); }}>
        <span className="pcad-picker-search__label">{entry.label}</span>
        {entry.detail === '' ? null : <span className="pcad-picker-search__detail">{entry.detail}</span>}
      </button>)}
    </div>}
  </div>;
}
