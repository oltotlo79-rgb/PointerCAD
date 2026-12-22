import { readFile } from 'node:fs/promises';
import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { attachFloatingViewport } from './floatingViewportObservation.js';
import { appearanceChoice } from './appearanceCaptureSupport.js';
import { chooseToolMenuItem, readAssemblyStats } from './assemblyTestSupport.js';
import { dragHeading } from './draggableInputWindowsFlow.js';
import { expectDrawingStroke, waitForDrawingReady } from './drawingManufacturingFixture.js';
import { functionPlotMessage } from './functionMessages.js';
import { closeInputBindings, inputBindingsWindow, openInputBindings } from './inputBindingsWindowSupport.js';
import { waitForMathEditorText } from './mathEditorReady.js';
import { beginRecompute, waitForRecompute } from './recompute.js';
import { uiMessage as readUiMessage, uiMessagePattern as readUiMessagePattern } from './uiMessages.js';

// Generated from the actual selector uses and product label owners.
type FloatingCommandId =
  | 'file.new'
  | 'history.redo'
  | 'history.undo'
  | 'toolbar.drawing.export'
  | 'toolbar.drawing.print'
  | 'toolbar.fileMenu.compareDocuments'
  | 'toolbar.fileMenu.exportShape'
  | 'toolbar.fileMenu.importShape'
  | 'toolbar.fileMenu.openExample'
  | 'toolbar.fileMenu.savePoints'
  | 'toolbar.sketch.point'
  | 'toolbar.view.section';

type MessageCatalogs = {
  assembly:
    | 'assembly.boltedJoint.cancel'
    | 'assembly.boltedJoint.title'
    | 'assembly.boltedJoint.tool'
    | 'assembly.circularFilletWeld.title'
    | 'assembly.dimensionMove.cancel'
    | 'assembly.dimensionMove.title'
    | 'assembly.drive.cancel'
    | 'assembly.drive.title'
    | 'assembly.filletWeld.cancel'
    | 'assembly.joint.title'
    | 'assembly.mate.cancel'
    | 'assembly.memberStretch.cancel'
    | 'assembly.memberStretch.title'
    | 'assembly.menu.build'
    | 'assembly.menu.mate'
    | 'assembly.motion.timeline'
    | 'assembly.motion.title'
    | 'assembly.place.cancel'
    | 'assembly.tool.dimensionMove'
    | 'assembly.tool.driveBelt'
    | 'assembly.tool.jointBall'
    | 'assembly.tool.memberStretch'
    | 'assembly.worker.target'
    | 'assembly.worker.title';
  commands:
    | 'guide.next'
    | 'guide.point'
    | 'guide.replay'
    | 'guide.start'
    | 'guide.toolbar'
    | 'radial.title'
    | 'tutorial.pause'
    | 'tutorial.start'
    | 'tutorial.title';
  drawing:
    | 'drawing.action.close'
    | 'drawing.dimension.selectHint'
    | 'drawing.export.title'
    | 'drawing.note.text'
    | 'drawing.note.title'
    | 'drawing.print.title'
    | 'drawing.tool.annotation'
    | 'drawing.toolbar.annotations'
    | 'text.input.text'
    | 'text.tool';
  file:
    | 'cam.close'
    | 'cam.title'
    | 'file.discardConfirm.cancel'
    | 'file.discardConfirm.title'
    | 'file.unsavedChanges'
    | 'examples.close'
    | 'examples.title'
    | 'exchange.cancel'
    | 'exchange.chooseConvertedDxf'
    | 'exchange.conversionRequired'
    | 'exchange.export'
    | 'exchange.exportTitle'
    | 'savePoint.restore'
    | 'savePoint.title';
  help:
    | 'help.close'
    | 'help.open'
    | 'help.title';
  math:
    | 'math.apply'
    | 'math.cancel';
  numericInput:
    | 'numericInput.cancel'
    | 'numericInput.field.boxSizeX'
    | 'numericInput.title.box';
  parameters:
    | 'parameterPanel.addTooltip'
    | 'parameterPanel.nameLabel'
    | 'parameterPanel.sourceLabel'
    | 'parameterPanel.unitLabel';
  propertyPanel:
    | 'propertyPanel.appearancePreset'
    | 'propertyPanel.tabParameters'
    | 'propertyPanel.tabProperties';
  toolbar:
    | 'toolbar.create.groupLabel'
    | 'toolbar.file.new'
    | 'toolbar.file.title'
    | 'toolbar.plane.groupLabel'
    | 'toolbar.settings.open'
    | 'toolbar.shape.groupLabel'
    | 'toolbar.sketch.groupLabel'
    | 'toolbar.snap.angleStepLabel'
    | 'toolbar.snap.kindsLabel'
    | 'toolbar.solid.box'
    | 'toolbar.tool.point';
  view:
    | 'documentDiff.help'
    | 'documentDiff.title'
    | 'historyFolder.moveTitle'
    | 'historyNote.cancel'
    | 'historyNote.edit'
    | 'offline.cancel'
    | 'offline.prepare'
    | 'offline.update'
    | 'historyNote.title'
    | 'sectionView.close'
    | 'settings.inputBindings.close'
    | 'settings.scale.label';
};

type MessageKey<Catalog extends keyof MessageCatalogs> = MessageCatalogs[Catalog];
type ReadMessage<Result> = <Catalog extends keyof MessageCatalogs>(
  catalog: Catalog, key: MessageKey<NoInfer<Catalog>>,
) => Result;

// Keep the shared runtime loader, and bind each key to the file that owns it.
const uiMessage: ReadMessage<string> = readUiMessage;
const uiMessagePattern: ReadMessage<RegExp> = readUiMessagePattern;

interface MeasuredBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

interface SurfaceGeometry {
  readonly box: MeasuredBox;
  readonly viewport: MeasuredBox;
  readonly scale: number;
  readonly uiScale: string;
  readonly devicePixelRatio: number;
  readonly clientWidth: number;
  readonly clientHeight: number;
  readonly scrollWidth: number;
  readonly scrollHeight: number;
  readonly scrollTop: number;
}

export interface FloatingMeasurement {
  readonly category: string;
  readonly surface: string;
  readonly stage: string;
  readonly geometry: SurfaceGeometry;
  readonly endText?: string;
  readonly endBox?: MeasuredBox;
}

function readGeometry(surface: Locator): Promise<SurfaceGeometry> {
  return surface.evaluate(element => {
    const rect = element.getBoundingClientRect(), view = window.visualViewport;
    const left = view?.offsetLeft ?? 0, top = view?.offsetTop ?? 0;
    return {
      box: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
      viewport: {
        left, top,
        right: left + (view?.width ?? document.documentElement.clientWidth),
        bottom: top + (view?.height ?? document.documentElement.clientHeight),
      },
      scale: view?.scale ?? 1, clientWidth: element.clientWidth, clientHeight: element.clientHeight,
      uiScale: getComputedStyle(element).getPropertyValue('--pcad-scale').trim(), devicePixelRatio,
      scrollWidth: element.scrollWidth, scrollHeight: element.scrollHeight, scrollTop: element.scrollTop,
    };
  });
}

function fits(box: MeasuredBox, view: MeasuredBox): boolean {
  return box.left >= view.left - 1 && box.top >= view.top - 1
    && box.right <= view.right + 1 && box.bottom <= view.bottom + 1;
}

async function terminalText(target: Locator, lastLine = false) {
  return target.evaluate((element, lastLineOnly) => {
    const bounds = element.getBoundingClientRect();
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const lines: DOMRect[] = [];
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if (node.textContent?.trim() === '' || node.parentElement?.closest('[aria-hidden="true"], [hidden]')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      lines.push(...Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0));
    }
    const text = element.textContent?.trim() || element.getAttribute('aria-label') || '';
    const base = lastLineOnly ? lines.slice(-1) : lines.length > 0 ? lines : [bounds];
    if (base.length === 0) throw new Error('The last text line has no rendered bounds');
    return {
      text,
      box: { left: Math.min(...base.map(rect => rect.left)), top: Math.min(...base.map(rect => rect.top)),
        right: Math.max(...base.map(rect => rect.right)), bottom: Math.max(...base.map(rect => rect.bottom)) },
    };
  }, lastLine);
}

/** Wait for the real recorder to publish the surface while its final control is reachable. */
export async function expectRecordedFloatingEnd(panel: Locator, kind: 'placement-angle' | 'native-dialog',
  name: string, terminal: Locator): Promise<void> {
  await expect(panel).toBeVisible();
  await terminal.scrollIntoViewIfNeeded();
  await expect(terminal).toBeInViewport({ ratio: 1 });
  const text = (await terminal.innerText()).trim();
  expect(text).not.toBe('');
  await expect.poll(() => panel.evaluate((element, expected) => {
    const read: unknown = Reflect.get(window, 'pcadReadFloatingViewportObservations');
    if (typeof read !== 'function') return false;
    const observed = Reflect.apply(read, window, []) as {
      overflow: boolean;
      records: Array<{ kind: string; name: string; stable: boolean; insideViewport: boolean;
        terminalVisible: boolean; terminal: { text: string } | null; endControl: { visible: boolean } | null;
        box: { left: number; top: number; right: number; bottom: number } }>;
    };
    const current = element.getBoundingClientRect();
    const sides = ['left', 'top', 'right', 'bottom'] as const;
    return !observed.overflow && observed.records.some(sample => sample.kind === expected.kind
      && sample.name === expected.name && sample.stable && sample.insideViewport
      && sample.terminalVisible && sample.terminal?.text === expected.text && sample.endControl?.visible
      && sides.every(side => sample.box[side] === current[side]));
  }, { kind, name, text }), `${name}: 最後の操作の実測`).toBe(true);
}

class FloatingSurfaces {
  constructor(private readonly results: FloatingMeasurement[]) {}

  async measure(category: string, surface: string, stage: string, panel: Locator, terminal?: Locator, revealTerminal = true): Promise<void> {
    await expect(panel).toBeVisible();
    await expect.poll(async () => {
      const value = await readGeometry(panel);
      return fits(value.box, value.viewport);
    }, `${surface}: ${stage}後の四辺`).toBe(true);
    if (terminal === undefined) {
      this.results.push({ category, surface, stage, geometry: await readGeometry(panel) });
      return;
    }
    if (revealTerminal) await terminal.scrollIntoViewIfNeeded();
    const geometry = await readGeometry(panel);
    const end = await terminalText(terminal);
    this.results.push({ category, surface, stage, geometry, endText: end.text, endBox: end.box });
    expect(fits(geometry.box, geometry.viewport), `${surface}: スクロール後の外枠`).toBe(true);
    expect(end.text, `${surface}: 最後の文か操作名`).not.toBe('');
    await expect(terminal).toBeInViewport({ ratio: 1 });
    expect(fits(end.box, geometry.viewport) && fits(end.box, geometry.box), `${surface}: 最後の文の四辺`).toBe(true);
  }

  async tooltipEnd(panel: Locator): Promise<void> {
    const geometry = await readGeometry(panel);
    const end = await terminalText(panel.locator('.pcad-keyboard-control-hint__text'), true);
    this.results.push({ category: 'tooltip', surface: 'keyboard-hint', stage: 'wheel-last-line',
      geometry, endText: end.text, endBox: end.box });
    expect(fits(end.box, geometry.viewport) && fits(end.box, geometry.box), '最後の説明行まで読める').toBe(true);
  }
}

const toolbar = (page: Page) => page.locator('.pcad-toolbar');
const settingsTrigger = (page: Page) => toolbar(page).getByRole('button', {
  name: uiMessage('toolbar', 'toolbar.settings.open'), exact: true,
});
const fileTrigger = (page: Page) => toolbar(page).getByRole('button', { name: new RegExp(uiMessagePattern('toolbar', 'toolbar.file.title').source.slice(0, -1), 'u') }).first();
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const namedDialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });
const toolbarCommand = (page: Page, command: FloatingCommandId) => toolbar(page).locator(`[data-command-id="${command}"]`);

async function tutorial(page: Page, evidence: FloatingSurfaces): Promise<void> {
  const message = (key: MessageKey<'commands'>) => uiMessage('commands', key);
  await settingsTrigger(page).click();
  const settings = page.locator('.pcad-menu__panel.pcad-settings');
  await settings.getByRole('button', { name: message('tutorial.start'), exact: true }).click();
  const panel = page.getByRole('region', { name: message('tutorial.title'), exact: true });
  const pause = panel.getByRole('button', { name: message('tutorial.pause'), exact: true });
  await evidence.measure('tour-and-guide', 'tutorial', 'short-height', panel, pause);
  await pause.click();
  await expect(panel).toHaveCount(0);
}

async function terminalButton(panel: Locator, target: Locator): Promise<Locator> {
  await expect(target).toHaveCount(1);
  // 位置で選ぶ: 名前で特定した操作が表示中のボタン列の末尾にあることを照らす。狭い窓で末尾まで届くかを測るため。
  const end = panel.locator('button:visible').last();
  await expect(target.and(end)).toHaveCount(1);
  return target;
}

async function settingsTerminal(settings: Locator): Promise<Locator> {
  const page = settings.page();
  const offlineRegion = page.locator('[data-help-topic="offline-use"]');
  const offline = settings.locator('[data-help-topic="offline-use"]');
  const cancelName = uiMessage('view', 'offline.cancel');
  const cancelButton = page.getByRole('button', { name: cancelName, exact: true });
  const prepareName = uiMessage('view', 'offline.prepare');
  const updateName = uiMessage('view', 'offline.update');
  const idle = offline.filter({ hasNot: cancelButton });
  const active = offline.getByRole('button', { name: cancelName, exact: true });
  const available = idle.getByRole('button', { name: prepareName, exact: true })
    .or(idle.getByRole('button', { name: updateName, exact: true }));
  const replay = settings.filter({ hasNot: offlineRegion })
    .getByRole('button', { name: uiMessage('commands', 'guide.replay'), exact: true });
  return terminalButton(settings, active.or(available).or(replay));
}

async function settingsAndHelp(page: Page, evidence: FloatingSurfaces): Promise<void> {
  const settingsButton = settingsTrigger(page);
  await settingsButton.click();
  const settings = page.locator('.pcad-menu__panel.pcad-settings');
  await expect(settings).toBeVisible();
  const scroll = await settings.evaluate(element => [element.scrollLeft, element.scrollTop] as const);
  expect(scroll, '設定を開いた直後のスクロール位置').toEqual([0, 0]);
  const last = await settingsTerminal(settings);
  try {
    // Measure the open panel before revealing the terminal, then measure the actual terminal at the same scale and viewport.
    await evidence.measure('view-menus', 'settings', 'open', settings, last);
  } finally {
    await settings.evaluate((element, [left, top]) => element.scrollTo(left, top), scroll);
  }
  await expect.poll(() => settings.evaluate(element => [element.scrollLeft, element.scrollTop])).toEqual(scroll);
  await settings.getByRole('group', { name: uiMessage('view', 'settings.scale.label'), exact: true })
    .getByRole('button', { name: '150%', exact: true }).click();
  await page.setViewportSize({ width: 1280, height: 420 });
  await evidence.measure('view-menus', 'settings', 'scale-and-resize', settings, await settingsTerminal(settings));
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await tooltipAtShortHeight(page, evidence);
  await page.setViewportSize({ width: 1280, height: 420 });

  const openHelp = button(page, uiMessage('help', 'help.open'));
  await openHelp.click();
  const help = namedDialog(page, uiMessage('help', 'help.title'));
  const close = help.getByRole('button', { name: uiMessage('help', 'help.close'), exact: true })
    .and(help.locator('.pcad-help__header > button'));
  await expect(close).toHaveCount(1);
  await evidence.measure('native-document-dialogs', 'help', 'open', help, close, false);
  await page.setViewportSize({ width: 1024, height: 360 });
  await evidence.measure('native-document-dialogs', 'help', 'resize', help, close);
  await expect(close).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(help).not.toBeVisible();
  await expect(openHelp).toBeFocused();
}

async function tooltipAtShortHeight(page: Page, evidence: FloatingSurfaces): Promise<void> {
  const controls = page.locator('.pcad-toolbar button[title]:enabled:visible');
  await expect(controls.first()).toBeVisible();
  const longest = await controls.evaluateAll(buttons => buttons.reduce((best, candidate, index) =>
    (candidate.getAttribute('title')?.length ?? 0) > (buttons[best]?.getAttribute('title')?.length ?? 0) ? index : best, 0));
  const anchor = controls.nth(longest);
  await anchor.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(anchor).toBeFocused();
  const tooltip = page.locator('.pcad-keyboard-control-hint');
  await evidence.measure('tooltip', 'keyboard-hint', 'open', tooltip);
  const description = await tooltip.getAttribute('id');
  expect(description).toBeTruthy();
  await expect.poll(async () => (await anchor.getAttribute('aria-describedby'))?.split(/\s+/u) ?? []).toContain(description);

  await page.setViewportSize({ width: 384, height: 96 });
  await evidence.measure('tooltip', 'keyboard-hint', 'short-height', tooltip);
  await expect.poll(() => tooltip.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  await page.keyboard.press('Alt+PageDown');
  await expect.poll(() => tooltip.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await expect(anchor).toBeFocused();
  await page.keyboard.press('Alt+PageUp');
  await expect.poll(() => tooltip.evaluate(element => element.scrollTop)).toBe(0);

  const box = await tooltip.boundingBox();
  if (box === null) throw new Error('The clipped description lost its bounds');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, await tooltip.evaluate(element => element.scrollHeight));
  await expect.poll(() => tooltip.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThanOrEqual(1);
  await evidence.tooltipEnd(tooltip);
  await expect(anchor).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(tooltip).toHaveCount(0);
  await page.setViewportSize({ width: 1024, height: 360 });
  await anchor.hover();
  await evidence.measure('tooltip', 'keyboard-hint', 'pointer-open', tooltip, tooltip.locator('.pcad-keyboard-control-hint__text'));
  await expect(tooltip).toHaveAttribute('role', 'tooltip');
  await page.keyboard.press('Escape');
  await expect(tooltip).toHaveCount(0);
}

async function activeToolMenus(page: Page, evidence: FloatingSurfaces, kind: string): Promise<void> {
  const menus = toolbar(page).locator('button[data-guide-group][data-menu-trigger][aria-expanded]:visible');
  await expect(menus.first()).toBeVisible();
  for (const trigger of await menus.all()) {
    const name = await trigger.getAttribute('data-guide-group');
    if (name === null) throw new Error('The menu group name is absent');
    await trigger.click();
    const panel = trigger.locator('..').locator(':scope > .pcad-menu__panel');
    await evidence.measure('tool-menus', `${kind}/${name}`, 'open-to-end', panel, panel.locator('.pcad-menu__item:visible').last());
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(trigger).toBeFocused();
  }
}

async function fileDialogs(page: Page, evidence: FloatingSurfaces): Promise<void> {
  const choices = [
    ['document-diff', 'compareDocuments', uiMessage('view', 'documentDiff.title')],
    ['named-save-points', 'savePoints', uiMessage('file', 'savePoint.title')],
  ] as const;
  for (const [key, action, title] of choices) {
    await fileTrigger(page).click();
    await toolbarCommand(page, `toolbar.fileMenu.${action}`).click();
    const panel = namedDialog(page, title);
    await evidence.measure('native-document-dialogs', key, 'open-to-end', panel, await terminalButton(panel, panel.getByRole('button', {
      name: key === 'document-diff' ? uiMessage('view', 'documentDiff.help') : uiMessage('file', 'savePoint.restore'), exact: true,
    })));
    await page.keyboard.press('Escape');
    await expect(panel).not.toBeVisible();
  }
  await fileTrigger(page).click();
  await toolbarCommand(page, 'toolbar.fileMenu.openExample').click();
  const examples = namedDialog(page, uiMessage('file', 'examples.title'));
  const close = examples.getByRole('button', { name: uiMessage('file', 'examples.close'), exact: true });
  await evidence.measure('native-input-dialogs', 'examples', 'open-to-end', examples, close);
  await close.click();
  await expect(examples).not.toBeVisible();
}

async function sketchText(page: Page, evidence: FloatingSurfaces): Promise<void> {
  const title = uiMessage('drawing', 'text.tool');
  await chooseToolMenuItem(page, uiMessage('toolbar', 'toolbar.shape.groupLabel'), title);
  await page.locator('canvas.pcad-viewport__canvas').click();
  const panel = page.getByRole('form', { name: title, exact: true });
  const close = panel.getByRole('button', { name: uiMessage('drawing', 'drawing.action.close'), exact: true });
  await expect(panel.getByLabel(uiMessage('drawing', 'text.input.text'), { exact: true })).toBeFocused();
  await evidence.measure('sketch-number-and-text', 'sketch-text', 'picked-origin', panel, close);
  await close.click();
  await expect(panel).toHaveCount(0);
}

async function functionPlot(page: Page, evidence: FloatingSurfaces): Promise<void> {
  await chooseToolMenuItem(page, uiMessage('toolbar', 'toolbar.shape.groupLabel'), functionPlotMessage('menuTitle'));
  const dialog = page.locator('dialog.pcad-function-dialog');
  const cancel = dialog.getByRole('button', { name: uiMessage('math', 'math.cancel'), exact: true });
  await evidence.measure('sketch-number-and-text', 'function-plot', 'open-to-end', dialog, await terminalButton(dialog, dialog.getByRole('button', { name: functionPlotMessage('apply'), exact: true })));
  await cancel.click();
  await expect(dialog).toHaveCount(0);
}

async function fileFormats(page: Page, evidence: FloatingSurfaces): Promise<void> {
  await fileTrigger(page).click();
  await toolbarCommand(page, 'toolbar.fileMenu.importShape').click();
  const panel = page.locator('form.pcad-exchange:visible');
  const close = panel.getByRole('button', { name: uiMessage('file', 'exchange.cancel'), exact: true });
  await evidence.measure('file-formats', 'importShape', 'open-to-end', panel, close);
  await panel.getByRole('button', { name: `DWG (${uiMessage('file', 'exchange.conversionRequired')})`, exact: true }).click();
  const guide = panel.locator('.pcad-import-format__guide');
  await expect(guide).toBeVisible();
  await evidence.measure('file-formats', 'dwg-guide', 'instruction', panel, guide.locator('p'));
  await evidence.measure('file-formats', 'dwg-guide', 'conditional-content', panel,
    guide.getByRole('button', { name: uiMessage('file', 'exchange.chooseConvertedDxf'), exact: true }));
  await close.click();
  await expect(panel).toHaveCount(0);
}

async function camHandoff(page: Page, evidence: FloatingSurfaces): Promise<void> {
  await fileTrigger(page).click();
  await toolbarCommand(page, 'toolbar.fileMenu.exportShape').click();
  const panel = page.getByRole('form', { name: uiMessage('file', 'exchange.exportTitle'), exact: true });
  await evidence.measure('file-formats', 'exportShape', 'open-to-end', panel,
    panel.getByRole('button', { name: uiMessage('file', 'exchange.cancel'), exact: true }));
  await panel.getByRole('radio', { name: 'STEP', exact: true }).click();
  expect(await page.evaluate(() => typeof Reflect.get(globalThis, 'showSaveFilePicker'))).toBe('undefined');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    panel.getByRole('button', { name: uiMessage('file', 'exchange.export'), exact: true }).click(),
  ]);
  expect(await download.failure()).toBeNull();
  expect((await readFile(await download.path(), 'utf8')).startsWith('ISO-10303-21;')).toBe(true);
  await expect(panel).toHaveCount(0);
  const handoff = namedDialog(page, uiMessage('file', 'cam.title'));
  await evidence.measure('analysis-and-notices', 'cam-handoff', 'exported-step', handoff, handoff.locator('p:visible').last());
  await handoff.getByRole('button', { name: uiMessage('file', 'cam.close'), exact: true }).click();
  await expect(handoff).toHaveCount(0);
}

async function viewMenus(page: Page, evidence: FloatingSurfaces): Promise<void> {
  const plane = toolbar(page).getByRole('button', { name: new RegExp(uiMessagePattern('toolbar', 'toolbar.plane.groupLabel').source.slice(0, -1), 'u') });
  await plane.click();
  const planes = plane.locator('..').locator(':scope > .pcad-menu__panel');
  await evidence.measure('view-menus', 'planes', 'open-to-end', planes, planes.locator('.pcad-menu__item').last());
  await page.keyboard.press('Escape');
  await expect(planes).toHaveCount(0);
  const snap = toolbar(page).getByRole('button', { name: uiMessage('toolbar', 'toolbar.snap.kindsLabel'), exact: true });
  await snap.click();
  const snaps = snap.locator('..').locator(':scope > .pcad-menu__panel');
  await evidence.measure('view-menus', 'snap-kinds', 'open-to-end', snaps, await terminalButton(snaps, snaps.getByRole('group', {
    name: uiMessage('toolbar', 'toolbar.snap.angleStepLabel'), exact: true,
  }).getByRole('button', { name: '90°', exact: true })));
  await page.keyboard.press('Escape');
  await expect(snaps).toHaveCount(0);
  const named = page.locator('.pcad-named-views > summary');
  await named.click();
  const names = page.locator('.pcad-named-views[open] .pcad-menu__panel');
  await evidence.measure('view-menus', 'named-views', 'open-to-end', names, await terminalButton(names, names.locator('[data-command-id="toolbar.namedView.delete"]')));
  await named.click();
  await expect(names).toHaveCount(0);
}

async function reachableRadialCorners(work: Locator, viewport: MeasuredBox, kind: string) {
  return await work.evaluate((surface, { view, drawing }) => {
    const bounds = surface.getBoundingClientRect();
    const clip = drawing ? surface.closest('.pcad-drawing-viewport')?.getBoundingClientRect() : bounds;
    if (clip === undefined) throw new Error('The drawing viewport is missing');
    const left = Math.max(clip.left, bounds.left, view.left), top = Math.max(clip.top, bounds.top, view.top);
    const right = Math.min(clip.right, bounds.right, view.right), bottom = Math.min(clip.bottom, bounds.bottom, view.bottom);
    const inset = 6;
    const maxX = (right - left) / 4, maxY = (bottom - top) / 4;
    const directions = [['top-left', 1, 1], ['top-right', -1, 1], ['bottom-left', 1, -1], ['bottom-right', -1, -1]] as const;
    return directions.map(([name, sx, sy]) => {
      const xEdge = sx === 1 ? left : right, yEdge = sy === 1 ? top : bottom;
      let closest: readonly [string, number, number] | undefined;
      let closestDistance = Infinity;
      for (let dy = inset; dy <= maxY; dy += inset) {
        for (let dx = inset; dx <= maxX; dx += inset) {
          const distance = dx * dx + dy * dy;
          if (distance >= closestDistance) continue;
          const x = xEdge + sx * dx, y = yEdge + sy * dy;
          // The right click must reach the surface that owns the radial menu.
          if (!surface.contains(document.elementFromPoint(x, y))) continue;
          closest = [name, x, y];
          closestDistance = distance;
        }
      }
      if (closest === undefined) throw new Error('A corner of the radial menu surface is not reachable: ' + name);
      return closest;
    });
  }, { view: viewport, drawing: kind === 'drawing' });
}

async function radial(page: Page, evidence: FloatingSurfaces, kind: string, work: Locator): Promise<void> {
  await expect(work).toBeVisible();
  // The product declines right clicks while an actual modal is still open.
  await expect(page.locator('dialog[open], [aria-modal="true"]')).toHaveCount(0);
  const { viewport } = await readGeometry(work);
  const menu = page.getByRole('menu', { name: uiMessage('commands', 'radial.title'), exact: true });
  const corners = await reachableRadialCorners(work, viewport, kind);
  for (const [name, x, y] of corners) {
    await page.mouse.click(x, y, { button: 'right' });
    await expect(menu.getByRole('menuitem')).toHaveCount(8);
    await evidence.measure('radial', kind, name, menu);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  }
}

async function partInputs(page: Page, evidence: FloatingSurfaces): Promise<void> {
  const command = page.locator('.pcad-commandline__input');
  await command.fill('circl');
  const candidates = page.locator('.pcad-commandline__suggestions');
  await evidence.measure('command-and-properties', 'command-line', 'suggestion', candidates, candidates.getByRole('option').last());
  await command.press('Escape');
  await expect(candidates).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 720 });
  await addExpressionParameters(page);
  await chooseToolMenuItem(page, uiMessage('toolbar', 'toolbar.create.groupLabel'), uiMessage('toolbar', 'toolbar.solid.box'));
  const numeric = namedDialog(page, uiMessage('numericInput', 'numericInput.title.box'));
  const first = numeric.getByRole('textbox', { name: uiMessage('numericInput', 'numericInput.field.boxSizeX'), exact: true });
  await boundExpression(page, evidence, first, 'floating-field');
  await mathDialog(page, evidence, numeric);
  await first.focus();
  await dragHeading(page, numeric, 100, 80);
  await expect(first).toBeFocused();
  await evidence.measure('sketch-number-and-text', 'numeric', 'drag-and-focus', numeric, await terminalButton(numeric, numeric.getByRole('button', {
    name: uiMessage('numericInput', 'numericInput.cancel'), exact: true,
  })));
  const token = await beginRecompute(page);
  await first.press('Enter');
  await waitForRecompute(page, token);
  if (await numeric.count() > 0) await first.press('Escape');
  await expect(numeric).toHaveCount(0);

  const box = page.locator('.pcad-tree__row--child').filter({ has: button(page, '箱1') })
    .getByRole('button', { name: '箱1', exact: true });
  const menuTrigger = box.locator('..').locator('.pcad-tree__more');
  await menuTrigger.click();
  const menu = page.getByRole('menu');
  await evidence.measure('feature-tree-menu', 'box-more', 'open-to-end', menu, menu.getByRole('menuitem').last());
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await historyMenus(page, evidence, box);
  await box.click();
  const property = page.locator('.pcad-panel--right').getByRole('textbox', {
    name: uiMessage('numericInput', 'numericInput.field.boxSizeX'), exact: true,
  });
  await boundExpression(page, evidence, property, 'property-field');
  await materialMenu(page, evidence);
  await sectionControls(page, evidence);
}

async function observeDiscardConfirmation(page: Page): Promise<void> {
  const dirty = page.locator('.pcad-statusbar__file');
  await expect(dirty).toHaveAttribute('title', uiMessage('file', 'file.unsavedChanges'));
  const newFile = toolbarCommand(page, 'file.new');
  await newFile.click();
  const title = uiMessage('file', 'file.discardConfirm.title');
  const discard = page.getByRole('alertdialog', { name: title, exact: true });
  const cancel = discard.getByRole('button', { name: uiMessage('file', 'file.discardConfirm.cancel'), exact: true });
  await expect(cancel).toBeFocused();
  await expectRecordedFloatingEnd(discard, 'native-dialog', title, cancel);
  await cancel.click();
  await expect(discard).toHaveCount(0);
  await expect(dirty).toHaveAttribute('title', uiMessage('file', 'file.unsavedChanges'));
}

async function inputSettings(page: Page, evidence: FloatingSurfaces): Promise<void> {
  for (const tab of ['view', 'keys', 'mouse', 'radial'] as const) {
    await openInputBindings(page, tab);
    const window = inputBindingsWindow(page);
    const close = window.getByRole('button', { name: uiMessage('view', 'settings.inputBindings.close'), exact: true });
    await evidence.measure('native-input-dialogs', 'input-bindings', tab, window, close);
  }
  await closeInputBindings(page);
}

async function screenTour(page: Page, evidence: FloatingSurfaces): Promise<void> {
  const message = (key: MessageKey<'commands'>) => uiMessage('commands', key);
  const open = button(page, message('guide.start'));
  await open.focus();
  await open.press('Enter');
  const note = page.locator('.pcad-coach-note');
  const newFile = uiMessage('toolbar', 'toolbar.file.new');
  const file = toolbar(page).getByRole('group', { name: uiMessage('toolbar', 'toolbar.file.title'), exact: true });
  await expect(file.getByRole('button', { name: newFile, exact: true }).and(toolbarCommand(page, 'file.new'))).toBeVisible();
  await expect(note).toHaveText(`${message('guide.toolbar')} ${newFile} (Ctrl/Cmd+N)`);
  await evidence.measure('tour-and-guide', 'tour-note', 'initial-anchor', note, note);
  const controls = page.getByRole('group', { name: message('guide.start'), exact: true });
  await controls.getByRole('button', { name: message('guide.next'), exact: true }).press('Enter');
  const point = uiMessage('toolbar', 'toolbar.tool.point');
  const sketch = toolbar(page).getByRole('group', { name: uiMessage('toolbar', 'toolbar.sketch.groupLabel'), exact: true });
  await expect(sketch.getByRole('button', { name: point, exact: true }).and(toolbarCommand(page, 'toolbar.sketch.point'))).toBeVisible();
  await expect(note).toHaveText(`${message('guide.point')} ${point}`);
  await evidence.measure('tour-and-guide', 'moving-coach-note', 'next-anchor', note, note);
  await page.keyboard.press('Escape');
  await expect(note).toHaveCount(0);
  await expect(open).toBeFocused();
}

async function sectionControls(page: Page, evidence: FloatingSurfaces): Promise<void> {
  const command = toolbarCommand(page, 'toolbar.view.section');
  await expect(command).toHaveAttribute('aria-pressed', 'false');
  await command.click();
  const panel = page.locator('.pcad-section-view');
  const close = panel.getByRole('button', { name: uiMessage('view', 'sectionView.close'), exact: true });
  await evidence.measure('sketch-number-and-text', 'section', 'open-to-end', panel, close);
  await close.click();
  await expect(panel).toHaveCount(0);
  await expect(command).toHaveAttribute('aria-pressed', 'false');
}

async function historyMenus(page: Page, evidence: FloatingSurfaces, row: Locator): Promise<void> {
  const menu = page.getByRole('menu');
  const label = (key: MessageKey<'view'>) => uiMessage('view', key);
  for (const [kind, openKey, titleKey] of [
    ['history-note', 'historyNote.edit', 'historyNote.title'],
    ['history-folder', 'historyFolder.moveTitle', 'historyFolder.moveTitle'],
  ] as const) {
    await row.click({ button: 'right' });
    if (kind === 'history-note') {
      await evidence.measure('feature-tree-menu', 'box-context', 'open-to-end', menu, menu.getByRole('menuitem').last());
    }
    await menu.getByRole('menuitem', { name: label(openKey), exact: true }).click();
    await expect(menu).toHaveCount(0);
    const dialog = namedDialog(page, label(titleKey));
    const cancel = dialog.getByRole('button', { name: label('historyNote.cancel'), exact: true });
    await evidence.measure('native-input-dialogs', kind, 'open-to-end', dialog, cancel);
    await cancel.click();
    await expect(dialog).not.toBeVisible();
  }
}

async function materialMenu(page: Page, evidence: FloatingSurfaces): Promise<void> {
  const material = uiMessage('propertyPanel', 'propertyPanel.appearancePreset');
  const choice = appearanceChoice(page, material);
  const trigger = choice.locator('.pcad-menu__trigger');
  await trigger.click();
  const list = choice.getByRole('group', { name: material, exact: true });
  await evidence.measure('view-menus', 'appearance-material', 'open-to-end', list, list.getByRole('menuitem').last());
  await trigger.click();
  await expect(list).toHaveCount(0);
}

async function addExpressionParameters(page: Page): Promise<void> {
  await page.getByRole('tab', { name: uiMessage('propertyPanel', 'propertyPanel.tabParameters'), exact: true }).click();
  const properties = page.locator('.pcad-panel--right');
  for (const [index, name, number] of [[0, 'arm', '7'], [1, 'a', '3']] as const) {
    await properties.getByRole('button', { name: uiMessage('parameters', 'parameterPanel.addTooltip'), exact: true }).click();
    const row = properties.locator('.pcad-parameter').nth(index);
    const nameLabel = uiMessage('parameters', 'parameterPanel.nameLabel');
    const key = row.locator('.pcad-field').filter({ has: page.getByText(nameLabel, { exact: true }) }).getByRole('textbox');
    await key.fill(name);
    await key.press('Enter');
    await expect(key).toHaveAccessibleName(`${nameLabel} ${name}`);

    const valueName = `${uiMessage('parameters', 'parameterPanel.sourceLabel')} ${name}`;
    const valueInput = page.getByRole('textbox', { name: valueName, exact: true });
    const valueField = row.locator('.pcad-field').filter({ has: valueInput });
    const value = valueField.getByRole('textbox', { name: valueName, exact: true });
    await value.fill(number);
    await value.press('Enter');
    const unit = row.getByRole('group', { name: uiMessage('parameters', 'parameterPanel.unitLabel'), exact: true })
      .getByRole('button', { name: 'mm', exact: true });
    await unit.click();
    await expect(unit).toHaveAttribute('aria-pressed', 'true');
    await expect(valueField.locator('.pcad-field__message')).toContainText(`= ${number}`);
  }
  await page.getByRole('tab', { name: uiMessage('propertyPanel', 'propertyPanel.tabProperties'), exact: true }).click();
}

async function boundExpression(page: Page, evidence: FloatingSurfaces, field: Locator,
                               kind: 'floating-field' | 'property-field'): Promise<void> {
  const original = await field.inputValue();
  await field.fill('a');
  await expect(field).toHaveAttribute('aria-controls', /-options$/u);
  const control = await field.getAttribute('aria-controls');
  if (control === null) throw new Error('式の候補と入力欄が結ばれていません');
  const panel = page.locator('.pcad-field__suggestions');
  await expect(panel).toHaveAttribute('id', control);
  await expect(panel.getByRole('option', { name: /^arm\b/u })).toBeVisible();
  const option = panel.getByRole('option').last();
  await expect(field).toBeFocused();
  await evidence.measure('expression-suggestions', kind, 'actual-portal-and-last-option', panel, option);
  const attachedToDialog = await panel.evaluate(popup => popup.closest('dialog[open], [role="dialog"]') !== null);
  expect(attachedToDialog).toBe(kind === 'floating-field');
  const reachable = await option.evaluate(element => {
    const { left, top, width, height } = element.getBoundingClientRect();
    const target = element.ownerDocument.elementFromPoint(left + width / 2, top + height / 2);
    return element.closest(':popover-open') !== null && element.contains(target);
  });
  expect(reachable, '式の最後の候補へ画面から届く').toBe(true);
  await expect(field).toBeFocused();
  await field.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(field).toBeFocused();
  await field.fill(original);
}

async function mathDialog(page: Page, evidence: FloatingSurfaces, numeric: Locator): Promise<void> {
  await numeric.locator('.pcad-field__math').first().click();
  const dialog = page.locator('.pcad-math-dialog');
  await waitForMathEditorText(dialog);
  const input = dialog.locator('textarea');
  await input.fill('10');
  const use = dialog.getByRole('button', { name: uiMessage('math', 'math.apply'), exact: true });
  await expect(use).toBeEnabled();
  await dragHeading(page, dialog, 80, 0);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('10');
  await evidence.measure('native-input-dialogs', 'math-expression', 'drag-and-focus', dialog, use);
  await input.press('Escape');
  await expect(dialog).not.toBeVisible();
}

async function drawing(page: Page, evidence: FloatingSurfaces): Promise<void> {
  await expect(page.locator('.pcad-shell')).toHaveAttribute('data-document-kind', 'drawing');
  await page.setViewportSize({ width: 1280, height: 420 });
  await activeToolMenus(page, evidence, 'drawing');
  const work = page.locator('.pcad-drawing-svg');
  await radial(page, evidence, 'drawing', work);
  await drawingNote(page, evidence, work);
  await drawingAnnotation(page, evidence);
  await fileTrigger(page).click();
  await toolbarCommand(page, 'toolbar.drawing.export').click();
  const exportForm = page.getByRole('form', { name: uiMessage('drawing', 'drawing.export.title'), exact: true });
  await closeDrawingFloating(evidence, 'export', exportForm);
  await measureDrawingPrintPanel(page, evidence);
}

async function measureDrawingPrintPanel(page: Page, evidence: FloatingSurfaces): Promise<void> {
  await page.evaluate(() => {
    const { pcadSetFileGateway, pcadResetFileGateway } = window;
    if (pcadSetFileGateway === undefined || pcadResetFileGateway === undefined) {
      throw new Error('The scoped print gateway is unavailable.');
    }
    // This fixture measures the actual app panel shown by the native print route.
    pcadSetFileGateway({
      openPcad: async () => null,
      savePcad: async () => null,
      hasSaveTarget: () => false,
      print: async () => { throw new Error('The print panel must close without submitting.'); },
    });
  });
  try {
    await fileTrigger(page).click();
    await toolbarCommand(page, 'toolbar.drawing.print').click();
    const panel = namedDialog(page, uiMessage('drawing', 'drawing.print.title'));
    await closeDrawingFloating(evidence, 'print', panel);
  } finally {
    if (!page.isClosed()) {
      await page.evaluate(() => { window.pcadResetFileGateway?.(); });
    }
  }
}

async function closeDrawingFloating(evidence: FloatingSurfaces, surface: string, panel: Locator): Promise<void> {
  const close = panel.getByRole('button', { name: uiMessage('drawing', 'drawing.action.close'), exact: true });
  await evidence.measure('drawing-floating-panels', surface, 'open-to-end', panel, close);
  await close.click();
  await expect(panel).toHaveCount(0);
}

const drawingProjectionIds = ['view-1', 'view-2', 'view-3'] as const;

function drawingProjectionStrokes(page: Page, id: typeof drawingProjectionIds[number]): Locator {
  return page.locator(`.pcad-drawing-svg g[data-view-id="${id}"][data-owner-id="${id}"][data-layer-id="layer-1"] > path`);
}

function visibleDrawingStrokePoint(strokes: Locator): Promise<{ x: number; y: number } | null> {
  return strokes.evaluateAll(paths => {
    let fractional: { x: number; y: number } | null = null;
    for (const path of paths) {
      if (!(path instanceof SVGPathElement)) continue;
      const style = getComputedStyle(path), length = path.getTotalLength(), matrix = path.getScreenCTM();
      if (!Number.isFinite(length) || length <= 0 || matrix === null
        || style.display === 'none' || style.visibility !== 'visible' || style.stroke === 'none'
        || !(Number.parseFloat(style.strokeWidth) > 0 && Number(style.strokeOpacity) > 0 && Number(style.opacity) > 0)) continue;
      const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
      if (!Number.isFinite(determinant) || determinant === 0) continue;
      for (const fraction of [0.5, 0.25, 0.75]) {
        const point = path.getPointAtLength(length * fraction).matrixTransform(matrix);
        if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
        const pixel = { x: Math.round(point.x), y: Math.round(point.y) };
        if (document.elementFromPoint(pixel.x, pixel.y) === path) return pixel;
        if (fractional === null && document.elementFromPoint(point.x, point.y) === path) fractional = { x: point.x, y: point.y };
      }
    }
    return fractional;
  });
}

async function drawingFrontProjectionPoint(page: Page): Promise<{ x: number; y: number }> {
  await waitForDrawingReady(page);
  for (const id of drawingProjectionIds) await expectDrawingStroke(drawingProjectionStrokes(page, id));
  const front = drawingProjectionStrokes(page, 'view-1');
  const hit: { point: { x: number; y: number } | null } = { point: null };
  await expect.poll(async () => {
    hit.point = await visibleDrawingStrokePoint(front);
    return hit.point !== null;
  }, { message: 'A visible front projection stroke must receive the pointer' }).toBe(true);
  if (hit.point === null) throw new Error('No visible front projection stroke can receive the pointer.');
  return hit.point;
}

async function drawingAnnotation(page: Page, evidence: FloatingSurfaces): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 720 });
  const point = await drawingFrontProjectionPoint(page);
  await page.mouse.click(point.x, point.y);
  await chooseToolMenuItem(page, uiMessage('drawing', 'drawing.toolbar.annotations'), uiMessage('drawing', 'drawing.tool.annotation'));
  const form = page.getByRole('form', { name: uiMessage('drawing', 'drawing.tool.annotation'), exact: true });
  await expect(form).toBeVisible();
  await expect(form).toHaveAttribute('data-drawing-annotation-view', 'view-1');
  await page.setViewportSize({ width: 1280, height: 420 });
  const notices = page.locator('.pcad-drawing-notices');
  const selected = notices.getByText(uiMessage('drawing', 'drawing.dimension.selectHint'), { exact: true });
  await evidence.measure('analysis-and-notices', 'drawing-notice', 'selected-view', notices, selected);
  await closeDrawingFloating(evidence, 'annotation', form);
}

async function drawingNote(page: Page, evidence: FloatingSurfaces, work: Locator): Promise<void> {
  const rect = await work.boundingBox();
  if (rect === null) throw new Error('The drawing viewport is absent');
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2, { button: 'right' });
  await page.getByRole('menu', { name: uiMessage('commands', 'radial.title'), exact: true })
    .locator('[data-command-id="toolbar.drawing.note"]').click();
  const position = await work.locator('svg').evaluate(element => {
    if (!(element instanceof SVGSVGElement)) throw new Error('用紙がありません');
    const matrix = element.getScreenCTM();
    if (matrix === null) throw new Error('用紙の位置がありません');
    const point = new DOMPoint(80, 77).matrixTransform(matrix);
    return { x: point.x, y: point.y };
  });
  await page.mouse.click(position.x, position.y);
  const note = page.getByRole('form', { name: uiMessage('drawing', 'drawing.note.title'), exact: true });
  const close = note.getByRole('button', { name: uiMessage('drawing', 'drawing.action.close'), exact: true });
  const text = note.getByLabel(uiMessage('drawing', 'drawing.note.text'), { exact: true });
  await text.fill('画面収まりの確認');
  await evidence.measure('drawing-floating-panels', 'note', 'paper-anchor-and-text', note, close);
  await expect(text).toHaveValue('画面収まりの確認');
  await close.click();
  await expect(note).toHaveCount(0);
  await expect(work.locator('[aria-label="画面収まりの確認"]')).toHaveCount(0);
}

async function assembly(page: Page, evidence: FloatingSurfaces): Promise<void> {
  await expect(page.locator('.pcad-shell')).toHaveAttribute('data-document-kind', 'assembly');
  await activeToolMenus(page, evidence, 'assembly');
  await radial(page, evidence, 'assembly', page.locator('canvas.pcad-viewport__canvas'));
  const plain = page.locator('.pcad-tree__row[data-name-search-key="component:component-2"]');
  await assemblyRowMenus(page, evidence, plain);
  const motion = page.getByRole('group', { name: uiMessage('assembly', 'assembly.motion.title'), exact: true });
  const timeline = motion.getByRole('slider', { name: uiMessage('assembly', 'assembly.motion.timeline'), exact: true });
  await expect(timeline).toBeEnabled();
  await evidence.measure('analysis-and-notices', 'explode-progress', 'existing-presentation', motion, timeline);
  await workerPose(page, evidence);
  await extraAssemblyPanels(page, evidence, plain.locator('.pcad-tree__select'));
  await drivePanel(page, evidence);
}

async function assemblyRowMenus(page: Page, evidence: FloatingSurfaces, plain: Locator): Promise<void> {
  const menu = page.locator('.pcad-tree__menu[role="menu"]');
  const mate = page.locator('.pcad-tree__row[data-name-search-key="mate:mate-1"]');
  await plain.locator('.pcad-tree__more').click();
  await evidence.measure('assembly-tree-menu', 'plain-tree-more', 'open-to-end', menu, menu.getByRole('menuitem').last());
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await mate.locator('.pcad-tree__select').click({ button: 'right' });
  await evidence.measure('assembly-tree-menu', 'mate-tree-right', 'open-to-end', menu, menu.getByRole('menuitem').last());
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await mate.locator('.pcad-tree__more').click();
  await evidence.measure('assembly-tree-menu', 'mate-tree-more', 'open-to-end', menu, menu.getByRole('menuitem').last());
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await plain.locator('.pcad-tree__select').click();
}

async function openAssemblyPanel(page: Page, menu: string, action: string, component: Locator | null): Promise<void> {
  if (component !== null) {
    // Opening another assembly tool can clear an earlier tree selection.
    await component.click();
    await expect(component).toHaveAttribute('aria-pressed', 'true');
  }
  await chooseToolMenuItem(page, menu, action);
}

async function extraAssemblyPanels(page: Page, evidence: FloatingSurfaces, component: Locator): Promise<void> {
  const message = (key: MessageKey<'assembly'>) => uiMessage('assembly', key);
  const additions = [
    ['joint-ball', 'assembly.menu.mate', 'assembly.tool.jointBall', 'assembly.joint.title', 'assembly.mate.cancel', null],
    ['bolted-joint', 'assembly.menu.build', 'assembly.boltedJoint.tool', 'assembly.boltedJoint.title', 'assembly.boltedJoint.cancel', null],
    ['circular-fillet-weld', 'assembly.menu.build', 'assembly.circularFilletWeld.title', 'assembly.circularFilletWeld.title',
      'assembly.filletWeld.cancel', null],
    ['dimension-move', 'assembly.menu.build', 'assembly.tool.dimensionMove', 'assembly.dimensionMove.title',
      'assembly.dimensionMove.cancel', component],
    ['stretch', 'assembly.menu.build', 'assembly.tool.memberStretch', 'assembly.memberStretch.title',
      'assembly.memberStretch.cancel', null],
  ] as const;
  for (const [key, group, action, title, close, selection] of additions) {
    await openAssemblyPanel(page, message(group), message(action), selection);
    const panel = namedDialog(page, message(title));
    const cancel = panel.getByRole('button', { name: message(close), exact: true });
    await evidence.measure('assembly-floating-panels', key, 'open-to-end', panel, cancel);
    await cancel.click();
    await expect(panel).toHaveCount(0);
  }
}

async function drivePanel(page: Page, evidence: FloatingSurfaces): Promise<void> {
  const first = page.locator('[data-name-search-key="component:component-1"] .pcad-tree__select');
  const second = page.locator('[data-name-search-key="component:component-2"] .pcad-tree__select');
  await first.click();
  await second.click({ modifiers: ['Shift'] });
  const title = uiMessage('assembly', 'assembly.drive.title');
  await chooseToolMenuItem(page, uiMessage('assembly', 'assembly.menu.build'), uiMessage('assembly', 'assembly.tool.driveBelt'));
  const panel = namedDialog(page, title);
  await expect(panel.getByTestId('drive-belt-kind')).toBeFocused();
  const close = panel.getByRole('button', { name: uiMessage('assembly', 'assembly.drive.cancel'), exact: true });
  await evidence.measure('assembly-floating-panels', 'drive', 'existing-components', panel, close);
  await close.click();
  await expect(panel).toHaveCount(0);
}

async function workerPose(page: Page, evidence: FloatingSurfaces): Promise<void> {
  const build = uiMessage('assembly', 'assembly.menu.build');
  const title = uiMessage('assembly', 'assembly.worker.title');
  await chooseToolMenuItem(page, build, title);
  const panel = namedDialog(page, title);
  const target = panel.getByRole('combobox', { name: uiMessage('assembly', 'assembly.worker.target'), exact: true });
  const cancel = panel.getByRole('button', { name: uiMessage('assembly', 'assembly.place.cancel'), exact: true });
  await expect(target).toBeFocused();
  await dragHeading(page, panel, 130, 60);
  await page.setViewportSize({ width: 1024, height: 320 });
  await expect(target).toBeFocused();
  await evidence.measure('placement-or-input', 'worker-pose', 'drag-resize-and-last-control', panel, cancel);
  await cancel.click();
  await expect(panel).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 420 });
}

export async function floatingViewportFlow(page: Page, results: FloatingMeasurement[]): Promise<void> {
  const evidence = new FloatingSurfaces(results);
  await page.setViewportSize({ width: 1280, height: 720 });
  // Exercise the same real browser download route as the dedicated CAM fixture.
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, 'showSaveFilePicker', { configurable: true, value: undefined });
  });
  await page.goto('/');
  const welcome = page.locator('.pcad-viewport__empty-state');
  await evidence.measure('analysis-and-notices', 'empty-state', 'initial-part', welcome, welcome.locator('.pcad-viewport__empty-text'));
  await settingsAndHelp(page, evidence);
  await activeToolMenus(page, evidence, 'part');
  await viewMenus(page, evidence);
  await inputSettings(page, evidence);
  await screenTour(page, evidence);
  await tutorial(page, evidence);
  await fileDialogs(page, evidence);
  await radial(page, evidence, 'part', page.locator('canvas.pcad-viewport__canvas'));
  await partInputs(page, evidence);
  await observeDiscardConfirmation(page);
  await sketchText(page, evidence);
  await functionPlot(page, evidence);
  await fileFormats(page, evidence);
  await camHandoff(page, evidence);
}

/** Reuse an existing document after its own assertions, without navigating or creating a new fixture. */
export async function measureExistingFloatingDocument(page: Page, info: TestInfo, kind: 'drawing' | 'assembly'): Promise<void> {
  const measurements: FloatingMeasurement[] = [];
  const original = page.viewportSize();
  const previous = await historyState(page, kind);
  try {
    await page.setViewportSize({ width: 1280, height: 420 });
    const evidence = new FloatingSurfaces(measurements);
    await (kind === 'drawing' ? drawing(page, evidence) : assembly(page, evidence));
    expect(await historyState(page, kind)).toEqual(previous);
  } finally {
    if (original !== null) await page.setViewportSize(original);
    await attachFloatingViewport(info, 'x11-floating-viewport-measurements', { project: info.project.name, measurements });
  }
}

export async function measureExistingFloatingControl(info: TestInfo, category: string, name: string,
  panel: Locator, terminal: Locator, checkLast = false): Promise<void> {
  if (info.project.name !== 'functional' && info.project.name !== 'firefox') return;
  const scroll = await panel.evaluate(element => [element.scrollLeft, element.scrollTop] as const);
  const measurements: FloatingMeasurement[] = [];
  try {
    if (checkLast) await terminalButton(panel, terminal);
    await new FloatingSurfaces(measurements).measure(category, name, 'existing-operation', panel, terminal);
  } finally {
    await panel.evaluate((element, [left, top]) => element.scrollTo(left, top), scroll);
    await attachFloatingViewport(info, 'x11-floating-viewport-measurements', { project: info.project.name, measurements });
  }
}

async function historyState(page: Page, kind: 'drawing' | 'assembly') {
  const actions = await Promise.all((['history.undo', 'history.redo'] as const).map(command =>
    toolbarCommand(page, command).getAttribute('aria-disabled')));
  if (kind === 'drawing') return { actions };
  const { components, mateIds, jointIds, stepIds, jointValues } = await readAssemblyStats(page);
  return { actions, components, mateIds, jointIds, stepIds, jointValues };
}
