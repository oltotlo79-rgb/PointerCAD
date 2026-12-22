import { expect, test } from '@playwright/test';

test('P12-17 ひな形を使うの章の画面を撮る', async ({ page }, info) => {
  const { templateCaptureFlow } = await import('./templateCaptureFlow.js');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    for (const name of ['showOpenFilePicker', 'showSaveFilePicker']) Object.defineProperty(globalThis, name, { configurable: true, value: undefined });
  });
  await page.goto('/');
  await templateCaptureFlow(page, info);
  expect(errors).toEqual([]);
});
