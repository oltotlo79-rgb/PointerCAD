// Coordinator staging path: e2e/tests/electron-frame-foot-counterbore.spec.ts
/// <reference lib="dom" />
import { readFile, writeFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';

import { readDocumentBundle, writeDocumentBundle } from '@pointercad/io';
import {
  addComponent, createAssemblyDocument, createAssemblyDocumentBundle, createComponentFor, DEFAULT_COMPONENT_PLACEMENT,
  type StandardPartSource,
} from '@pointercad/model';
import { choice, openFramePicker, startAssembly } from './aluminumFrameCatalogFlow.js';
import { readAssemblyStats } from './assemblyTestSupport.js';
import { clickWorldPointChecked, componentRows, goHome } from './boltedJointTestSupport.js';
import { launchDesktop } from './electronAppFlow.js';
import { useSimplifiedPlacementThreads } from './placementThreadSettingFlow.js';
import { fieldByMessageKey } from './fieldByLabel.js';
import type { WorldPoint } from './homeViewProjection.js';
import { beginRecompute, waitForRecompute } from './recompute.js';
import { openSaveFlowFile, saveFlowFile } from './saveResponsivenessFlow.js';
import { uiMessage } from './uiMessages.js';

const FAMILY = 't-slot-foot-base';
// 置く点はホーム視点の中で、規格部品の窓・時間軸・ビューキューブに覆われず、先に置いた部品の頂点から離れ、平面で重ならない 20 mm の格子点。
const CASES = [
  ['foot-59x25x12-h2-d9-stainless-130g', '59×25×12（取付け穴 2・φ9・ステンレス）（質量 130 g）', 9, 14, 8.5, [0, 0, 0]],
  ['foot-78x38x16-h2-d14-stainless', '78×38×16（取付け穴 2・φ14・ステンレス）', 14, 20, 12.5, [-20, 40, 0]],
  ['foot-78x38x16-h2-d14-steel', '78×38×16（取付け穴 2・φ14・鋼）', 14, 20, 12.5, [-20, 120, 0]],
  ['foot-79x75x16-h4-d9-stainless-729g', '79×75×16（取付け穴 4・φ9・ステンレス）（質量 729 g）', 9, 14, 8.5, [-120, 100, 0]],
  ['foot-79x75x16-h4-d9-steel-723g', '79×75×16（取付け穴 4・φ9・鋼）（質量 723 g）', 9, 14, 8.5, [80, -20, 0]],
] as const;
const revision = { catalogRevision: 't-slot-foot-base-2026-11-r1', generatorRevision: 'frame-part-1' } as const;
const FRAME_FAMILY = 't-slot-frame-s6';
const frameRevision = { catalogRevision: 't-slot-frame-s6-2026-11-r1', generatorRevision: 't-slot-2' } as const;
const FRAMES = [
  { key: 's6-20x20-tb', width: 20, height: 20, centerHole: 4.2, point: [40, 40, 0] },
  { key: 's6-20x40-tl', width: 20, height: 40, centerHole: null, point: [20, -40, 0] },
  { key: 's6-25x25', width: 25, height: 25, centerHole: 6.8, point: [20, 80, 0] },
] as const;

/*
 * K-19 部品表の期待(画面を見ずに、行の表と密度の表から決めた値。行ごとに全部の欄を完全一致で比べる)。並びは置いた順(番号順が既定)。
 * - 旧キーの部品は、名前が保存した名前(旧足板 n)。材質を持たない前の部品なので材質は既定の鋼(K-06 の決まり。部品表の材質の既定は
 *   bom.ts の bomMaterialId と massProperties.ts の materialOf)。質量は行が持つ 1 個の値(framePartRows.ts の massG)。
 * - 座ぐりつきの新しい部品は、名前が行の呼び(framePartCatalog.ts の FOOT_BASE_ROWS が質量の書き添えを外して座ぐりを足した呼び)、
 *   材質は置く時に付く行の密度の材質(catalogFamilyChoices.ts の commitCatalogItemChoice)。行は質量を持たない(massG: null)ので、
 *   質量は形の体積 × 密度。独立の期待(手で計算): 体積 = 幅 × 奥行 × 厚さ − 穴の数 × [π(d/2)²·厚さ + π((D/2)² − (d/2)²)·座ぐりの深さ]、
 *   密度は鋼 7.85・ステンレス 7.93 g/cm³(densityMaterials.ts)、表示は有効 6 桁。
 *   59×25×12・2-φ9・座ぐり φ14 深さ 8.5: 17700 − 974.75π = 14637.7326 mm³ → ステンレス 116.077 g、鋼 114.906 g。
 *   78×38×16・2-φ14・座ぐり φ20 深さ 12.5: 47424 − 2843π = 38492.4521 mm³ → ステンレス 305.245 g、鋼 302.166 g。
 *   79×75×16・4-φ9・座ぐり φ14 深さ 8.5: 94800 − 2273.5π = 87657.5891 mm³ → ステンレス 695.125 g、鋼 688.112 g。
 * - 断面は、名前が「アルミフレーム <呼び>×<長さ>」(tSlotFrameCatalog.ts の frameName)、材質はアルミ、質量は行の単位質量 × 長さ
 *   (frameDimensionedRows.ts の 0.54・0.78・0.78 kg/m × 0.5 m = 270・390・390 g)。
 */
const BOM_COLUMNS = ['number', 'name', 'quantity', 'material', 'mass'] as const;
const STEEL = uiMessage('solid', 'material.steel');
const STAINLESS = uiMessage('solid', 'material.stainless');
const ALUMINUM = uiMessage('solid', 'material.aluminum');
type BomExpectation = readonly (readonly [name: string, material: string, mass: string])[];
const FOOT_BOM: BomExpectation = [
  ['旧足板 1', STEEL, '130 g'], ['旧足板 2', STEEL, '330 g'], ['旧足板 3', STEEL, '328 g'],
  ['旧足板 4', STEEL, '729 g'], ['旧足板 5', STEEL, '723 g'],
  ['フットベース 59×25×12（取付け穴 2・φ9・ステンレス）（座ぐり φ14・深さ 8.5）', STAINLESS, '116.077 g'],
  ['フットベース 78×38×16（取付け穴 2・φ14・ステンレス）（座ぐり φ20・深さ 12.5）', STAINLESS, '305.245 g'],
  ['フットベース 78×38×16（取付け穴 2・φ14・鋼）（座ぐり φ20・深さ 12.5）', STEEL, '302.166 g'],
  ['フットベース 79×75×16（取付け穴 4・φ9・ステンレス）（座ぐり φ14・深さ 8.5）', STAINLESS, '695.125 g'],
  ['フットベース 79×75×16（取付け穴 4・φ9・鋼）（座ぐり φ14・深さ 8.5）', STEEL, '688.112 g'],
  ['アルミフレーム 溝幅 6 20×20 2 面溝（向かい合う・上下）×500', ALUMINUM, '270 g'],
  ['アルミフレーム 溝幅 6 20×40 2 面溝（上 1 本・左 2 本）×500', ALUMINUM, '390 g'],
  ['アルミフレーム 溝幅 6 25×25（中央穴 Ø6.8・四隅穴 4-Ø4.2）×500', ALUMINUM, '390 g'],
];
const STEEL_FOOT_BOM: BomExpectation = [
  ['旧足板 1', STEEL, '130 g'], ['旧足板 2', STEEL, '137 g'],
  ['フットベース 59×25×12（取付け穴 2・φ9・鋼）（座ぐり φ14・深さ 8.5）（アジャスターのめねじ M12）', STEEL, '114.906 g'],
  ['フットベース 59×25×12（取付け穴 2・φ9・鋼）（座ぐり φ14・深さ 8.5）（アジャスターのめねじ M8）', STEEL, '114.906 g'],
];

function legacyCoordinate(value: number) {
  // The fixture writes only small integer coordinates, as they appear in a saved document.
  const literal = String(value);
  return { source: literal, value, display: literal };
}

async function oldAssemblyFile(cases: readonly (readonly [string, string, ...unknown[]])[] = CASES) {
  let document = createAssemblyDocument('座ぐり足板の旧保存');
  for (const [index, [key, oldLabel]] of cases.entries()) {
    const source: StandardPartSource = { kind: 'standardPart', catalog: 'catalogItem', size: `フットベース ${oldLabel}`,
      options: { family: FAMILY, item: key }, ...revision };
    const position = [legacyCoordinate(100 * (index - 2)), legacyCoordinate(180), legacyCoordinate(0)] as const;
    document = addComponent(document, createComponentFor(document, source, {
      name: `旧足板 ${index + 1}`, placement: { ...DEFAULT_COMPONENT_PLACEMENT, position },
    }));
  }
  return { document, bytes: await writeDocumentBundle(createAssemblyDocumentBundle(document)) };
}

async function fixedGrid(page: Page): Promise<void> {
  const gear = page.getByRole('button', { name: uiMessage('toolbar', 'toolbar.settings.open'), exact: true });
  await gear.click();
  const form = page.getByRole('form', { name: uiMessage('view', 'settings.grid.title'), exact: true });
  await form.getByRole('combobox', { name: uiMessage('view', 'settings.grid.mode'), exact: true }).selectOption('fixed');
  const fields = form.locator('input');
  await expect(fields).toHaveCount(2);
  await fields.nth(0).fill('20');
  await fields.nth(1).fill('20');
  await form.getByRole('button', { name: uiMessage('view', 'settings.grid.apply'), exact: true }).click();
  await expect(form).toHaveAttribute('data-settings-draft', 'false');
  await gear.click();
  await expect(form).toHaveCount(0);
}

async function dimensionsTable(dialog: Locator): Promise<Locator> {
  const open = dialog.getByText(uiMessage('catalog', 'catalog.dimensionFigure.title'), { exact: true });
  const table = dialog.locator('table.pcad-dimension-figure__table');
  if (!await table.isVisible()) await open.click();
  await expect(table).toBeVisible();
  return table;
}

function dimensionCells(table: Locator, title: string): Locator {
  return table.getByRole('row').filter({
    // has は各行の中で探すので、外の表からの鎖を持たない locator で渡す(行の中の、名前が完全一致の見出し)。
    has: table.page().getByRole('rowheader', { name: title, exact: true }),
  }).getByRole('cell');
}

async function checkFootDimensions(dialog: Locator, through: number, diameter: number, depth: number): Promise<void> {
  const table = await dimensionsTable(dialog);
  await expect(dimensionCells(table, uiMessage('catalog', 'catalog.dimension.holeDiameter'))).toHaveText([String(through), 'mm']);
  await expect(dimensionCells(table, uiMessage('numericInput', 'numericInput.field.counterboreDiameter'))).toHaveText([String(diameter), 'mm']);
  await expect(dimensionCells(table, uiMessage('numericInput', 'numericInput.field.counterboreDepth'))).toHaveText([String(depth), 'mm']);
}

async function checkFrameDimensions(dialog: Locator, frame: typeof FRAMES[number]): Promise<void> {
  const table = await dimensionsTable(dialog);
  const cells = (key: string): Locator => dimensionCells(table, uiMessage('catalog', `catalog.dimension.${key}`));
  await expect(cells('width')).toHaveText([String(frame.width), 'mm']);
  await expect(cells('height')).toHaveText([String(frame.height), 'mm']);
  await expect(cells('slotOpening')).toHaveText(['6', 'mm']);
  if (frame.centerHole !== null) {
    await expect(cells('centerHole')).toHaveText([String(frame.centerHole), 'mm']);
  } else {
    await expect(cells('centerHole')).toHaveCount(0);
    await expect(cells('holeCount')).toHaveText(['2', '']);
    await expect(cells('holeDiameter')).toHaveText(['4.2', 'mm']);
    await expect(cells('holePitch')).toHaveText(['20', 'mm']);
  }
}

async function placeAt(page: Page, dialog: Locator, point: WorldPoint, count: number): Promise<void> {
  const button = dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.placePoint.label'), exact: true });
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByText(uiMessage('assembly', 'assembly.placePoint.hint'), { exact: true })).toBeVisible();
  const token = await beginRecompute(page);
  await clickWorldPointChecked(page, point);
  await waitForRecompute(page, token);
  await expect(componentRows(page)).toHaveCount(count);
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await readAssemblyStats(page)).components[count - 1]?.displayed?.position).toEqual(point);
}

async function attachScreen(page: Page, info: TestInfo, name: string): Promise<void> {
  const path = info.outputPath(`${name}.png`);
  await page.screenshot({ path });
  await info.attach(name, { path, contentType: 'image/png' });
}

async function attachRecord(info: TestInfo, name: string, data: unknown): Promise<void> {
  const path = info.outputPath(`${name}.json`);
  await writeFile(path, JSON.stringify(data, null, 2), { flag: 'wx' });
  await info.attach(name, { path, contentType: 'application/json' });
}

/**
 * 部品表を開き、見出しと全部の行を期待と完全一致で比べて、行の全部の欄を返す(開き方と探し方は aluminumFrameCatalogFlow.ts の bomRows と同じ)。
 * 質量は形の組み直しの後に出るので、行ごとに Playwright の待つ形で比べる。
 */
async function expectBom(page: Page, expected: BomExpectation): Promise<string[][]> {
  await page.getByRole('group', { name: uiMessage('assembly', 'assembly.menu.build') })
    .getByRole('button', { name: uiMessage('assembly', 'assembly.tool.bom'), exact: true }).click();
  await expect(page.locator('.pcad-bom__table thead th'))
    .toHaveText(BOM_COLUMNS.map(column => uiMessage('assembly', `assembly.bom.column.${column}`)));
  const rows = page.locator('.pcad-bom__table tbody tr.pcad-bom__row');
  await expect(rows).toHaveCount(expected.length);
  for (const [index, [name, material, mass]] of expected.entries()) {
    await expect(rows.nth(index).locator('td')).toHaveText([String(index + 1), name, '1', material, mass]);
  }
  return Promise.all((await rows.all()).map(row => row.locator('td').allTextContents()));
}

test('K-19 N-03 旧脚板5個と新しい脚板5個・断面3個を保存し冷再開する', async ({ playwright }, info) => {
  test.setTimeout(300_000);
  const seed = info.outputPath('old-foot-bases.pcada');
  const savedPath = info.outputPath('foot-bases.pcada');
  const { document, bytes } = await oldAssemblyFile();
  await writeFile(seed, bytes);
  const first = await launchDesktop(playwright, info);
  let savedComponents;
  let savedBom: string[][] | undefined;
  try {
    const page = await first.app.firstWindow();
    await page.setViewportSize({ width: 1440, height: 900 });
    await useSimplifiedPlacementThreads(page);
    await startAssembly(page, first.app);
    await fixedGrid(page);
    await openSaveFlowFile(page, seed, first.app);
    await expect(componentRows(page)).toHaveCount(5);
    await goHome(page);
    const dialog = await openFramePicker(page);
    const families = choice(dialog, 'catalog', 'catalog.frame.kind');
    await families.selectOption(FAMILY);
    const sizes = choice(dialog, 'assembly', 'assembly.standardPart.size');
    for (const [index, [key, , through, diameter, depth, point]] of CASES.entries()) {
      const selected = `${key}-cb${diameter}x${depth}`;
      const material = key.includes('-stainless') ? 'ステンレス' : '鋼';
      await choice(dialog, 'catalog', 'catalog.mechanical.material').selectOption(material);
      await expect(sizes.locator(`option[value="${key}"]`)).toHaveCount(0);
      await expect(sizes.locator(`option[value="${selected}"]`)).toHaveCount(1);
      await sizes.selectOption(selected);
      await checkFootDimensions(dialog, through, diameter, depth);
      await attachScreen(page, info, selected);
      await placeAt(page, dialog, point, 6 + index);
    }
    await families.selectOption(FRAME_FAMILY);
    for (const [index, frame] of FRAMES.entries()) {
      await sizes.selectOption(frame.key);
      const length = fieldByMessageKey(page, dialog, 'catalog', 'catalog.mechanical.length',
        { fieldSelector: 'label.pcad-field', controlSelector: 'input' });
      await length.fill('500');
      await checkFrameDimensions(dialog, frame);
      await attachScreen(page, info, frame.key);
      await placeAt(page, dialog, frame.point, 11 + index);
    }
    await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.close'), exact: true }).click();
    savedBom = await expectBom(page, FOOT_BOM);
    const raw = await saveFlowFile(page, savedPath, first.app);
    const saved = await readDocumentBundle(raw, 'assembly');
    if (!saved.ok || saved.bundle.kind !== 'assembly') throw new Error('保存した組立を読み戻せませんでした');
    expect(saved.bundle.document.id).toBe(document.id);
    savedComponents = saved.bundle.document.components;
    expect(savedComponents.slice(0, 5)).toEqual(document.components);
    expect(savedComponents).toHaveLength(13);
    for (const [index, [key, , , diameter, depth, point]] of CASES.entries()) {
      const component = savedComponents[index + 5];
      expect(component.source).toMatchObject({ kind: 'standardPart', catalog: 'catalogItem',
        options: { family: FAMILY, item: `${key}-cb${diameter}x${depth}` }, ...revision });
      expect(component.placement.position.map(({ value }) => value)).toEqual(point);
    }
    for (const [index, frame] of FRAMES.entries()) {
      const component = savedComponents[10 + index];
      expect(component.source).toMatchObject({ kind: 'standardPart', catalog: 'catalogItem',
        options: { family: FRAME_FAMILY, item: frame.key, length: '500' }, ...frameRevision });
      expect(component.placement.position.map(({ value }) => value)).toEqual(frame.point);
    }
    await attachRecord(info, 'r29-saved-placement', {
      file: savedPath, documentId: saved.bundle.document.id, components: savedComponents,
    });
  } finally {
    await first.app.close();
  }

  const cold = await launchDesktop(playwright, info);
  try {
    const page = await cold.app.firstWindow();
    await page.setViewportSize({ width: 1440, height: 900 });
    await openSaveFlowFile(page, savedPath, cold.app);
    await expect(componentRows(page)).toHaveCount(13);
    await expect.poll(async () => (await readAssemblyStats(page)).components.map(({ id, name, displayed }) =>
      [id, name, displayed?.position])).toEqual(savedComponents.map(({ id, name, placement }) =>
      [id, name, placement.position.map(({ value }) => value)]));
    expect(await expectBom(page, FOOT_BOM)).toEqual(savedBom);
    const reopened = await readDocumentBundle(await readFile(savedPath), 'assembly');
    if (!reopened.ok || reopened.bundle.kind !== 'assembly') throw new Error('再開した組立を読み戻せませんでした');
    expect(reopened.bundle.document.id).toBe(document.id);
    expect(reopened.bundle.document.components).toEqual(savedComponents);
    await attachRecord(info, 'r29-reopened-placement', {
      documentId: reopened.bundle.document.id, stats: await readAssemblyStats(page),
    });
    await attachScreen(page, info, 'r29-reopened-screen');
  } finally {
    await cold.app.close();
  }
});

const STEEL_CASES = [
  { legacy: ['foot-59x25x12-h2-d9-steel-130g', '59×25×12（取付け穴 2・φ9・鋼）（質量 130 g）'],
    thread: 12, point: [20, -20, 0] },
  { legacy: ['foot-59x25x12-h2-d9-steel-137g', '59×25×12（取付け穴 2・φ9・鋼）（質量 137 g）'],
    thread: 8, point: [-20, 20, 0] },
] as const;

test('K-19 鋼脚板M12とM8を別々に選択して保存・冷再開する', async ({ playwright }, info) => {
  test.setTimeout(300_000);
  const seed = info.outputPath('old-steel-foot-bases.pcada');
  const savedPath = info.outputPath('steel-foot-bases.pcada');
  const { document, bytes } = await oldAssemblyFile(STEEL_CASES.map(item => item.legacy));
  await writeFile(seed, bytes);
  const first = await launchDesktop(playwright, info);
  let savedComponents;
  let savedBom: string[][] | undefined;
  try {
    const page = await first.app.firstWindow();
    await page.setViewportSize({ width: 1440, height: 900 });
    await useSimplifiedPlacementThreads(page);
    await startAssembly(page, first.app);
    await fixedGrid(page);
    await openSaveFlowFile(page, seed, first.app);
    await expect(componentRows(page)).toHaveCount(STEEL_CASES.length);
    await goHome(page);
    const dialog = await openFramePicker(page);
    await choice(dialog, 'catalog', 'catalog.frame.kind').selectOption(FAMILY);
    await choice(dialog, 'catalog', 'catalog.mechanical.material').selectOption('鋼');
    const sizes = choice(dialog, 'assembly', 'assembly.standardPart.size');
    for (const [index, { legacy: [key], thread, point }] of STEEL_CASES.entries()) {
      const selected = `${key}-cb14x8.5`;
      await expect(sizes.locator(`option[value="${key}"]`)).toHaveCount(0);
      await expect(sizes.locator(`option[value="${selected}"]`)).toHaveCount(1);
      await sizes.selectOption(selected);
      await checkFootDimensions(dialog, 9, 14, 8.5);
      const table = await dimensionsTable(dialog);
      await expect(dimensionCells(table, uiMessage('catalog', 'catalog.dimension.adjusterThreadDiameter')))
        .toHaveText([String(thread), 'mm']);
      await attachScreen(page, info, `steel-foot-m${thread}`);
      await placeAt(page, dialog, point, STEEL_CASES.length + index + 1);
    }
    await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.close'), exact: true }).click();
    savedBom = await expectBom(page, STEEL_FOOT_BOM);
    const raw = await saveFlowFile(page, savedPath, first.app);
    const saved = await readDocumentBundle(raw, 'assembly');
    if (!saved.ok || saved.bundle.kind !== 'assembly') throw new Error('保存した鋼脚板の組立を読み戻せませんでした');
    savedComponents = saved.bundle.document.components;
    expect(saved.bundle.document.id).toBe(document.id);
    expect(savedComponents.slice(0, STEEL_CASES.length)).toEqual(document.components);
    expect(savedComponents).toHaveLength(2 * STEEL_CASES.length);
    for (const [index, { legacy: [key], point }] of STEEL_CASES.entries()) {
      const component = savedComponents[STEEL_CASES.length + index];
      expect(component.source).toMatchObject({ kind: 'standardPart', catalog: 'catalogItem',
        options: { family: FAMILY, item: `${key}-cb14x8.5` }, ...revision });
      expect(component.placement.position.map(({ value }) => value)).toEqual(point);
    }
    await attachRecord(info, 'steel-foot-saved', { documentId: document.id, components: savedComponents });
  } finally {
    await first.app.close();
  }

  const cold = await launchDesktop(playwright, info);
  try {
    const page = await cold.app.firstWindow();
    await page.setViewportSize({ width: 1440, height: 900 });
    await openSaveFlowFile(page, savedPath, cold.app);
    await expect(componentRows(page)).toHaveCount(savedComponents.length);
    await expect.poll(async () => (await readAssemblyStats(page)).components.map(({ id, name, displayed }) =>
      [id, name, displayed?.position])).toEqual(savedComponents.map(({ id, name, placement }) =>
      [id, name, placement.position.map(({ value }) => value)]));
    expect(await expectBom(page, STEEL_FOOT_BOM)).toEqual(savedBom);
    const reopened = await readDocumentBundle(await readFile(savedPath), 'assembly');
    if (!reopened.ok || reopened.bundle.kind !== 'assembly') throw new Error('冷再開した鋼脚板の組立を読み戻せませんでした');
    expect(reopened.bundle.document.id).toBe(document.id);
    expect(reopened.bundle.document.components).toEqual(savedComponents);
    await attachRecord(info, 'steel-foot-reopened', { documentId: document.id, stats: await readAssemblyStats(page) });
  } finally {
    await cold.app.close();
  }
});
