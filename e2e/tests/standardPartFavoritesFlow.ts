/// <reference lib="dom" />
import { expect, test as baseTest, type Locator, type Page } from '@playwright/test';
import { showStandardPartFields, standardPartFamilyField } from './assemblyTestSupport.js';
import { disableFilePickers } from './filePickers.js';
import { beginRecompute, waitForRecompute } from './recompute.js';
import { watch } from './runtimeErrors.js';
import { waitForStartupHealth } from './startupHealth.js';
import { uiMessage } from './uiMessages.js';

/*
 * 規格部品のお気に入り(U-02)の画面検査。一覧の完了条件「印を付けた部品が窓の先頭に出る。設定に残る(ファイルの保存の形は変えない)」を見る。
 * 1) 部品のモードの「規格品」(X-02 の入口)で窓を開き、検索の結果からカムフォロア D12 を選ぶ。初めはお気に入りの群が無い(新しい page の設定は空)。
 * 2) 選択中の部品の星の釦(PickerSearch.tsx の FavoriteStandardPartButton。名前は favorite.toggle)を押すと、押した状態になり、
 *    お気に入りの群(FavoriteStandardParts.tsx。role=group・名前は favorite.label)に D12 の行が出る。
 * 3) 窓の先頭: 群は、検索の欄と、2 段目の欄(select)のどれよりも、文書の並びで前に在る(CatalogFamilyPicker.tsx は題の直後に
 *    PickerSearch を置き、PickerSearch はお気に入りを検索の欄の前に置く)。位置の番号では選ばず、名前で探した要素どうしの前後を見る。
 * 4) 設定に残る: 窓を閉じて page を読み直し(設定は localStorage の pointercad.settings。settings.ts の STORAGE_KEY と
 *    viewSlice.ts の setDisplaySettings → saveSettings)、もう一度「規格品」で窓を開くと、群に D12 の行が出る。押すと分類・種類・呼びが
 *    D12 に戻り、星の釦は押した状態。保存の形を変えない事は、お気に入りの鍵が DisplaySettings にだけ在り、packages/io と packages/model に
 *    無い事で裏づける(画面検査では見ない。scope.md §2)。
 *    読み直しの後は、ほかの読み直しの検査と同じく、起動の確かめ(startupHealth.ts の waitForStartupHealth)を待ってから窓を開く。
 * 欄の名前・カムフォロア D12 の呼びは standardPartSearchFlow.ts と同じ式(そのファイルは U-01 などの原稿が変えるので触らず、
 * 同じ式をこのファイルに持つ)。窓は assemblyTestSupport.ts の showStandardPartFields が、名前 assembly.standardPart.title で探して返す。
 */

const CAM_FOLLOWER_FAMILY = 'cam-follower-stud-metric';

function combo(dialog: Locator, key: string): Locator {
  return dialog.getByRole('combobox', { name: uiMessage('assembly', key), exact: true });
}

function camFollowerD12(): string {
  const family = uiMessage('catalog', 'catalog.mechanical.kind.camFollower');
  const row = uiMessage('catalog', 'catalog.mechanical.row.camFollower')
    .replace('{outside}', '12').replace('{thread}', 'M4×0.7').replace('{length}', '20');
  return family + ' ' + row;
}

/** 部品のモードの「規格品」を押し、新しいアセンブリと窓を開いて、2 段目(欄)へ移した窓を返す。 */
async function openPickerFromEntry(page: Page): Promise<Locator> {
  await expect(page.locator('.pcad-shell')).toHaveAttribute('data-document-kind', 'part');
  const entry = page.locator('.pcad-toolbar')
    .getByRole('button', { name: uiMessage('toolbar', 'toolbar.catalog.standardParts'), exact: true });
  const created = await beginRecompute(page);
  await entry.click();
  await waitForRecompute(page, created);
  await expect(page.locator('.pcad-shell')).toHaveAttribute('data-document-kind', 'assembly');
  return showStandardPartFields(page);
}

/** お気に入りの群が、検索の欄と 2 段目の欄(select)のどれよりも、窓の中の文書の並びで前に在るか。 */
async function favoritesLeadWindow(dialog: Locator): Promise<boolean> {
  return dialog.evaluate((form, names) => {
    const group = form.querySelector(`[role="group"][aria-label="${names.favorites}"]`);
    const search = form.querySelector(`input[type="search"][aria-label="${names.search}"]`);
    const fields = Array.from(form.querySelectorAll('select'));
    if (group === null || search === null || fields.length === 0) return false;
    const follows = (other: Element): boolean => (group.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    return follows(search) && fields.every(follows);
  }, {
    favorites: uiMessage('assembly', 'assembly.standardPart.favorite.label'),
    search: uiMessage('assembly', 'assembly.standardPart.search.label'),
  });
}

export function registerStandardPartFavoriteTests(test: typeof baseTest): void {
  test.describe('規格部品のお気に入り(U-02)', () => {
    test('選択中の部品に星で印を付けると窓の先頭のお気に入りに出て、読み直した後も残り、押すとその部品へ選び直す(U-02)', async ({ page }, info) => {
      const seen = watch(page);
      await disableFilePickers(page);
      await page.goto('/');
      const label = camFollowerD12();
      let dialog = await openPickerFromEntry(page);
      const favorites = (scope: Locator): Locator =>
        scope.getByRole('group', { name: uiMessage('assembly', 'assembly.standardPart.favorite.label'), exact: true });
      const star = (scope: Locator): Locator =>
        scope.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.favorite.toggle'), exact: true });
      await expect(favorites(dialog)).toHaveCount(0);

      // 1)〜2) D12 を選び、星の釦で印を付ける。
      await dialog.getByRole('searchbox', { name: uiMessage('assembly', 'assembly.standardPart.search.label'), exact: true })
        .fill('カムフォロア');
      await dialog.getByRole('listbox', { name: uiMessage('assembly', 'assembly.standardPart.search.results'), exact: true })
        .getByText(label, { exact: true }).click();
      await expect(combo(dialog, 'assembly.standardPart.size')).toHaveValue('D12');
      await expect(star(dialog)).toHaveAttribute('aria-pressed', 'false');
      await star(dialog).click();
      await expect(star(dialog)).toHaveAttribute('aria-pressed', 'true');
      await expect(favorites(dialog).getByText(label, { exact: true })).toBeVisible();

      // 3) 窓の先頭。
      expect(await favoritesLeadWindow(dialog)).toBe(true);

      // 4) 閉じて読み直し、開き直すと残る。押すと D12 へ選び直し、星の釦は押した状態。
      await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.close'), exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await page.reload(); await waitForStartupHealth(page, info);
      dialog = await openPickerFromEntry(page);
      await expect(favorites(dialog).getByText(label, { exact: true })).toBeVisible();
      expect(await favoritesLeadWindow(dialog)).toBe(true);
      await favorites(dialog).getByText(label, { exact: true }).click();
      await expect(combo(dialog, 'assembly.standardPart.category')).toHaveValue('mechanical');
      await expect(standardPartFamilyField(dialog)).toHaveValue(CAM_FOLLOWER_FAMILY);
      await expect(combo(dialog, 'assembly.standardPart.size')).toHaveValue('D12');
      await expect(star(dialog)).toHaveAttribute('aria-pressed', 'true');

      expect(seen.dialogs).toEqual([]);
      expect(seen.errors).toEqual([]);
    });
  });
}
