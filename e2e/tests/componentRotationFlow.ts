/// <reference lib="dom" />
import { writeFile } from 'node:fs/promises';
import { expect, test as base, type ElectronApplication, type Locator, type Page, type TestInfo } from '@playwright/test';
import { startAssembly } from './aluminumFrameCatalogFlow.js';
import { readAssemblyStats, twoBoxAssemblyFile } from './assemblyTestSupport.js';
import { componentRows } from './boltedJointTestSupport.js';
import { beginRecompute, waitForRecompute } from './recompute.js';
import { openSaveFlowFile } from './saveResponsivenessFlow.js';
import { uiMessage, uiMessagePattern } from './uiMessages.js';

/*
 * 部品を回す(F22): 箱 2 つ(1 辺 20 mm で、中心が部品の原点。配置の X が 0 と 40。1 つ目は最初に置いたので固定)の組立で 2 つ目を選び、
 * プロパティ区画の部品の節の畳んだ見出し「部品を回す」を開く(ComponentRotationForm.tsx。開いた時だけ欄を作る)。初めの欄(Z 軸・
 * 部品の中心・90°。componentRotation.ts の INITIAL_COMPONENT_ROTATION_DRAFT)の予告は、中心 (40, 0, 0)(箱の範囲 X 30〜50・Y −10〜10・
 * Z −10〜10 の中央。手で解いた値)と部品 1 個。「回す」で向きが Z 軸の 90° の (0, 0, sin45°, cos45°) = (0, 0, 0.707107, 0.707107)
 * になり、位置は (40, 0, 0) のまま(中心が部品の原点なので動かない)。元に戻す 1 回で (0, 0, 0, 1) に戻る。1 つ目は固定でも
 * 回せて(W-02。利用者の指示 2026-12-07 で固定の断りを外した)、予告は中心 (0, 0, 0)・部品 1 個、回した後も固定のまま。
 * 窓・欄は役割と名前で探す(名前は ja の文言から。uiMessage)。
 * R-04: 2 つ目の箱を選んで 3D で右クリックすると、輪の右上(既定は「規格部品を置く」)が「選んだ部品を回す」に替わり
 * (radialCommandItems.ts の radialCommandIds)、押すと同じ欄が開いて同じ予告が出て、角度の欄に焦点が移る(ComponentRotationForm.tsx)。
 */
const TITLE_KEY = 'propertyPanel.assemblyRotate.title';
const ROTATE_COMMAND = 'assembly.rotateComponent';
const message = (key: string): string => uiMessage('propertyPanel', key);
const HALF = Math.SQRT1_2;

/** 部品の節の「部品を回す」を開き、欄(form)を返す。 */
async function openRotation(page: Page): Promise<Locator> {
  await page.locator('.pcad-panel--right summary', { hasText: uiMessagePattern('propertyPanel', TITLE_KEY) }).click();
  const form = page.getByRole('form', { name: message(TITLE_KEY), exact: true });
  await expect(form).toBeVisible();
  return form;
}

/** 箱 2 つの組立(配置の X が 0 と 40)を開き、部品の行が 2 つ出るまで待つ。 */
async function openTwoBoxes(page: Page, info: TestInfo, app: ElectronApplication | undefined): Promise<void> {
  await startAssembly(page, app);
  const fixturePath = info.outputPath('two-box-component-rotation.pcada');
  await writeFile(fixturePath, await twoBoxAssemblyFile(40));
  await openSaveFlowFile(page, fixturePath, app);
  await expect(componentRows(page)).toHaveCount(2);
}

/** 初めの欄の予告(中心 (x, 0, 0)・部品 1 個。2 つ目の箱は x = 40、固定の 1 つ目は x = 0)。 */
function initialPreview(x = '40'): string {
  const center = message('propertyPanel.assemblyRotate.center').replace('{x}', x).replace('{y}', '0').replace('{z}', '0');
  return `${center} ${message('propertyPanel.assemblyRotate.summary').replace('{count}', '1')}`;
}

async function expectRotation(page: Page, expected: readonly number[], which = 1): Promise<void> {
  const resolved = (await readAssemblyStats(page)).components[which]?.resolved;
  expected.forEach((value, index) => { expect(resolved?.rotation[index]).toBeCloseTo(value, 6); });
  [which === 1 ? 40 : 0, 0, 0].forEach((value, index) => { expect(resolved?.position[index]).toBeCloseTo(value, 6); });
}

export function registerComponentRotationTests(test: typeof base,
  appForPage: (page: Page) => ElectronApplication | undefined = () => undefined): void {
  test.describe('部品を回す(F22)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('箱を部品の中心で Z 軸のまわりに 90° 回すと向きが (0, 0, 0.707107, 0.707107) になり、元に戻す 1 回で戻る。固定の箱も回せて固定は残る',
      async ({ page }, info: TestInfo) => {
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        await openTwoBoxes(page, info, appForPage(page));

        await componentRows(page).nth(1).click();
        const form = await openRotation(page);
        await expect(form.getByRole('status')).toHaveText(initialPreview());
        const turned = await beginRecompute(page);
        await form.getByRole('button', { name: message('propertyPanel.assemblyRotate.commit'), exact: true }).click();
        await waitForRecompute(page, turned);
        await expectRotation(page, [0, 0, HALF, HALF]);

        const undo = await beginRecompute(page);
        await page.getByRole('button', { name: uiMessage('toolbar', 'toolbar.history.undo'), exact: true }).click();
        await waitForRecompute(page, undo);
        await expectRotation(page, [0, 0, 0, 1]);

        await componentRows(page).nth(0).click();
        const fixed = await openRotation(page);
        await expect(fixed.getByRole('status')).toHaveText(initialPreview('0'));
        const turnedFixed = await beginRecompute(page);
        await fixed.getByRole('button', { name: message('propertyPanel.assemblyRotate.commit'), exact: true }).click();
        await waitForRecompute(page, turnedFixed);
        await expectRotation(page, [0, 0, HALF, HALF], 0);
        expect((await readAssemblyStats(page)).components[0]?.fixed).toBe(true);
        expect(errors).toEqual([]);
      });

    test('箱を選んで 3D で右クリックすると輪の右上が「選んだ部品を回す」になり、押すと「部品を回す」の欄が開いて予告が出て、角度の欄に焦点が移る(R-04)',
      async ({ page }, info: TestInfo) => {
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        await openTwoBoxes(page, info, appForPage(page));

        await componentRows(page).nth(1).click();
        const bounds = await page.locator('canvas.pcad-viewport__canvas').boundingBox();
        if (bounds === null) throw new Error('3D の作業画面がありません。');
        await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, { button: 'right' });
        const menu = page.getByRole('menu', { name: uiMessage('commands', 'radial.title'), exact: true });
        await expect(menu.locator('[role="menuitem"][data-radial-slot="1"]')).toHaveAttribute('data-command-id', ROTATE_COMMAND);
        await expect(menu.locator(`[data-command-id="${ROTATE_COMMAND}"]`)).toHaveText(uiMessage('commands', 'command.assembly.rotateComponent'));
        await menu.locator(`[data-command-id="${ROTATE_COMMAND}"]`).click();
        await expect(menu).toHaveCount(0);

        const form = page.getByRole('form', { name: message(TITLE_KEY), exact: true });
        await expect(form).toBeVisible();
        await expect(form.getByRole('status')).toHaveText(initialPreview());
        await expect(form.getByTitle(message('propertyPanel.assemblyRotate.angleGuide'), { exact: true })).toBeFocused();
        expect(errors).toEqual([]);
      });
  });
}
