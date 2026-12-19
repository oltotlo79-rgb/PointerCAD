import { expect, type Page } from '@playwright/test';
import { test } from './floatingViewportObservation.js';
import { readPcadaFile } from '@pointercad/io';
import { startAssembly } from './aluminumFrameCatalogFlow.js';
import { chooseToolMenuItem, readAssemblyStats, showStandardPartFields, standardPartFamilyField } from './assemblyTestSupport.js';
import { componentRows, expectVectorClose } from './boltedJointTestSupport.js';
import { fieldByMessageKey } from './fieldByLabel.js';
import { fillPlacementAngles, fillPlacementPosition } from './placementPoseFields.js';
import { beginRecompute, waitForRecompute } from './recompute.js';
import { openSaveFlowFile, saveFlowFile } from './saveResponsivenessFlow.js';
import { uiMessage } from './uiMessages.js';

const holder = {
  family: 'shaft-holder-specified',
  fields: [
    ['width', 'catalog.dimension.width', '64'],
    ['depth', 'catalog.mechanical.shaftHolder.depth', '24'],
    ['height', 'catalog.dimension.height', '36'],
    ['shaftDiameter', 'catalog.mechanical.linearShaft.diameter', '10+6'],
    ['mountDiameter', 'catalog.mechanical.shaftHolder.mountDiameter', '6'],
    ['mountSpacing', 'catalog.mechanical.shaftHolder.mountSpacing', '44'],
  ],
  choices: [],
  invalid: ['catalog.mechanical.shaftHolder.mountSpacing', '62'],
  unaffected: 'catalog.dimension.height',
  position: [25, -15, 5],
  angle: '90',
  rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2],
} as const;

const screw = {
  family: 'ball-screw-specified',
  fields: [
    ['shaftDiameter', 'catalog.mechanical.ballScrew.shaftDiameter', '20'],
    ['shaftLength', 'catalog.mechanical.ballScrew.shaftLength', '60*2'],
    ['lead', 'catalog.mechanical.ballScrew.lead', '5'],
    ['grooveDepth', 'catalog.mechanical.ballScrew.grooveDepth', '1'],
    ['endMargin', 'catalog.mechanical.ballScrew.endMargin', '10'],
    ['nutDiameter', 'catalog.mechanical.ballScrew.nutDiameter', '34'],
    ['nutBore', 'catalog.mechanical.ballScrew.nutBore', '20.5'],
    ['nutLength', 'catalog.mechanical.ballScrew.nutLength', '24'],
    ['nutStart', 'catalog.mechanical.ballScrew.nutStart', '37'],
  ],
  // 既定は実際の形(溝を削る)。画面検査は溝を省いた形で置く(2026-12-19 の利用者の指示「テストでは省略していい」)。
  choices: [['representation', 'catalog.representation.label', 'modeled', 'simplified']],
  invalid: ['catalog.mechanical.ballScrew.lead', '1'],
  unaffected: 'catalog.mechanical.ballScrew.shaftLength',
  position: [155, 20, 10],
  angle: '-90',
  rotation: [0, 0, -Math.SQRT1_2, Math.SQRT1_2],
} as const;

async function ghostOrigin(page: Page): Promise<unknown> {
  return page.evaluate(() => {
    const read: unknown = Reflect.get(window, 'pcadViewportPlacementGhost');
    const ghost: unknown = typeof read === 'function' ? read() : null;
    if (typeof ghost !== 'object' || ghost === null || Reflect.get(ghost, 'shown') !== true) return null;
    const origin: unknown = Reflect.get(ghost, 'origin');
    return origin;
  });
}

test('寸法指定の軸保持具とボールねじは不正な寸法を示し、調整した配置・式を保存して戻せる(P-14b/c)', async ({ page }, info) => {
  page.on('console', (message) => {
    if (message.text().startsWith('[pcad:shaft-groove-phase]')) console.log(message.text());
  });
  await startAssembly(page, undefined);
  await chooseToolMenuItem(page, uiMessage('assembly', 'assembly.menu.build'), uiMessage('assembly', 'assembly.tool.placeStandardPart'));
  const dialog = await showStandardPartFields(page);
  const category = dialog.getByRole('combobox', { name: uiMessage('assembly', 'assembly.standardPart.category'), exact: true });
  const family = standardPartFamilyField(dialog);
  const button = (key: string) => dialog.getByRole('button', { name: uiMessage('assembly', key), exact: true });
  const field = (key: string) => fieldByMessageKey(page, dialog, 'catalog', key, { controlSelector: 'input' });
  const choice = (key: string) => fieldByMessageKey(page, dialog, 'catalog', key, { controlSelector: 'select' });
  const adjust = button('assembly.place.adjust');
  const place = button('assembly.standardPart.place');
  const alert = dialog.getByRole('alert');
  const mechanisms = [holder, screw] as const;

  await category.selectOption('mechanical');
  for (const [index, part] of mechanisms.entries()) {
    await family.selectOption(part.family);
    for (const [, key, value] of part.fields) {
      await expect(field(key)).toHaveValue('');
      await field(key).fill(value);
    }
    for (const [, key, initial, value] of part.choices) {
      await expect(choice(key)).toHaveValue(initial);
      await choice(key).selectOption(value);
    }
    const [badKey, badValue] = part.invalid;
    await field(badKey).fill(badValue);
    await place.click();
    await expect(alert).toContainText(uiMessage('catalog', badKey));
    await expect(field(badKey)).toHaveAttribute('aria-invalid', 'true');
    await expect(field(part.unaffected)).not.toHaveAttribute('aria-invalid', 'true');
    await adjust.click();
    await expect(adjust).toHaveAttribute('aria-pressed', 'false');
    await expect(componentRows(page)).toHaveCount(index);

    const original = part.fields.find(([, key]) => key === badKey);
    if (original === undefined) throw new Error(part.family);
    await field(badKey).fill(original[2]);
    await adjust.click();
    await expect(adjust).toHaveAttribute('aria-pressed', 'true');
    await expect(alert).toHaveCount(0);
    await fillPlacementAngles(dialog, ['', '', part.angle]);
    await fillPlacementPosition(dialog, part.position.map(String));
    await expect.poll(() => ghostOrigin(page)).toEqual(part.position);
    await expect(componentRows(page)).toHaveCount(index);

    const token = await beginRecompute(page);
    await place.click();
    await waitForRecompute(page, token);
    await expect(componentRows(page)).toHaveCount(index + 1);
    await expect(adjust).toHaveAttribute('aria-pressed', 'false');
    const placed = (await readAssemblyStats(page)).components[index]?.resolved;
    expect(placed?.position).toEqual(part.position);
    expectVectorClose(placed?.rotation ?? [], part.rotation);
  }

  const placed = (await readAssemblyStats(page)).components;
  await button('assembly.standardPart.close').click();
  await expect(dialog).toHaveCount(0);
  const path = info.outputPath('specified-mechanisms.pcada');
  const bytes = await saveFlowFile(page, path);
  const saved = await readPcadaFile(bytes);
  if (!saved.ok) throw new Error(saved.error.code);
  expect(saved.document.components).toHaveLength(2);
  for (const [index, part] of mechanisms.entries()) {
    expect(saved.document.components[index]?.source).toMatchObject({
      kind: 'standardPart', catalog: 'catalogItem', options: {
        family: part.family, item: 'specified', ...Object.fromEntries(part.fields.map(([key, , value]) => [key, value])),
        ...Object.fromEntries(part.choices.map(([key, , , value]) => [key, value])),
      },
    });
  }
  await openSaveFlowFile(page, path);
  await expect(componentRows(page)).toHaveCount(2);
  const reopened = (await readAssemblyStats(page)).components;
  expect(reopened.map(({ id, sourceRef }) => [id, sourceRef])).toEqual(placed.map(({ id, sourceRef }) => [id, sourceRef]));
  for (const [index, part] of mechanisms.entries()) {
    expect(reopened[index]?.resolved?.position).toEqual(part.position);
    expectVectorClose(reopened[index]?.resolved?.rotation ?? [], part.rotation);
  }
});
