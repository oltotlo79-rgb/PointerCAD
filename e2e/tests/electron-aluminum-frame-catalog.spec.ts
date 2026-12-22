import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { readDocumentBundle, writeDocumentBundle } from '@pointercad/io';
import {
  appendSolid, createAssemblyDocument, createAssemblyDocumentBundle, createEmptyPartDocument,
  createPrimitiveFeature, createStandardPartSource, DEFAULT_COMPONENT_PLACEMENT, embedPart, EMPTY_PART_LIBRARY,
  steelProductOptions, steelProducts, type AssemblyComponent,
} from '@pointercad/model';
import { choice, registerAluminumFrameCatalogTests } from './aluminumFrameCatalogFlow.js';
import { createElectronAppFixture } from './electronAppFixture.js';
import { chooseToolMenuItem, readAssemblyStats, standardPartFamilyField, twoBoxAssemblyFile, showStandardPartFields } from './assemblyTestSupport.js';
import { clickWorldPointChecked, componentRows, goHome, homeViewPagePoint } from './boltedJointTestSupport.js';
import { launchDesktop } from './electronAppFlow.js';
import { useSimplifiedPlacementThreads } from './placementThreadSettingFlow.js';
import { beginRecompute, waitForRecompute } from './recompute.js';
import { openSaveFlowFile, saveFlowFile } from './saveResponsivenessFlow.js';
import { uiMessage } from './uiMessages.js';

const { test, applicationFor } = createElectronAppFixture(useSimplifiedPlacementThreads);

registerAluminumFrameCatalogTests(test, (page) => applicationFor(page));

const POS = [20, -40, 0];
// 分割点用の山形鋼(twoComponentsWithSteelSupport の置き方。長さ 120 を +X へ、断面の中心は置く点から +Y 25・−Z 25)の
// 1/4 点。最初の視点の中央寄りで、規格部品の窓の右に来る。
const DIVISION_POS: [number, number, number] = [65, -40, 15];
function steelSupportSource() {
  const stock = steelProducts('SS400', 'equalAngle').find((entry) => entry.size === 'L 50×50×6');
  if (stock === undefined) throw new Error('Missing SS400 angle in the production catalogue');
  return createStandardPartSource(stock.catalog, stock.size, { ...steelProductOptions(stock), length: '120' });
}

const STEEL_SUPPORT = steelSupportSource();
const FAMILY = 'cam-follower-stud-metric';
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

async function readDesktopBuildPins(): Promise<string> {
  const dist = fileURLToPath(new URL('../../apps/desktop/dist/', import.meta.url));
  const inventory: [string, string][] = [];
  for (const entry of await readdir(dist, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    inventory.push([relative(dist, path), sha256(await readFile(path))]);
  }
  expect(inventory.length).toBeGreaterThan(0);
  return JSON.stringify(inventory.sort(([left], [right]) => left.localeCompare(right)));
}

async function configuredPage(app: ElectronApplication, errors: string[]): Promise<Page> {
  const page = await app.firstWindow();
  page.on('pageerror', error => errors.push(error.message));
  expect(page.url()).toBe('app://pointercad/index.html');
  await page.setViewportSize({ width: 1440, height: 900 });
  await useSimplifiedPlacementThreads(page);
  return page;
}

function expectFollowerPosition(actual: readonly number[] | undefined, position: readonly number[]): void {
  if (position === POS) expect(actual).toEqual(POS);
  else {
    expect(actual).toHaveLength(3);
    for (const [index, coordinate] of position.entries()) expect(actual?.[index]).toBeCloseTo(coordinate, 6);
  }
}

async function placedFollower(page: Page, position = POS) {
  await expect(componentRows(page)).toHaveCount(3);
  const placed = (await readAssemblyStats(page)).components[2];
  expectFollowerPosition(placed?.resolved?.position, position);
  if (placed === undefined) throw new Error('Placed cam follower is absent');
  return placed.id;
}

async function readSavedFollower(bytes: Uint8Array, id: string, position = POS) {
  const result = await readDocumentBundle(bytes, 'assembly');
  if (!result.ok || result.bundle.kind !== 'assembly') throw new Error('Saved assembly could not be opened');
  expect(result.bundle.document.components).toHaveLength(3);
  const component = result.bundle.document.components.find(candidate => candidate.id === id);
  expect(result.bundle.document.components[1]?.source).toEqual(STEEL_SUPPORT);
  expectFollowerPosition(component?.placement.position.map(value => value.value), position);
  const source = component?.source;
  expect(source).toMatchObject({ kind: 'standardPart', catalog: 'catalogItem', size: 'D19',
    options: { family: FAMILY, item: 'D19' } });
  return source;
}

async function twoComponentsWithSteelSupport(): Promise<Uint8Array> {
  const original = await readDocumentBundle(await twoBoxAssemblyFile(40), 'assembly');
  if (!original.ok || original.bundle.kind !== 'assembly') throw new Error('Missing two-component fixture');
  const [box, previous] = original.bundle.document.components;
  if (box === undefined || previous === undefined) throw new Error('Missing steel support position');
  const support: AssemblyComponent = { ...previous, name: '分割点用の山形鋼', source: STEEL_SUPPORT,
    placement: { position: [
      { source: '35', value: 35, display: '35' },
      { source: '-65', value: -65, display: '-65' },
      { source: '40', value: 40, display: '40' },
    ],
      rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2] } };
  return writeDocumentBundle({ ...original.bundle, document: { ...original.bundle.document, components: [box, support] } });
}

test('N-20 型番変更で旧点配置を取り消し、新しい型番を方眼に置いて冷再開する', async ({ playwright }, info) => {
  const pins = await readDesktopBuildPins();
  const errors: string[] = [];
  const path = info.outputPath('cam-follower-d19.pcada');
  let placedId: string;
  let checksum: string;
  let savedSource: Awaited<ReturnType<typeof readSavedFollower>>;
  let profile: string;
  const { app } = await launchDesktop(playwright, info);
  const child = app.process();
  try {
    profile = await app.evaluate(({ app: native }) => native.getPath('userData'));
    const page = await configuredPage(app, errors);
    const gear = page.getByRole('button', { name: uiMessage('toolbar', 'toolbar.settings.open'), exact: true });
    await gear.click();
    const form = page.getByRole('form', { name: uiMessage('view', 'settings.grid.title'), exact: true });
    await form.getByRole('combobox', { name: uiMessage('view', 'settings.grid.mode'), exact: true }).selectOption('fixed');
    await expect(form.locator('input')).toHaveCount(2);
    for (const field of await form.locator('input').all()) await field.fill('20');
    await form.getByRole('button', { name: uiMessage('view', 'settings.grid.apply'), exact: true }).click();
    await expect(form).toHaveAttribute('data-settings-draft', 'false');
    await gear.click();
    await expect(form).toHaveCount(0);

    const fixture = info.outputPath('n20-box-and-steel.pcada');
    await writeFile(fixture, await twoComponentsWithSteelSupport());
    await openSaveFlowFile(page, fixture, app);
    await expect(componentRows(page)).toHaveCount(2);
    await goHome(page);
    const snap = page.getByRole('button', { name: uiMessage('toolbar', 'toolbar.snap.label'), exact: true });
    if (await snap.getAttribute('aria-pressed') === 'false') await snap.click();
    await expect(snap).toHaveAttribute('aria-pressed', 'true');
    const kinds = page.getByRole('button', { name: uiMessage('toolbar', 'toolbar.snap.kindsLabel'), exact: true });
    await kinds.click();
    const grid = page.getByRole('button', { name: uiMessage('toolbar', 'toolbar.snap.grid'), exact: true });
    if (await grid.getAttribute('aria-pressed') === 'false') await grid.click();
    await expect(grid).toHaveAttribute('aria-pressed', 'true');
    const division = page.getByRole('button', { name: uiMessage('toolbar', 'toolbar.snap.memberDivision'), exact: true });
    if (await division.getAttribute('aria-pressed') === 'false') await division.click();
    await expect(division).toHaveAttribute('aria-pressed', 'true');
    await kinds.click();
    await chooseToolMenuItem(page, uiMessage('assembly', 'assembly.menu.build'), uiMessage('assembly', 'assembly.tool.placeStandardPart'));
    await showStandardPartFields(page);
    const dialog = page.getByRole('dialog', { name: uiMessage('assembly', 'assembly.standardPart.title'), exact: true });
    await choice(dialog, 'assembly', 'assembly.standardPart.category').selectOption('mechanical');
    await standardPartFamilyField(dialog).selectOption(FAMILY);
    const size = choice(dialog, 'assembly', 'assembly.standardPart.size');
    await size.selectOption('D16');
    const point = dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.placePoint.label'), exact: true });
    await point.click();
    await expect(point).toHaveAttribute('aria-pressed', 'true');
    await size.focus();
    await size.press('ArrowDown');
    await expect(size).toHaveValue('D19');
    await expect(point).toHaveAttribute('aria-pressed', 'false');
    await clickWorldPointChecked(page, [20.3, -39.7, 0]);
    await expect(componentRows(page)).toHaveCount(2);

    // Request and cancel anew with the pointer, then commit the same selected D19.
    await point.click();
    await expect(point).toHaveAttribute('aria-pressed', 'true');
    await point.click();
    await expect(point).toHaveAttribute('aria-pressed', 'false');
    await expect(componentRows(page)).toHaveCount(2);
    await point.click();
    await expect(point).toHaveAttribute('aria-pressed', 'true');
    let token = await beginRecompute(page);
    await clickWorldPointChecked(page, [20.3, -39.7, 0]);
    await waitForRecompute(page, token);
    placedId = await placedFollower(page);
    await expect(point).toHaveAttribute('aria-pressed', 'false');
    await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.close'), exact: true }).click();
    token = await beginRecompute(page);
    await page.getByRole('button', { name: '元に戻す', exact: true }).click();
    await waitForRecompute(page, token);
    await expect(componentRows(page)).toHaveCount(2);
    token = await beginRecompute(page);
    await page.getByRole('button', { name: 'やり直す', exact: true }).click();
    await waitForRecompute(page, token);
    expect(await placedFollower(page)).toBe(placedId);
    token = await beginRecompute(page);
    await page.getByRole('button', { name: '元に戻す', exact: true }).click();
    await waitForRecompute(page, token);
    await expect(componentRows(page)).toHaveCount(2);

    await chooseToolMenuItem(page, uiMessage('assembly', 'assembly.menu.build'), uiMessage('assembly', 'assembly.tool.placeStandardPart'));
    await showStandardPartFields(page);
    await choice(dialog, 'assembly', 'assembly.standardPart.category').selectOption('mechanical');
    await standardPartFamilyField(dialog).selectOption(FAMILY);
    await size.selectOption('D19');
    await point.click();
    await page.mouse.move(...await homeViewPagePoint(page, DIVISION_POS));
    await expect(page.locator('.pcad-snap-marker')).toHaveAttribute('data-division', '1/4');
    // 規格部品の窓が開いている間、状態欄は配置の案内を出す(StatusBar.tsx の describeAssemblyStatus が standardPartPickerOpen で
    // assemblyToolGuide('placeStandardPart') を渡し、statusText.ts の resolveGuide は組立の操作の案内を吸着の知らせより先に返す)。
    // 分割は上の吸着の印の札(data-division)で確かめる。
    await expect(page.locator('.pcad-statusbar__message')).toHaveText(uiMessage('assembly', 'assembly.status.placeStandardPart'));
    await expect(componentRows(page)).toHaveCount(2);
    token = await beginRecompute(page);
    await clickWorldPointChecked(page, DIVISION_POS);
    await waitForRecompute(page, token);
    placedId = await placedFollower(page, DIVISION_POS);
    await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.close'), exact: true }).click();
    token = await beginRecompute(page);
    await page.getByRole('button', { name: '元に戻す', exact: true }).click();
    await waitForRecompute(page, token);
    await expect(componentRows(page)).toHaveCount(2);
    token = await beginRecompute(page);
    await page.getByRole('button', { name: 'やり直す', exact: true }).click();
    await waitForRecompute(page, token);
    expect(await placedFollower(page, DIVISION_POS)).toBe(placedId);
    const bytes = await saveFlowFile(page, path, app);
    savedSource = await readSavedFollower(bytes, placedId, DIVISION_POS);
    checksum = sha256(bytes);
  } finally {
    await app.close();
  }

  expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
  const { app: reopened } = await launchDesktop(playwright, info);
  try {
    expect(await reopened.evaluate(({ app: native }) => native.getPath('userData'))).toBe(profile);
    expect(await readDesktopBuildPins()).toBe(pins);
    const page = await configuredPage(reopened, errors);
    expect(sha256(await readFile(path))).toBe(checksum);
    await openSaveFlowFile(page, path, reopened);
    expect(await placedFollower(page, DIVISION_POS)).toBe(placedId);
    const coldSource = await readSavedFollower(await saveFlowFile(page, info.outputPath('cam-follower-cold.pcada'), reopened), placedId, DIVISION_POS);
    expect(coldSource).toEqual(savedSource);
    expect(errors).toEqual([]);
    await info.attach('n20-cam-follower-selection', { contentType: 'application/json',
      body: JSON.stringify({ placedId, position: DIVISION_POS, gridControl: POS, savedSource, checksum, profile,
        closedPid: child.pid, reopenedPid: reopened.process().pid, desktopOutputs: JSON.parse(pins) }) });
  } finally {
    await reopened.close();
  }
});


const MOUNT_BUSH = 'wrapped-bush';
const MOUNT_BUSH_SIZE = 'd15-L8';
/** 行 d15-L8 の呼び。保存の size は呼びで、行の鍵は options.item に入る(model の catalog/source.ts の保存の形)。 */
const MOUNT_BUSH_NOMINAL = '15×17×8';
const MOUNT_HOST = 'n20-shaft';
const MOUNT_GROUND = 'n20-support';
const MOUNT_JOINT = 'n20-shaft-drive';

async function mountShaftFixture(): Promise<Uint8Array> {
  const savedAt = '2026-09-01T00:00:00.000Z';
  const empty = { ...createEmptyPartDocument(), name: 'N20取付の円筒' };
  const shaft = appendSolid(empty, createPrimitiveFeature(empty, 'cylinder'));
  const { library, partRef } = await embedPart(EMPTY_PART_LIBRARY, shaft, 'shaft.pcad', '', { importedAt: savedAt });
  const support: AssemblyComponent = { id: MOUNT_GROUND, name: '固定支持', source: { kind: 'part', partRef },
    placement: DEFAULT_COMPONENT_PLACEMENT, fixed: true, visible: false, suppressed: false };
  const host: AssemblyComponent = { ...support, id: MOUNT_HOST, name: '回転する円筒', fixed: false, visible: true };
  const document = { ...createAssemblyDocument('N20軸取付'), components: [support, host], joints: [{
    id: MOUNT_JOINT, name: MOUNT_JOINT, kind: 'revolute' as const,
    a: { kind: 'origin' as const, componentId: MOUNT_HOST, element: 'x' as const },
    b: { kind: 'origin' as const, componentId: MOUNT_GROUND, element: 'x' as const },
    minValue: null, maxValue: null, suppressed: false,
  }] };
  return writeDocumentBundle(createAssemblyDocumentBundle(document, library), { savedAt });
}

async function mountedBushId(page: Page): Promise<string> {
  await expect.poll(async () => (await readAssemblyStats(page)).components.length).toBe(3);
  const stats = await readAssemblyStats(page);
  expect(stats.mateIds).toHaveLength(2);
  const part = stats.components.find(({ id }) => id !== MOUNT_HOST && id !== MOUNT_GROUND);
  if (part === undefined) throw new Error('Mounted bush is absent');
  return part.id;
}

function worldLocalZ(rotation: readonly number[]): readonly [number, number, number] {
  const [x = NaN, y = NaN, z = NaN, w = NaN] = rotation;
  return [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)];
}

async function mountPose(page: Page, id: string, hostSign: 1 | -1) {
  const stats = await readAssemblyStats(page);
  const host = stats.components.find(component => component.id === MOUNT_HOST)?.displayed;
  const mounted = stats.components.find(component => component.id === id)?.displayed;
  if (host == null || mounted == null) throw new Error('Missing displayed host or bush');
  expect(stats.diagnosis).toMatchObject({ converged: true, unresolvedMateIds: [],
    provenConflictMateIds: [], suspectedConflictMateIds: [] });

  const n = worldLocalZ(host.rotation), z = worldLocalZ(mounted.rotation);
  expect(n[2]).toBeCloseTo(hostSign, 7);
  expect(Math.hypot(n[0], n[1])).toBeLessThan(1e-6);
  const delta = n.map((_, i) => mounted.position[i] - host.position[i]);
  const height = delta[0] * n[0] + delta[1] * n[1] + delta[2] * n[2];
  const axisError = Math.hypot(...delta.map((value, i) => value - height * n[i]));
  const orientation = z[0] * n[0] + z[1] * n[1] + z[2] * n[2];
  expect(axisError).toBeLessThan(1e-6);
  expect(height).toBeCloseTo(20, 6);
  expect(orientation).toBeCloseTo(-1, 8);
  return { host, mounted, axisError, height, orientation, mateIds: stats.mateIds };
}

async function turnMountHost(page: Page, id: string) {
  const jointTree = page.locator('.pcad-tree__sections > li').filter({
    has: page.locator('.pcad-tree__section .pcad-tree__label', { hasText: /^ジョイント$/u }),
  });
  const row = jointTree.locator(':scope > .pcad-tree__children > li > .pcad-tree__row .pcad-tree__select').filter({
    has: page.locator('.pcad-tree__label', { hasText: /^n20-shaft-drive$/u }),
  });
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(row).toHaveAttribute('aria-pressed', 'true');
  const angle = page.locator('.pcad-assembly-motion').getByRole('spinbutton', { name: '回転角', exact: true });
  await expect(angle).toBeEnabled();
  await angle.fill('180');
  await expect.poll(async () => (await readAssemblyStats(page)).jointValues.find(item =>
    item.key === [MOUNT_JOINT, 'angle'].join(String.fromCharCode(0)))?.value).toBeCloseTo(180, 7);
  return mountPose(page, id, -1);
}

async function savedMount(bytes: Uint8Array, mountedId: string, expectedIds: readonly string[]) {
  const decoded = await readDocumentBundle(bytes, 'assembly');
  if (!decoded.ok || decoded.bundle.kind !== 'assembly') throw new Error('Saved mount could not be read');
  const { document } = decoded.bundle;
  expect(document.schemaVersion).toBe(25);
  const component = document.components.find(({ id }) => id === mountedId);
  expect(component?.source).toMatchObject({ kind: 'standardPart', catalog: 'catalogItem', size: MOUNT_BUSH_NOMINAL,
    options: { family: MOUNT_BUSH, item: MOUNT_BUSH_SIZE } });
  expect(document.mates.map(({ id }) => id)).toEqual(expectedIds);
  const [axis, seat] = document.mates;
  expect(axis).toMatchObject({ kind: 'concentric',
    a: { kind: 'origin', componentId: mountedId, element: 'z' },
    b: { kind: 'subShape', componentId: MOUNT_HOST } });
  expect(Math.abs(axis?.alignmentSign ?? 0)).toBe(1);
  expect(seat).toMatchObject({ kind: 'coincident',
    a: { kind: 'origin', componentId: mountedId, element: 'origin' },
    b: { kind: 'subShape', componentId: MOUNT_HOST } });
  expect(seat?.b).not.toEqual(axis?.b);
  return { component, mates: document.mates, joint: document.joints[0] };
}

test('N-20 逆向きのブシュは支持軸の半回転に追従して冷再開する', async ({ playwright }, info) => {
  const pins = await readDesktopBuildPins();
  const errors: string[] = [];
  const fixture = info.outputPath('n20-mount-host.pcada');
  const path = info.outputPath('n20-mounted-bush.pcada');
  await writeFile(fixture, await mountShaftFixture());
  let mountedId: string;
  let profile: string;
  let checksum: string;
  let initial: Awaited<ReturnType<typeof mountPose>>;
  let turned: Awaited<ReturnType<typeof mountPose>>;
  let saved: Awaited<ReturnType<typeof savedMount>>;
  const { app } = await launchDesktop(playwright, info);
  const process = app.process();
  try {
    profile = await app.evaluate(({ app: native }) => native.getPath('userData'));
    const page = await configuredPage(app, errors);
    await openSaveFlowFile(page, fixture, app);
    await expect(componentRows(page)).toHaveCount(2);
    await goHome(page);
    await chooseToolMenuItem(page, uiMessage('assembly', 'assembly.menu.build'), uiMessage('assembly', 'assembly.tool.placeStandardPart'));
    await showStandardPartFields(page);
    const dialog = page.getByRole('dialog', { name: uiMessage('assembly', 'assembly.standardPart.title'), exact: true });
    await choice(dialog, 'assembly', 'assembly.standardPart.category').selectOption('mechanical');
    await standardPartFamilyField(dialog).selectOption(MOUNT_BUSH);
    await choice(dialog, 'assembly', 'assembly.standardPart.size').selectOption(MOUNT_BUSH_SIZE);
    await dialog.getByRole('checkbox', { name: uiMessage('assembly', 'assembly.mechanicalMount.reverse'), exact: true }).check();
    const mount = dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.mechanicalMount.label'), exact: true });
    await mount.click();
    await expect(mount).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.getByText(uiMessage('assembly', 'assembly.mechanicalMount.axis'), { exact: true })).toBeVisible();
    // The HOME eye is (+X,-Y,+Z). Click the visible cylinder side, then the centre of the exposed cap.
    const radial = 10 / Math.sqrt(2);
    await clickWorldPointChecked(page, [radial, -radial, 7]);
    await expect(dialog.getByText(uiMessage('assembly', 'assembly.mechanicalMount.seat'), { exact: true })).toBeVisible();
    const token = await beginRecompute(page);
    await clickWorldPointChecked(page, [0, 0, 20]);
    await waitForRecompute(page, token);
    await expect(mount).toHaveAttribute('aria-pressed', 'false');
    mountedId = await mountedBushId(page);
    initial = await mountPose(page, mountedId, 1);
    await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.close'), exact: true }).click();
    turned = await turnMountHost(page, mountedId);
    expect(turned.mateIds).toEqual(initial.mateIds);
    const bytes = await saveFlowFile(page, path, app);
    saved = await savedMount(bytes, mountedId, initial.mateIds);
    checksum = sha256(bytes);
  } finally {
    await app.close();
  }

  expect(process.exitCode !== null || process.signalCode !== null).toBe(true);
  const { app: reopened } = await launchDesktop(playwright, info);
  try {
    expect(await reopened.evaluate(({ app: native }) => native.getPath('userData'))).toBe(profile);
    expect(await readDesktopBuildPins()).toBe(pins);
    expect(sha256(await readFile(path))).toBe(checksum);
    const page = await configuredPage(reopened, errors);
    await openSaveFlowFile(page, path, reopened);
    expect(await mountedBushId(page)).toBe(mountedId);
    const cold = await mountPose(page, mountedId, 1);
    expect(cold.mateIds).toEqual(initial.mateIds);
    expect((await readAssemblyStats(page)).jointValues).toEqual([]);
    const coldSaved = await savedMount(await saveFlowFile(page, info.outputPath('n20-mounted-bush-cold.pcada'), reopened),
      mountedId, initial.mateIds);
    expect(coldSaved).toEqual(saved);
    expect(errors).toEqual([]);
    await info.attach('n20-orientation-cold-reopen', { contentType: 'application/json', body: JSON.stringify({
      mountedId, checksum, profile, initial, turned, cold, saved, closedPid: process.pid,
      reopenedPid: reopened.process().pid, desktopOutputs: JSON.parse(pins),
    }) });
  } finally {
    await reopened.close();
  }
});

test('N-20 D19の当たり面を選び直して確定し、2拘束を冷再開する', async ({ playwright }, info) => {
  const pins = await readDesktopBuildPins();
  const errors: string[] = [];
  const fixture = info.outputPath('n20-d19-host.pcada');
  const path = info.outputPath('n20-d19-mounted.pcada');
  await writeFile(fixture, await mountShaftFixture());

  async function readShoulder(bytes: Uint8Array, id: string) {
    const decoded = await readDocumentBundle(bytes, 'assembly');
    if (!decoded.ok || decoded.bundle.kind !== 'assembly') throw new Error('Cannot read D19 assembly');
    const { document } = decoded.bundle;
    expect(document.schemaVersion).toBe(25);
    const source = document.components.find(part => part.id === id)?.source;
    expect(source).toMatchObject({ kind: 'standardPart', catalog: 'catalogItem', size: 'D19',
      options: { family: FAMILY, item: 'D19' } });
    expect(document.mates).toHaveLength(2);
    const [axis, seat] = document.mates;
    expect(axis).toMatchObject({ kind: 'concentric', a: { componentId: id, element: 'z' },
      b: { kind: 'subShape', componentId: MOUNT_HOST } });
    expect(Math.abs(axis?.alignmentSign ?? 0)).toBe(1);
    expect(seat).toMatchObject({ kind: 'distance', a: { componentId: id, element: 'origin' },
      b: { kind: 'subShape', componentId: MOUNT_HOST }, value: { value: 11 } });
    expect(seat?.b).not.toEqual(axis?.b);
    return { source, mates: document.mates };
  }

  const { app } = await launchDesktop(playwright, info);
  const child = app.process();
  let id: string;
  let saved: Awaited<ReturnType<typeof readShoulder>>;
  let checksum: string;
  try {
    const page = await configuredPage(app, errors);
    await openSaveFlowFile(page, fixture, app);
    await expect(componentRows(page)).toHaveCount(2);
    await goHome(page);
    await chooseToolMenuItem(page, uiMessage('assembly', 'assembly.menu.build'),
      uiMessage('assembly', 'assembly.tool.placeStandardPart'));
    await showStandardPartFields(page);
    const dialog = page.getByRole('dialog', { name: uiMessage('assembly', 'assembly.standardPart.title'), exact: true });
    await choice(dialog, 'assembly', 'assembly.standardPart.category').selectOption('mechanical');
    await standardPartFamilyField(dialog).selectOption(FAMILY);
    await choice(dialog, 'assembly', 'assembly.standardPart.size').selectOption('D19');
    const review = dialog.getByRole('checkbox', { name: uiMessage('assembly', 'assembly.mechanicalMount.reviewSeat'), exact: true });
    await expect(review).not.toBeChecked();
    const radial = 10 / Math.sqrt(2);
    const mount = dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.mechanicalMount.label'), exact: true });
    await mount.click();
    await clickWorldPointChecked(page, [radial, -radial, 7]);
    const immediate = await beginRecompute(page);
    await clickWorldPointChecked(page, [0, 0, 20]);
    await waitForRecompute(page, immediate);
    await mountedBushId(page);
    const undoImmediate = await beginRecompute(page);
    await page.getByRole('button', { name: uiMessage('toolbar', 'toolbar.history.undo'), exact: true }).click();
    await waitForRecompute(page, undoImmediate);
    await expect(componentRows(page)).toHaveCount(2);
    await chooseToolMenuItem(page, uiMessage('assembly', 'assembly.menu.build'),
      uiMessage('assembly', 'assembly.tool.placeStandardPart'));
    await showStandardPartFields(page);
    await choice(dialog, 'assembly', 'assembly.standardPart.category').selectOption('mechanical');
    await standardPartFamilyField(dialog).selectOption(FAMILY);
    await choice(dialog, 'assembly', 'assembly.standardPart.size').selectOption('D19');
    await review.check();
    const again = dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.mechanicalMount.axisAgain'), exact: true });
    const confirm = dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.sideSeat.confirm'), exact: true });
    await mount.click();
    await clickWorldPointChecked(page, [radial, -radial, 7]);
    await clickWorldPointChecked(page, [0, 0, 20]);
    await expect(confirm).toBeEnabled();
    await expect(componentRows(page)).toHaveCount(2);
    await again.click();
    await expect(confirm).toHaveCount(0);
    await clickWorldPointChecked(page, [radial, -radial, 11]);
    await clickWorldPointChecked(page, [0, 0, 20]);
    let token = await beginRecompute(page);
    await confirm.click();
    await waitForRecompute(page, token);
    id = await mountedBushId(page);
    await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.close'), exact: true }).click();
    token = await beginRecompute(page);
    await page.getByRole('button', { name: uiMessage('toolbar', 'toolbar.history.undo'), exact: true }).click();
    await waitForRecompute(page, token);
    await expect(componentRows(page)).toHaveCount(2);
    token = await beginRecompute(page);
    await page.getByRole('button', { name: uiMessage('toolbar', 'toolbar.history.redo'), exact: true }).click();
    await waitForRecompute(page, token);
    expect(await mountedBushId(page)).toBe(id);
    const bytes = await saveFlowFile(page, path, app);
    saved = await readShoulder(bytes, id);
    checksum = sha256(bytes);
  } finally {
    await app.close();
  }

  expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
  const { app: reopened } = await launchDesktop(playwright, info);
  try {
    expect(await readDesktopBuildPins()).toBe(pins);
    expect(sha256(await readFile(path))).toBe(checksum);
    const page = await configuredPage(reopened, errors);
    await openSaveFlowFile(page, path, reopened);
    expect(await mountedBushId(page)).toBe(id);
    const cold = await saveFlowFile(page, info.outputPath('n20-d19-cold.pcada'), reopened);
    expect(await readShoulder(cold, id)).toEqual(saved);
    expect(errors).toEqual([]);
    await info.attach('n20-d19-two-mates', { contentType: 'application/json', body: JSON.stringify({
      id, saved, checksum, closedPid: child.pid, reopenedPid: reopened.process().pid, desktopOutputs: JSON.parse(pins),
    }) });
  } finally {
    await reopened.close();
  }
});
