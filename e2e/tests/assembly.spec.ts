import { reportDuration, reportViewportRate } from '../../packages/test-utils/src/releasePerformance.js';
import { measureViewportFps, readViewportRenderStats } from './viewportRenderStats.js';
/// <reference lib="dom" />
import { statSync } from 'node:fs';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from './floatingViewportObservation.js';
import { expectRecordedFloatingEnd, measureExistingFloatingDocument } from './floatingViewportFlow.js';
import {
  boxPartFile,
  chooseToolMenuItem,
  distinctFiftyPartAssemblyFile,
  installAssemblyFileGateway,
  readAssemblyStats,
  replacementAssemblyFile,
  resetAssemblyFileGateway,
  spherePartFile,
  twoBoxAssemblyFile,
} from './assemblyTestSupport.js';
import { beginRecompute, waitForRecompute, waitForRecomputeOutcome, waitForSettledRecompute } from './recompute.js';
import { commitPlacePartDialog, startNewAssemblyCapture } from './assemblyCaptureSupport.js';
import { disableFilePickers } from './filePickers.js';
import { watchPreviewLoadFailure } from './networkFailureEvidence.js';
import { uiMessage } from './uiMessages.js';
import { expectPlacementPoseLabels, fillPlacementPosition, placementPoseField } from './placementPoseFields.js';
import { drawRectangle, makeFace, treeRow } from './solidCaptureSupport.js';
import { dragHeading, expectContained, rectangle } from './draggableInputWindowsFlow.js';


function fileAction(page: Page, name: string): Locator {
  return page.getByRole('group', { name: 'ファイル' }).getByRole('button', { name, exact: true });
}

function componentRows(page: Page): Locator {
  return treeSectionRows(page, '部品').locator('.pcad-tree__select');
}

function componentMoreButtons(page: Page): Locator {
  return treeSectionRows(page, '部品').locator('.pcad-tree__more');
}

function treeSectionRows(page: Page, sectionName: string): Locator {
  const section = page.locator('.pcad-tree__sections > li').filter({
    has: page.locator('.pcad-tree__section .pcad-tree__label', { hasText: sectionName }),
  });
  return section.locator(':scope > .pcad-tree__children > li > .pcad-tree__row');
}

async function chooseFileMenu(page: Page, name: string): Promise<void> {
  await chooseToolMenuItem(page, 'ファイルのほかの操作', name);
}

async function chooseComponentAction(page: Page, name: string): Promise<void> {
  await chooseToolMenuItem(page, '組む', name);
}

async function chooseMateAction(page: Page, name: string): Promise<void> {
  await chooseToolMenuItem(page, '合わせる', name);
}

async function chooseTreeComponentAction(page: Page, index: number, name: string): Promise<void> {
  await componentMoreButtons(page).nth(index).click();
  const item = page.locator('.pcad-tree__menu').getByRole('menuitem', { name, exact: true });
  await expect(item).toBeVisible();
  await item.click();
}

async function selectComponent(page: Page, index: number): Promise<void> {
  const row = componentRows(page).nth(index);
  await row.click();
  await expect(row).toHaveAttribute('aria-pressed', 'true');
}

async function placeQueuedPart(page: Page, sources: readonly string[], beforePlacement?: (dialog: Locator) => Promise<void>): Promise<void> {
  await chooseToolMenuItem(page, '組む', '部品を置く');
  const dialog = page.getByRole('dialog', { name: '部品を置く位置' });
  await expect(dialog).toBeVisible();
  await beforePlacement?.(dialog);
  await fillPlacementPosition(dialog, sources);
  const token = await beginRecompute(page);
  await placementPoseField(dialog, 'position', 'x').press('Enter');
  await expect(dialog).toHaveCount(0);
  await waitForRecompute(page, token);
}

async function createOriginMate(
  page: Page,
  kind: '一致' | '距離',
  element: '選択部品の原点' | 'Z軸',
  source?: string,
  expectedOutcome: 'success' | 'failed' = 'success',
): Promise<void> {
  await chooseMateAction(page, kind);
  const dialog = page.getByRole('dialog', { name: '合致を作る' });
  await expect(dialog).toBeVisible();
  for (const index of [0, 1]) {
    await selectComponent(page, index);
    const originButton = dialog.getByRole('button', { name: element, exact: true });
    const layer = await originButton.evaluate((button) => {
      const rect = button.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      const panel = button.closest<HTMLElement>('[role="dialog"]');
      const canvas = document.querySelector<HTMLElement>('.pcad-viewport__canvas');
      return {
        hit: hit instanceof HTMLElement ? `${hit.tagName}.${hit.className}` : String(hit),
        hitInsidePanel: panel !== null && hit !== null && panel.contains(hit),
        panelZ: panel === null ? null : getComputedStyle(panel).zIndex,
        panelPointerEvents: panel === null ? null : getComputedStyle(panel).pointerEvents,
        canvasZ: canvas === null ? null : getComputedStyle(canvas).zIndex,
        buttonRect: [rect.left, rect.top, rect.width, rect.height],
        panelRect: panel === null ? null : (() => {
          const value = panel.getBoundingClientRect();
          return [value.left, value.top, value.width, value.height];
        })(),
      };
    });
    expect(layer.hitInsidePanel, JSON.stringify(layer)).toBe(true);
    await originButton.click();
  }
  if (source !== undefined) await dialog.getByTitle(uiMessage('assembly', 'assembly.guide.mateDistance'), { exact: true }).fill(source);
  const token = await beginRecompute(page);
  await dialog.getByRole('button', { name: '合致を作る', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await waitForRecomputeOutcome(page, token, expectedOutcome);
}

async function openAssemblyFixture(
  page: Page,
  bytes: Uint8Array,
  expectedOutcome: 'success' | 'failed' = 'success',
): Promise<void> {
  await installAssemblyFileGateway(page, { documents: [{ name: 'fixture.pcada', bytes }] });
  const token = await beginRecompute(page);
  await fileAction(page, '開く').click();
  await waitForRecomputeOutcome(page, token, expectedOutcome);
  await expect(page.locator('.pcad-shell')).toHaveAttribute('data-document-kind', 'assembly');
}

function collectBrowserErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

async function expectFixedPartMenuInView(page: Page, menu: Locator): Promise<void> {
  const reason = menu.locator('#assembly-refresh-source-reason');
  await expect(menu.getByRole('menuitem', { name: '固定を外す' })).toBeVisible();
  await expect(reason).not.toHaveText('');
  await expect(menu).toBeInViewport({ ratio: 1 });
  await expect(reason).toBeInViewport({ ratio: 1 });
  await expect.poll(() => reason.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await expect.poll(() => menu.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
}

test('固定部品の一覧と理由が1280×720の四隅に収まり、低い画面でも項目へ移動できる', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 720 });
  await disableFilePickers(page);
  await page.goto('/');
  await openAssemblyFixture(page, await twoBoxAssemblyFile());
  // 行は位置でなく部品の id で選ぶ(twoBoxAssemblyFile の 1 つ目 component-1 が固定。assemblyTreeRows.ts の鍵 `component:<id>`)。
  const row = page.locator('.pcad-tree__row[data-name-search-key="component:component-1"]');
  const more = row.locator('.pcad-tree__more');
  const menu = page.locator('.pcad-tree__menu[role="menu"]');
  await row.locator('.pcad-tree__select').click({ button: 'right' });
  await expectFixedPartMenuInView(page, menu);
  // 右クリックで開いた一覧も、Esc で閉じると焦点は行の ⋮ へ戻る(AssemblyTree.tsx の menuTriggerRef)。
  await expect(more).toBeFocused();
  await more.click();
  await expectFixedPartMenuInView(page, menu);
  await expect(more).toBeFocused();
  for (const [clientX, clientY] of [[2, 2], [1278, 2], [2, 718], [1278, 718]] as const) {
    await row.dispatchEvent('contextmenu', { button: 2, clientX, clientY, bubbles: true, cancelable: true });
    await expectFixedPartMenuInView(page, menu);
  }
  // 一覧の外を押すと閉じるだけで、押した操作(1 つ目の部品を選ぶ)はそのまま通る。一覧は 2 つ目の行で開く: 右クリックの点の 4px
  // 下に置かれる(draggableWindow.ts の placeBesideAnchor)ので、上の 1 つ目の行は一覧に覆われない(押した先が一覧でない)。
  const firstSelect = row.locator('.pcad-tree__select');
  const secondSelect = page.locator('.pcad-tree__row[data-name-search-key="component:component-2"] .pcad-tree__select');
  await secondSelect.click({ button: 'right' });
  await expect(menu).toBeVisible();
  await expect(secondSelect).toHaveAttribute('aria-pressed', 'true');
  const first = await rectangle(firstSelect);
  await expect.poll(async () => (await rectangle(menu)).y, '一覧の上端が 1 つ目の行の選ぶ釦の下端より下').toBeGreaterThan(first.y + first.height);
  await firstSelect.click();
  await expect(menu).toHaveCount(0);
  await expect(firstSelect).toHaveAttribute('aria-pressed', 'true');
  await expect(secondSelect).toHaveAttribute('aria-pressed', 'false');
  // 既存のドラッグ: 一覧と同じ寄せの仕組み(draggableWindowLayout.ts の attachViewportFit)を使う動かせる窓は、見出しで
  // 右下・左上へ動き、どちらでも画面と作図領域の内側に残る。
  await chooseToolMenuItem(page, '組む', '規格部品');
  const picker = page.getByRole('dialog', { name: uiMessage('assembly', 'assembly.standardPart.title'), exact: true });
  await expect(picker).toBeVisible();
  await dragHeading(page, picker, 2000, 2000);
  await expectContained(picker);
  const lowerRight = await rectangle(picker);
  await dragHeading(page, picker, -2000, -2000);
  await expectContained(picker);
  expect((await rectangle(picker)).x).toBeLessThan(lowerRight.x);
  await picker.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.close'), exact: true }).click();
  await expect(picker).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 160 });
  await row.dispatchEvent('contextmenu', { button: 2, clientX: 1278, clientY: 158, bubbles: true, cancelable: true });
  await expect(menu).toBeInViewport({ ratio: 1 });
  await expect.poll(() => menu.evaluate(element => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
  await page.keyboard.press('End');
  await expect(menu.getByRole('menuitem').last()).toBeFocused();
  await expect.poll(() => menu.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  expect(errors).toEqual([]);
});

async function undoAndWait(page: Page): Promise<void> {
  const token = await beginRecompute(page);
  await page.getByRole('button', { name: '元に戻す', exact: true }).click();
  await waitForRecompute(page, token);
  await expect(page.locator('.pcad-tree__select[aria-pressed="true"]')).toHaveCount(0);
}

async function redoAndWait(page: Page): Promise<void> {
  const token = await beginRecompute(page);
  await page.getByRole('button', { name: 'やり直す', exact: true }).click();
  await waitForRecompute(page, token);
  await expect(page.locator('.pcad-tree__select[aria-pressed="true"]')).toHaveCount(0);
}

/** 検査専用の口 window.pcadViewportWorkers(viewportCanvasDiagnostics.ts。作業員の層の view())が返す、描いている作業員と描けなかった作業員。 */
interface WorkerFiguresView {
  readonly drawn: readonly { readonly id: string; readonly preview: boolean }[];
  readonly refused: readonly { readonly id: string; readonly reason: string }[];
}

async function workerFiguresView(page: Page): Promise<WorkerFiguresView> {
  return page.evaluate(() => {
    const read: unknown = Reflect.get(window, 'pcadViewportWorkers');
    const value: unknown = typeof read === 'function' ? read() : null;
    if (value === null || typeof value !== 'object') throw new Error('検査専用の口 pcadViewportWorkers が見つかりません。');
    const field = (entry: unknown, name: string): unknown =>
      entry !== null && typeof entry === 'object' ? Reflect.get(entry, name) : undefined;
    const drawn: unknown = Reflect.get(value, 'drawn');
    const refused: unknown = Reflect.get(value, 'refused');
    if (!Array.isArray(drawn) || !Array.isArray(refused)) throw new Error('pcadViewportWorkers の欄の型が違います。');
    return {
      drawn: drawn.map((entry: unknown) => {
        const id = field(entry, 'id'), preview = field(entry, 'preview');
        if (typeof id !== 'string' || typeof preview !== 'boolean') throw new Error('pcadViewportWorkers の drawn の型が違います。');
        return { id, preview };
      }),
      refused: refused.map((entry: unknown) => {
        const id = field(entry, 'id'), reason = field(entry, 'reason');
        if (typeof id !== 'string' || typeof reason !== 'string') throw new Error('pcadViewportWorkers の refused の型が違います。');
        return { id, reason };
      }),
    };
  });
}

test.describe('P7 アセンブリの配置と基本操作', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test.afterEach(async ({ page }) => { await resetAssemblyFileGateway(page); });

  test('組立で作る空の部品を取り消し、確定した配置を元に戻してやり直す', async ({ page }) => {
    await page.goto('/');
    await startNewAssemblyCapture(page);
    await installAssemblyFileGateway(page, { parts: [{ fileName: '箱.pcad', bytes: boxPartFile() }] });
    await placeQueuedPart(page, ['', '', '']);
    const rows = componentRows(page);
    await expect(rows).toHaveCount(1);

    await chooseComponentAction(page, '部品を作る');
    const dialog = page.getByRole('dialog', { name: '部品を置く位置' });
    await expect(dialog).toBeVisible();
    await expectPlacementPoseLabels(dialog);
    const x = placementPoseField(dialog, 'position', 'x');
    await expect(x).toHaveValue('0');
    await x.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(rows).toHaveCount(1);

    await chooseComponentAction(page, '部品を作る');
    await expect(dialog).toBeVisible();
    await commitPlacePartDialog(page, dialog);
    await expect(rows).toHaveCount(2);
    const created = rows.filter({ hasText: '部品1:1' });
    await expect(created).toHaveAttribute('aria-pressed', 'true');
    await undoAndWait(page);
    await expect(rows).toHaveCount(1);
    await expect(created).toHaveCount(0);
    await redoAndWait(page);
    await expect(rows).toHaveCount(2);
    await expect(created).toHaveCount(1);
  });

  test('空状態、原点・式配置、各Undo、保存往復、見分けられる同じ箱50個', async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('pageerror', (error) => errors.push(error.message));
    const markPhase = watchPreviewLoadFailure(page, testInfo, 'assembly-50-parts');
    await disableFilePickers(page);
    const box = boxPartFile();
    const distinctAssembly = await distinctFiftyPartAssemblyFile();

    markPhase('navigation');
    await page.goto('/');
    markPhase('operation');
    // 手組みのpcadaを使わず、製品のファイルメニューから空のアセンブリを始める。
    const newAssemblyToken = await beginRecompute(page);
    await chooseFileMenu(page, '新しいアセンブリ');
    await waitForRecompute(page, newAssemblyToken);
    await expect(page.locator('.pcad-shell')).toHaveAttribute('data-document-kind', 'assembly');
    await expect(page.locator('.pcad-viewport__empty-state')).toContainText('部品を置いて');
    await expect(componentRows(page)).toHaveCount(0);

    // 計画書どおり検査内で作った部品をfileGatewayへ並べ、製品の「部品を置く」を50回通す。
    await installAssemblyFileGateway(page, {
      parts: Array.from({ length: 50 }, () => ({ fileName: '箱.pcad', bytes: box })),
    });

    await placeQueuedPart(page, ['', '', '']);
    await expect(componentRows(page)).toHaveCount(1);
    await undoAndWait(page);
    await expect(componentRows(page)).toHaveCount(0);
    await redoAndWait(page);
    await expect(componentRows(page)).toHaveCount(1);

    await placeQueuedPart(page, ['10*2', '', '']);
    await expect(componentRows(page)).toHaveCount(2);
    await selectComponent(page, 1);

    let token = await beginRecompute(page);
    await chooseComponentAction(page, '固定する');
    await waitForRecompute(page, token);
    await expect(page.locator('.pcad-tree__badge', { hasText: '固定' })).toHaveCount(2);
    await undoAndWait(page);
    await expect(page.locator('.pcad-tree__badge', { hasText: '固定' })).toHaveCount(1);
    await redoAndWait(page);
    await expect(page.locator('.pcad-tree__badge', { hasText: '固定' })).toHaveCount(2);

    // Undo/Redoは選択を消すため、次の操作前に毎回対象を明示的に選び直す。
    await selectComponent(page, 1);
    token = await beginRecompute(page);
    await chooseTreeComponentAction(page, 1, '画面から隠す');
    await waitForRecompute(page, token);
    await expect(page.locator('.pcad-tree__badge', { hasText: '非表示' })).toHaveCount(1);
    await undoAndWait(page);
    await expect(page.locator('.pcad-tree__badge', { hasText: '非表示' })).toHaveCount(0);
    await redoAndWait(page);
    await expect(page.locator('.pcad-tree__badge', { hasText: '非表示' })).toHaveCount(1);

    // 複製・削除は行へ平置きされず、対象行の「⋮」メニューからだけ実行できる。
    await expect(page.locator('.pcad-tree__row--child').getByRole('button', { name: '複製する' })).toHaveCount(0);
    await expect(page.locator('.pcad-tree__row--child').getByRole('button', { name: '削除する' })).toHaveCount(0);
    await selectComponent(page, 1);
    token = await beginRecompute(page);
    await chooseTreeComponentAction(page, 1, '複製する');
    await waitForRecompute(page, token);
    await expect(componentRows(page)).toHaveCount(3);
    await undoAndWait(page);
    await expect(componentRows(page)).toHaveCount(2);
    await redoAndWait(page);
    await expect(componentRows(page)).toHaveCount(3);

    await selectComponent(page, 1);
    const removedName = await componentRows(page).nth(1).locator('.pcad-tree__label').innerText();
    token = await beginRecompute(page);
    await chooseTreeComponentAction(page, 1, '削除する');
    await waitForRecompute(page, token);
    await expect(componentRows(page)).toHaveCount(2);
    await expect(page.locator('.pcad-tree__children').getByText(removedName, { exact: true })).toHaveCount(0);
    await expect(page.locator('.pcad-tree__select[aria-pressed="true"]')).toHaveCount(0);
    await undoAndWait(page);
    await expect(componentRows(page)).toHaveCount(3);
    await expect(page.locator('.pcad-tree__children').getByText(removedName, { exact: true })).toHaveCount(1);
    await redoAndWait(page);
    await expect(componentRows(page)).toHaveCount(2);
    await expect(page.locator('.pcad-tree__children').getByText(removedName, { exact: true })).toHaveCount(0);

    /*
     * 24mm格子から初期2箱(中心0と20)へ24mm未満になる点を除き、先頭48点を使う。
     * 追加箱どうしは4mm以上離れ、初期箱と追加箱も重ならない。初期2箱だけは
     * 原点と20mm式配置なので面が接するが、式検査を保ったまま撮影範囲を小さくできる。
     */
    const gridPositions: [number, number][] = [];
    for (const y of [-72, -48, -24, 0, 24, 48, 72]) {
      for (const x of [-84, -60, -36, -12, 12, 36, 60, 84]) {
        const distanceFromOrigin = Math.hypot(x, y);
        const distanceFromExpressionBox = Math.hypot(x - 20, y);
        if (distanceFromOrigin >= 24 && distanceFromExpressionBox >= 24) {
          gridPositions.push([x, y]);
        }
      }
    }
    const additionalPositions = gridPositions.slice(0, 48);
    expect(additionalPositions).toHaveLength(48);
    for (const [x, y] of additionalPositions) {
      await placeQueuedPart(page, [String(x), String(y), '']);
    }
    await expect(componentRows(page)).toHaveCount(50);
    const fps = await measureViewportFps(page);
    console.log(`[実測] アセンブリ50個のビューポート: ${fps.fps.toFixed(1)} fps (${fps.completedRenders}描画/${fps.elapsedMs.toFixed(1)}ms、60推奨)`);
    reportViewportRate(fps.fps, 'アセンブリ50部品');
    const beforeHome = await readViewportRenderStats(page);
    await page.getByRole('button', { name: 'ホーム視点', exact: true }).click();
    await expect.poll(async () => (await readViewportRenderStats(page)).completedRenders)
      .toBeGreaterThan(beforeHome.completedRenders);
    await testInfo.attach('assembly-50-distinct-boxes', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });

    // ここから先は保存・OSファイル選択の実経路へ戻す。
    await resetAssemblyFileGateway(page);
    const downloadPromise = page.waitForEvent('download');
    await fileAction(page, '保存').click();
    const savedPath = testInfo.outputPath('assembly.pcada');
    await (await downloadPromise).saveAs(savedPath);
    expect(statSync(savedPath).size).toBeGreaterThan(0);

    const reopenChooser = page.waitForEvent('filechooser');
    await fileAction(page, '開く').click();
    const reopenToken = await beginRecompute(page);
    await (await reopenChooser).setFiles(savedPath);
    await waitForRecompute(page, reopenToken);
    await expect(componentRows(page)).toHaveCount(50);
    await installAssemblyFileGateway(page, {
      documents: [{ name: '異なる10種50個.pcada', bytes: distinctAssembly }],
    });
    const beforeDistinctRender = await readViewportRenderStats(page);
    const distinctStartedAt = await page.evaluate(() => performance.now());
    const distinctToken = await beginRecompute(page);
    await fileAction(page, '開く').click();
    try {
      await waitForRecompute(page, distinctToken);
    } catch (error: unknown) {
      try {
        const diagnostics = await page.evaluate(() => {
          const read = (name: string): unknown => {
            const value: unknown = Reflect.get(window, name);
            return typeof value === 'function' ? (value as () => unknown)() : null;
          };
          return { gates: read('pcadAssemblyRecomputeGates'), timings: read('pcadAssemblyLoadTimings') };
        });
        await testInfo.attach('assembly-recompute-failure-diagnostics', {
          body: JSON.stringify({ diagnostics, browserErrors: errors }, null, 2),
          contentType: 'application/json',
        });
      } catch (diagnosticError: unknown) {
        console.warn('assembly failure diagnostics unavailable', diagnosticError);
      }
      throw error;
    }
    await expect(componentRows(page)).toHaveCount(50);
    await expect.poll(async () => (await readViewportRenderStats(page)).completedRenders)
      .toBeGreaterThan(beforeDistinctRender.completedRenders);
    const distinctElapsed = await page.evaluate((startedAt) => performance.now() - startedAt, distinctStartedAt);
    console.log(`[実測] 異なる部品10種・合計50個を開いて描画: ${distinctElapsed.toFixed(1)} ms (改善目標5000ms)`);
    reportDuration(distinctElapsed, 5_000, '異なる10種50部品を開いて描画');
    markPhase('assertion');
    expect(new Set((await readAssemblyStats(page)).components.map((component) => component.sourceRef)).size).toBe(10);
    expect(errors).toEqual([]);
  });

  test('(a) 部品2つを置いて合致し、干渉の赤表示・分解図・部品表まで通せる', async ({ page }, info) => {
    const errors = collectBrowserErrors(page);
    await disableFilePickers(page);
    await page.goto('/');
    const token = await beginRecompute(page);
    await chooseFileMenu(page, '新しいアセンブリ');
    await waitForRecompute(page, token);
    const box = boxPartFile();
    await installAssemblyFileGateway(page, { parts: [
      { fileName: '箱.pcad', bytes: box }, { fileName: '箱.pcad', bytes: box },
    ] });
    await placeQueuedPart(page, ['', '', '']);
    await placeQueuedPart(page, ['40', '', ''], async (dialog) => {
      const pick = dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.placePoint.fileLabel'), exact: true });
      await pick.click();
      await expect(pick).toHaveAttribute('aria-pressed', 'true');
      const open = dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.placeAngle.open'), exact: true });
      await open.click();
      const title = uiMessage('assembly', 'assembly.placeAngle.title');
      const angle = page.getByRole('dialog', { name: title, exact: true });
      await expect(angle.getByRole('textbox')).toBeFocused();
      const cancel = angle.getByRole('button', { name: uiMessage('assembly', 'assembly.placeAngle.cancel'), exact: true });
      await expectRecordedFloatingEnd(angle, 'placement-angle', title, cancel);
      await cancel.click();
      await expect(angle).toHaveCount(0);
      await expect(open).toBeFocused();
      await pick.click();
      await expect(pick).toHaveAttribute('aria-pressed', 'false');
    });
    await expect(componentRows(page)).toHaveCount(2);
    await createOriginMate(page, '一致', '選択部品の原点');

    const beforeInterferenceRender = await readViewportRenderStats(page);
    await page.getByRole('group', { name: '組む' })
      .getByRole('button', { name: '干渉を調べる', exact: true }).click();
    const interferenceRow = page.locator('.pcad-interference__row').first();
    await expect(interferenceRow).toBeVisible();
    await interferenceRow.click();
    await expect(interferenceRow).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => (await readAssemblyStats(page)).interferenceSelectedKey).not.toBeNull();
    await expect.poll(async () => (await readViewportRenderStats(page)).completedRenders)
      .toBeGreaterThan(beforeInterferenceRender.completedRenders);

    await selectComponent(page, 1);
    await page.getByRole('group', { name: '組む' })
      .getByRole('button', { name: '分解図', exact: true }).click();
    const explode = page.getByRole('dialog', { name: '分解ステップを作る' });
    await expect(explode).toBeVisible();
    const explodeToken = await beginRecompute(page);
    await explode.locator('input.pcad-field__input').press('Enter');
    await waitForRecompute(page, explodeToken);
    await expect(treeSectionRows(page, '分解ステップ')).toHaveCount(1);

    await page.getByRole('group', { name: '組む' })
      .getByRole('button', { name: '部品表', exact: true }).click();
    const bomRow = page.locator('.pcad-bom__table tbody tr');
    await expect(bomRow).toHaveCount(1);
    await expect(bomRow.locator('td').nth(2)).toHaveText('2');
    const closeInterference = page.locator('.pcad-interference__close');
    if (await closeInterference.isVisible()) await closeInterference.click();
    await measureExistingFloatingDocument(page, info, 'assembly');
    expect(errors).toEqual([]);
  });

  test('(b) 固定した部品は動かず、もう1つだけが距離合致で動く', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await disableFilePickers(page);
    const fixture = await twoBoxAssemblyFile(50);
    await page.goto('/');
    await openAssemblyFixture(page, fixture);
    const before = await readAssemblyStats(page);
    await createOriginMate(page, '距離', '選択部品の原点', '10');
    const after = await readAssemblyStats(page);
    expect(before.components[0]?.fixed).toBe(true);
    expect(before.components[1]?.fixed).toBe(false);
    expect(after.components[0]?.resolved).toEqual(before.components[0]?.resolved);
    expect(after.components[1]?.resolved).not.toEqual(before.components[1]?.resolved);
    const fixed = after.components[0]?.resolved?.position;
    const moved = after.components[1]?.resolved?.position;
    if (fixed === undefined || moved === undefined) throw new Error('合致後の配置を取得できません。');
    expect(Math.hypot(moved[0] - fixed[0], moved[1] - fixed[1], moved[2] - fixed[2])).toBeCloseTo(10, 5);
    expect(errors).toEqual([]);
  });

  test('(c) 矛盾する合致を足すと原因の合致が木とプロパティで指される', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await disableFilePickers(page);
    const fixture = await twoBoxAssemblyFile(40);
    await page.goto('/');
    await openAssemblyFixture(page, fixture);
    await createOriginMate(page, '一致', '選択部品の原点');
    await createOriginMate(page, '距離', '選択部品の原点', '10', 'failed');
    const diagnosis = (await readAssemblyStats(page)).diagnosis;
    expect(diagnosis?.converged).toBe(false);
    expect(diagnosis?.provenConflictMateIds).toEqual([]);
    expect(diagnosis?.suspectedConflictMateIds).toContain('mate-2');
    const secondMate = treeSectionRows(page, '合致').nth(1);
    await expect(secondMate.locator('.pcad-tree__badge')).toContainText('両立を確認できません');
    await secondMate.locator('.pcad-tree__select').click();
    await expect(page.locator('.pcad-property-list')).toContainText('両立を確認できません');
    expect(errors).toEqual([]);
  });

  test('(f) 部品を差し替える前に不一致を予告し、確定後も合致2本を保つ', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await disableFilePickers(page);
    const fixture = await replacementAssemblyFile();
    const replacement = spherePartFile('差し替え球');
    await page.goto('/');
    await openAssemblyFixture(page, fixture, 'failed');
    const before = await readAssemblyStats(page);
    await installAssemblyFileGateway(page, { parts: [{ fileName: '差し替え球.pcad', bytes: replacement }] });
    await selectComponent(page, 0);
    const label = uiMessage('assembly', 'assembly.tool.replacePart');
    const confirmLabel = uiMessage('assembly', 'assembly.replace.confirm');
    expect(label).toBe('差し替え');
    expect(confirmLabel).toBe('差し替え');
    await chooseComponentAction(page, label);
    const preview = page.getByRole('dialog', { name: label, exact: true });
    await expect(preview).toContainText('合致 2 本のうち 1 本');
    const token = await beginRecompute(page);
    await preview.getByRole('button', { name: confirmLabel, exact: true }).click();
    await waitForRecomputeOutcome(page, token, 'failed');
    const after = await readAssemblyStats(page);
    expect(after.mateIds).toEqual(['mate-1', 'mate-2']);
    expect(after.components[0]?.sourceRef).not.toBe(before.components[0]?.sourceRef);
    await expect(treeSectionRows(page, '合致')).toHaveCount(2);
    const validMate = treeSectionRows(page, '合致').first();
    await validMate.locator('.pcad-tree__select').click();
    await expect(page.locator('.pcad-property-list')).toContainText('解決済み');
    expect(errors).toEqual([]);
  });

  // X-05: ツールバーの「アセンブリ／部品」のタブ。Firefox の組でも 1 回流す(焦点・押下の検査)。
  // 1280 px は 1 つの釦(DocumentModeTabs.tsx の document-mode-toggle。名前は今のモードと、押した時の説明)、
  // 1440 px は従来の 2 つの札(document-mode-assembly・document-mode-part)で、今のモードだけが押された状態(appShell.css の 1299px の境)。
  test('(g) タブ 1 回で選んだ部品を組立の中で直して押し出しを開き、もう 1 回で組立へ戻ってすみ肉溶接を開く', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await disableFilePickers(page);
    await page.goto('/');
    const token = await beginRecompute(page);
    await chooseFileMenu(page, '新しいアセンブリ');
    await waitForRecompute(page, token);
    // すみ肉溶接は抑制していない部品が 2 つ要る(assemblyToolActions.ts の filletWeld の準備)。2 つ目は別の中身の球にする
    // (同じ箱を 2 つ置くと部品を共有し、組立の中で直すのを断られる: partEditActions.ts の targetPartShared)。
    await installAssemblyFileGateway(page, { parts: [
      { fileName: '箱.pcad', bytes: boxPartFile() }, { fileName: '球.pcad', bytes: spherePartFile() },
    ] });
    await placeQueuedPart(page, ['', '', '']);
    await placeQueuedPart(page, ['40', '', '']);
    await expect(componentRows(page)).toHaveCount(2);
    await page.setViewportSize({ width: 1280, height: 900 });
    const toggle = page.getByTestId('document-mode-toggle');
    const endButton = page.getByRole('button', { name: uiMessage('assembly', 'assembly.partEdit.end'), exact: true });
    await expect(toggle).toHaveAttribute('data-current-mode', 'assembly');
    await expect(toggle).toHaveAccessibleName(new RegExp(uiMessage('assembly', 'assembly.mode'), 'u'));
    const box = await toggle.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(24);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(24);
    expect((box?.x ?? 1280) + (box?.width ?? 1)).toBeLessThanOrEqual(1280);
    // 1280 px で見えるモードの釦は 1 つだけ。名前は今のモード(アセンブリ)と、押した時の説明(部品へ移る)。
    const modeButtons = page.locator('.pcad-toolbar__modes').getByRole('button');
    const assemblyTab = page.getByTestId('document-mode-assembly');
    const partTab = page.getByTestId('document-mode-part');
    await expect(modeButtons).toHaveCount(1);
    await expect(toggle).toHaveAccessibleName(
      `${uiMessage('assembly', 'assembly.mode')}. ${uiMessage('assemblyRefusal', 'assembly.modeTabs.partTooltip')}`);

    // 「部品」の 1 回で、選んだ箱を組立の中で直し始める(形の計算が終わるまでは aria-disabled で、押すのを待つ)。
    await selectComponent(page, 0);
    await waitForSettledRecompute(page);
    await expect(toggle).toBeEnabled();
    // 1440 px では従来の 2 つの札。今のモードの「アセンブリ」だけが押された状態で、部品を選んだので「部品」も押せる。1 つの釦は出ない。
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(modeButtons).toHaveCount(2);
    await expect(toggle).toBeHidden();
    await expect(assemblyTab).toHaveAttribute('aria-pressed', 'true');
    await expect(partTab).toHaveAttribute('aria-pressed', 'false');
    await expect(partTab).toBeEnabled();
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(modeButtons).toHaveCount(1);
    await toggle.press('Enter');
    await expect(toggle).toHaveAttribute('data-current-mode', 'part');
    await expect(toggle).toHaveAccessibleName(new RegExp(uiMessage('assemblyRefusal', 'assembly.modeTabs.part'), 'u'));
    await expect(toggle).toHaveAccessibleName(
      `${uiMessage('assemblyRefusal', 'assembly.modeTabs.part')}. ${uiMessage('assemblyRefusal', 'assembly.modeTabs.assemblyTooltip')}`);
    await expect(endButton).toBeVisible();
    await expect(page.locator('.pcad-shell')).toHaveAttribute('data-document-kind', 'part');
    // The imported primitive has no sketch face. Prepare the ordinary extrusion input in the active part.
    await drawRectangle(page, ['0', '0'], ['10', '10']);
    const faceToken = await beginRecompute(page);
    await makeFace(page, ['線分1', '線分2', '線分3', '線分4']);
    await waitForRecompute(page, faceToken);
    const face = treeRow(page, '面1');
    await expect(face).toBeVisible();
    await face.click();
    await chooseToolMenuItem(page, '作る', '押し出し');
    await expect(page.locator('.pcad-popover__title')).toHaveText('押し出す');
    await page.locator('.pcad-popover input.pcad-field__input').first().press('Escape');
    await expect(page.locator('.pcad-popover')).toHaveCount(0);
    // 部品のモードの 1440 px: 2 つの札のうち「部品」だけが押された状態で、「アセンブリ」は押せる。1 つの釦は出ない。
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(toggle).toBeHidden();
    await expect(assemblyTab).toBeVisible();
    await expect(partTab).toBeVisible();
    await expect(partTab).toHaveAttribute('aria-pressed', 'true');
    await expect(assemblyTab).toHaveAttribute('aria-pressed', 'false');
    await expect(assemblyTab).toBeEnabled();
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(toggle).toBeVisible();

    // 「アセンブリ」の 1 回で組立へ戻り(直した部品を選んだまま)、組立の道具のすみ肉溶接を開く。
    await toggle.click();
    await expect(toggle).toHaveAttribute('data-current-mode', 'assembly');
    await expect(endButton).toHaveCount(0);
    await expect(page.locator('.pcad-shell')).toHaveAttribute('data-document-kind', 'assembly');
    await expect(componentRows(page).first()).toHaveAttribute('aria-pressed', 'true');
    await waitForSettledRecompute(page);
    const weldTitle = uiMessage('assembly', 'assembly.filletWeld.title');
    await chooseComponentAction(page, weldTitle);
    const weld = page.getByRole('dialog', { name: weldTitle, exact: true });
    await expect(weld).toBeVisible();
    await weld.getByTestId('fillet-weld-leg-second').press('Escape');
    await expect(weld).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('(h) 作業員の窓を開くと予告を、置くと作業員を 3D の画面に描き、描けなかった作業員と知らせは無い(X-12)', async ({ page }) => {
    // 描いたかは画素ではなく検査専用の口(workerFiguresView)で読む。窓を開くと既定の姿勢の予告 worker-preview を描き
    // (workerFigureViews.ts)、「置く」で worker-1 を描いて窓を閉じる(workerPoseActions.ts の commitWorkerPose)。
    const errors = collectBrowserErrors(page);
    await disableFilePickers(page);
    await page.goto('/');
    const token = await beginRecompute(page);
    await chooseFileMenu(page, '新しいアセンブリ');
    await waitForRecompute(page, token);
    await expect(page.locator('.pcad-shell')).toHaveAttribute('data-document-kind', 'assembly');
    await expect.poll(() => workerFiguresView(page)).toEqual({ drawn: [], refused: [] });

    const title = uiMessage('assembly', 'assembly.worker.title');
    await chooseComponentAction(page, title);
    const dialog = page.getByRole('dialog', { name: title, exact: true });
    await expect(dialog).toBeVisible();
    await expect.poll(() => workerFiguresView(page)).toEqual({ drawn: [{ id: 'worker-preview', preview: true }], refused: [] });

    await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.place.commit'), exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => workerFiguresView(page)).toEqual({ drawn: [{ id: 'worker-1', preview: false }], refused: [] });
    // 描けなかった時の知らせ(状態の行。assemblyPlacementNotices.ts)の、人数より前の文が出ていない。
    const refusalLead = uiMessage('assemblyRefusal', 'assembly.worker.refusal.gpuBudget').split('{count}')[0];
    await expect(page.getByText(refusalLead)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('ファイル口の登録が遅れて現れても、実際に現れるまで待ってから使う', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    const fixture = await twoBoxAssemblyFile(40);
    await page.goto('/');
    await waitForRecompute(page);
    // 実際に登録済みの本物の口を一旦外し、smoke.spec.ts の pcadRecomputeStats 遅延確認
    // (計算状態の読取り口が遅れて現れても...)と同じ考え方で250ms後に戻す。
    // 固定秒数のsleepや偽物の関数で代用しない。
    await page.evaluate(() => {
      const install = window.pcadSetFileGateway;
      if (install === undefined) throw new Error('検査専用の口 pcadSetFileGateway が見つかりません。');
      delete window.pcadSetFileGateway;
      setTimeout(() => { window.pcadSetFileGateway = install; }, 250);
    });
    await openAssemblyFixture(page, fixture);
    await expect(componentRows(page)).toHaveCount(2);
    expect(errors).toEqual([]);
  });

  test('ファイル口が現れないまま待ち上限に達すると、理由つきで失敗する', async ({ page }) => {
    await page.goto('/');
    await waitForRecompute(page);
    // 登録済みの本物の口を外したまま戻さない(未登録のまま)。
    await page.evaluate(() => { delete window.pcadSetFileGateway; });
    const box = boxPartFile();
    const startedAtMs = Date.now();
    await expect(installAssemblyFileGateway(page, { parts: [{ fileName: '箱.pcad', bytes: box }] }))
      .rejects.toThrow(/pcadSetFileGateway.*15秒/);
    expect(Date.now() - startedAtMs).toBeGreaterThanOrEqual(14_000);
  });
});
