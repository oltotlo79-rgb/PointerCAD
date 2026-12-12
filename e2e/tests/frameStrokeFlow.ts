/// <reference lib="dom" />
import { writeFile } from 'node:fs/promises';
import { expect, test as base, type ElectronApplication, type Locator, type Page, type TestInfo } from '@playwright/test';
import { choice, expectPreviewLengths, openFramePicker, startAssembly } from './aluminumFrameCatalogFlow.js';
import { chooseToolMenuItem, readAssemblyStats, twoBoxAssemblyFile, showStandardPartFields } from './assemblyTestSupport.js';
import { clickWorldPointChecked, componentRows, goHome } from './boltedJointTestSupport.js';
import { fieldByMessageKey } from './fieldByLabel.js';
import { beginRecompute, waitForRecompute } from './recompute.js';
import { openSaveFlowFile, saveFlowFile } from './saveResponsivenessFlow.js';
import { uiMessage, uiMessagePattern } from './uiMessages.js';

/*
 * E-08 一筆書きの配置: フレームの一括配置の窓で線の決め方を「3D の画面で点を打つ」にし、3D の画面で箱の上の面の頂点を順に押す。
 * 頂点の世界の座標は、同じ窓の「選んだ部品のまっすぐな辺から」の一覧の中点から読む(上の面の 4 辺の中点の X・Y の最小と最大が、
 * 上の面の頂点の X・Y。箱は 1 辺 20 mm〔既定の箱の大きさ〕)。
 * 等角の視点では、上の面の右手前の頂点は下の面の左奥の頂点と画面で重なる(頂点の当たりは深度を見ない)ので押さない。
 * 押すのは左手前 A・左奥 D・右奥 C の 3 つで、線 A→D(Y の向きに 20)と D→C(X の向きに 20)になる(手で解いた値)。
 */
type Point = readonly [number, number, number];

export function frameLayout(page: Page, dialog: Locator): Locator {
  return dialog.locator('details').filter({
    has: page.locator('summary', { hasText: uiMessagePattern('catalog', 'catalog.frameLayout.title') }),
  });
}

/** 辺の一覧(「中点 (x, y, z)」で終わる行)から、上の面の頂点 A(左手前)・D(左奥)・C(右奥)を読む。 */
export async function topCorners(layout: Locator): Promise<{ readonly a: Point; readonly d: Point; readonly c: Point }> {
  await choice(layout, 'catalog', 'catalog.frameLayout.source').selectOption('edges');
  await layout.getByRole('button', { name: uiMessage('catalog', 'catalog.frameLayout.loadEdges'), exact: true }).click();
  await expect(layout.getByRole('checkbox')).toHaveCount(12);
  const midpoints = (await layout.locator('li').allInnerTexts()).map((text): Point => {
    const match = /\(([-0-9.]+),\s*([-0-9.]+),\s*([-0-9.]+)\)\s*$/u.exec(text);
    return [Number(match?.[1]), Number(match?.[2]), Number(match?.[3])];
  });
  const z = Math.max(...midpoints.map(point => point[2]));
  const top = midpoints.filter(point => point[2] === z);
  expect(top).toHaveLength(4);
  const xs = top.map(point => point[0]), ys = top.map(point => point[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  expect([x1 - x0, y1 - y0]).toEqual([20, 20]);
  return { a: [x0, y0, z], d: [x0, y1, z], c: [x1, y1, z] };
}

/** 組む → 規格部品の窓を開き、種類を鋼材にする(窓と欄の名前はリソースの文。aluminumFrameCatalogFlow.ts の openFramePicker と同じ開き方)。 */
async function openSteelPicker(page: Page): Promise<Locator> {
  await chooseToolMenuItem(page, uiMessage('assembly', 'assembly.menu.build'), uiMessage('assembly', 'assembly.tool.placeStandardPart'));
  await showStandardPartFields(page);
  const dialog = page.getByRole('dialog', { name: uiMessage('assembly', 'assembly.standardPart.title'), exact: true });
  await expect(dialog).toBeVisible();
  await choice(dialog, 'assembly', 'assembly.standardPart.category').selectOption('structuralSection');
  await expect(choice(dialog, 'assembly', 'assembly.steel.material')).toBeVisible();
  return dialog;
}

/** 規格部品の窓の鋼材切断リスト(閉じていれば開く)。 */
async function steelStock(page: Page, dialog: Locator): Promise<Locator> {
  const stock = dialog.locator('details').filter({
    has: page.locator('summary', { hasText: uiMessagePattern('assembly', 'assembly.steel.stockList') }),
  });
  if (await stock.getAttribute('open') === null) await stock.locator('summary').click();
  return stock;
}

/** 鋼材切断リストの呼び寸法と元の長さの列(行は部品の順。表は置いた後の組み直しで描き直されるので、行の数を待ってから読む)。 */
async function expectSteelStock(page: Page, dialog: Locator, size: string, lengths: readonly string[]): Promise<void> {
  const stock = await steelStock(page, dialog);
  await expect(stock.locator('tbody tr')).toHaveCount(lengths.length);
  await expect(stock.locator('tbody tr td:nth-child(2)')).toHaveText(lengths.map(() => size));
  await expect(stock.locator('tbody tr td:nth-child(3)')).toHaveText([...lengths]);
}

export function registerFrameStrokeTests(test: typeof base,
  appForPage: (page: Page) => ElectronApplication | undefined = () => undefined): void {
  test.describe('E-08 一筆書きの配置', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('3D の画面で箱の上の面の頂点を順に押すと点の欄に入り、Backspace で消え、最初の点で閉じ、2 本を予告して 1 回で並べ、Undo 1 回で戻る',
      async ({ page }, info: TestInfo) => {
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        const app = appForPage(page);
        await startAssembly(page, app);
        const fixturePath = info.outputPath('two-box-stroke.pcada');
        await writeFile(fixturePath, await twoBoxAssemblyFile(40));
        await openSaveFlowFile(page, fixturePath, app);
        await expect(componentRows(page)).toHaveCount(2);
        await goHome(page);
        await componentRows(page).nth(0).click();

        const dialog = await openFramePicker(page);
        await choice(dialog, 'catalog', 'catalog.frame.kind').selectOption('t-slot-frame-series');
        const layout = frameLayout(page, dialog);
        await layout.locator('summary').click();
        const { a, d, c } = await topCorners(layout);

        await choice(layout, 'catalog', 'catalog.frameLayout.source').selectOption('stroke');
        const points = layout.getByRole('textbox', { name: uiMessage('catalog', 'catalog.frameLayout.points'), exact: true });
        const closed = layout.getByRole('checkbox', { name: uiMessage('catalog', 'catalog.frameLayout.closed'), exact: true });
        const status = (count: number): Locator => layout.getByText(
          uiMessage('catalog', 'catalog.frameLayout.stroke.active').replace('{count}', String(count)), { exact: true });
        await expect(status(0)).toBeVisible();
        await clickWorldPointChecked(page, a);
        await clickWorldPointChecked(page, d);
        await expect(status(2)).toBeVisible();
        // 焦点はビューにあるので、Backspace は最後の点を消す。
        await page.keyboard.press('Backspace');
        await expect(status(1)).toBeVisible();
        await clickWorldPointChecked(page, d);
        await clickWorldPointChecked(page, c);
        await expect(status(3)).toBeVisible();
        await expect(points).toHaveValue([a, d, c].map(point => point.join(' ')).join('\n'));
        // 3 点の後に最初の点を押し直すと閉じる(点は増えない)。Backspace は閉じるのをやめる。
        await clickWorldPointChecked(page, a);
        await expect(closed).toBeChecked();
        await expect(status(3)).toBeVisible();
        await page.keyboard.press('Backspace');
        await expect(closed).not.toBeChecked();

        await choice(layout, 'catalog', 'catalog.frameLayout.corners').selectOption('none');
        await expectPreviewLengths(layout, ['20', '20']);
        const token = await beginRecompute(page);
        await layout.getByRole('button', { name: uiMessage('catalog', 'catalog.frameLayout.place'), exact: true }).click();
        await waitForRecompute(page, token);
        await expect(layout.getByRole('status')).toHaveText(uiMessage('catalog', 'catalog.frameLayout.placed').replace('{count}', '2'));
        await expect(componentRows(page)).toHaveCount(4);
        // 置いたら点の列を空にして、続けて次の線を打てる。
        await expect(points).toHaveValue('');
        await expect(status(0)).toBeVisible();

        await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.close'), exact: true }).click();
        const undo = await beginRecompute(page);
        await page.getByRole('button', { name: uiMessage('toolbar', 'toolbar.history.undo'), exact: true }).click();
        await waitForRecompute(page, undo);
        await expect(componentRows(page)).toHaveCount(2);
        expect(errors).toEqual([]);
      });

    /*
     * N-28: 先に置いた山形鋼 SS400 L 50×50×6(長さ 120。原点に回さずに置くので軸は z = 0〜120、外形は局所 0〜50 × 0〜50)の外形の中心の線
     * (25, 25, z)の z = 40 から +X へ 100 の線を、一筆書きの点の欄に入れる(欄を直すと店の点の列も直す。FrameLayoutDetails.tsx:75-82・:106)。
     * 角の扱いは初めの値の突き当てなので先に置いた材を読み(FrameLayoutDetails.tsx:225-231)、新しい山形の始点の側を相手の外形の幅の半分 25 だけ
     * 縮める(手で解いた値): 予告は 1 本・長さ 75・始点の側 -25(frameLayoutInput.ts:192-193 の行、:139 の符号)。鋼材切断リストは
     * 部品の順に 120・75(StandardPartPickerPanel.tsx:314-316)。
     */
    test('N-28 先に置いた山形鋼の側面へ一筆書きの山形の端が座って長さ 75 になり、元に戻す・やり直す・保存と開き直しで同じ',
      async ({ page }, info: TestInfo) => {
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        const app = appForPage(page);
        await startAssembly(page, app);
        const angle = 'L 50×50×6';
        const dialog = await openSteelPicker(page);
        await choice(dialog, 'assembly', 'assembly.steel.shape').selectOption('equalAngle');
        await choice(dialog, 'assembly', 'assembly.steel.material').selectOption('SS400');
        await choice(dialog, 'assembly', 'assembly.standardPart.size').selectOption(`steel:SS400:equalAngle:${angle}`);
        await fieldByMessageKey(page, dialog, 'assembly', 'assembly.standardPart.length',
          { fieldSelector: 'label.pcad-field', controlSelector: 'input' }).fill('120');
        let token = await beginRecompute(page);
        await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.place'), exact: true }).click();
        await waitForRecompute(page, token);
        await expect(componentRows(page)).toHaveCount(1);

        const layout = frameLayout(page, dialog);
        await layout.locator('summary').click();
        await choice(layout, 'catalog', 'catalog.frameLayout.source').selectOption('stroke');
        await layout.getByRole('textbox', { name: uiMessage('catalog', 'catalog.frameLayout.points'), exact: true })
          .fill(['25 25 40', '125 25 40'].join('\n'));
        await expect(layout.locator('tbody tr')).toHaveCount(1);
        await expectPreviewLengths(layout, ['75']);
        await expect(layout.locator('tbody tr td:nth-child(3)')).toHaveText(['-25']);
        token = await beginRecompute(page);
        await layout.getByRole('button', { name: uiMessage('catalog', 'catalog.frameLayout.place'), exact: true }).click();
        await waitForRecompute(page, token);
        await expect(layout.getByText(uiMessage('catalog', 'catalog.frameLayout.placed').replace('{count}', '1'), { exact: true }))
          .toBeVisible();
        await expect(componentRows(page)).toHaveCount(2);
        await expectSteelStock(page, dialog, angle, ['120', '75']);
        await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.close'), exact: true }).click();

        // 元に戻す 1 回で並べた 1 本だけが消え、やり直すで戻る。
        token = await beginRecompute(page);
        await page.getByRole('button', { name: uiMessage('toolbar', 'toolbar.history.undo'), exact: true }).click();
        await waitForRecompute(page, token);
        await expect(componentRows(page)).toHaveCount(1);
        token = await beginRecompute(page);
        await page.getByRole('button', { name: uiMessage('toolbar', 'toolbar.history.redo'), exact: true }).click();
        await waitForRecompute(page, token);
        await expect(componentRows(page)).toHaveCount(2);

        const savedPath = info.outputPath('steel-angle-seat.pcada');
        await saveFlowFile(page, savedPath, app);
        await openSaveFlowFile(page, savedPath, app);
        await expect(componentRows(page)).toHaveCount(2);
        await expectSteelStock(page, await openSteelPicker(page), angle, ['120', '75']);
        expect(errors).toEqual([]);
      });

    test('一筆書きでH形の腹板面を選ぶと予告・確定・開き直しで同じ長さと配置を保つ', async ({ page }, info) => {
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      const app = appForPage(page);
      await startAssembly(page, app);
      await goHome(page);
      const dialog = await openSteelPicker(page);
      const size = 'H 200×100×5.5×8';
      const round = 'φ19';
      await choice(dialog, 'assembly', 'assembly.steel.shape').selectOption('hBeam');
      await choice(dialog, 'assembly', 'assembly.steel.material').selectOption('SS400');
      await choice(dialog, 'assembly', 'assembly.standardPart.size').selectOption('steel:SS400:hBeam:' + size);
      await fieldByMessageKey(page, dialog, 'assembly', 'assembly.standardPart.length',
        { fieldSelector: 'label.pcad-field', controlSelector: 'input' }).fill('120');
      const placeHost = await beginRecompute(page);
      await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.place'), exact: true }).click();
      await waitForRecompute(page, placeHost);
      await expect(componentRows(page)).toHaveCount(1);

      await choice(dialog, 'assembly', 'assembly.steel.shape').selectOption('roundBar');
      await choice(dialog, 'assembly', 'assembly.standardPart.size').selectOption('steel:SS400:roundBar:' + round);
      const layout = frameLayout(page, dialog);
      await layout.locator('summary').click();
      await choice(layout, 'catalog', 'catalog.frameLayout.source').selectOption('stroke');
      const points = layout.getByRole('textbox', { name: uiMessage('catalog', 'catalog.frameLayout.points'), exact: true });
      const originalPoints = '50 100 60\n150 100 60';
      await points.fill(originalPoints);
      await expectPreviewLengths(layout, ['100']);
      const name = uiMessage('catalog', 'catalog.frameLayout.innerSeat.start').replace('{line}', '1');
      const seat = layout.getByRole('combobox', { name, exact: true });
      await expect(seat.locator('option')).toHaveCount(2);
      await expect(seat.locator('option').nth(1)).toContainText('X = 52.75 mm');
      await seat.selectOption({ index: 1 });
      // 腹板の +X 面は 50 + 5.5/2 = 52.75、100 − 2.75 = 97.25 mm。
      await expectPreviewLengths(layout, ['97.25']);
      await expect(layout.locator('tbody tr td:nth-child(3)')).toHaveText(['-2.75']);
      await layout.getByRole('button', { name: uiMessage('catalog', 'catalog.frameLayout.stroke.end'), exact: true }).click();
      await layout.getByRole('button', { name: uiMessage('catalog', 'catalog.frameLayout.stroke.begin'), exact: true }).click();
      await expectPreviewLengths(layout, ['97.25']);

      // 元の点列へ戻っても、3D で点を足した時に失効した面の指定は復活しない。
      const strokeStatus = (count: number): Locator => layout.getByText(
        uiMessage('catalog', 'catalog.frameLayout.stroke.active').replace('{count}', String(count)), { exact: true });
      await clickWorldPointChecked(page, [0, 0, 60]);
      await expect(strokeStatus(3)).toBeVisible();
      await page.keyboard.press('Backspace');
      await expect(strokeStatus(2)).toBeVisible();
      await expect(points).toHaveValue(originalPoints);
      await expect(seat).toHaveValue('');
      await expectPreviewLengths(layout, ['100']);

      await seat.selectOption({ index: 1 });
      await expectPreviewLengths(layout, ['97.25']);
      const place = await beginRecompute(page);
      await layout.getByRole('button', { name: uiMessage('catalog', 'catalog.frameLayout.place'), exact: true }).click();
      await waitForRecompute(page, place);
      await expect(componentRows(page)).toHaveCount(2);
      const added = (await readAssemblyStats(page)).components[1];
      expect(added.resolved?.position).toEqual([52.75, 100, 60]);
      await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.close'), exact: true }).click();

      const undo = await beginRecompute(page);
      await page.getByRole('button', { name: uiMessage('toolbar', 'toolbar.history.undo'), exact: true }).click();
      await waitForRecompute(page, undo);
      await expect(componentRows(page)).toHaveCount(1);
      const redo = await beginRecompute(page);
      await page.getByRole('button', { name: uiMessage('toolbar', 'toolbar.history.redo'), exact: true }).click();
      await waitForRecompute(page, redo);
      expect((await readAssemblyStats(page)).components[1].resolved).toEqual(added.resolved);

      const saved = info.outputPath('steel-web-seat.pcada');
      await saveFlowFile(page, saved, app);
      await openSaveFlowFile(page, saved, app);
      await expect(componentRows(page)).toHaveCount(2);
      expect((await readAssemblyStats(page)).components[1].resolved).toEqual(added.resolved);
      const stock = await steelStock(page, await openSteelPicker(page));
      await expect(stock.locator('tbody tr td:nth-child(2)')).toHaveText([size, round]);
      await expect(stock.locator('tbody tr td:nth-child(3)')).toHaveText(['120', '97.25']);
      expect(errors).toEqual([]);
    });
  });
}
