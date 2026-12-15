/// <reference lib="dom" />
import { expect, type Page } from '@playwright/test';
import { test } from './floatingViewportObservation.js';
import { measureExistingFloatingDocument } from './floatingViewportFlow.js';
import { drawingFromBox, waitForDrawingReady } from './drawingManufacturingFixture.js';
import { drawingMessage as m } from './drawingMessages.js';

async function viewCenter(page: Page, id: string): Promise<{ x: number; y: number }> {
  const view = page.locator('.pcad-drawing-svg').locator(`[data-owner-id="${id}"]`).first();
  await expect(view).toBeVisible();
  return view.evaluate(element => {
    const box = element.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  });
}

async function viewSides(page: Page): Promise<readonly [boolean, boolean]> {
  const [front, top, right] = await Promise.all(['view-1', 'view-2', 'view-3'].map(id => viewCenter(page, id)));
  return [top.y > front.y, right.x < front.x];
}

test('用紙の第一角法で投影図と表題欄の記号が一度に変わり、Undoで第三角法へ戻る', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await drawingFromBox(page);
  const settings = page.locator('.pcad-drawing-property-section[data-property-kind="sheet"]');
  if (await settings.getAttribute('open') === null) await settings.locator(':scope > summary').click();
  const method = settings.getByLabel(m('drawing.sheet.projection'), { exact: true });
  const symbol = page.locator('.pcad-drawing-svg [data-owner-id$=":title:projection"] path');
  const strokes = (): Promise<(string | null)[]> => symbol.evaluateAll(paths => paths.map(path => path.getAttribute('d')));
  await expect(method).toHaveValue('third');
  await expect(symbol.first()).toBeVisible();
  const third = await strokes();
  expect(third.length).toBeGreaterThan(0);
  await expect.poll(() => viewSides(page)).toEqual([false, false]);

  await method.selectOption('first');
  await settings.getByRole('button', { name: m('drawing.sheet.apply'), exact: true }).click();
  await waitForDrawingReady(page);
  await expect.poll(() => viewSides(page)).toEqual([true, true]);
  await expect(symbol.first()).toBeVisible();
  await expect.poll(strokes).not.toEqual(third);

  await page.locator('.pcad-toolbar [data-command-id="history.undo"]').click();
  await waitForDrawingReady(page);
  await expect(method).toHaveValue('third');
  await expect.poll(() => viewSides(page)).toEqual([false, false]);
  await expect.poll(strokes).toEqual(third);
  await measureExistingFloatingDocument(page, info, 'drawing');
});
