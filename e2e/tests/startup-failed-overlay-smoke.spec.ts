import { expect, test } from '@playwright/test';
import { waitForStartupHealth } from './startupHealth.js';
import { uiMessage } from './uiMessages.js';

test('起動中のエラーの後に本体が描けたら復旧画面を外して操作できる', async ({ page }, info) => {
  let release = (): void => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/assets/ViewportCanvas-*.js', async route => { await held; await route.continue(); });
  try {
    await page.goto('/');
    await expect(page.locator('.pcad-shell')).toBeAttached();
    await expect(page.locator('canvas.pcad-viewport__canvas')).toHaveCount(0);
    // Inject an error while the real lazy viewport is pending, then let that same
    // module finish. Do not remove the splash or alter the application's state in the test.
    await page.evaluate(() => { window.dispatchEvent(new ErrorEvent('error', { message: 'startup recovery probe' })); });
    await expect(page.locator('[data-startup-failure]')).toBeVisible();
    await expect(page.getByRole('link', { name: uiMessage('view', 'bootstrap.retry'), exact: true })).toBeVisible();
    expect(await page.locator('#root').evaluate(root => root instanceof HTMLElement && root.inert)).toBe(true);
  } finally { release(); }
  await expect(page.locator('#root')).toHaveJSProperty('inert', false);
  await waitForStartupHealth(page, info);
  await page.getByRole('tab', { name: 'パラメータ', exact: true }).click();
  await page.getByRole('button', { name: '名前を付けた数値を足します', exact: true }).click();
  await expect(page.locator('.pcad-parameter')).toHaveCount(1);
});

test('起動後の専用パネルの取得失敗は区画内に表示し、本体と編集内容を保つ', async ({ page }, info) => {
  await page.goto('/');
  await waitForStartupHealth(page, info);
  await page.getByRole('tab', { name: 'パラメータ', exact: true }).click();
  await page.getByRole('button', { name: '名前を付けた数値を足します', exact: true }).click();
  const name = page.locator('.pcad-parameter').locator('.pcad-field').first().locator('input');
  await name.fill('読み込み失敗後も残る係数'); await name.press('Enter');
  let blocked = 0, navigations = 0;
  page.on('request', request => { if (request.isNavigationRequest() && request.frame() === page.mainFrame()) navigations++; });
  await page.route('**/assets/HelpHost-*.js', async route => { blocked++; await route.abort('failed'); });
  await page.getByRole('button', { name: 'ヘルプ (F1)', exact: true }).click();
  const failure = page.locator('.pcad-card[role="alert"]');
  await expect(failure).toContainText(uiMessage('view', 'bootstrap.failed'));
  await expect(failure.getByRole('button', { name: uiMessage('view', 'viewport.retry'), exact: true })).toBeEnabled();
  expect(blocked).toBeGreaterThan(0);
  await expect(page.locator('[data-startup-shell]')).toHaveCount(0);
  expect(await page.locator('#root').evaluate(root => root instanceof HTMLElement && root.inert)).toBe(false);
  await expect(name).toHaveValue('読み込み失敗後も残る係数');
  await page.getByRole('button', { name: '名前を付けた数値を足します', exact: true }).click();
  await expect(page.locator('.pcad-parameter')).toHaveCount(2);
  expect(navigations).toBe(0);
});

test('数式の窓の上でヘルプの取得に失敗しても、断りと再試行が窓の上に出て、閉じても数式の窓は残る', async ({ page }, info) => {
  await page.goto('/');
  await waitForStartupHealth(page, info);
  await page.getByRole('tab', { name: 'パラメータ', exact: true }).click();
  await page.getByRole('button', { name: '名前を付けた数値を足します', exact: true }).click();
  await page.locator('.pcad-parameter').getByRole('button', { name: uiMessage('math', 'math.open'), exact: true }).click();
  const formula = page.locator('.pcad-math-dialog');
  await expect(formula).toBeVisible();
  let blocked = 0;
  await page.route('**/assets/HelpHost-*.js', async route => { blocked++; await route.abort('failed'); });
  await page.keyboard.press('F1');
  // showModal makes everything beneath the topmost window unreachable, so a real pointer and the focus must reach Retry.
  const failure = page.getByRole('alertdialog', { name: uiMessage('help', 'help.title'), exact: true });
  await expect(failure).toContainText(uiMessage('help', 'help.loadFailed'));
  const retry = failure.getByRole('button', { name: uiMessage('help', 'help.retry'), exact: true });
  await expect(retry).toBeFocused();
  await retry.click({ trial: true });
  expect(blocked).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(failure).toHaveCount(0);
  await expect(formula).toBeVisible();
});

test('ヘルプの取得に失敗した隅の断りは、数式の窓が開いても残り、窓の中の F1 で上に出て、閉じると消える', async ({ page }, info) => {
  await page.goto('/');
  await waitForStartupHealth(page, info);
  await page.getByRole('tab', { name: 'パラメータ', exact: true }).click();
  await page.getByRole('button', { name: '名前を付けた数値を足します', exact: true }).click();
  await page.route('**/assets/HelpHost-*.js', async route => { await route.abort('failed'); });
  await page.keyboard.press('F1');
  const corner = page.locator('.pcad-card.pcad-deferred-notice[role="alert"]');
  await expect(corner.getByRole('button', { name: uiMessage('help', 'help.close'), exact: true })).toBeEnabled();
  await page.locator('.pcad-parameter').getByRole('button', { name: uiMessage('math', 'math.open'), exact: true }).click();
  const formula = page.locator('.pcad-math-dialog');
  await expect(formula).toBeVisible();
  await expect(corner).toHaveCount(1);
  await page.keyboard.press('F1');
  const failure = page.getByRole('alertdialog', { name: uiMessage('help', 'help.title'), exact: true });
  await expect(failure.getByRole('button', { name: uiMessage('help', 'help.retry'), exact: true })).toBeFocused();
  await expect(corner).toHaveCount(0);
  await failure.getByRole('button', { name: uiMessage('help', 'help.close'), exact: true }).click();
  await expect(failure).toHaveCount(0);
  await expect(corner).toHaveCount(0);
  await expect(formula).toBeVisible();
});
