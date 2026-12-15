import { expect, type Locator } from '@playwright/test';
import { test } from './floatingViewportObservation.js';
import { chooseToolMenuItem, showStandardPartFields, standardPartFamilyField } from './assemblyTestSupport.js';
import { beginRecompute, waitForRecompute } from './recompute.js';
import { uiMessage } from './uiMessages.js';

const fastenerKinds = [
  { category: 'hexBolt', registrations: ['hex-bolt-main'] },
  { category: 'socketHeadCapScrew', registrations: ['socket-head-cap-screw'] },
  { category: 'panHeadScrew', registrations: ['cross-recessed-pan-head-screw'] },
  { category: 'springWasher', registrations: ['spring-washer-number2', 'spring-washer-number3'] },
] as const;
const plainWasherFamilies = ['plain-washer-normal', 'plain-washer-small', 'plain-washer-large'] as const;

function option(list: Locator, value: string): Locator {
  return list.locator(`option[value="${value}"]`);
}

test('旧来と登録規格が重なる5種類は選ぶ窓に一度ずつ出て、規格・形状で選び分けられる', async ({ page }) => {
  await page.goto('/');
  const token = await beginRecompute(page);
  await chooseToolMenuItem(page, uiMessage('toolbar', 'toolbar.fileMenu.groupLabel'), uiMessage('assembly', 'assembly.file.new'));
  await waitForRecompute(page, token);
  await chooseToolMenuItem(page, uiMessage('assembly', 'assembly.menu.build'), uiMessage('assembly', 'assembly.tool.placeStandardPart'));

  const dialog = page.getByRole('dialog', { name: uiMessage('assembly', 'assembly.standardPart.title'), exact: true });
  const gallery = dialog.getByRole('group', {
    name: uiMessage('assembly', 'assembly.standardPart.gallery.label'), exact: true,
  });
  const tile = (kind: string): Locator => gallery.getByRole('button', {
    name: uiMessage('assembly', `assembly.standardPart.${kind}`), exact: true,
  });
  for (const { category } of fastenerKinds) await expect(tile(category)).toHaveCount(1);
  const washer = tile('plainWasher');
  await expect(washer).toHaveCount(1);
  await washer.click();
  await showStandardPartFields(page);

  const categoryList = dialog.getByRole('combobox', {
    name: uiMessage('assembly', 'assembly.standardPart.category'), exact: true,
  });
  const variantList = dialog.getByRole('combobox', {
    name: uiMessage('assembly', 'assembly.standardPart.variant'), exact: true,
  });
  await expect(categoryList).toHaveValue('mechanical');
  await expect(option(categoryList, 'plainWasher')).toHaveCount(0);
  const familyList = standardPartFamilyField(dialog);
  await expect(familyList).toHaveValue('plain-washer-normal');
  for (const family of plainWasherFamilies) await expect(option(familyList, family)).toHaveCount(1);
  for (const { registrations } of fastenerKinds) {
    for (const family of registrations) await expect(option(familyList, family)).toHaveCount(0);
  }

  for (const { category, registrations } of fastenerKinds) {
    await expect(option(categoryList, category)).toHaveCount(1);
    await categoryList.selectOption(category);
    await expect(variantList).toHaveCount(1);
    await expect(option(variantList, '')).toHaveCount(1);
    await expect(variantList.locator('option')).toHaveCount(registrations.length + 1);
    for (const family of registrations) {
      await expect(option(variantList, family)).toHaveCount(1);
      await variantList.selectOption(family);
      await expect(variantList).toHaveValue(family);
      await expect(categoryList).toHaveValue(category);
      await expect(familyList).toHaveCount(0);
    }
    await variantList.selectOption('');
    await expect(variantList).toHaveValue('');
    await expect(categoryList).toHaveValue(category);
  }
});
