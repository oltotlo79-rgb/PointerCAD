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
 * になり、位置は (40, 0, 0) のまま(中心が部品の原点なので動かない)。元に戻す 1 回で (0, 0, 0, 1) に戻る。1 つ目は固定なので、
 * 選んで開くと断る理由が出て「回す」を押せない。窓・欄は役割と名前で探す(名前は ja の文言から。uiMessage)。
 */
const TITLE_KEY = 'propertyPanel.assemblyRotate.title';
const message = (key: string): string => uiMessage('propertyPanel', key);
const HALF = Math.SQRT1_2;

/** 部品の節の「部品を回す」を開き、欄(form)を返す。 */
async function openRotation(page: Page): Promise<Locator> {
  await page.locator('.pcad-panel--right summary', { hasText: uiMessagePattern('propertyPanel', TITLE_KEY) }).click();
  const form = page.getByRole('form', { name: message(TITLE_KEY), exact: true });
  await expect(form).toBeVisible();
  return form;
}

async function expectRotation(page: Page, expected: readonly number[]): Promise<void> {
  const resolved = (await readAssemblyStats(page)).components[1]?.resolved;
  expected.forEach((value, index) => { expect(resolved?.rotation[index]).toBeCloseTo(value, 6); });
  [40, 0, 0].forEach((value, index) => { expect(resolved?.position[index]).toBeCloseTo(value, 6); });
}

export function registerComponentRotationTests(test: typeof base,
  appForPage: (page: Page) => ElectronApplication | undefined = () => undefined): void {
  test.describe('部品を回す(F22)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('箱を部品の中心で Z 軸のまわりに 90° 回すと向きが (0, 0, 0.707107, 0.707107) になり、元に戻す 1 回で戻る。固定の箱は回せない',
      async ({ page }, info: TestInfo) => {
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        const app = appForPage(page);
        await startAssembly(page, app);
        const fixturePath = info.outputPath('two-box-component-rotation.pcada');
        await writeFile(fixturePath, await twoBoxAssemblyFile(40));
        await openSaveFlowFile(page, fixturePath, app);
        await expect(componentRows(page)).toHaveCount(2);

        await componentRows(page).nth(1).click();
        const form = await openRotation(page);
        const center = message('propertyPanel.assemblyRotate.center').replace('{x}', '40').replace('{y}', '0').replace('{z}', '0');
        await expect(form.getByRole('status')).toHaveText(`${center} ${message('propertyPanel.assemblyRotate.summary').replace('{count}', '1')}`);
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
        await expect(fixed.getByRole('status')).toContainText(message('propertyPanel.assemblyRotate.reason.fixed'));
        await expect(fixed.getByRole('button', { name: message('propertyPanel.assemblyRotate.commit'), exact: true })).toBeDisabled();
        expect(errors).toEqual([]);
      });
  });
}
