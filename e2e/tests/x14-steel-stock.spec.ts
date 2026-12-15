import { expect, test, type Locator, type Page } from '@playwright/test';
import { readPcadaFile } from '@pointercad/io';

import { startAssembly } from './aluminumFrameCatalogFlow.js';
import { chooseToolMenuItem, readAssemblyStats, showStandardPartFields, standardPartFamilyField } from './assemblyTestSupport.js';
import { componentRows, expectVectorClose } from './boltedJointTestSupport.js';
import { fieldByMessageKey } from './fieldByLabel.js';
import { fillPlacementAngles, fillPlacementPosition } from './placementPoseFields.js';
import { beginRecompute, waitForRecompute } from './recompute.js';
import { openSaveFlowFile, saveFlowFile } from './saveResponsivenessFlow.js';
import { uiMessage } from './uiMessages.js';

const measured = '[[0,0,30]]';
const markedRound = 'round-SS400-28';
const unconfirmedRound = 'round-SS400-6';
const firstRoadPlate = 'road-plate-19-1524-3048';
const secondRoadPlate = 'road-plate-22-1524-3048';

async function steelPicker(page: Page): Promise<Locator> {
  await chooseToolMenuItem(page, uiMessage('assembly', 'assembly.menu.build'), uiMessage('assembly', 'assembly.tool.placeStandardPart'));
  const dialog = await showStandardPartFields(page);
  const category = dialog.getByRole('combobox', { name: uiMessage('assembly', 'assembly.standardPart.category'), exact: true });
  await category.selectOption('steel');
  await expect(standardPartFamilyField(dialog).locator('option[value="steel-stock-round-bars"]')).toHaveCount(1);
  return dialog;
}

function button(dialog: Locator, key: string): Locator {
  return dialog.getByRole('button', { name: uiMessage('assembly', key), exact: true });
}

async function confirmPart(page: Page, dialog: Locator): Promise<void> {
  const token = await beginRecompute(page);
  await button(dialog, 'assembly.standardPart.place').click();
  await waitForRecompute(page, token);
}

async function expectBarCuttingRow(dialog: Locator): Promise<void> {
  const details = dialog.locator('details').filter({ hasText: uiMessage('catalog', 'catalog.stock.title') });
  await expect(details).toHaveCount(1);
  if (await details.getAttribute('open') === null) await details.locator('summary').click();
  const row = details.getByRole('table').first().locator('tbody tr');
  await expect(row).toHaveCount(1);
  await expect(row.getByRole('cell').nth(2)).toHaveText('300');
  await expect(row.getByRole('cell').nth(3)).toHaveText('1');
  await expect(row.getByRole('cell').nth(4)).toHaveText('300');
}

async function setMeasuredRoadPlate(page: Page, dialog: Locator): Promise<void> {
  await standardPartFamilyField(dialog).selectOption('steel-road-plate-measured');
  const items = dialog.locator('[data-standard-part-field="size"]');
  const holes = fieldByMessageKey(page, dialog, 'catalog', 'catalog.steel.roadPlateHoles', { controlSelector: 'textarea' });
  await items.selectOption(firstRoadPlate);
  await holes.fill(measured);
  await items.selectOption(secondRoadPlate);
  await expect(holes).toHaveValue('');
  await button(dialog, 'assembly.standardPart.place').click();
  await expect(holes).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByRole('alert')).toContainText(uiMessage('catalog', 'catalog.steel.roadPlateHoles'));
  await expect(componentRows(page)).toHaveCount(1);
  await items.selectOption(firstRoadPlate);
  await expect(holes).toHaveValue(measured);
  await button(dialog, 'assembly.place.adjust').click();
  await expect(button(dialog, 'assembly.place.adjust')).toHaveAttribute('aria-pressed', 'true');
  await fillPlacementAngles(dialog, ['', '', '90']);
  await fillPlacementPosition(dialog, ['200', '-20', '5']);
  await confirmPart(page, dialog);
  await expect(componentRows(page)).toHaveCount(2);
}

test('鋼材の行別実測・配置・保存再開と部品表／切断を規格品の入口から確かめる（X-14）', async ({ page }, info) => {
  await startAssembly(page, undefined);
  const dialog = await steelPicker(page);
  const family = standardPartFamilyField(dialog);
  const items = dialog.locator('[data-standard-part-field="size"]');
  await family.selectOption('steel-stock-round-bars');
  await expect(items).not.toHaveValue(unconfirmedRound);
  await items.selectOption(unconfirmedRound);
  await expect(dialog.getByText(uiMessage('catalog', 'catalog.steel.unconfirmed'), { exact: true })).toBeVisible();
  await items.selectOption(markedRound);
  const length = fieldByMessageKey(page, dialog, 'catalog', 'catalog.mechanical.length', { controlSelector: 'input' });
  await length.fill('250+50');
  await confirmPart(page, dialog);
  await expect(componentRows(page)).toHaveCount(1);
  await expectBarCuttingRow(dialog);
  await setMeasuredRoadPlate(page, dialog);
  await button(dialog, 'assembly.standardPart.close').click();
  await expect(dialog).toHaveCount(0);

  const savedPath = info.outputPath('x14-steel-stock.pcada');
  const saved = await readPcadaFile(await saveFlowFile(page, savedPath));
  if (!saved.ok) throw new Error(saved.error.code);
  expect(saved.document.components).toHaveLength(2);
  expect(saved.document.components[0]?.source).toMatchObject({ kind: 'standardPart', catalog: 'catalogItem',
    options: { family: 'steel-stock-round-bars', item: markedRound, length: '250+50' } });
  expect(saved.document.components[1]?.source).toMatchObject({ kind: 'standardPart', catalog: 'catalogItem',
    options: { family: 'steel-road-plate-measured', item: firstRoadPlate, holes: measured } });
  await openSaveFlowFile(page, savedPath);
  await expect(componentRows(page)).toHaveCount(2);
  const reopened = await readAssemblyStats(page);
  expect(reopened.components[1]?.resolved?.position).toEqual([200, -20, 5]);
  expectVectorClose(reopened.components[1]?.resolved?.rotation ?? [], [0, 0, Math.SQRT1_2, Math.SQRT1_2]);

  const reopenedPicker = await steelPicker(page);
  await standardPartFamilyField(reopenedPicker).selectOption('steel-stock-round-bars');
  await expectBarCuttingRow(reopenedPicker);
  await button(reopenedPicker, 'assembly.standardPart.close').click();
  await page.getByRole('group', { name: '組む' }).getByRole('button', { name: '部品表', exact: true }).click();
  const bom = page.locator('.pcad-bom__table tbody tr');
  await expect(bom).toHaveCount(2);
  await expect(bom.filter({ hasText: '丸鋼' })).toContainText('SS400');
  await expect(bom.filter({ hasText: '敷板' })).toContainText('鋼種未公表');
});
