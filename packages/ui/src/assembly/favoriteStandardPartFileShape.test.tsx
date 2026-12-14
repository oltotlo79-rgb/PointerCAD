/**
 * U-02「設定に残る（ファイルの保存の形は変えない）」の後ろ半分。お気に入りの印は表示の設定の欄 favoriteStandardPartKeys
 * （settings/settings.ts の欄・読み方・既定の []）にだけ入り、組立の文書には入らない。
 * 星の釦（FavoriteStandardParts.tsx の FavoriteStandardPartButton）を押す前・押して付けた後・もう一度押して外した後で、
 * 店の組立を、CatalogFamilyPicker.test.tsx の保存の往復と同じ入口（writePcadaFile）と同じ savedAt で書き、バイトが同じ事を見る。
 * 押すたびに印が設定に入る・消える事も見て、押しても何も起きない空振りでない事を確かめる。
 * 本物の保存(file/assemblyFile.ts の saveAssembly)は組立の文書のほかに置き場(library)も書くので、店の置き場(assemblyLibrary)も同じ物のままである事を見る。
 */
import React, { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { writePcadaFile } from '@pointercad/io';
import { createAssemblyDocument } from '@pointercad/model';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { FavoriteStandardPartButton } from './FavoriteStandardParts.js';

const ENTRY_KEY = 'plain-washer-normal|8';
const SAVE_OPTIONS = { savedAt: '2026-12-13T00:00:00.000Z' };

interface StarProps { readonly onClick: () => void; readonly 'aria-pressed': boolean }

/** 星の釦を今の店で描き、その要素を返す（CatalogFamilyPicker.test.tsx と同じく、描いた要素の手続きを直に呼ぶ）。 */
function star(): ReactElement<StarProps> {
  const holder: { tree: ReactNode } = { tree: null };
  function Probe(): null { holder.tree = FavoriteStandardPartButton({ entryKey: ENTRY_KEY }); return null; }
  renderToStaticMarkup(<Probe />);
  if (!isValidElement<StarProps>(holder.tree)) throw new Error('星の釦がありません');
  return holder.tree;
}

async function savedBytes(): Promise<Uint8Array> {
  const document = useAppStore.getState().assembly;
  if (document === null) throw new Error('組立がありません');
  return writePcadaFile(document, SAVE_OPTIONS);
}

beforeEach(() => {
  resetTestStore();
  vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
  useAppStore.getState().openAssembly(createAssemblyDocument('お気に入りの保存の形'));
});
afterEach(() => { vi.restoreAllMocks(); resetTestStore(); });

describe('お気に入りの印は組立のファイルの保存の形を変えない(U-02)', () => {
  it('星で印を付けても外しても、組立の文書は同じ物のままで、書いたファイルのバイトは押す前と同じ。印は表示の設定にだけ入る', async () => {
    const document = useAppStore.getState().assembly;
    const library = useAppStore.getState().assemblyLibrary;
    const before = await savedBytes();
    expect(useAppStore.getState().displaySettings.favoriteStandardPartKeys).toEqual([]);
    expect(star().props['aria-pressed']).toBe(false);

    star().props.onClick();
    expect(useAppStore.getState().displaySettings.favoriteStandardPartKeys).toEqual([ENTRY_KEY]);
    expect(star().props['aria-pressed']).toBe(true);
    expect(useAppStore.getState().assembly).toBe(document);
    expect(useAppStore.getState().assemblyLibrary).toBe(library);
    expect(await savedBytes()).toEqual(before);

    star().props.onClick();
    expect(useAppStore.getState().displaySettings.favoriteStandardPartKeys).toEqual([]);
    expect(useAppStore.getState().assembly).toBe(document);
    expect(useAppStore.getState().assemblyLibrary).toBe(library);
    expect(await savedBytes()).toEqual(before);
  });
});
