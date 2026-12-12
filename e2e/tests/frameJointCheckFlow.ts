/// <reference lib="dom" />
import { expect, test as base, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { choice, openFramePicker, startAssembly } from './aluminumFrameCatalogFlow.js';
import { chooseToolMenuItem, showStandardPartFields } from './assemblyTestSupport.js';
import { clickWorldPointChecked, componentRows, goHome, statusText } from './boltedJointTestSupport.js';
import { beginRecompute, waitForRecompute } from './recompute.js';
import { chooseSteelFlatBar50x6 } from './steelPickerFlow.js';
import { uiMessage, uiMessagePattern } from './uiMessages.js';
import type { WorldPoint } from './homeViewProjection.js';

/*
 * E-09 接合チェック: 画面の操作だけで確かめる(ファイルの差し込み・店への直入れはしない)。
 * 下ごしらえ: 系列の溝幅 6 20×20 を、線に沿って並べる道で、点 (0,0,0)・(500,0,0)・(500,500,0) の L 字に 2 本置く(角の扱いは突き当て)。
 * 期待: 接合チェックの一覧に、留めていない L 字の接続が 1 行(2 本の名前)、要約は「留めていない接続 1」・どこにも留められていない部材 2。
 * 行を押すと選んだ印が付き、閉じると一覧が消える。
 *
 * N-27 鋼材の部材と組立の直の溶接: 平鋼 50×6 を、線に沿って並べる道で 1 本ずつ置く(上の向き +Z、断面を 90° 回して幅を上下に)。
 * 一括配置の決まり(frameMembers.ts の basisFor と原点)で手で解いた体: 線 (−60,0,0)→(60,0,0) は x −60〜60・y −3〜3・z −25〜25、
 * 線 (0,−80,0)→(0,−3,0) は x −3〜3・y −80〜−3・z −25〜25。2 本目の端の面(y = −3)が 1 本目の横の面(y = −3)に当たる T。
 * ホーム視点は +X・−Y・+Z の側から見るので、2 本目の +X の面(x = 3)、その面と端の面の縦の辺(x = 3・y = −3、z −25〜25)、
 * 1 本目の −Y の面(y = −3)を実際に押してすみ肉溶接で結ぶ(辺の中点は頂点から 25 mm 離れ、頂点に吸われない)。
 * 期待: 溶接の前は留めていない T 字の 1 行(鋼材の部材を含むので「留める」は出ない。FrameJointCheckPanel.tsx の FASTENABLE と行の印)、
 * 要約は留めていない接続 1・どこにも留められていない部材 2。溶接の後は行が無く「留めていない接続はありません。」、要約は全部 0
 * (溶接は 2 本とビードを剛体のまとまりにもするが、ビードの溶接の記録で留めたと数えるので、まとまりで固定は 0)。
 */
const FLAT_LINES: readonly (readonly [string, string])[] = [['-60\t0\t0', '60\t0\t0'], ['0\t-80\t0', '0\t-3\t0']];
/** 2 本目の +X の面の中ほど。 */
const BUTTING_FACE: WorldPoint = [3, -40, 0];
/** 2 本目の +X の面と端の面の縦の辺の中点(1 本目の −Y の面に乗る)。 */
const BUTTING_EDGE: WorldPoint = [3, -3, 0];
/** 1 本目の −Y の面の、2 本目より右。 */
const THROUGH_FACE: WorldPoint = [30, -3, 0];

export function jointCheckPanel(page: Page): Locator {
  return page.getByTestId('joint-check');
}

/** 「組む」の一覧から接合チェックを開く(締結部品の自動判別の流れも使う)。 */
export async function openJointCheck(page: Page): Promise<void> {
  await chooseToolMenuItem(page, uiMessage('assembly', 'assembly.menu.build'), uiMessage('assembly', 'assembly.tool.jointCheck'));
}

/** 系列の 20×20 を L 字に 2 本置き、選ぶ窓を閉じる(締結部品の自動判別の流れも使う)。 */
export async function placeLFrames(page: Page): Promise<void> {
  const dialog = await openFramePicker(page);
  await choice(dialog, 'catalog', 'catalog.frame.kind').selectOption('t-slot-frame-series');
  await choice(dialog, 'assembly', 'assembly.standardPart.size').selectOption('s6-20x20');
  const layout = dialog.locator('details').filter({
    has: page.locator('summary', { hasText: uiMessagePattern('catalog', 'catalog.frameLayout.title') }),
  });
  await layout.locator('summary').click();
  await layout.getByRole('textbox', { name: uiMessage('catalog', 'catalog.frameLayout.points'), exact: true })
    .fill(['0\t0\t0', '500\t0\t0', '500\t500\t0'].join('\n'));
  await choice(layout, 'catalog', 'catalog.frameLayout.corners').selectOption('butt');
  const token = await beginRecompute(page);
  await layout.getByRole('button', { name: uiMessage('catalog', 'catalog.frameLayout.place'), exact: true }).click();
  await waitForRecompute(page, token);
  await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.close'), exact: true }).click();
  await expect(componentRows(page)).toHaveCount(2);
}

/** 平鋼 50×6 を T 字に 2 本置き(線ごとに 1 回ずつ並べる)、選ぶ窓を閉じる。 */
async function placeSteelT(page: Page): Promise<void> {
  await chooseToolMenuItem(page, uiMessage('assembly', 'assembly.menu.build'), uiMessage('assembly', 'assembly.tool.placeStandardPart'));
  await showStandardPartFields(page);
  const dialog = page.getByRole('dialog', { name: uiMessage('assembly', 'assembly.standardPart.title'), exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByTitle(uiMessage('assembly', 'assembly.guide.standardCategory'), { exact: true }).selectOption('structuralSection');
  await chooseSteelFlatBar50x6(dialog, { grade: 'SS400', size: 'FB 50×6', condition: '熱間圧延材・熱処理条件未指定' });
  const layout = dialog.locator('details').filter({
    has: page.locator('summary', { hasText: uiMessagePattern('catalog', 'catalog.frameLayout.title') }),
  });
  for (const [index, [start, end]] of FLAT_LINES.entries()) {
    if (await layout.getAttribute('open') === null) await layout.locator('summary').click();
    await layout.getByRole('textbox', { name: uiMessage('catalog', 'catalog.frameLayout.points'), exact: true }).fill([start, end].join('\n'));
    await choice(layout, 'catalog', 'catalog.frameLayout.turn').selectOption('1');
    const token = await beginRecompute(page);
    await layout.getByRole('button', { name: uiMessage('catalog', 'catalog.frameLayout.place'), exact: true }).click();
    await waitForRecompute(page, token);
    await expect(layout.getByRole('status')).toHaveText(uiMessage('catalog', 'catalog.frameLayout.placed').replace('{count}', '1'));
    await expect(componentRows(page)).toHaveCount(index + 1);
  }
  await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.close'), exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

/** すみ肉溶接の状態欄の文(何番目と次に選ぶもの)。 */
function weldStep(count: number, next: string): string {
  return uiMessage('assembly', 'assembly.status.filletWeldStep').replace('{count}', String(count)).replace('{total}', '3')
    .replace('{next}', uiMessage('assembly', next));
}

/** 2 本目の面・辺と 1 本目の面を押し、脚 4・始点 5・長さ 40(当たりの辺 50 の内)・材質 鋼で溶接する。 */
async function weldSteelT(page: Page): Promise<void> {
  await goHome(page);
  await chooseToolMenuItem(page, uiMessage('assembly', 'assembly.menu.build'), uiMessage('assembly', 'assembly.filletWeld.tool'));
  const dialog = page.getByRole('dialog', { name: uiMessage('assembly', 'assembly.filletWeld.title'), exact: true });
  await expect(dialog).toBeVisible();
  await expect(statusText(page)).toHaveText(weldStep(1, 'assembly.filletWeld.pickFirstFace'));
  await clickWorldPointChecked(page, BUTTING_FACE);
  await expect(statusText(page)).toHaveText(weldStep(2, 'assembly.filletWeld.pickEdge'));
  await clickWorldPointChecked(page, BUTTING_EDGE);
  await expect(statusText(page)).toHaveText(weldStep(3, 'assembly.filletWeld.pickSecondFace'));
  await clickWorldPointChecked(page, THROUGH_FACE);
  await expect(dialog.getByTestId('fillet-weld-prompt')).toHaveText(uiMessage('assembly', 'assembly.filletWeld.picked'));
  await dialog.getByTestId('fillet-weld-leg-second').fill('4');
  await dialog.getByTestId('fillet-weld-leg-first').fill('4');
  await dialog.getByTestId('fillet-weld-mode').selectOption('continuous');
  await dialog.getByTestId('fillet-weld-start').fill('5');
  await dialog.getByTestId('fillet-weld-lengths').fill('40');
  await dialog.getByTestId('fillet-weld-material').selectOption('steel');
  const commit = dialog.getByTestId('fillet-weld-commit');
  await expect(commit).toBeEnabled();
  const token = await beginRecompute(page);
  await commit.click();
  await expect(dialog).toHaveCount(0);
  await waitForRecompute(page, token);
  await expect(componentRows(page)).toHaveCount(3);
}

/** 要約の文(留めていない・片側だけ・まとまりで固定・どこにも留められていない部材の数)。 */
function summaryText(none: number, oneSided: number, rigid: number, members: number): string {
  return uiMessage('assembly', 'assembly.jointCheck.summary').replace('{none}', String(none)).replace('{oneSided}', String(oneSided))
    .replace('{rigid}', String(rigid)).replace('{members}', String(members));
}

export function registerFrameJointCheckTests(test: typeof base,
  appForPage: (page: Page) => ElectronApplication | undefined = () => undefined): void {
  test.describe('E-09 接合チェック', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('L 字に置いた 2 本は、留めていない接続 1 行と要約になり、行を押すと選んだ印が付き、閉じると消える', async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      await startAssembly(page, appForPage(page));
      await placeLFrames(page);
      await openJointCheck(page);
      const panel = jointCheckPanel(page);
      await expect(panel).toBeVisible();
      const rows = panel.getByTestId('joint-check-row');
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText(uiMessage('assembly', 'assembly.jointCheck.kind.L'));
      await expect(rows.first()).toContainText(uiMessage('assembly', 'assembly.jointCheck.fastening.none'));
      const summary = uiMessage('assembly', 'assembly.jointCheck.summary').replace('{none}', '1').replace('{oneSided}', '0')
        .replace('{rigid}', '0').replace('{members}', '2');
      await expect(panel.getByTestId('joint-check-summary')).toHaveText(summary);
      await rows.first().click();
      await expect(rows.first()).toHaveAttribute('aria-pressed', 'true');
      await panel.getByRole('button', { name: uiMessage('assembly', 'assembly.jointCheck.close'), exact: true }).click();
      await expect(panel).toHaveCount(0);
      expect(errors).toEqual([]);
    });

    test('N-27 平鋼 2 本の T 字は留めていない 1 行(「留める」は出ない)で、すみ肉溶接で結ぶと留めていない接続は無くなり、要約は全部 0', async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      await startAssembly(page, appForPage(page));
      await placeSteelT(page);
      await openJointCheck(page);
      const panel = jointCheckPanel(page);
      await expect(panel).toBeVisible();
      const rows = panel.getByTestId('joint-check-row');
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText(uiMessage('assembly', 'assembly.jointCheck.kind.T'));
      await expect(rows.first()).toContainText(uiMessage('assembly', 'assembly.jointCheck.fastening.none'));
      await expect(panel.getByTestId('joint-check-fasten')).toHaveCount(0);
      await expect(panel.getByTestId('joint-check-summary')).toHaveText(summaryText(1, 0, 0, 2));
      await panel.getByRole('button', { name: uiMessage('assembly', 'assembly.jointCheck.close'), exact: true }).click();
      await expect(panel).toHaveCount(0);

      await weldSteelT(page);
      await openJointCheck(page);
      await expect(panel).toBeVisible();
      await expect(panel.getByTestId('joint-check-summary')).toHaveText(summaryText(0, 0, 0, 0));
      await expect(rows).toHaveCount(0);
      await expect(panel.getByText(uiMessage('assembly', 'assembly.jointCheck.allFastened'), { exact: true })).toBeVisible();
      expect(errors).toEqual([]);
    });
  });
}
