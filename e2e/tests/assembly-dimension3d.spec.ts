import { expect, test } from '@playwright/test';
import { readDocumentBundle } from '@pointercad/io';
import { openAssemblyFixtureCapture, selectComponent, treeSectionRows } from './assemblyCaptureSupport.js';
import { chooseToolMenuItem, resetAssemblyFileGateway, twoBoxAssemblyFile } from './assemblyTestSupport.js';
import { disableFilePickers } from './filePickers.js';
import { beginRecompute, waitForRecompute } from './recompute.js';
import { saveFlowFile } from './saveResponsivenessFlow.js';
import { uiMessage } from './uiMessages.js';

/*
 * 組立の 3D の寸法記入: 箱 2 つ(X に 40 離す)の原点 2 つを合致の窓で選び「寸法として残す」と、モデルブラウザに「3D の寸法」の節が
 * 出て値 40 mm(手で解いた値)を出す。保存したファイルは記入を値なしで持ち、開き直しても同じ値。相手の部品を消すと記入は残り、
 * 値の代わりに「参照が外れた」の印と理由(説明)を出す。
 */
test.describe('組立の 3D の寸法記入', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('原点 2 つの間を残し、保存して開き直しても 40 mm のまま、相手を消すと参照が外れた印になる', async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await disableFilePickers(page);
    await page.goto('/');
    await openAssemblyFixtureCapture(page, await twoBoxAssemblyFile(40), 'dimension3d.pcada');
    await resetAssemblyFileGateway(page);

    await chooseToolMenuItem(page, uiMessage('assembly', 'assembly.menu.mate'), uiMessage('assembly', 'assembly.tool.mateDistance'));
    const dialog = page.getByRole('dialog', { name: uiMessage('assembly', 'assembly.mate.title'), exact: true });
    await expect(dialog).toBeVisible();
    for (const index of [0, 1]) {
      await selectComponent(page, index);
      await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.mate.origin.origin'), exact: true }).click();
    }
    const keep = dialog.getByRole('button', { name: uiMessage('view', 'measure.dimension3d.keep'), exact: true });
    await expect(keep).toHaveAttribute('aria-disabled', 'false');
    await keep.click();
    await expect(dialog).toHaveCount(0);

    const rows = treeSectionRows(page, uiMessage('view', 'measure.dimension3d.section'));
    const value = rows.locator('.pcad-tree__count');
    const valueText = `40 ${uiMessage('numericInput', 'numericInput.unit.mm')}`;
    await expect(rows).toHaveCount(1);
    await expect(rows.locator('.pcad-tree__label')).toHaveText(uiMessage('view', 'measure.dimension3d.defaultName').replace('{count}', '1'));
    await expect(value).toHaveText(valueText);
    await expect(value).toHaveAttribute('title', uiMessage('view', 'measure.dimension3d.valueHint').replace('{value}', '40'));

    const saved = await saveFlowFile(page, info.outputPath('dimension3d-saved.pcada'));
    const read = await readDocumentBundle(saved, 'assembly');
    if (!read.ok || read.bundle.kind !== 'assembly') throw new Error('保存した組立を読めませんでした。');
    expect(read.bundle.document.schemaVersion).toBe(28);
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
});
