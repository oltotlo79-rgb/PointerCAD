import { expect } from '@playwright/test';
import { test } from './floatingViewportObservation.js';
import { startAssembly } from './aluminumFrameCatalogFlow.js';
import { chooseToolMenuItem, readAssemblyStats, showStandardPartFields, standardPartFamilyField } from './assemblyTestSupport.js';
import { beginRecompute, waitForRecompute } from './recompute.js';
import { uiMessage } from './uiMessages.js';

test('規格部品の絞りは絵から戻ると残り、族を選び直すか閉じると解除される(X-03)', async ({ page }) => {
  await startAssembly(page, undefined);
  const openPicker = () => chooseToolMenuItem(
    page, uiMessage('assembly', 'assembly.menu.build'), uiMessage('assembly', 'assembly.tool.placeStandardPart'));
  await openPicker();
  const dialog = await showStandardPartFields(page);
  const button = (key: string) => dialog.getByRole('button', { name: uiMessage('assembly', key), exact: true });
  const family = standardPartFamilyField(dialog);
  const size = dialog.getByRole('combobox', { name: uiMessage('assembly', 'assembly.standardPart.size'), exact: true });
  const inner = uiMessage('catalog', 'catalog.dimension.innerDiameter');
  const bound = (side: 'min' | 'max') => dialog.getByRole('textbox', {
    name: uiMessage('catalog', `catalog.filter.${side}`).replace('{field}', inner), exact: true,
  });
  const place = button('assembly.standardPart.place');

  await dialog.getByRole('combobox', { name: uiMessage('assembly', 'assembly.standardPart.category'), exact: true })
    .selectOption('mechanical');
  await family.selectOption('angular-contact-ball-bearing');
  await expect(size.locator('option')).toHaveCount(183);
  await bound('max').fill('0');
  await expect(place).toBeDisabled();
  await button('assembly.standardPart.gallery.show').click();
  await showStandardPartFields(page);
  await expect(bound('max')).toHaveValue('0');
  await expect(place).toBeDisabled();

  await bound('max').fill('20+');
  await button('assembly.standardPart.gallery.show').click();
  await showStandardPartFields(page);
  await expect(bound('max')).toHaveValue('20+');
  await bound('max').fill('');
  await expect(size.locator('option')).toHaveCount(183);
  await bound('min').fill('500');
  await expect(place).toBeDisabled();
  await family.selectOption('o-ring-p');
  await expect(bound('min')).toHaveValue('');
  await expect(size.locator('option')).toHaveCount(122);

  const search = dialog.getByRole('searchbox', { name: uiMessage('assembly', 'assembly.standardPart.search.label'), exact: true });
  const results = dialog.getByRole('listbox', { name: uiMessage('assembly', 'assembly.standardPart.search.results'), exact: true });
  const searchRing = async () => {
    await search.fill(`${inner} 19〜21 P20`);
    const first = results.getByRole('option').first();
    await expect(first).toContainText(uiMessage('catalog', 'catalog.mechanical.row.oRing')
      .replace('{size}', 'P20').replace('{inner}', '19.8').replace('{section}', '2.4'));
    await first.click();
    await expect(size).toHaveValue('P20');
    await expect(bound('min')).toHaveValue('19');
    await expect(bound('max')).toHaveValue('21');
  };
  await searchRing();
  await button('assembly.standardPart.close').click();
  await expect(dialog).toHaveCount(0);
  await openPicker();
  await showStandardPartFields(page);
  await expect(bound('min')).toHaveValue('');
  await expect(bound('max')).toHaveValue('');
  expect((await readAssemblyStats(page)).components).toHaveLength(0);

  await searchRing();
  const token = await beginRecompute(page);
  await place.click();
  await waitForRecompute(page, token);
  expect((await readAssemblyStats(page)).components).toHaveLength(1);
});
