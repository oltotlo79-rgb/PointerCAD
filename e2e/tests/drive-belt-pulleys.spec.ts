/**
 * Q-04c（docs/次の版の作業一覧.md の Q-04 の行）: 組立に歯付きプーリー（台形歯形）を 2 つ置き、「組む」の「ベルト・チェーン」で
 * 歯付きベルトを掛ける。選んだ歯数に合わない中心距離では、動かす輪を選ぶまで確定を押せず、選ぶと 2 つ目の輪が合う中心距離へ動き、
 * ベルトが 1 つ置かれる。
 */
import { expect } from '@playwright/test';
import { test } from './floatingViewportObservation.js';
import { startAssembly } from './aluminumFrameCatalogFlow.js';
import { chooseToolMenuItem, readAssemblyStats, showStandardPartFields, standardPartFamilyField } from './assemblyTestSupport.js';
import { componentRows, expectVectorClose } from './boltedJointTestSupport.js';
import { fieldByMessageKey } from './fieldByLabel.js';
import { fillPlacementPosition } from './placementPoseFields.js';
import { beginRecompute, waitForRecompute } from './recompute.js';
import { uiMessage } from './uiMessages.js';

/** 置く歯付きプーリー（族の id・行の鍵〔XL・幅の呼び 031・歯数 20〕）と、2 つの中心の X（mm）。 */
const PULLEY = { family: 'timing-pulley-trapezoidal', row: 'XL-031-20', centers: [0, 80] } as const;
/**
 * 掛ける歯付きベルト（呼び XL・幅の呼び 031〔7.9 mm〕・歯数 60）。歯数 20 の輪 2 つに合う中心距離は (60 − 20) × 5.08 / 2 = 101.6 mm で、
 * 置いた 80 mm より 21.6 mm 長いので、2 つ目の輪を動かす。名前は族の部品名と連番（2 つとも製品の決まり）。
 */
const BELT = { profile: 'XL', width: '031', teeth: '60', center: 101.6, name: '歯付きベルト XL 歯数60 幅7.9:1', source: 'catalogItem/XL' } as const;

test('歯付きプーリー 2 つに歯付きベルトを掛けると、2 つ目の輪が合う中心距離へ動き、ベルトが 1 つ置かれる(Q-04c)', async ({ page }) => {
  await startAssembly(page, undefined);
  const build = uiMessage('assembly', 'assembly.menu.build');
  await chooseToolMenuItem(page, build, uiMessage('assembly', 'assembly.tool.placeStandardPart'));
  const dialog = await showStandardPartFields(page);
  const button = (key: string) => dialog.getByRole('button', { name: uiMessage('assembly', key), exact: true });
  const adjust = button('assembly.place.adjust');
  const place = button('assembly.standardPart.place');
  const size = dialog.locator('select[data-standard-part-field="size"]');
  const representation = fieldByMessageKey(page, dialog, 'catalog', 'catalog.representation.label', { controlSelector: 'select' });

  await dialog.getByRole('combobox', { name: uiMessage('assembly', 'assembly.standardPart.category'), exact: true }).selectOption('mechanical');
  await standardPartFamilyField(dialog).selectOption(PULLEY.family);
  await size.selectOption(PULLEY.row);
  await expect(representation).toHaveValue('modeled');
  for (const [index, x] of PULLEY.centers.entries()) {
    await size.selectOption(PULLEY.row);
    // 既定は実際の形。画面検査は省いた形で置く(2026-12-19 の利用者の指示「テストでは省略していい」)。
    await representation.selectOption('simplified');
    await adjust.click();
    await expect(adjust).toHaveAttribute('aria-pressed', 'true');
    await fillPlacementPosition(dialog, [String(x), '0', '0']);
    const token = await beginRecompute(page);
    await place.click();
    await waitForRecompute(page, token);
    await expect(componentRows(page)).toHaveCount(index + 1);
    await expect(adjust).toHaveAttribute('aria-pressed', 'false');
  }
  expect((await readAssemblyStats(page)).components.map((component) => component.resolved?.position))
    .toEqual(PULLEY.centers.map((x) => [x, 0, 0]));
  await button('assembly.standardPart.close').click();
  await expect(dialog).toHaveCount(0);

  // 木で 2 つを選ぶ(2 つ目は Shift で足す)。
  await componentRows(page).nth(0).click();
  await componentRows(page).nth(1).click({ modifiers: ['Shift'] });
  await chooseToolMenuItem(page, build, uiMessage('assembly', 'assembly.tool.driveBelt'));
  const panel = page.getByRole('dialog', { name: uiMessage('assembly', 'assembly.drive.title'), exact: true });
  const kind = panel.getByTestId('drive-belt-kind');
  const preview = panel.getByTestId('drive-belt-preview');
  const commit = panel.getByTestId('drive-belt-commit');
  await expect(kind).toBeFocused();
  await kind.selectOption('timingBelt');
  await panel.getByTestId('drive-belt-profile').selectOption(BELT.profile);
  await panel.getByTestId('drive-belt-width').selectOption(BELT.width);
  await panel.getByTestId('drive-belt-selection').fill(BELT.teeth);
  await expect(preview).toContainText(uiMessage('assembly', 'assembly.drive.preview.pickMove'));
  await expect(commit).toBeDisabled();
  await panel.getByTestId('drive-belt-move').selectOption('1');
  await expect(preview).toContainText(uiMessage('assembly', 'assembly.drive.preview.ready').replace('{count}', '1'));
  await expect(commit).toBeEnabled();

  const token = await beginRecompute(page);
  await commit.click();
  await waitForRecompute(page, token);
  await expect(panel).toHaveCount(0);
  await expect(componentRows(page)).toHaveCount(3);
  const [first, second, belt] = (await readAssemblyStats(page)).components;
  expect(belt?.sourceRef).toBe(BELT.source);
  expect(belt?.name).toBe(BELT.name);
  expect(first?.resolved?.position).toEqual([0, 0, 0]);
  expectVectorClose(second?.resolved?.position ?? [], [BELT.center, 0, 0], 3);
});
