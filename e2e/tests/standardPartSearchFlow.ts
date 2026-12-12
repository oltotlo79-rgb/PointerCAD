import { expect, test as baseTest, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { chooseToolMenuItem, readAssemblyStats, showStandardPartFields, standardPartFamilyField } from './assemblyTestSupport.js';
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
  });
}
