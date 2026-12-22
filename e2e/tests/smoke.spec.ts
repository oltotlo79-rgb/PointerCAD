/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { installStartupDiagnostics, waitForStartupHealth } from './startupHealth.js';
import { beginRecompute, readRecomputeStats, waitForRecompute } from './recompute.js';

test.beforeEach(async({page})=>{await installStartupDiagnostics(page);});

test('起動ファイルの一時的な取得失敗から一度だけ復旧し、登録した道具を保持する', async ({ page }, info) => {
  const { startupRecoveryFlow } = await loadStartupRecoveryFlowForTest();
  await startupRecoveryFlow(page, info, false);
});

test('起動ファイルの取得失敗が続いても案内を残し、手動で復旧して登録した道具を使える', async ({ page }, info) => {
  const { startupRecoveryFlow } = await loadStartupRecoveryFlowForTest();
  await startupRecoveryFlow(page, info, true);
});

test('起動ファイルの入口も取得できない場合は通信を使わない案内から復旧できる', async ({ page }) => {
  let blocked = 0;
  await page.route('**/*.js', async route => { blocked++; await route.abort('failed'); });
  await page.goto('/');
  const retry = page.getByRole('link', { name: '画面を読み込み直す', exact: true });
  await expect(retry).toBeVisible();
  expect(blocked).toBeGreaterThan(0);
  await expect(page.getByRole('button', { name: '新規', exact: true })).toHaveCount(0);
  await page.unroute('**/*.js');
  await retry.click();
  await expect(page.getByRole('button', { name: '新規', exact: true })).toBeVisible();
});

/**
 * CI(run 36847227872)では、起動入口が静的に読む bootstrap-loader だけが ERR_NO_BUFFER_SPACE で取れず、
 * 入口が1行も動かないまま起動画面で止まった。その最初の取得だけを失敗させ、入口の前の見張りが一度だけ
 * 読み直して編集画面を開くこと、失敗が続いても読み直しを繰り返さず案内を残すことを確かめる。
 */
async function blockStartupLoader(page: Page, persistent: boolean): Promise<{ navigations: () => number; blocked: () => number }> {
  let navigations = 0, blocked = 0;
  page.on('request', request => { if (request.isNavigationRequest() && request.frame() === page.mainFrame()) navigations++; });
  await page.route('**/assets/bootstrap-loader-*.js', async route => {
    if (persistent || navigations === 1) { blocked++; await route.abort('failed'); }
    else await route.continue();
  });
  return { navigations: () => navigations, blocked: () => blocked };
}

test('起動入口が静的に読む部品の取得に一度失敗しても、一度だけ自動で読み直して編集画面を開く', async ({ page }) => {
  const counts = await blockStartupLoader(page, false);
  // The guard reloads at DOMContentLoaded, before the first document's load event.
  await page.goto('/', { waitUntil: 'commit' });
  await expect(page.getByRole('button', { name: '新規', exact: true })).toBeVisible();
  await expect(page.locator('[data-startup-shell]')).toHaveCount(0);
  expect(counts.blocked()).toBeGreaterThan(0);
  expect(counts.navigations()).toBe(2);
  // 成功した起動は入口の復旧と同じ印を消すので、次の失敗でもまた一度だけ読み直せる。
  await expect(page.locator('html')).toHaveAttribute('data-startup-stage', 'splash-hidden');
  expect(await page.evaluate(() => sessionStorage.getItem('pointercad.startup-retry.v1'))).toBeNull();
});

test('起動入口が静的に読む部品の取得失敗が続いても、読み直しは一度だけで案内から手動で復旧できる', async ({ page }) => {
  const counts = await blockStartupLoader(page, true);
  await page.goto('/', { waitUntil: 'commit' });
  await expect(page.locator('[data-startup-failure]')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-startup-stage', 'entry-failed');
  expect(counts.navigations()).toBe(2);
  await expect(page.getByRole('button', { name: '新規', exact: true })).toHaveCount(0);
  await page.unroute('**/assets/bootstrap-loader-*.js');
  await page.getByRole('link', { name: '画面を読み込み直す', exact: true }).click();
  await expect(page.getByRole('button', { name: '新規', exact: true })).toBeVisible();
  expect(counts.navigations()).toBe(3);
  // The entry clears the shared record once its load has finished (before the splash leaves).
  await expect(page.locator('html')).toHaveAttribute('data-startup-stage', 'splash-hidden');
  expect(await page.evaluate(() => sessionStorage.getItem('pointercad.startup-retry.v1'))).toBeNull();
});

test('Web 版が起動し、空のスケッチの案内が出る', async ({ page }, info) => {
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => {
    consoleErrors.push(error.message);
  });

  await page.goto('/');

  await waitForStartupHealth(page,info);

  await expect(page).toHaveTitle('PointerCAD');

  // 画面が隔離状態で動いている(FR-1003)。
  expect(await page.evaluate(() => globalThis.crossOriginIsolated)).toBe(true);

  const viewport = page.locator('canvas.pcad-viewport__canvas');
  await expect(viewport).toBeVisible();

  const size = await viewport.boundingBox();
  expect(size?.width ?? 0).toBeGreaterThan(100);
  expect(size?.height ?? 0).toBeGreaterThan(100);

  // 起動直後はまだ何もかいていないので、最初の一歩の案内が出る(NFR-UX-6、§0.a-0.2)。
  // 幾何カーネル(Worker + OCCT)を通る経路は、面を張るタスク23 の sketch.spec.ts が受け持つ。
  await expect(page.locator('.pcad-viewport__empty-state')).toContainText('点をプロット');

  // ビューキューブも常時表示されている(FR-103)。
  await expect(page.locator('canvas.pcad-viewcube')).toBeVisible();
  expect(consoleErrors).toEqual([]);
});

test('3D表示の初期化に失敗しても作図と保存が残り、再試行で同じ文書を表示する', async ({ page }, info) => {
  const { readPcadFile } = await import('../../packages/io/src/index.js');
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, 'showSaveFilePicker', { configurable: true, value: undefined });
    sessionStorage.setItem('pcad-test-block-webgl', '1');
    HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
      apply(target, receiver, args) {
        if (String(args[0]).startsWith('webgl') && sessionStorage.getItem('pcad-test-block-webgl') === '1') return null;
        return Reflect.apply(target, receiver, args);
      },
    });
  });
  await page.goto('/');
  const retry = page.getByRole('button', { name: '3D 表示を再試行', exact: true });
  await expect(retry).toBeVisible();
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeVisible();
  const input = page.locator('#pcad-command-line-input');
  for (const value of ['PO', '12,34']) {
    await input.fill(value); await input.press('Enter');
  }
  await page.keyboard.press('Escape');
  const point = page.locator('.pcad-panel--left').getByRole('button', { name: '点1', exact: true });
  await expect(point).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button', { name: '保存', exact: true }).click(),
  ]);
  expect(await download.failure()).toBeNull();
  const savedPath = info.outputPath('retained-after-webgl-failure.pcad');
  await download.saveAs(savedPath);
  const saved = await readPcadFile(new Uint8Array(await readFile(savedPath)));
  expect(saved.ok).toBe(true);
  if (!saved.ok) throw new Error('描画失敗後の保存ファイルが不正です');
  expect(saved.document.sketches.flatMap(sketch => sketch.features).map(feature => feature.name)).toEqual(['点1']);
  await page.evaluate(() => { sessionStorage.removeItem('pcad-test-block-webgl'); });
  await retry.click();
  await waitForStartupHealth(page, info);
  await expect(point).toBeVisible();
  await expect(retry).toHaveCount(0);
});

test('OS標準書体と同梱日本語書体でツールバーの全操作が1280pxから一段に収まる', async ({ page }, info) => {
  await page.goto('/');
  await waitForStartupHealth(page, info);
  for (const font of ['system', 'bundled']) {
    if (font === 'bundled') await page.evaluate(async () => {
      const style = document.createElement('style');
      style.textContent = '@font-face { font-family: "PointerCAD Layout Test"; src: url(/fonts/NotoSansJP-Regular.otf); }';
      document.head.append(style);
      await document.fonts.load('13px "PointerCAD Layout Test"');
      document.documentElement.style.setProperty('--pcad-font', '"PointerCAD Layout Test", sans-serif');
    });
    for (const width of [1440, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      const metrics = await page.locator('.pcad-toolbar').evaluate((bar) => ({
        height: bar.getBoundingClientRect().height,
        overflow: bar.scrollWidth - bar.clientWidth,
        children: Array.from(bar.children).map((child) => ({
          name: child.getAttribute('aria-label') ?? child.className,
          width: child.getBoundingClientRect().width,
          height: child.getBoundingClientRect().height,
        })),
      }));
      console.log(`[書体別ツールバー] ${font}/${width}: ${JSON.stringify(metrics)}`);
      await page.screenshot({ path: info.outputPath(`toolbar-${font}-${width}.png`) });
      expect(metrics.height).toBeLessThanOrEqual(70);
      expect(metrics.overflow).toBeLessThanOrEqual(1);
    }
  }
});

test('計算状態の読取り口が遅れて現れても実際の世代を待ち、仮の状態で操作を始めない', async ({ page }, info) => {
  await page.goto('/');
  await waitForStartupHealth(page, info);
  await waitForRecompute(page);
  const actual = await readRecomputeStats(page);
  expect(actual.requestedGeneration).toBeGreaterThan(0);
  // Use the real state provider. Only its availability is delayed, as during mount.
  await page.evaluate(() => {
    const read = window.pcadRecomputeStats;
    if (read === undefined) throw new Error('The real observation hook is missing');
    delete window.pcadRecomputeStats;
    setTimeout(() => { window.pcadRecomputeStats = read; }, 250);
  });
  const token = await beginRecompute(page);
  expect(token.requestedGeneration).toBe(actual.requestedGeneration);
  expect(await readRecomputeStats(page)).toEqual(actual);
});

async function loadStartupRecoveryFlowForTest() {
  const { startupRecoveryFlow } = await import('./startupRecoveryFlow.js');
  return { startupRecoveryFlow };
}
