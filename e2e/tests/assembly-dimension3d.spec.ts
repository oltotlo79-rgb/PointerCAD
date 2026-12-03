import { expect, test, type Page } from '@playwright/test';
import { ASSEMBLY_ANGLE_RADIUS_SCHEMA, ASSEMBLY_DIMENSIONS_SCHEMA } from '@pointercad/model';
import { readDocumentBundle } from '@pointercad/io';
import { openAssemblyFixtureCapture, selectComponent, treeSectionRows } from './assemblyCaptureSupport.js';
import { resetAssemblyFileGateway, twoBoxAssemblyFile } from './assemblyTestSupport.js';
import { disableFilePickers } from './filePickers.js';
import { clickWorldPoint } from './homeViewProjection.js';
import { beginRecompute, waitForRecompute } from './recompute.js';
import { saveFlowFile } from './saveResponsivenessFlow.js';
import { waitForStartupReady } from './startupHealth.js';
import { uiMessage } from './uiMessages.js';

/*
 * 組立の 3D の寸法記入: 箱 2 つ(X に 40 離す)の原点 2 つを寸法の窓で選び「寸法として残す」と、モデルブラウザに「3D の寸法」の節が
 * 出て値 40 mm(手で解いた値)を出す。保存したファイルは記入を値なしで持ち、開き直しても同じ値。相手の部品を消すと記入は残り、
 * 値の代わりに「参照が外れた」の印と理由(説明)を出す。
 */
async function openDimensionDialog(page: Page) {
  const toolbar = page.getByRole('group', { name: uiMessage('assembly', 'assembly.menu.build'), exact: true });
  await toolbar.getByRole('button', { name: uiMessage('view', 'measure.dimension3d.section'), exact: true }).click();
  const dialog = page.getByRole('dialog', { name: uiMessage('view', 'measure.dimension3d.title'), exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe('組立の 3D の寸法記入', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('原点 2 つの間を残し、保存して開き直しても 40 mm のまま、相手を消すと参照が外れた印になる', async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await disableFilePickers(page);
    await page.goto('/');
    await openAssemblyFixtureCapture(page, await twoBoxAssemblyFile(40), 'dimension3d.pcada');
    await resetAssemblyFileGateway(page);

    const dialog = await openDimensionDialog(page);
    await dialog.getByRole('combobox').selectOption('pointDistance');
    for (const index of [0, 1]) {
      await selectComponent(page, index);
      await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.mate.origin.origin'), exact: true }).click();
    }
    const keep = dialog.getByRole('button', { name: uiMessage('view', 'measure.dimension3d.keep'), exact: true });
    await expect(keep).toHaveAttribute('aria-disabled', 'false');
    const placed = await beginRecompute(page);
    await keep.click();
    await expect(dialog).toHaveCount(0);
    await waitForRecompute(page, placed);

    const rows = treeSectionRows(page, uiMessage('view', 'measure.dimension3d.section'));
    const value = rows.locator('.pcad-tree__count');
    const valueText = `40 ${uiMessage('numericInput', 'numericInput.unit.mm')}`;
    await expect(rows).toHaveCount(1);
    await expect(rows.locator('.pcad-tree__label')).toHaveText(uiMessage('view', 'measure.dimension3d.defaultName').replace('{count}', '1'));
    await expect(value).toHaveText(valueText);
    await expect(value).toHaveAttribute('title', uiMessage('view', 'measure.dimension3d.valueHint').replace('{value}', valueText));

    const saved = await saveFlowFile(page, info.outputPath('dimension3d-saved.pcada'));
    const read = await readDocumentBundle(saved, 'assembly');
    if (!read.ok || read.bundle.kind !== 'assembly') throw new Error('保存した組立を読めませんでした。');
    expect(read.bundle.document.schemaVersion).toBe(ASSEMBLY_DIMENSIONS_SCHEMA);
    expect(read.bundle.document.assemblyDimensions?.map(item => Object.keys(item).sort())).toEqual([['a', 'b', 'id', 'kind', 'leader', 'name']]);

    await openAssemblyFixtureCapture(page, saved, 'dimension3d-saved.pcada');
    await resetAssemblyFileGateway(page);
    await expect(rows).toHaveCount(1);
    await expect(value).toHaveText(valueText);

    const second = treeSectionRows(page, uiMessage('assembly', 'assembly.tree.components')).nth(1);
    await second.locator('.pcad-tree__more').click();
    const token = await beginRecompute(page);
    await page.getByRole('menuitem', { name: uiMessage('assembly', 'assembly.tool.delete'), exact: true }).click();
    await waitForRecompute(page, token);
    await expect(rows).toHaveCount(1);
    await expect(value).toHaveCount(0);
    const badge = rows.locator('.pcad-tree__badge');
    await expect(badge).toHaveText(uiMessage('view', 'measure.dimension3d.detached'));
    await expect(badge).toHaveAttribute('title', uiMessage('view', 'measure.dimension3d.reason.missingComponent'));
    expect(errors).toEqual([]);
  });

  test('一つの箱から 2 頂点と 2 平面を実選択し、対角線と直角を保存・再読込する', async ({ page }, info) => {
    await disableFilePickers(page);
    await page.goto('/');
    await waitForStartupReady(page);
    await openAssemblyFixtureCapture(page, await twoBoxAssemblyFile(40), 'dimension3d-picks.pcada');
    await resetAssemblyFileGateway(page);
    await page.locator('canvas.pcad-viewport__canvas').press('Home');

    const distance = await openDimensionDialog(page);
    await distance.getByRole('combobox').selectOption('pointDistance');
    // 一辺 20 mm の箱の上面。視線の軸に重ならない二つの角を選ぶ。
    await clickWorldPoint(page, [-10, -10, 10]);
    await clickWorldPoint(page, [-10, -10, 10]);
    await expect(distance.getByRole('status')).toHaveText(uiMessage('view', 'measure.dimension3d.reason.duplicate'));
    await clickWorldPoint(page, [10, 10, 10]);
    const distanceReady = await beginRecompute(page);
    const keepName = uiMessage('view', 'measure.dimension3d.keep');
    await expect(distance.getByRole('button', { name: keepName })).toHaveAttribute('aria-disabled', 'false');
    await distance.getByRole('button', { name: keepName }).click();
    await waitForRecompute(page, distanceReady);

    const angle = await openDimensionDialog(page);
    await angle.getByRole('combobox').selectOption('planeAngle');
    await clickWorldPoint(page, [0, 0, 10]);
    await clickWorldPoint(page, [0, -10, 0]);
    const angleReady = await beginRecompute(page);
    await expect(angle.getByRole('button', { name: keepName })).toHaveAttribute('aria-disabled', 'false');
    await angle.getByRole('button', { name: keepName }).click();
    await waitForRecompute(page, angleReady);

    const values = treeSectionRows(page, uiMessage('view', 'measure.dimension3d.section')).locator('.pcad-tree__count');
    const expected = [`28.2843 ${uiMessage('numericInput', 'numericInput.unit.mm')}`, `90 ${uiMessage('view', 'measure.unit.degree')}`];
    await expect(values).toHaveText(expected);
    const saved = await saveFlowFile(page, info.outputPath('dimension3d-picks-saved.pcada'));
    const read = await readDocumentBundle(saved, 'assembly');
    if (!read.ok || read.bundle.kind !== 'assembly') throw new Error('保存した組立を読めませんでした。');
    expect(read.bundle.document.schemaVersion).toBe(ASSEMBLY_ANGLE_RADIUS_SCHEMA);
    expect(read.bundle.document.mates).toEqual([]);
    const firstPart = { componentId: 'component-1', kind: 'subShape' };
    expect(read.bundle.document.assemblyDimensions).toMatchObject([
      { kind: 'pointDistance', a: firstPart, b: firstPart },
      { kind: 'planeAngle', a: firstPart, b: firstPart },
    ]);
    await openAssemblyFixtureCapture(page, saved, 'dimension3d-picks-saved.pcada');
    await expect(values).toHaveText(expected);
  });
});
