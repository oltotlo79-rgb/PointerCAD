/// <reference lib="dom" />
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from './floatingViewportObservation.js';
import { measureExistingFloatingDocument } from './floatingViewportFlow.js';
import { drawingFromBox, waitForDrawingReady } from './drawingManufacturingFixture.js';
import { drawingMessage as m } from './drawingMessages.js';

// Each projected outline may consist of horizontal or vertical paths. Measure the
// whole visible outline of each view in the same rendered frame.
async function viewSides(page: Page): Promise<readonly [boolean, boolean] | null> {
  const outlines = page.locator('.pcad-drawing-svg [data-view-id][data-layer-id="layer-1"] > path');
  return outlines.evaluateAll(paths => {
    const views = new Map<string, { left: number; right: number; top: number; bottom: number }>();
    for (const path of paths) {
      if (!(path instanceof SVGPathElement) || path.getClientRects().length === 0 || path.getTotalLength() <= 0) continue;
      const id = path.parentElement?.getAttribute('data-view-id');
      const style = getComputedStyle(path);
      if (!id || style.display === 'none' || style.visibility !== 'visible' || style.stroke === 'none'
        || !(Number.parseFloat(style.strokeWidth) > 0 && Number(style.strokeOpacity) > 0)) continue;
      const { left, right, top, bottom } = path.getBoundingClientRect();
      if (![left, right, top, bottom].every(Number.isFinite) || (left === right && top === bottom)) continue;
      const prior = views.get(id);
      views.set(id, prior === undefined ? { left, right, top, bottom } : {
        left: Math.min(prior.left, left), right: Math.max(prior.right, right),
        top: Math.min(prior.top, top), bottom: Math.max(prior.bottom, bottom),
      });
    }
    const front = views.get('view-1'), top = views.get('view-2'), right = views.get('view-3');
    if (front === undefined || top === undefined || right === undefined) return null;
    const aboveOrBelow = top.top + top.bottom - front.top - front.bottom;
    const leftOrRight = right.left + right.right - front.left - front.right;
    return aboveOrBelow === 0 || leftOrRight === 0 ? null : [aboveOrBelow > 0, leftOrRight < 0] as const;
  });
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
