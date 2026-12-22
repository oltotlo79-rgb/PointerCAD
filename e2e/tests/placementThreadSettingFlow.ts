import { expect, type Page } from '@playwright/test';
import { uiMessage } from './uiMessages.js';

/*
 * 置く時のねじ山の形を省いた形にする(X-15。2026-12-19 の利用者の指示「テストでは省略していい」。待ちの上限は変えない)。
 * Web の検査は e2e/playwright.config.ts の storageState が同じ設定を置く。Electron は storageState が届かないので、
 * ボルト・ナットを置く Electron の検査が、窓を開いた直後にこれを呼ぶ。
 * 製品の作り: 設定の歯車(packages/ui/src/settings/SettingsPanel.tsx の aria-label「toolbar.settings.open」の button)で
 * 「設定」の group が開き、「道具の初期値」の見出しの中の PlacementThreadSetting.tsx の select(label
 * 「settings.placementThread.label」)が選んだ時にすぐ反映する(下書きを持たないので、Esc でそのまま閉じる)。
 */
export async function useSimplifiedPlacementThreads(page: Page): Promise<void> {
  const panel = page.getByRole('group', { name: uiMessage('view', 'settings.title'), exact: true });
  if (!await panel.isVisible()) {
    await page.getByRole('button', { name: uiMessage('toolbar', 'toolbar.settings.open'), exact: true }).click();
  }
  const field = panel.getByRole('combobox', { name: uiMessage('view', 'settings.placementThread.label'), exact: true });
  await field.selectOption('simplified');
  await expect(field).toHaveValue('simplified');
  await field.press('Escape');
  await expect(panel).toHaveCount(0);
}
