/// <reference lib="dom" />
import { expect, type Locator, type Page } from '@playwright/test';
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

async function readProjectionSymbol(symbol: Locator) {
  return await symbol.evaluateAll(paths => paths.map(path => {
    if (!(path instanceof SVGPathElement)) throw new TypeError('The projection mark must contain SVG paths');
    const { x, y, width, height } = path.getBBox();
    const style = getComputedStyle(path);
    return {
      bounds: { left: x, right: x + width, bottom: y, top: y + height },
      drawn: path.getClientRects().length > 0 && path.getTotalLength() > 0
        && style.visibility === 'visible' && style.stroke !== 'none'
        && Number.parseFloat(style.strokeWidth) > 0 && Number(style.strokeOpacity) > 0,
      stroke: {
        path: path.getAttribute('d') ?? '',
        color: path.getAttribute('stroke'),
        width: path.getAttribute('stroke-width'),
        dash: path.getAttribute('stroke-dasharray'),
        fill: path.getAttribute('fill'),
      },
    };
  }));
}

async function projectionSymbol(symbol: Locator, method: 'first' | 'third') {
  await expect(symbol).toHaveCount(10);
  const paths = await readProjectionSymbol(symbol);
  const outlines = paths.filter(({ stroke }) => stroke.dash === null && stroke.path.includes(' L '));
  const circles = paths.filter(({ stroke }) => stroke.dash === null && stroke.path.includes(' C '));
  const axes = paths.filter(({ stroke }) => stroke.dash !== null && stroke.path.includes(' L '));
  expect(outlines).toHaveLength(4);
  expect(circles).toHaveLength(4);
  expect(axes).toHaveLength(2);
  expect(paths.every(({ drawn, stroke }) => drawn && stroke.fill === 'none')).toBe(true);
  const left = Math.min(...paths.map(({ bounds }) => bounds.left));
  const right = Math.max(...paths.map(({ bounds }) => bounds.right));
  const bottom = Math.min(...paths.map(({ bounds }) => bounds.bottom));
  const top = Math.max(...paths.map(({ bounds }) => bounds.top));
  expect(right - left).toBeGreaterThan(0);
  expect(top - bottom).toBeGreaterThan(0);
  const circleOnLeft = Math.max(...circles.map(({ bounds }) => bounds.right))
    < Math.min(...outlines.map(({ bounds }) => bounds.left));
  const circleOnRight = Math.min(...circles.map(({ bounds }) => bounds.left))
    > Math.max(...outlines.map(({ bounds }) => bounds.right));
  expect([circleOnLeft, circleOnRight]).toEqual([method === 'third', method === 'first']);
  return paths.map(({ stroke }) => stroke);
}

test('用紙の第一角法で投影図と表題欄の記号が一度に変わり、Undoで第三角法へ戻る', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await drawingFromBox(page);
  const settings = page.locator('.pcad-drawing-property-section[data-property-kind="sheet"]');
  if (await settings.getAttribute('open') === null) await settings.locator(':scope > summary').click();
  const method = settings.getByLabel(m('drawing.sheet.projection'), { exact: true });
  const symbol = page.locator('.pcad-drawing-svg [data-owner-id$=":title:projection"] path');
  await expect(method).toHaveValue('third');
  await expect.poll(() => viewSides(page)).toEqual([false, false]);
  const third = await projectionSymbol(symbol, 'third');

  await method.selectOption('first');
  await settings.getByRole('button', { name: m('drawing.sheet.apply'), exact: true }).click();
  await waitForDrawingReady(page);
  await expect.poll(() => viewSides(page)).toEqual([true, true]);
  await expect(method).toHaveValue('first');
  expect(await projectionSymbol(symbol, 'first')).not.toEqual(third);

  await page.locator('.pcad-toolbar [data-command-id="history.undo"]').click();
  await waitForDrawingReady(page);
  await expect(method).toHaveValue('third');
  await expect.poll(() => viewSides(page)).toEqual([false, false]);
  expect(await projectionSymbol(symbol, 'third')).toEqual(third);
  await measureExistingFloatingDocument(page, info, 'drawing');
});
