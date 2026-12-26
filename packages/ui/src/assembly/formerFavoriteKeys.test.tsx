/**
 * 設定に残る前の行の鍵のお気に入り(片開先平鋼・デッキ)が、今の行の鍵で引け、星を外すと前の鍵も消える。
 * 前の字は製品の表(model の formerCatalogItems.ts)だけに置くので、ここでは文字の番号から作る。
 */
import React, { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PRODUCT_CATALOG_REGISTRY } from '@pointercad/model';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { pickerPreferenceKey, pickerSearchEntries } from './catalogSearch.js';
import { FavoriteStandardPartButton } from './FavoriteStandardParts.js';

const DECK = 'x14-deck-sections';
const BEVEL = 'steel-stock-single-bevel-bars';
const FORMER_DECK_KEY = `${DECK}|deck-${String.fromCharCode(75, 80)}-黒`;
const FORMER_BEVEL_KEY = `${BEVEL}|${String.fromCharCode(107, 98, 54)}-SS400-9x25`;
const DECK_KEY = `${DECK}|deck-25x650-黒`;
const BEVEL_KEY = `${BEVEL}|single-bevel-SS400-9x25`;

interface StarProps { readonly onClick: () => void; readonly 'aria-pressed': boolean }

/** 星の釦を今の店で描き、その要素を返す(favoriteStandardPartFileShape.test.tsx と同じ形)。 */
function star(entryKey: string): ReactElement<StarProps> {
  const holder: { tree: ReactNode } = { tree: null };
  function Probe(): null { holder.tree = FavoriteStandardPartButton({ entryKey }); return null; }
  renderToStaticMarkup(<Probe />);
  if (!isValidElement<StarProps>(holder.tree)) throw new Error('星の釦がありません');
  return holder.tree;
}

beforeEach(() => {
  resetTestStore();
  vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
});
afterEach(() => { vi.restoreAllMocks(); resetTestStore(); });

describe('前の行の鍵で残るお気に入り', () => {
  it('今の行の鍵に揃い、検索の並びの 1 行ずつに当たる。今の鍵とほかの鍵は変えない', async () => {
    await PRODUCT_CATALOG_REGISTRY.ensure([DECK, BEVEL]);
    expect([FORMER_DECK_KEY, FORMER_BEVEL_KEY].map(pickerPreferenceKey)).toEqual([DECK_KEY, BEVEL_KEY]);
    const keys = pickerSearchEntries().map(({ key }) => key);
    expect(keys.filter((key) => key === DECK_KEY || key === BEVEL_KEY).sort()).toEqual([BEVEL_KEY, DECK_KEY]);
    for (const key of [DECK_KEY, BEVEL_KEY, 'plain-washer-normal|8', 'hexBolt:M16|annexJA', '']) expect(pickerPreferenceKey(key)).toBe(key);
  });

  it('今の行の星が付いた形で出て、外すと前の鍵が設定から消え、ほかの前の鍵は今の鍵で残る', () => {
    const app = useAppStore.getState();
    app.setDisplaySettings({ ...app.displaySettings, favoriteStandardPartKeys: [FORMER_DECK_KEY, FORMER_BEVEL_KEY] });
    expect(star(DECK_KEY).props['aria-pressed']).toBe(true);
    star(DECK_KEY).props.onClick();
    expect(useAppStore.getState().displaySettings.favoriteStandardPartKeys).toEqual([BEVEL_KEY]);
    expect(star(DECK_KEY).props['aria-pressed']).toBe(false);
  });
});
