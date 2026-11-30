/// <reference lib="dom" />
import { expect, test as base, type ElectronApplication, type Page } from '@playwright/test';
import { startAssembly } from './aluminumFrameCatalogFlow.js';
import { chooseToolMenuItem } from './assemblyTestSupport.js';
import { componentRows } from './boltedJointTestSupport.js';
import { placeLFrames } from './frameJointCheckFlow.js';
import { beginRecompute, waitForRecompute } from './recompute.js';
import { uiMessage } from './uiMessages.js';

/*
 * 外形のサイズ変更(F17): 伸縮の窓の「外形を目標の値に」。結合の入れ替えと伸縮の流れ(frameJointSwapStretchFlow.ts:38-72)の下ごしらえと
 * 伸縮の窓の操作をなぞり、画面の操作だけで確かめる(ファイルの差し込み・店への直入れはしない)。
 * 下ごしらえ: 系列の溝幅 6 20×20 を L 字に 2 本(線 (0,0,0)→(500,0,0)→(500,500,0)、角は突き当て。frameJointCheckFlow.ts:44-60)。
 * 期待は手で解いた値: 断面の外形の中心を線に乗せ(frameMembers.ts:6)、角では先の線の部材を相手の断面の外の面まで通し、後の線の部材を
 * 相手の断面の面まで縮める(frameMembers.ts:234-238)。X の部材は x 0〜510(500 + 断面の半分 10)、Y の部材は x 490〜510・y 10〜500、
 * どちらも断面は ±10。外形は W 510・D 510(y −10〜500)・H 20。+X・面 250・目標 600 → 量 600 − 510 = 90 で、面をまたぐ X の部材 1 本が
 * 510 → 600 に伸び、Y の部材 1 本が +90 動く(伸び縮みする部材 1 本・動く部品 1 個)。見込みの W は 600(目標と合う)。確定の後、
 * 組立の外形を求めると 600 × 510 × 20。数は有効 6 桁で出す(displayNumber。numericInputPresentation.ts:94-103)ので、510・600・90・20 は
 * 丸めの境(±0.0005)から離れている。文の後ろに付き得る印(近い値・一部を含まない値)は照らさない(先頭からの一致)。
 */
const fill = (catalog: string, key: string, values: Readonly<Record<string, string>>): string =>
  Object.entries(values).reduce((text, [name, value]) => text.split(`{${name}}`).join(value), uiMessage(catalog, key));
const startsWith = (text: string): RegExp => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}`, 'u');

export function registerMemberStretchOutlineTests(test: typeof base,
  appForPage: (page: Page) => ElectronApplication | undefined = () => undefined): void {
  test.describe('外形のサイズ変更', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('L 字の 2 本で +X・面 250・外形の目標 600 にすると、量 90 で X の部材が伸び、組立の外形が 600 × 510 × 20 になる(F17)', async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      await startAssembly(page, appForPage(page));
      await placeLFrames(page);

      await chooseToolMenuItem(page, uiMessage('assembly', 'assembly.menu.build'), uiMessage('assembly', 'assembly.tool.memberStretch'));
      const stretch = page.getByRole('dialog', { name: uiMessage('assembly', 'assembly.memberStretch.title'), exact: true });
      await stretch.getByRole('combobox', { name: uiMessage('assembly', 'assembly.memberStretch.direction'), exact: true }).selectOption('+x');
      await stretch.getByRole('textbox', { name: uiMessage('assembly', 'assembly.memberStretch.plane'), exact: true }).fill('250');
      await stretch.getByRole('textbox', { name: uiMessage('assemblyStability', 'assembly.memberStretch.outline.target'), exact: true }).fill('600');
      const summary = fill('assembly', 'assembly.memberStretch.summary', { stretched: '1', moved: '1' });
      const outline = fill('assemblyStability', 'assembly.memberStretch.outline.planned',
        { axis: uiMessage('assemblyStability', 'assembly.memberStretch.outline.axis.x'), current: '510', predicted: '600', target: '600' });
      await expect(stretch.getByTestId('member-stretch-preview')).toHaveText(startsWith(`${summary} ${outline}`));
      const amount = stretch.getByRole('textbox', { name: uiMessage('assembly', 'assembly.memberStretch.amount'), exact: true });
      await expect(amount).toBeDisabled();
      await expect(amount).toHaveValue('90');
      const token = await beginRecompute(page);
      await stretch.getByRole('button', { name: uiMessage('assembly', 'assembly.memberStretch.commit'), exact: true }).click();
      await waitForRecompute(page, token);
      await expect(stretch).toHaveCount(0);
      await expect(componentRows(page)).toHaveCount(2);

      const section = page.locator('section.pcad-section').filter({
        has: page.getByRole('heading', { name: uiMessage('assemblyStability', 'assembly.stability.title'), exact: true }),
      });
      await section.getByRole('button', { name: uiMessage('assemblyStability', 'assembly.stability.compute'), exact: true }).click();
      await expect(section.locator('dd.pcad-properties__value').first())
        .toHaveText(startsWith(fill('assemblyStability', 'assembly.stability.outlineValue', { w: '600', d: '510', h: '20' })));
      expect(errors).toEqual([]);
    });
  });
}
