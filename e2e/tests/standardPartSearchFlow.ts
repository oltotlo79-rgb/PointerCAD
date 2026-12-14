import { expect, test as baseTest, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { chooseToolMenuItem, readAssemblyStats, showStandardPartFields, standardPartFamilyField } from './assemblyTestSupport.js';
import { fieldByMessageKey } from './fieldByLabel.js';
import { disableFilePickers } from './filePickers.js';
import { beginRecompute, waitForRecompute } from './recompute.js';
import { watch } from './runtimeErrors.js';
import { uiMessage } from './uiMessages.js';

/*
 * 規格部品の選ぶ窓の検索(K-07a)の画面検査。空の組立で窓を開き、検索の欄だけで選び直して置く(完成した組立を API で作って注入しない)。
 * 1) 分類を六角ナットにしてから「六角ボルト M10」で探し、Enter で 1 件目(言葉と同じ呼びの行。今の分類の六角ボルトの附属書JA の M10)へ
 *    選び直す: 分類・寸法系・呼び寸法の欄が替わり、検索の欄は空になる。
 * 2) 当てはまらない言葉では「当てはまる部品がありません」と出し、Enter で置かない。Esc は言葉だけを消し、窓は閉じない。
 * 3) 「カムフォロア」で探す(全部の族の表を読む)。D12 の行を押すと、分類が機械要素・種類がカムフォロア・呼びがその行になり、置くと部品が 1 つ増える。
 * 今の欄は位置で探す画面検査があるので、検索の欄は欄の class と label の形を使わず、役割と名前で探す(この spec もそう探す)。
 * 2 件目(K-07b): 置いた物が「最近使った物」に出て、窓を閉じて開き直しても残り、押すとその物へ選び直す(アプリを閉じるまでだけ持つ)。
 */

const CAM_FOLLOWER_FAMILY = 'cam-follower-stud-metric';

function picker(page: Page): Locator {
  return page.getByRole('dialog', { name: uiMessage('assembly', 'assembly.standardPart.title'), exact: true });
}

function combo(dialog: Locator, catalog: string, key: string): Locator {
  return dialog.getByRole('combobox', { name: uiMessage(catalog, key), exact: true });
}

function camFollowerD12() {
  const family = uiMessage('catalog', 'catalog.mechanical.kind.camFollower');
  const row = uiMessage('catalog', 'catalog.mechanical.row.camFollower')
    .replace('{outside}', '12').replace('{thread}', 'M4×0.7').replace('{length}', '20');
  return family + ' ' + row;
}

async function startEmptyAssembly(page: Page, app: ElectronApplication | undefined): Promise<void> {
  if (app === undefined) {
    await disableFilePickers(page);
    await page.goto('/');
  }
  const token = await beginRecompute(page);
  await chooseToolMenuItem(page, 'ファイルのほかの操作', '新しいアセンブリ');
  await waitForRecompute(page, token);
  await expect(page.locator('.pcad-shell')).toHaveAttribute('data-document-kind', 'assembly');
}

export function registerStandardPartSearchTests(test: typeof baseTest,
  appForPage: (page: Page) => ElectronApplication | undefined = () => undefined): void {
  test.describe('規格部品の選ぶ窓の検索(K-07a)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('検索で六角ボルトと族の行へ選び直し、当てはまらない言葉の Enter では置かず、Esc は言葉だけを消す', async ({ page }) => {
      const seen = watch(page);
      await startEmptyAssembly(page, appForPage(page));
      await chooseToolMenuItem(page, '組む', '規格部品');
      await showStandardPartFields(page);
      const dialog = picker(page);
      await expect(dialog).toBeVisible();
      const search = dialog.getByRole('searchbox', { name: uiMessage('assembly', 'assembly.standardPart.search.label'), exact: true });
      const results = dialog.getByRole('listbox', { name: uiMessage('assembly', 'assembly.standardPart.search.results'), exact: true });
      const category = combo(dialog, 'assembly', 'assembly.standardPart.category');

      // 1) 今の分類の行へ選び直す。
      await category.selectOption('hexNut');
      await search.fill('六角ボルト M10');
      await expect(results.getByRole('option').first()).toContainText('六角ボルト M10');
      await search.press('Enter');
      await expect(category).toHaveValue('hexBolt');
      await expect(combo(dialog, 'assembly', 'assembly.standardPart.dimensionSeries')).toHaveValue('annexJA');
      await expect(combo(dialog, 'assembly', 'assembly.standardPart.size').locator('option:checked')).toHaveText('M10');
      await expect(search).toHaveValue('');
      await expect(results).toHaveCount(0);

      // 2) 当てはまらない言葉の Enter は置かない。Esc は言葉だけを消す。
      await search.fill('zzz 当てはまらない');
      await expect(dialog.getByText(uiMessage('assembly', 'assembly.standardPart.search.none'), { exact: true })).toBeVisible();
      await search.press('Enter');
      await search.press('Escape');
      await expect(search).toHaveValue('');
      await expect(dialog).toBeVisible();
      expect((await readAssemblyStats(page)).components).toHaveLength(0);

      // 3) 族の行(全部の族の表を読んでから出る)へ選び直して置く。
      await search.fill('カムフォロア');
      const label = camFollowerD12();
      const result = results.getByText(label, { exact: true });
      await expect(result).toBeVisible();
      await result.click();
      await expect(category).toHaveValue('mechanical');
      await expect(standardPartFamilyField(dialog)).toHaveValue(CAM_FOLLOWER_FAMILY);
      const size = combo(dialog, 'assembly', 'assembly.standardPart.size');
      await expect(size).toHaveValue('D12');
      const row = await size.locator('option:checked').innerText();
      expect(label).toContain(row);
      const token = await beginRecompute(page);
      await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.place'), exact: true }).click();
      await waitForRecompute(page, token);
      expect((await readAssemblyStats(page)).components).toHaveLength(1);

      expect(seen.dialogs).toEqual([]);
      expect(seen.errors).toEqual([]);
    });

    test('置いた物が最近使った物に出て、窓を閉じて開き直した後に押すと、分類・種類・呼びがその物に戻る(K-07b)', async ({ page }) => {
      const seen = watch(page);
      await startEmptyAssembly(page, appForPage(page));
      await chooseToolMenuItem(page, '組む', '規格部品');
      await showStandardPartFields(page);
      const dialog = picker(page);
      const search = dialog.getByRole('searchbox', { name: uiMessage('assembly', 'assembly.standardPart.search.label'), exact: true });
      const recent = dialog.getByRole('group', { name: uiMessage('assembly', 'assembly.standardPart.recent.label'), exact: true });
      const category = combo(dialog, 'assembly', 'assembly.standardPart.category');
      await expect(recent).toHaveCount(0);

      // 族の行を検索で選んで置く。
      await search.fill('カムフォロア');
      const label = camFollowerD12();
      await dialog.getByRole('listbox', { name: uiMessage('assembly', 'assembly.standardPart.search.results'), exact: true })
        .getByText(label, { exact: true }).click();
      const size = combo(dialog, 'assembly', 'assembly.standardPart.size');
      await expect(size).toHaveValue('D12');
      const row = await size.locator('option:checked').innerText();
      const token = await beginRecompute(page);
      await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.place'), exact: true }).click();
      await waitForRecompute(page, token);
      await expect(recent.getByRole('button')).toHaveCount(1);
      await expect(recent.getByRole('button').first()).toContainText(label);

      // 閉じて開き直し、分類を替えてから最近使った物を押す。
      await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.close'), exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await chooseToolMenuItem(page, '組む', '規格部品');
      await showStandardPartFields(page);
      await category.selectOption('hexNut');
      await recent.getByRole('button').first().click();
      await expect(category).toHaveValue('mechanical');
      await expect(standardPartFamilyField(dialog)).toHaveValue(CAM_FOLLOWER_FAMILY);
      await expect(combo(dialog, 'assembly', 'assembly.standardPart.size').locator('option:checked')).toHaveText(row);
      expect((await readAssemblyStats(page)).components).toHaveLength(1);

      expect(seen.dialogs).toEqual([]);
      expect(seen.errors).toEqual([]);
    });

    test('寸法の図と表: 開くと線図と表が出て、基本の形の部品は表だけ、族へ選び直すと族の線図、窓を開き直しても開いたまま(K-07c)', async ({ page }) => {
      const seen = watch(page);
      await startEmptyAssembly(page, appForPage(page));
      await chooseToolMenuItem(page, '組む', '規格部品');
      await showStandardPartFields(page);
      const dialog = picker(page);
      const figure = dialog.locator('details.pcad-dimension-figure');
      const summary = figure.locator('summary');
      const image = figure.getByRole('img');
      const table = figure.getByRole('table', { name: uiMessage('catalog', 'catalog.dimensionFigure.tableCaption'), exact: true });
      const rowHeader = (key: string): Locator => table.getByRole('rowheader', { name: uiMessage('catalog', key), exact: true });
      const category = combo(dialog, 'assembly', 'assembly.standardPart.category');

      // 既定の六角ボルト M8: 閉じて始まり、開くと頭の六角の線図(幅と高さの入った名前)と表(二面幅の行)。
      await expect(summary).toHaveText(uiMessage('catalog', 'catalog.dimensionFigure.title'));
      await expect(image).toBeHidden();
      await summary.click();
      await expect(image).toBeVisible();
      await expect(image).toHaveAttribute('aria-label', /mm/u);
      await expect(rowHeader('catalog.dimension.acrossFlats')).toBeVisible();

      // 深溝玉軸受(基本の形で作る部品): 線図は無く、その知らせと表(内径の行)。
      await category.selectOption('deepGrooveBallBearing');
      await expect(image).toHaveCount(0);
      await expect(figure.getByText(uiMessage('catalog', 'catalog.dimensionFigure.noFigure'), { exact: true })).toBeVisible();
      await expect(rowHeader('catalog.dimension.innerDiameter')).toBeVisible();

      // 族(アルミの角パイプ)へ検索で選び直す: 外周と内周の 2 本の線図。
      await dialog.getByRole('searchbox', { name: uiMessage('assembly', 'assembly.standardPart.search.label'), exact: true })
        .fill(uiMessage('catalog', 'catalog.frame.kind.squarePipe'));
      await dialog.getByRole('listbox', { name: uiMessage('assembly', 'assembly.standardPart.search.results'), exact: true })
        .getByRole('option').first().click();
      await expect(category).toHaveValue('aluminumFrame');
      await expect(image).toBeVisible();
      await expect(image.locator('path.pcad-dimension-figure__outline')).toHaveCount(2);

      // 窓を閉じて開き直しても開いたまま(アプリを閉じるまで覚える)。
      await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.close'), exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await chooseToolMenuItem(page, '組む', '規格部品');
      await showStandardPartFields(page);
      await expect(image).toBeVisible();
      expect((await readAssemblyStats(page)).components).toHaveLength(0);

      expect(seen.dialogs).toEqual([]);
      expect(seen.errors).toEqual([]);
    });

    /*
     * U-04: 寸法の欄・表・図の表に焦点を置くと、図の対応する寸法の線を 1 本だけ光らせる(CatalogFamilyPicker.tsx:129-149・240、
     * DimensionFigure.tsx:31-36・82-85、catalogDimensionFocus.ts:17-44・68-73)。光りは、光った線の数と、光った値の文字の揃え
     * (幅の線 X は中央揃え・高さの線 Y は左揃え。DimensionFigure.tsx:33・35)と文字で見る。値は族の表から読んだ
     * (hexNutExtended.ts: 2 種 M5 は二面幅 8、薄形 M2 は 4。framePartRows.ts: 平板 36×16×2。frameParts.ts: 継ぎ板の初めの値は長さ 80・
     * 幅 20・穴の径 6、穴の径は幅より小さい決まり。frameCatalogRows.ts: 溝幅 6 20×40 は幅 20・溝の間隔 20)。
     * 1) 六角ナット 2 種 M5: 二面幅は Y。絞りの欄・表の列の見出し・選んだ行の値・図の表の値から光り、図に無い寸法(呼び径・高さ)では
     *    別の線で代えない。見出しで並べ替えても焦点と光りは残り、外すと消える。種類を薄形に替えても種類の欄に焦点が残り、薄形の二面幅 4 で光る。
     * 2) 平板 36×16×2: 長さは X、幅は Y。穴の径・厚さは光らない。
     * 3) 寸法指定の継ぎ板の式の欄: 長さは X(値を変えると線も替わる)、幅は Y。厚さは光らない。穴の径に幅と同じ 20 を入れると形の決まりを
     *    外れて図は初めの値の形(80×20。dimensionTable.ts:244)になり、穴の径も、図と合わない長さ 100 も光らない。
     * 4) 溝つきフレーム 20×40: 溝の間隔 20 は幅 20 と同じ値でも光らず、焦点も受けない。長さ(押し出しの長さ。図に無い)も光らない。
     */
    test('寸法の図: 選んだ行・絞り・式・表の列・図の表から対応する線を 1 本だけ光らせ、同じ値や図に無い寸法では光らず、外す・並べ替え・種類の替えの後も焦点を保つ(U-04)', async ({ page }) => {
      const seen = watch(page);
      await startEmptyAssembly(page, appForPage(page));
      await chooseToolMenuItem(page, '組む', '規格部品');
      await showStandardPartFields(page);
      const dialog = picker(page);
      await expect(dialog).toBeVisible();
      const label = (key: string): string => uiMessage('catalog', key);
      const category = combo(dialog, 'assembly', 'assembly.standardPart.category');
      const family = standardPartFamilyField(dialog);
      const size = combo(dialog, 'assembly', 'assembly.standardPart.size');
      const figure = dialog.locator('details.pcad-dimension-figure');
      const image = figure.getByRole('img');
      const heightText = image.locator('text.pcad-dimension-figure__value[text-anchor="start"]');
      const figureTable = figure.getByRole('table', { name: label('catalog.dimensionFigure.tableCaption'), exact: true });
      const figureValue = (key: string): Locator => figureTable.getByRole('row')
        .filter({ has: page.getByRole('rowheader', { name: label(key), exact: true }) }).locator('td.pcad-dimension-figure__number');
      const sizeTable = dialog.getByRole('region', { name: label('catalog.sizeTable.caption'), exact: true });
      const header = (key: string): Locator => sizeTable.getByRole('button', { name: `${label(key)} (mm)`, exact: true });
      const selectedRow = sizeTable.getByRole('row').filter({ has: page.getByRole('button', { pressed: true }) });
      const rowCells = selectedRow.locator('td[tabindex="0"]');
      const option = (key: string): Locator => fieldByMessageKey(page, dialog, 'catalog', key,
        { fieldSelector: 'label.pcad-field', controlSelector: 'input' });
      // 光った線(path)の数と、光った値の文字(揃え|文字)。どちらも data-highlighted の付いた物だけを数える(DimensionFigure.tsx:31-36)。
      const lit = (): Promise<{ readonly paths: number; readonly values: readonly string[] }> => image.evaluate((svg) => ({
        paths: svg.querySelectorAll('path.pcad-dimension-figure__dimension[data-highlighted]').length,
        values: Array.from(svg.querySelectorAll('text.pcad-dimension-figure__value[data-highlighted]'),
          (text) => `${text.getAttribute('text-anchor') ?? ''}|${text.textContent ?? ''}`),
      }));
      const NONE = { paths: 0, values: [] };
      const width = (value: string) => ({ paths: 1, values: [`middle|${value} mm`] });
      const height = (value: string) => ({ paths: 1, values: [`start|${value} mm`] });

      // 1) 六角ナット 2 種 M5。図は何も光っていない時に開く(開いた事を覚える。DimensionFigure.tsx:85-86)。
      await category.selectOption('mechanical');
      await family.selectOption('hex-nut-style2');
      await expect(size).toHaveValue('S2-M5');
      await figure.locator('summary').click();
      await expect(image).toBeVisible();
      await expect.poll(lit).toEqual(NONE);
      await expect(heightText).toHaveText('8 mm');

      // 絞りの欄(CatalogDimensionFields.tsx:53-84): 二面幅は Y。高さ(最大)・呼び径は図に無いので光らない。
      await combo(dialog, 'catalog', 'catalog.dimension.acrossFlats').focus();
      await expect.poll(lit).toEqual(height('8'));
      await dialog.getByRole('textbox', { name: uiMessage('catalog', 'catalog.filter.min')
        .replace('{field}', label('catalog.dimension.heightMax')), exact: true }).focus();
      await expect.poll(lit).toEqual(NONE);
      await combo(dialog, 'catalog', 'catalog.dimension.nominalDiameter').focus();
      await expect.poll(lit).toEqual(NONE);

      // 表の列の見出し(CatalogSizeTable.tsx:78-90): Enter で昇順・降順に並べ替えても、見出しに焦点が残り、光りも残る。
      const flats = header('catalog.dimension.acrossFlats');
      const flatsColumn = sizeTable.getByRole('columnheader', { name: `${label('catalog.dimension.acrossFlats')} (mm)`, exact: true });
      await flats.focus();
      await expect.poll(lit).toEqual(height('8'));
      await flats.press('Enter');
      await expect(flatsColumn).toHaveAttribute('aria-sort', 'ascending');
      await expect(flats).toBeFocused();
      await expect.poll(lit).toEqual(height('8'));
      await flats.press('Enter');
      await expect(flatsColumn).toHaveAttribute('aria-sort', 'descending');
      await expect(flats).toBeFocused();
      await expect.poll(lit).toEqual(height('8'));
      await header('catalog.dimension.nominalDiameter').focus();
      await expect.poll(lit).toEqual(NONE);
      await header('catalog.dimension.height').focus();
      await expect.poll(lit).toEqual(NONE);

      // 選んだ行(CatalogSizeTable.tsx:100-104): 焦点を受けるのは図に線のある二面幅の値 1 つだけ。外すと光りが消える。
      await expect(selectedRow).toHaveCount(1);
      await expect(rowCells).toHaveCount(1);
      await expect(rowCells).toHaveText('8');
      await rowCells.focus();
      await expect.poll(lit).toEqual(height('8'));
      await rowCells.blur();
      await expect.poll(lit).toEqual(NONE);

      // 図の表(DimensionFigure.tsx:41-60): 二面幅の値だけが焦点を受ける。外すと消える。
      const figureFlats = figureValue('catalog.dimension.acrossFlats');
      await expect(figureFlats).toHaveAttribute('tabindex', '0');
      await figureFlats.focus();
      await expect.poll(lit).toEqual(height('8'));
      await figureFlats.blur();
      await expect.poll(lit).toEqual(NONE);
      await expect(figureValue('catalog.dimension.heightMax')).not.toHaveAttribute('tabindex');
      await expect(figureValue('catalog.dimension.nominalDiameter')).not.toHaveAttribute('tabindex');

      // 種類を薄形に替える: 種類の欄に焦点が残り、前の種類の光りを持ち越さず、薄形 M2 の二面幅 4 で光る。
      await family.focus();
      await family.selectOption('hex-nut-thin');
      await expect(size).toHaveValue('T-M2');
      await expect(family).toBeFocused();
      await expect.poll(lit).toEqual(NONE);
      await expect(heightText).toHaveText('4 mm');
      await header('catalog.dimension.acrossFlats').focus();
      await expect.poll(lit).toEqual(height('4'));

      // 2) 平板 36×16×2: 長さは X、幅は Y。選んだ行は 2 つの値が焦点を受け、穴の径・厚さは受けない。
      await category.selectOption('aluminumFrame');
      await family.selectOption('t-slot-flat-plate');
      await expect(size).toHaveValue('s6-36x16x2-h2');
      await header('catalog.dimension.length').focus();
      await expect.poll(lit).toEqual(width('36'));
      await header('catalog.dimension.width').focus();
      await expect.poll(lit).toEqual(height('16'));
      await header('catalog.dimension.holeDiameter').focus();
      await expect.poll(lit).toEqual(NONE);
      await expect(rowCells).toHaveCount(2);
      await selectedRow.getByRole('cell', { name: '36', exact: true }).focus();
      await expect.poll(lit).toEqual(width('36'));
      await selectedRow.getByRole('cell', { name: '16', exact: true }).focus();
      await expect.poll(lit).toEqual(height('16'));
      await figureValue('catalog.dimension.length').focus();
      await expect.poll(lit).toEqual(width('36'));
      await figureValue('catalog.dimension.width').focus();
      await expect.poll(lit).toEqual(height('16'));
      await expect(figureValue('catalog.dimension.holeDiameter')).not.toHaveAttribute('tabindex');
      await expect(figureValue('catalog.dimension.thickness')).not.toHaveAttribute('tabindex');

      // 3) 寸法指定の継ぎ板の式の欄(CatalogFamilyPicker.tsx:82-100)。
      await family.selectOption('join-plate-specified');
      await option('catalog.frame.option.plateLength').focus();
      await expect.poll(lit).toEqual(width('80'));
      await option('catalog.frame.option.plateLength').fill('100');
      await expect.poll(lit).toEqual(width('100'));
      await option('catalog.frame.option.plateWidth').focus();
      await expect.poll(lit).toEqual(height('20'));
      await option('catalog.frame.option.thickness').focus();
      await expect.poll(lit).toEqual(NONE);
      await option('catalog.frame.option.holeDiameter').fill('20');
      await expect(heightText).toHaveText('20 mm');
      await expect(image.locator('text.pcad-dimension-figure__value[text-anchor="middle"]')).toHaveText('80 mm');
      await expect.poll(lit).toEqual(NONE);
      await option('catalog.frame.option.plateLength').focus();
      await expect.poll(lit).toEqual(NONE);
      await option('catalog.frame.option.plateWidth').focus();
      await expect.poll(lit).toEqual(height('20'));

      // 4) 溝つきフレーム 20×40: 幅 20 は X。同じ値の溝の間隔は光らず、選んだ行の溝の間隔の 20 は焦点を受けない。長さの欄も光らない。
      await family.selectOption('t-slot-frame-s6');
      await size.selectOption('s6-20x40');
      await header('catalog.dimension.width').focus();
      await expect.poll(lit).toEqual(width('20'));
      await header('catalog.dimension.slotPitch').focus();
      await expect.poll(lit).toEqual(NONE);
      await expect(selectedRow.getByRole('cell', { name: '20', exact: true })).toHaveCount(2);
      await expect(rowCells).toHaveCount(2);
      await expect(rowCells.filter({ hasText: /^20$/u })).toHaveCount(1);
      await expect(figureValue('catalog.dimension.slotPitch')).not.toHaveAttribute('tabindex');
      await option('catalog.mechanical.length').focus();
      await expect.poll(lit).toEqual(NONE);
      expect((await readAssemblyStats(page)).components).toHaveLength(0);

      expect(seen.dialogs).toEqual([]);
      expect(seen.errors).toEqual([]);
    });

    /*
     * K-28 束 1: 分類「配管」を選ぶと種類の欄が配管の部品の種類になり、エルボ 25A(ねじの呼び 1)を選ぶと、行の文字が
     * 「中心から端面まで 38 × 外径 41」(2 つの公開の資料で一致した JIS B 2301 の品の値)になる。置くと部品が 1 つ入り、部品表にその行が出る。
     */
    test('分類「配管」でエルボ 25A を選ぶと中心から端面まで 38・外径 41 の行になり、置くと部品表に 1 行出る(K-28)', async ({ page }) => {
      const seen = watch(page);
      await startEmptyAssembly(page, appForPage(page));
      await chooseToolMenuItem(page, '組む', '規格部品');
      await showStandardPartFields(page);
      const dialog = picker(page);
      await expect(dialog).toBeVisible();
      await combo(dialog, 'assembly', 'assembly.standardPart.category').selectOption('piping');
      await combo(dialog, 'catalog', 'catalog.piping.kind').selectOption('pipe-fitting-elbow');
      const size = combo(dialog, 'assembly', 'assembly.standardPart.size');
      await size.selectOption('elbow-25A');
      await expect(size.locator('option:checked')).toHaveText(uiMessage('catalog', 'catalog.piping.row.fitting')
        .replace('{size}', '25A (Rc1)').replace('{length}', '38').replace('{outer}', '41'));
      const token = await beginRecompute(page);
      await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.place'), exact: true }).click();
      await waitForRecompute(page, token);
      expect((await readAssemblyStats(page)).components.map((component) => component.name)).toEqual(['エルボ 25A (Rc1):1']);
      await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.close'), exact: true }).click();
      await page.getByRole('group', { name: uiMessage('assembly', 'assembly.menu.build') })
        .getByRole('button', { name: uiMessage('assembly', 'assembly.tool.bom'), exact: true }).click();
      await expect(page.locator('.pcad-bom__table tbody tr.pcad-bom__row').filter({ hasText: 'エルボ 25A (Rc1)' })).toHaveCount(1);

      expect(seen.dialogs).toEqual([]);
      expect(seen.errors).toEqual([]);
    });

    /*
     * P-01: 族が宣言した寸法の欄で呼びを絞る(CatalogDimensionFields.tsx。欄は材質の後・呼びの前)。行の数と値は族の表から数えた
     * (angularContactBallBearing.ts の BASES: 内径 20 は 7004・7204・7304 の各 3 行、外径は 42・47・52、幅は 12・14・15、内径は 10〜100。
     * oRing.ts の GROUPS: P の太さ 3.5 は 28 行、そのうち内径 30〜40 は 30.7〜39.7 の 10 行)。
     * 1) アンギュラ玉軸受(183 の呼び)で内径 20〜20 → 9、外径 50〜60 → 7304 の 3 つ。
     * 2) 幅の最大 10 を足すと、幅で 0 件になった(ほかの欄との組)と出て、呼びの欄が消え、置く釦は押せない。幅を消すと 3 つに戻り、置くと 7304 が 1 つ入る。
     * 3) 内径の最小 30・最大 20 は「最小が最大より大きい」、最小 500 は、この種類の内径の範囲(10〜100 mm)を出す。
     * 4) 種類を O リング P に替えると欄は空に戻り、断面の太さ 3.5 で 28、内径 30〜40 を足して 10。
     */
    test('寸法の欄で呼びを絞り、0 件の時はどの欄で 0 件になったかを出し、種類を替えると欄が空に戻る(P-01)', async ({ page }) => {
      const seen = watch(page);
      await startEmptyAssembly(page, appForPage(page));
      await chooseToolMenuItem(page, '組む', '規格部品');
      await showStandardPartFields(page);
      const dialog = picker(page);
      await expect(dialog).toBeVisible();
      const field = (labelKey: string): string => uiMessage('catalog', labelKey);
      const bound = (labelKey: string, side: 'min' | 'max'): Locator => dialog.getByRole('textbox', {
        name: uiMessage('catalog', side === 'min' ? 'catalog.filter.min' : 'catalog.filter.max').replace('{field}', field(labelKey)), exact: true });
      const message = (key: string, labelKey: string): Locator => dialog.getByText(uiMessage('catalog', key)
        .replace('{field}', field(labelKey)), { exact: true });
      const count = (shown: number, listed: number): Locator => dialog.getByText(uiMessage('catalog', 'catalog.filter.count')
        .replace('{count}', String(shown)).replace('{total}', String(listed)), { exact: true });
      const size = combo(dialog, 'assembly', 'assembly.standardPart.size');
      const place = dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.place'), exact: true });
      const inner = 'catalog.dimension.innerDiameter';

      // 1) 内径と外径の範囲で絞る。
      await combo(dialog, 'assembly', 'assembly.standardPart.category').selectOption('mechanical');
      await standardPartFamilyField(dialog).selectOption('angular-contact-ball-bearing');
      await expect(size.locator('option')).toHaveCount(183);
      await bound(inner, 'min').fill('20');
      await bound(inner, 'max').fill('20');
      await expect(size.locator('option')).toHaveCount(9);
      await expect(count(9, 183)).toBeVisible();
      await bound('catalog.dimension.outerDiameter', 'min').fill('50');
      await bound('catalog.dimension.outerDiameter', 'max').fill('60');
      await expect(size.locator('option')).toHaveCount(3);
      await expect(size).toHaveValue('7304');

      // 2) 幅で 0 件。幅を消して置く。
      await bound('catalog.dimension.width', 'max').fill('10');
      await expect(message('catalog.filter.empty.combination', 'catalog.dimension.width')).toBeVisible();
      await expect(size).toHaveCount(0);
      await expect(place).toBeDisabled();
      await bound('catalog.dimension.width', 'max').fill('');
      await expect(size.locator('option')).toHaveCount(3);
      const token = await beginRecompute(page);
      await place.click();
      await waitForRecompute(page, token);
      expect((await readAssemblyStats(page)).components.map((component) => component.name)).toEqual(['アンギュラ玉軸受 7304:1']);

      // 3) 最小が最大より大きい・この種類の範囲の外。
      await bound(inner, 'min').fill('30');
      await expect(message('catalog.filter.empty.inverted', inner)).toBeVisible();
      await bound(inner, 'max').fill('');
      await bound(inner, 'min').fill('500');
      await expect(dialog.getByText(uiMessage('catalog', 'catalog.filter.empty.noMatch').replace('{field}', field(inner))
        .replace('{min}', '10').replace('{max}', '100').replace('{unit}', 'mm'), { exact: true })).toBeVisible();

      // 4) 種類を替えると欄は空に戻る。一致の欄(断面の太さ)と範囲の欄で絞る。
      await standardPartFamilyField(dialog).selectOption('o-ring-p');
      await expect(size.locator('option')).toHaveCount(122);
      await expect(bound(inner, 'min')).toHaveValue('');
      await dialog.getByRole('combobox', { name: field('catalog.dimension.crossSection'), exact: true }).selectOption('3.5');
      await expect(count(28, 122)).toBeVisible();
      await bound(inner, 'min').fill('30');
      await bound(inner, 'max').fill('40');
      await expect(size.locator('option')).toHaveCount(10);
      await expect(count(10, 122)).toBeVisible();
      expect((await readAssemblyStats(page)).components).toHaveLength(1);

      expect(seen.dialogs).toEqual([]);
      expect(seen.errors).toEqual([]);
    });

    /*
     * P-02: 種類を選ぶ前に、検索の欄へ寸法の名前と値を入れて種類をまたいで探す(catalogSearch.ts の searchPickerEntries、読み方は
     * dimensionSearchTerms.ts)。行の数と値は族の表から数えた(oRing.ts:29: P 系列で内径 19〜21 は P20(19.8)・P21(20.8)の 2 行、
     * P 系列は全部で 122 行。angularContactBallBearing.ts:36: 7204 は内径 20・外径 47 で、接触角の記号 3 つ(:52)の 3 行、全部で 183 行)。
     * 1) 分類が六角ボルトのまま「内径 19〜21 P20」で探すと、言葉と同じ呼びの P20 が 1 件目。押すと分類が機械要素・種類が O リング P・
     *    呼びが P20 になり、内径の欄は最小 19・最大 21 で呼びは 2/122 に絞られ、検索の欄は空になる。
     * 2) 「アンギュラ 内径 20 外径 47」は 3 件。Enter で 1 件目へ選び直すと、種類がアンギュラ玉軸受・呼びが 7204 になり、内径 20〜20・
     *    外径 47〜47 の欄で 3/183 に絞られる。置くと 7204 が 1 つ入る。
     * 「内径 19〜21」だけでは、寸法の欄を宣言する族が増えると上から 30 件に O リングが入らない事があるので、呼び「P20」を言葉に添える。
     */
    test('種類を選ぶ前に寸法の名前と値で探し、選ぶと窓がその族・呼びへ移って寸法の欄に値が入る(P-02)', async ({ page }) => {
      const seen = watch(page);
      await startEmptyAssembly(page, appForPage(page));
      await chooseToolMenuItem(page, '組む', '規格部品');
      await showStandardPartFields(page);
      const dialog = picker(page);
      await expect(dialog).toBeVisible();
      const search = dialog.getByRole('searchbox', { name: uiMessage('assembly', 'assembly.standardPart.search.label'), exact: true });
      const results = dialog.getByRole('listbox', { name: uiMessage('assembly', 'assembly.standardPart.search.results'), exact: true });
      const field = (labelKey: string): string => uiMessage('catalog', labelKey);
      const bound = (labelKey: string, side: 'min' | 'max'): Locator => dialog.getByRole('textbox', {
        name: uiMessage('catalog', side === 'min' ? 'catalog.filter.min' : 'catalog.filter.max').replace('{field}', field(labelKey)), exact: true });
      const count = (shown: number, listed: number): Locator => dialog.getByText(uiMessage('catalog', 'catalog.filter.count')
        .replace('{count}', String(shown)).replace('{total}', String(listed)), { exact: true });
      const category = combo(dialog, 'assembly', 'assembly.standardPart.category');
      const kind = standardPartFamilyField(dialog);
      const size = combo(dialog, 'assembly', 'assembly.standardPart.size');
      const inner = 'catalog.dimension.innerDiameter';
      const outer = 'catalog.dimension.outerDiameter';

      // 1) 種類をまたいで探し、O リング P の P20 へ選び直す。
      await expect(category).toHaveValue('hexBolt');
      await search.fill(`${field(inner)} 19〜21 P20`);
      const first = results.getByRole('option').first();
      await expect(first).toContainText(uiMessage('catalog', 'catalog.mechanical.row.oRing')
        .replace('{size}', 'P20').replace('{inner}', '19.8').replace('{section}', '2.4'));
      await first.click();
      await expect(category).toHaveValue('mechanical');
      await expect(kind).toHaveValue('o-ring-p');
      await expect(size).toHaveValue('P20');
      await expect(bound(inner, 'min')).toHaveValue('19');
      await expect(bound(inner, 'max')).toHaveValue('21');
      await expect(size.locator('option')).toHaveCount(2);
      await expect(count(2, 122)).toBeVisible();
      await expect(search).toHaveValue('');

      // 2) 言葉と寸法の語を並べ、Enter でアンギュラ玉軸受 7204 へ選び直して置く。
      await search.fill(`アンギュラ ${field(inner)} 20 ${field(outer)} 47`);
      await expect(results.getByRole('option')).toHaveCount(3);
      await search.press('Enter');
      await expect(kind).toHaveValue('angular-contact-ball-bearing');
      await expect(size).toHaveValue('7204');
      await expect(bound(inner, 'min')).toHaveValue('20');
      await expect(bound(inner, 'max')).toHaveValue('20');
      await expect(bound(outer, 'min')).toHaveValue('47');
      await expect(bound(outer, 'max')).toHaveValue('47');
      await expect(size.locator('option')).toHaveCount(3);
      await expect(count(3, 183)).toBeVisible();
      await expect(search).toHaveValue('');
      const token = await beginRecompute(page);
      await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.place'), exact: true }).click();
      await waitForRecompute(page, token);
      expect((await readAssemblyStats(page)).components.map((component) => component.name)).toEqual(['アンギュラ玉軸受 7204:1']);

      expect(seen.dialogs).toEqual([]);
      expect(seen.errors).toEqual([]);
    });

    /*
     * X-01〜X-03: 部品のモードのツールバーの「規格品」(StandardPartsButton.tsx。モードの札の外の文字の釦)から窓を開く。
     * 1) 部品のモードで 1440・1280 px とも釦が見え、ツールバーは 1 段のまま(高さ ≤70・はみ出し ≤1。smoke.spec.ts と同じ測り方)。
     * 2) 押すと新しいアセンブリができ(未保存の変更が無いので確かめの窓は出ない)、規格品の窓が開く。部品は 0。
     * 3) 「ガス管 25A」の 1 件目は配管用炭素鋼鋼管(ガス管)の 25A(catalogSearch.ts の言い換え)。Enter で断面の欄が先に
     *    「steelPipe:SGP」、鋼種の欄が SGP だけになる。「角パイプ」は角形鋼管(STKR400)へ移る。
     * 4) 分類「配管」の「管(ガス管 SGP)を選ぶ」でも同じ断面へ移り、置くと部品が 1 つ入る。窓を閉じた組立のモードでも釦は 1 つで 1 段。
     * 5) 組立のモードで同じ釦を 1 回押すと、新しいアセンブリを作らずに同じ文書のまま窓だけが開く(standardPartsEntryAction.ts の
     *    openStandardPartsEntry は組立では openPicker だけを呼ぶ)。置いた部品の id の並びが押す前と同じで、文書の種類は組立のまま。
     * 呼び寸法の欄は、鋼管では欄の名前に外径と肉厚の注記が入るので、欄の見出しで探す(steelStockCsvFlow.ts と同じ)。
     */
    test('部品のモードのツールバーの「規格品」で新しいアセンブリと窓を開き、ガス管・角パイプの言い換えで鋼材の断面へ選び直す(X-01〜X-03)', async ({ page }) => {
      const seen = watch(page);
      if (appForPage(page) === undefined) {
        await disableFilePickers(page);
        await page.goto('/');
      }
      await expect(page.locator('.pcad-shell')).toHaveAttribute('data-document-kind', 'part');
      const toolbar = page.locator('.pcad-toolbar');
      const entry = toolbar.getByRole('button', { name: uiMessage('toolbar', 'toolbar.catalog.standardParts'), exact: true });
      const expectOneRow = async (mode: 'part' | 'assembly'): Promise<void> => {
        for (const width of [1440, 1280]) {
          await page.setViewportSize({ width, height: 900 });
          await expect(entry).toBeVisible();
          const metrics = await toolbar.evaluate((bar) => ({ height: bar.getBoundingClientRect().height, overflow: bar.scrollWidth - bar.clientWidth }));
          console.log(`[規格品の入口] ${mode}/${width}: ${JSON.stringify(metrics)}`);
          expect(metrics.height).toBeLessThanOrEqual(70);
          expect(metrics.overflow).toBeLessThanOrEqual(1);
          const modeButtons = toolbar.locator('.pcad-toolbar__modes').getByRole('button');
          await expect(modeButtons).toHaveCount(mode === 'part' ? 0 : width === 1280 ? 1 : 2);
        }
        await expect(entry).toHaveCount(1);
      };

      // 1) 部品のモードの釦と 1 段。
      await expectOneRow('part');
      await expect(entry).toHaveText(uiMessage('toolbar', 'toolbar.catalog.standardParts'));
      expect(await entry.getAttribute('title')).toContain(uiMessage('toolbar', 'toolbar.catalog.standardPartsTooltip'));

      // 2) 押すと新しいアセンブリと窓。
      const created = await beginRecompute(page);
      await entry.click();
      await waitForRecompute(page, created);
      await expect(page.locator('.pcad-shell')).toHaveAttribute('data-document-kind', 'assembly');
      const dialog = picker(page);
      await expect(dialog).toBeVisible();
      expect((await readAssemblyStats(page)).components).toHaveLength(0);

      // 3) 言い換えで鋼材の断面へ。断面の欄が先、鋼種の欄が後。
      const search = dialog.getByRole('searchbox', { name: uiMessage('assembly', 'assembly.standardPart.search.label'), exact: true });
      const results = dialog.getByRole('listbox', { name: uiMessage('assembly', 'assembly.standardPart.search.results'), exact: true });
      const category = combo(dialog, 'assembly', 'assembly.standardPart.category');
      const shape = combo(dialog, 'assembly', 'assembly.steel.shape');
      const grade = combo(dialog, 'assembly', 'assembly.steel.material');
      const size = dialog.locator('label.pcad-field').filter({ has: page.locator('.pcad-field__label', { hasText: /^呼び寸法$/u }) }).locator('select');
      await search.fill('ガス管 25A');
      await expect(results.getByRole('option').first()).toContainText(`${uiMessage('assembly', 'assembly.steel.steelPipe')} 25A`);
      await search.press('Enter');
      await expect(category).toHaveValue('structuralSection');
      await expect(shape).toHaveValue('steelPipe:SGP');
      await expect(shape.locator('option:checked')).toHaveText(uiMessage('assembly', 'assembly.steel.steelPipe'));
      await expect(grade).toHaveValue('SGP');
      await expect(grade.locator('option')).toHaveCount(1);
      await expect(size).toHaveValue('steel:SGP:steelPipe:25A');
      await search.fill('角パイプ');
      await expect(results.getByRole('option').first()).toContainText(uiMessage('assembly', 'assembly.steel.rectTube'));
      await results.getByRole('option').first().click();
      await expect(shape).toHaveValue('rectTube');
      await expect(grade).toHaveValue('STKR400');

      // 4) 配管の分類からの飛び先、置く、閉じた組立のモードの釦。
      await category.selectOption('piping');
      await dialog.getByRole('button', { name: uiMessage('catalog', 'catalog.piping.steelPipeJump'), exact: true }).click();
      await expect(category).toHaveValue('structuralSection');
      await expect(shape).toHaveValue('steelPipe:SGP');
      await expect(grade).toHaveValue('SGP');
      const placed = await beginRecompute(page);
      await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.place'), exact: true }).click();
      await waitForRecompute(page, placed);
      expect((await readAssemblyStats(page)).components).toHaveLength(1);
      await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.close'), exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expectOneRow('assembly');

      // 5) 組立のモードで押すと、同じ文書のまま窓だけが開く(新しいアセンブリなら部品は 0 になる)。
      const kept = (await readAssemblyStats(page)).components.map((component) => component.id);
      expect(kept).toHaveLength(1);
      await entry.click();
      await expect(dialog).toBeVisible();
      await expect(page.locator('.pcad-shell')).toHaveAttribute('data-document-kind', 'assembly');
      expect((await readAssemblyStats(page)).components.map((component) => component.id)).toEqual(kept);
      await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.close'), exact: true }).click();
      await expect(dialog).toHaveCount(0);

      expect(seen.dialogs).toEqual([]);
      expect(seen.errors).toEqual([]);
    });

    /*
     * X-03: 絵で選ぶ 2 段の窓(PartGallery.tsx。どの入口から開いても同じ画面)。メニューの「規格部品」で開く。
     * 1) 1 段目は絵で選ぶ段で、焦点は検索の欄(開いてすぐ打てる)。分類の欄と「絵で選ぶ」は無く、置く・閉じるは在る。今の選択(六角ボルト)の
     *    札だけが aria-current、札の Tab の止まりは 1 つで、→ で次の札(六角ナット)へ動く。1440・1280 px とも窓と札の箱は横にはみ出さない。
     * 2) 「六角ナット」の札で 2 段目(今までの欄の流れ)へ移り、分類が六角ナット・焦点は分類の欄。「絵で選ぶ」で 1 段目へ戻ると、
     *    六角ナットの札が今の選択で、焦点はその札。
     * 3) 鋼材の「等辺山形鋼」の札で、分類が鋼材・断面が等辺山形鋼の 2 段目へ移る。
     * 4) 閉じて開き直すと、閉じた時の段(2 段目)のまま(段は同じ回の中で覚える)。焦点は検索の欄。
     */
    test('「規格部品」で開くと絵で選ぶ段で検索の欄に焦点、札で欄の段へ移り「絵で選ぶ」で戻り、開き直しても段を覚える(X-03)', async ({ page }) => {
      const seen = watch(page);
      await startEmptyAssembly(page, appForPage(page));
      await chooseToolMenuItem(page, '組む', '規格部品');
      const dialog = picker(page);
      await expect(dialog).toBeVisible();
      const gallery = dialog.getByRole('group', { name: uiMessage('assembly', 'assembly.standardPart.gallery.label'), exact: true });
      const search = dialog.getByRole('searchbox', { name: uiMessage('assembly', 'assembly.standardPart.search.label'), exact: true });
      const category = combo(dialog, 'assembly', 'assembly.standardPart.category');
      const button = (key: string): Locator => dialog.getByRole('button', { name: uiMessage('assembly', key), exact: true });
      const tile = (key: string): Locator => gallery.getByRole('button', { name: uiMessage('assembly', key), exact: true });
      const current = gallery.locator('[aria-current="true"]');

      // 1) 1 段目と焦点、今の札、Tab の止まり、はみ出し。
      await expect(gallery).toBeVisible();
      await expect(search).toBeFocused();
      await expect(category).toHaveCount(0);
      await expect(button('assembly.standardPart.gallery.show')).toHaveCount(0);
      await expect(button('assembly.standardPart.place')).toBeVisible();
      await expect(button('assembly.standardPart.close')).toBeVisible();
      await expect(current).toHaveCount(1);
      await expect(current).toHaveText(uiMessage('assembly', 'assembly.standardPart.hexBolt'));
      await expect(gallery.locator('.pcad-part-gallery__tile[tabindex="0"]')).toHaveCount(1);
      await expect(tile('assembly.standardPart.hexBolt').locator('svg path').first()).toBeAttached();
      await tile('assembly.standardPart.hexBolt').focus();
      await page.keyboard.press('ArrowRight');
      await expect(tile('assembly.standardPart.hexNut')).toBeFocused();
      for (const width of [1440, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        const metrics = await dialog.evaluate((box) => {
          const body = box.querySelector('.pcad-part-gallery__body');
          return { dialog: box.scrollWidth - box.clientWidth, body: body === null ? -1 : body.scrollWidth - body.clientWidth,
            right: box.getBoundingClientRect().right - window.innerWidth };
        });
        console.log(`[絵で選ぶ段] ${width}: ${JSON.stringify(metrics)}`);
        expect(metrics.dialog).toBeLessThanOrEqual(1);
        expect(metrics.body).toBeGreaterThanOrEqual(0);
        expect(metrics.body).toBeLessThanOrEqual(1);
        expect(metrics.right).toBeLessThanOrEqual(0);
      }

      // 2) 札で 2 段目へ、「絵で選ぶ」で 1 段目へ。
      await tile('assembly.standardPart.hexNut').click();
      await expect(gallery).toHaveCount(0);
      await expect(category).toHaveValue('hexNut');
      await expect(category).toBeFocused();
      await expect(button('assembly.standardPart.gallery.fields')).toHaveCount(0);
      await button('assembly.standardPart.gallery.show').click();
      await expect(gallery).toBeVisible();
      await expect(category).toHaveCount(0);
      await expect(current).toHaveText(uiMessage('assembly', 'assembly.standardPart.hexNut'));
      await expect(tile('assembly.standardPart.hexNut')).toBeFocused();

      // 3) 鋼材の断面の札。
      await tile('assembly.steel.equalAngle').click();
      await expect(category).toHaveValue('structuralSection');
      await expect(combo(dialog, 'assembly', 'assembly.steel.shape')).toHaveValue('equalAngle');

      // 4) 閉じて開き直しても 2 段目のまま。
      await button('assembly.standardPart.close').click();
      await expect(dialog).toHaveCount(0);
      await chooseToolMenuItem(page, '組む', '規格部品');
      await expect(dialog).toBeVisible();
      await expect(gallery).toHaveCount(0);
      await expect(button('assembly.standardPart.gallery.show')).toBeVisible();
      await expect(search).toBeFocused();

      expect(seen.dialogs).toEqual([]);
      expect(seen.errors).toEqual([]);
    });

    /*
     * U-01: 絵の札から種類までを 2 回の操作で選び、呼び寸法の一覧の実寸の列で並べ替え、行を選んで置く。絵と検索の両方から入口(1 段目)へ
     * 戻り、同じ部品へ着く。行の数と値は族の表から数えた(wrappedBush.ts の ROWS と WRAPPED_BUSH_ROWS: 内径 22 種・116 行。長さ 3 は
     * 内径 3〜6 の 4 行で、表の並びの最初は 3×5×3。長さ 35 は 25×28×35 の 1 行だけ。行の鍵は d{内径}-L{長さ}、部品の名前は bushName)。
     * 機械要素の種類の欄は 10 行の一覧(CatalogFamilyPicker.tsx の data-standard-part-field="family"・size 10)で、種類は登録の順
     * (registry/k4a.ts: カムフォロア → 巻きブシュ)。巻きブシュは「軸受」の組(catalogFamilyGroups.tsx)。
     * 1) 1 回目: 「機械要素」の札で欄の段へ移り、焦点は種類の一覧(開いた形で最初の種類)。2 回目: 一覧で巻きブシュを選ぶと、呼び寸法の一覧が 116 行で出る。
     *    表の列は 呼び寸法・規格・寸法の出典・内径 (mm)・外径 (mm)・長さ (mm)・肉厚 (mm) の順(呼びと出典の後に、族の絞り込みの欄 filterFields を 宣言の順に、続いて行の寸法のうち名前の決まった鍵を行の順に並べる)。
     * 2) 「長さ (mm)」の見出しを押すと昇順(aria-sort ascending)で最初の行が 3×5×3、もう一度押すと降順で最初の行が 25×28×35。
     *    どちらも長さの列の値が並べ替えた順のまま(CatalogSizeTable.tsx の sortedRows)。
     * 3) 25×28×35 の行を押すと、押された印(aria-pressed)がその行だけに付き、呼びの欄がその行になる。置くと部品が 1 つ入る。
     * 4) 「絵で選ぶ」で 1 段目へ戻ると、今の選択はその部品で、焦点は「機械要素」の札。今の札を押すと同じ種類・行の欄へ戻る。
     * 5) 絵から: 六角ナットの札で離れ、「絵で選ぶ」で入口へ戻り、「機械要素」の札 → 巻きブシュ → 表の 25×28×35 の行で同じ部品を置く(2 つ目)。
     * 6) 検索から: 「絵で選ぶ」で入口へ戻り、種類の名前と呼び(25×28×35)で探した 1 件を押すと、同じ種類・行の欄へ移る。置く(3 つ目)。
     *    3 つとも同じ名前の続き番号で、同じ規格品(catalogItem の 25×28×35)。1 段目の今の選択も同じ部品のまま。
     */
    test('絵の札から 2 回で種類を選び、実寸の列を昇順・降順に並べて行を選んで置き、絵と検索から入口へ戻って同じ部品に着く(U-01)', async ({ page }) => {
      const seen = watch(page);
      await startEmptyAssembly(page, appForPage(page));
      await chooseToolMenuItem(page, '組む', '規格部品');
      const dialog = picker(page);
      await expect(dialog).toBeVisible();
      const gallery = dialog.getByRole('group', { name: uiMessage('assembly', 'assembly.standardPart.gallery.label'), exact: true });
      const search = dialog.getByRole('searchbox', { name: uiMessage('assembly', 'assembly.standardPart.search.label'), exact: true });
      const results = dialog.getByRole('listbox', { name: uiMessage('assembly', 'assembly.standardPart.search.results'), exact: true });
      const category = combo(dialog, 'assembly', 'assembly.standardPart.category');
      const kind = standardPartFamilyField(dialog);
      const size = combo(dialog, 'assembly', 'assembly.standardPart.size');
      const table = dialog.getByRole('table', { name: uiMessage('catalog', 'catalog.sizeTable.caption'), exact: true });
      const button = (key: string): Locator => dialog.getByRole('button', { name: uiMessage('assembly', key), exact: true });
      const mechanical = uiMessage('catalog', 'catalog.mechanical.category');
      const mechanicalTile = gallery.getByRole('button', { name: mechanical, exact: true });
      const bushKind = uiMessage('catalog', 'catalog.mechanical.kind.wrappedBush');
      const rowLabel = (inner: number, outer: number, length: number): string => uiMessage('catalog', 'catalog.mechanical.row.bush')
        .replace('{inner}', String(inner)).replace('{outer}', String(outer)).replace('{length}', String(length));
      const target = rowLabel(25, 28, 35);
      const targetRow = table.getByRole('button', { name: target, exact: true });
      const lengthName = `${uiMessage('catalog', 'catalog.dimension.length')} (mm)`;
      const lengthHead = table.getByRole('columnheader', { name: lengthName, exact: true });
      const sortByLength = table.getByRole('button', { name: lengthName, exact: true });
      const currentChoice = gallery.getByText(uiMessage('assembly', 'assembly.standardPart.gallery.current')
        .replace('{name}', `${mechanical} ${bushKind} ${target}`), { exact: true });
      // 長さの列は見出しの釦の説明(catalog.sizeTable.sortGuide)で探し、行の見出し(呼び)と長さの値を表の並びのまま読む。
      const readTable = (): Promise<{ readonly labels: readonly string[]; readonly lengths: readonly number[] }> => table.evaluate((element, guide) => {
        const column = Array.from(element.querySelectorAll('thead th'))
          .findIndex((cell) => cell.querySelector('button')?.getAttribute('title') === guide);
        const rows = Array.from(element.querySelectorAll('tbody tr'));
        return {
          labels: rows.map((row) => row.querySelector('th')?.textContent ?? ''),
          lengths: rows.map((row) => Number(row.children.item(column)?.textContent ?? 'NaN')),
        };
      }, uiMessage('catalog', 'catalog.sizeTable.sortGuide').replace('{name}', lengthName));
      const placeOne = async (): Promise<void> => {
        const token = await beginRecompute(page);
        await button('assembly.standardPart.place').click();
        await waitForRecompute(page, token);
      };
      // 置いた部品は全部この呼びの巻きブシュで、名前は続き番号(assemblyEdit.ts の nextComponentName)。
      const expectPlaced = async (count: number): Promise<void> => {
        const components = (await readAssemblyStats(page)).components;
        expect(components.map((component) => component.name))
          .toEqual(Array.from({ length: count }, (_, index) => `巻きブシュ 内径25×外径28×長さ35:${String(index + 1)}`));
        expect(components.map((component) => component.sourceRef)).toEqual(Array.from({ length: count }, () => 'catalogItem/25×28×35'));
      };

      // 1) 1 回目は札、2 回目は開いた種類の一覧で巻きブシュ。
      await expect(gallery).toBeVisible();
      await mechanicalTile.click();
      await expect(gallery).toHaveCount(0);
      await expect(category).toHaveValue('mechanical');
      await expect(kind).toBeFocused();
      await expect(kind).toHaveAttribute('size', '10');
      await expect(kind).toHaveValue('cam-follower-stud-metric');
      await expect(kind.locator(`optgroup[label="${uiMessage('catalog', 'catalog.familyGroup.bearings')}"] > option[value="wrapped-bush"]`))
        .toHaveText(bushKind);
      await kind.selectOption('wrapped-bush');
      await expect(kind).toHaveValue('wrapped-bush');
      await expect(table.locator('tbody tr')).toHaveCount(116);
      await expect(size).toHaveValue('d3-L3');
      // 表の列は 呼び寸法・規格・寸法の出典 の後に、族が宣言した絞り込みの欄(P-01。wrappedBush.ts の filterFields: 内径・外径・長さ。単位 mm)を
      // 宣言の順に並べ、続いて行の寸法(dims)のうち表の名前を持つ鍵(巻きブシュは肉厚)を足す(CatalogSizeTable.tsx の columnsOf と見出しの並び、
      // dimensionTable.ts の名前の一覧)。並べ替える前なので、見出しに順の矢印は付かない。
      await expect(table.getByRole('columnheader')).toHaveText([
        uiMessage('assembly', 'assembly.standardPart.size'),
        uiMessage('catalog', 'catalog.sizeTable.standard'),
        `${uiMessage('catalog', 'catalog.dimension.innerDiameter')} (mm)`,
        `${uiMessage('catalog', 'catalog.dimension.outerDiameter')} (mm)`,
        lengthName,
        `${uiMessage('catalog', 'catalog.dimension.wallThickness')} (mm)`,
      ]);

      // 2) 実寸の列(長さ)で昇順、もう一度押して降順。
      await expect(lengthHead).toHaveAttribute('aria-sort', 'none');
      await sortByLength.click();
      await expect(lengthHead).toHaveAttribute('aria-sort', 'ascending');
      const ascending = await readTable();
      expect(ascending.lengths).toHaveLength(116);
      expect(ascending.lengths).toEqual([...ascending.lengths].sort((a, b) => a - b));
      expect([ascending.labels[0], ascending.lengths[0], ascending.lengths.at(-1)]).toEqual([rowLabel(3, 5, 3), 3, 35]);
      await sortByLength.click();
      await expect(lengthHead).toHaveAttribute('aria-sort', 'descending');
      const descending = await readTable();
      expect(descending.lengths).toHaveLength(116);
      expect(descending.lengths).toEqual([...descending.lengths].sort((a, b) => b - a));
      expect([descending.labels[0], descending.lengths[0], descending.lengths.at(-1)]).toEqual([target, 35, 3]);

      // 3) 行を選んで置く。
      await targetRow.click();
      await expect(table.locator('[aria-pressed="true"]')).toHaveCount(1);
      await expect(targetRow).toHaveAttribute('aria-pressed', 'true');
      await expect(size).toHaveValue('d25-L35');
      await placeOne();
      await expectPlaced(1);

      // 4) 入口(1 段目)へ戻ると今の選択はこの部品。今の札で同じ欄へ戻る。
      await button('assembly.standardPart.gallery.show').click();
      await expect(gallery).toBeVisible();
      await expect(currentChoice).toBeVisible();
      await expect(gallery.locator('[aria-current="true"]')).toHaveText(mechanical);
      await expect(mechanicalTile).toBeFocused();
      await mechanicalTile.click();
      await expect(kind).toBeFocused();
      await expect(kind).toHaveValue('wrapped-bush');
      await expect(size).toHaveValue('d25-L35');

      // 5) 絵から: 別の札で離れ、入口へ戻って札 → 種類 → 表の行で同じ部品へ。
      await button('assembly.standardPart.gallery.show').click();
      await gallery.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.hexNut'), exact: true }).click();
      await expect(category).toHaveValue('hexNut');
      await button('assembly.standardPart.gallery.show').click();
      await expect(gallery).toBeVisible();
      await mechanicalTile.click();
      await expect(kind).toBeFocused();
      await expect(kind).toHaveValue('cam-follower-stud-metric');
      await kind.selectOption('wrapped-bush');
      await targetRow.click();
      await expect(targetRow).toHaveAttribute('aria-pressed', 'true');
      await expect(size).toHaveValue('d25-L35');
      await placeOne();
      await expectPlaced(2);

      // 6) 検索から: 入口へ戻り、種類の名前と呼びで探した 1 件で同じ部品へ。
      await button('assembly.standardPart.gallery.show').click();
      await expect(gallery).toBeVisible();
      await search.fill(`${bushKind} 25×28×35`);
      const found = results.getByRole('option');
      await expect(found).toHaveCount(1);
      await expect(found).toContainText(`${bushKind} ${target}`);
      await found.click();
      await expect(gallery).toHaveCount(0);
      await expect(search).toHaveValue('');
      await expect(category).toHaveValue('mechanical');
      await expect(kind).toHaveValue('wrapped-bush');
      await expect(size).toHaveValue('d25-L35');
      await expect(targetRow).toHaveAttribute('aria-pressed', 'true');
      await placeOne();
      await expectPlaced(3);
      await button('assembly.standardPart.gallery.show').click();
      await expect(currentChoice).toBeVisible();

      expect(seen.dialogs).toEqual([]);
      expect(seen.errors).toEqual([]);
    });
  });
}
