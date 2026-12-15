/// <reference lib="dom" />
import { expect, type Page } from '@playwright/test';
import { test } from './floatingViewportObservation.js';
import {
  cancelPopover, chooseConstraint, chooseSketchTool, commitPopover, drawLine, fillFields, treeRow, useAbsolute,
} from './sketchDrawCaptureSupport.js';
import { waitForStartupHealth } from './startupHealth.js';
import { uiMessage } from './uiMessages.js';
async function drawPoint(page: Page, x: string, y: string): Promise<void> {
  await chooseSketchTool(page, uiMessage('toolbar', 'toolbar.tool.point'));
  await useAbsolute(page);
  await fillFields(page, [x, y, '0']);
  await commitPopover(page);
  await cancelPopover(page);
}

test('線と2点の水平・垂直の記号を、同じスケッチの拘束一覧と描画で区別できる', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 1080 });
  await page.addInitScript(() => {
    const marks = new Set<string>();
    Object.defineProperty(window, Symbol.for('pcad.constraintPointPairMarks'), { value: marks });
    const draw = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function recordDraw(this: CanvasRenderingContext2D, ...args: Parameters<typeof draw>): void {
      draw.apply(this, args);
      const { canvas } = this;
      // Read the actual text painted into a normal or selected constraint glyph texture.
      if (canvas.width === canvas.height && (canvas.width === 32 || canvas.width === 51)) marks.add(args[0]);
    };
  });
  await page.goto('/');
  await waitForStartupHealth(page, info);

  await drawLine(page, ['-45', '-20'], ['-23', '-15']);
  await drawLine(page, ['-18', '14'], ['-13', '35']);
  await drawPoint(page, '6', '-23');
  await drawPoint(page, '23', '-19');
  await drawPoint(page, '28', '6');
  await drawPoint(page, '33', '25');

  const commands = [
    { symbol: 'H', command: uiMessage('sketch', 'constraint.kind.horizontal'), entities: ['線分1'] },
    { symbol: 'V', command: uiMessage('sketch', 'constraint.kind.vertical'), entities: ['線分2'] },
    { symbol: 'H₂', command: uiMessage('sketch', 'constraint.kind.horizontalPoints'), entities: ['点1', '点2'] },
    { symbol: 'V₂', command: uiMessage('sketch', 'constraint.kind.verticalPoints'), entities: ['点3', '点4'] },
  ] as const;
  for (const { command, entities } of commands) {
    const [first, second] = entities;
    await treeRow(page, first).click();
    if (second !== undefined) await treeRow(page, second).click({ modifiers: ['Shift'] });
    await chooseConstraint(page, command);
  }

  const list = page.locator('.pcad-constraint-list');
  await expect(list.locator('.pcad-constraint-row__symbol')).toHaveText(commands.map(({ symbol }) => symbol));
  for (const { command, symbol } of commands) {
    const row = list.locator('.pcad-constraint-row').filter({ hasText: command }).filter({
      has: page.locator('.pcad-constraint-row__symbol').filter({ hasText: new RegExp(`^${symbol}$`, 'u') }),
    });
    await expect(row).toBeVisible();
    await expect(row.locator('.pcad-constraint-row__pick')).toHaveAccessibleName(new RegExp(command, 'u'));
    await expect.poll(() => row.locator('.pcad-constraint-row__symbol').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  }
  await expect.poll(() => page.evaluate(expected => {
    const marks: unknown = Reflect.get(window, Symbol.for('pcad.constraintPointPairMarks'));
    return marks instanceof Set && expected.every(mark => marks.has(mark));
  }, commands.map(({ symbol }) => symbol))).toBe(true);
});
