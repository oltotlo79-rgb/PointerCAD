/// <reference lib="dom" />
import { writeFile } from 'node:fs/promises';
import { expect, test as base, type ElectronApplication, type Page, type TestInfo } from '@playwright/test';
import { startAssembly } from './aluminumFrameCatalogFlow.js';
import { twoBoxAssemblyFile } from './assemblyTestSupport.js';
import { componentRows } from './boltedJointTestSupport.js';
import { openSaveFlowFile } from './saveResponsivenessFlow.js';
import { uiMessage } from './uiMessages.js';

/*
 * N-30 部品表の窓の「外形・重心・転倒の角度」: 1 辺 20 mm の箱 2 つ(既定の箱。x = 0 と 50 に置く。twoBoxAssemblyFile)の組立を開き、
 * 「求める」を押す。期待は手で解いた値: 外形 (50 + 20) × 20 × 20 = 70 × 20 × 20、重心は外形のいちばん小さい角から (35, 10, 10)、
 * 床に触れる点の凸包は 70 × 20 の長方形で、重心の高さ 10 から長い辺へ atan(10 / 10) = 45°、短い辺へ atan(35 / 10) = 74.0546041°
 * → 有効 6 桁で 74.0546(AssemblyStabilitySection.tsx の表の行の作り)。丸めの境 74.05465 から 4.6e-5° 離れている(x = 40 の
 * atan 3 = 71.5650512° は境 71.56505 から 1.2e-6° しか離れず、カーネルの値のわずかな誤差で表示が変わり得るので使わない)。
 * 同じ 45° の 2 辺のどちらが先かは重心の端数で決まるので、向きは 2 通りを認める。
 */
const fill = (key: string, values: Readonly<Record<string, string>>): string =>
  Object.entries(values).reduce((text, [name, value]) => text.split(`{${name}}`).join(value), uiMessage('assemblyStability', key));
const exactly = (texts: readonly string[]): RegExp =>
  new RegExp(`^(?:${texts.map((text) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).join('|')})$`, 'u');

export function registerAssemblyStabilityTests(test: typeof base,
  appForPage: (page: Page) => ElectronApplication | undefined = () => undefined): void {
  test.describe('N-30 外形・重心・転倒の角度', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('箱 2 つの組立で求めると、外形 70 × 20 × 20・重心 (35, 10, 10)・転倒の角度 45° と、支えの辺の 4 本の角度が出る',
      async ({ page }, info: TestInfo) => {
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        const app = appForPage(page);
        await startAssembly(page, app);
        const fixturePath = info.outputPath('two-box-stability.pcada');
        await writeFile(fixturePath, await twoBoxAssemblyFile(50));
        await openSaveFlowFile(page, fixturePath, app);
        await expect(componentRows(page)).toHaveCount(2);

        const section = page.locator('section.pcad-section').filter({
          has: page.getByRole('heading', { name: uiMessage('assemblyStability', 'assembly.stability.title'), exact: true }),
        });
        await expect(section.getByText(uiMessage('assemblyStability', 'assembly.stability.scope'), { exact: true })).toBeVisible();
        const compute = section.getByRole('button', { name: uiMessage('assemblyStability', 'assembly.stability.compute'), exact: true });
        await expect(compute).toBeEnabled();
        await compute.click();
        const values = section.locator('dd.pcad-properties__value');
        await expect(values).toHaveCount(4);
        await expect(values.nth(0)).toHaveText(fill('assembly.stability.outlineValue', { w: '70', d: '20', h: '20' }));
        await expect(values.nth(2)).toHaveText(fill('assembly.stability.point', { x: '35', y: '10', z: '10' }));
        await expect(values.nth(3)).toHaveText(exactly([
          fill('assembly.stability.minimumValue', { angle: '45', dx: '0', dy: '-1' }),
          fill('assembly.stability.minimumValue', { angle: '45', dx: '0', dy: '1' }),
        ]));
        await section.locator('summary').click();
        const edges = section.locator('ol li');
        await expect(edges).toHaveCount(4);
        const angles = (await edges.allInnerTexts()).map((text) => /([0-9.]+)°$/u.exec(text)?.[1]);
        expect(angles).toEqual(['45', '74.0546', '45', '74.0546']);
        expect(errors).toEqual([]);
      });
  });
}
