import { CAMERA_EYE, type WorldPoint } from './homeViewProjection.js';
import { readFile } from 'node:fs/promises';
import { expect, test as baseTest, type Page, type TestInfo } from '@playwright/test';
import { chooseToolMenuItem, installAssemblyFileGateway, readWeldPlacementAssembly,
  resetAssemblyFileGateway, sameNamedWeldParts } from './assemblyTestSupport.js';
import { clickWorldPointChecked, componentRows, disableFilePickers, goHome, homeViewPagePoint, placeQueuedPart } from './boltedJointTestSupport.js';
import { TITLE, field, weldDialog } from './filletWeldFlow.js';
import { meshOnlyBoxPart } from './importCaptureFlow.js';
import { beginRecompute, waitForRecompute } from './recompute.js';
import { saveFlowFile } from './saveResponsivenessFlow.js';
import { uiMessage } from './uiMessages.js';

function guide(page: Page) {
  return page.getByRole('dialog', { name: uiMessage('assembly', 'assembly.weldMesh.title'), exact: true });
}

function guideButton(page: Page, name: 'choose' | 'confirm' | 'back' | 'reselect') {
  return guide(page).getByRole('button', { name: uiMessage('assembly', 'assembly.weldMesh.' + name), exact: true });
}

async function saved(page: Page, info: TestInfo, name: string) {
  await resetAssemblyFileGateway(page);
  const path = info.outputPath(name + '.pcada');
  await saveFlowFile(page, path);
  return readWeldPlacementAssembly(await readFile(path));
}

async function selectionAndHistory(page: Page) {
  const rows = componentRows(page);
  const selection = await Promise.all(Array.from({ length: await rows.count() }, (_, index) => rows.nth(index).getAttribute('aria-pressed')));
  const history = await page.evaluate(() => {
    const inspect: unknown = Reflect.get(window, 'pcadViewportAssemblyOwner');
    const value: unknown = typeof inspect === 'function' ? inspect() : null;
    if (value === null || typeof value !== 'object') throw new Error('Missing assembly history observation');
    const { timelineIndex, documentVersion, assemblyIdentity } = value as Record<string, unknown>;
    if ((typeof timelineIndex !== 'number' && timelineIndex !== null)
      || typeof documentVersion !== 'number' || typeof assemblyIdentity !== 'number') throw new Error('Incomplete assembly history observation');
    return { timelineIndex, documentVersion, assemblyIdentity };
  });
  return { selection, history };
}

const axes = [0, 1, 2] as const;
const rearOffset = [-30, 30, -30] as const;

function addPoints(a: WorldPoint, b: WorldPoint): WorldPoint {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

type WeldPlacement = Awaited<ReturnType<typeof readWeldPlacementAssembly>>['components'][number]['placement'];

function savedBoxCenter(placement: WeldPlacement, expected: WorldPoint): WorldPoint {
  const [x, y, z] = placement.position;
  const center = [x.value, y.value, z.value] as const;
  expect(center).toEqual(expected);
  expect(placement.rotation).toEqual([0, 0, 0, 1]);
  return center;
}

/** Find the visible surface on the real rear box reached by the original perspective pick. */
function coveredBoxFace(front: WorldPoint, center: WorldPoint, boxSizeMm: number): WorldPoint {
  const eye = CAMERA_EYE;
  const half = boxSizeMm / 2;
  const direction = [front[0] - eye[0], front[1] - eye[1], front[2] - eye[2]] as const;
  const slabs = axes.map(axis => {
    expect(direction[axis]).not.toBe(0);
    const a = (center[axis] - half - eye[axis]) / direction[axis];
    const b = (center[axis] + half - eye[axis]) / direction[axis];
    return { first: Math.min(a, b), last: Math.max(a, b) };
  });
  const enter = Math.max(...slabs.map(slab => slab.first));
  const leave = Math.min(...slabs.map(slab => slab.last));
  expect(enter).toBeGreaterThan(1);
  expect(leave).toBeGreaterThan(enter);
  const middle = (enter + leave) / 2;
  for (const axis of axes) {
    const coordinate = eye[axis] + middle * direction[axis];
    expect(coordinate).toBeGreaterThan(center[axis] - half);
    expect(coordinate).toBeLessThan(center[axis] + half);
  }
  return [eye[0] + enter * direction[0], eye[1] + enter * direction[1], eye[2] + enter * direction[2]];
}

async function expectSameViewRay(page: Page, front: readonly [number, number, number], rear: readonly [number, number, number]) {
  const near = await homeViewPagePoint(page, front), far = await homeViewPagePoint(page, rear);
  expect(near[0]).toBeCloseTo(far[0], 5);
  expect(near[1]).toBeCloseTo(far[1], 5);
}

export function registerWeldMeshReplacementTests(test: typeof baseTest): void {
  test('手前のメッシュと奥の同名部品を区別し、差し替えの取消では選択と履歴を保つ', async ({ page }, info) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await disableFilePickers(page);
    await page.goto('/');
    const { mesh, mixed, exact, boxSizeMm } = await sameNamedWeldParts(await meshOnlyBoxPart(page, info), rearOffset);
    let token = await beginRecompute(page);
    await chooseToolMenuItem(page, 'ファイルのほかの操作', '新しいアセンブリ');
    await waitForRecompute(page, token);
    await installAssemblyFileGateway(page, { parts: [
      { fileName: '箱.pcad', bytes: mesh }, { fileName: '箱.pcad', bytes: exact }, { fileName: '箱.pcad', bytes: mixed },
    ] });
    await placeQueuedPart(page, ['', '', '']);
    await placeQueuedPart(page, rearOffset.map(value => String(value)));
    await placeQueuedPart(page, ['28', '28', '0']);
    await expect(componentRows(page)).toHaveCount(3);
    const before = await saved(page, info, 'mesh-weld-before');
    await goHome(page);
    const near = savedBoxCenter(before.components[0].placement, [0, 0, 0]);
    const rear = savedBoxCenter(before.components[1].placement, rearOffset);
    const mixedCenter = savedBoxCenter(before.components[2].placement, [28, 28, 0]);
    const meshPoint = addPoints(near, [0, 1, 2]);
    const mixedMeshPoint = addPoints(mixedCenter, [0, 1, 2]);
    await expectSameViewRay(page, meshPoint, coveredBoxFace(meshPoint, rear, boxSizeMm));
    await expectSameViewRay(page, mixedMeshPoint, coveredBoxFace(mixedMeshPoint, addPoints(mixedCenter, rearOffset), boxSizeMm));
    await componentRows(page).nth(1).click();
    await expect(componentRows(page).nth(1)).toHaveAttribute('aria-pressed', 'true');
    await chooseToolMenuItem(page, '組む', TITLE);
    const initial = await selectionAndHistory(page);
    await clickWorldPointChecked(page, mixedMeshPoint);
    await expect(guide(page)).toBeVisible();
    await expect(guide(page)).toContainText(before.components[2].id);
    await expect(guide(page)).not.toContainText(before.components[0].id);
    await expect(guide(page)).not.toContainText(before.components[1].id);
    await expect(guide(page)).toContainText(uiMessage('assembly', 'assembly.weldMesh.mixed'));
    await expect(guideButton(page, 'choose')).toHaveCount(0);
    await guideButton(page, 'back').click();
    await expect(guide(page)).toHaveCount(0);
    await expect(field(page, 'fillet-weld-prompt')).toHaveText(uiMessage('assembly', 'assembly.filletWeld.pickFirstFace'));
    expect(await selectionAndHistory(page)).toEqual(initial);
    await clickWorldPointChecked(page, meshPoint);
    await expect(guide(page)).toBeVisible();
    await expect(guide(page)).toContainText(before.components[0].id);
    await expect(guide(page)).not.toContainText(before.components[1].id);
    await installAssemblyFileGateway(page, { parts: [{ fileName: '箱.pcad', bytes: exact }] });
    await guideButton(page, 'choose').click();
    await expect(guideButton(page, 'confirm')).toBeEnabled();
    await guideButton(page, 'back').click();
    await expect(guide(page)).toHaveCount(0);
    await expect(weldDialog(page)).toBeVisible();
    await expect(field(page, 'fillet-weld-prompt')).toHaveText(uiMessage('assembly', 'assembly.filletWeld.pickFirstFace'));
    expect(await selectionAndHistory(page)).toEqual(initial);
    await weldDialog(page).getByRole('button', { name: uiMessage('assembly', 'assembly.filletWeld.cancel'), exact: true }).click();
    expect(await saved(page, info, 'mesh-weld-cancelled')).toEqual(before);
    await chooseToolMenuItem(page, '組む', TITLE);
    await clickWorldPointChecked(page, meshPoint);
    await expect(guide(page)).toBeVisible();
    await installAssemblyFileGateway(page, { parts: [{ fileName: '箱.pcad', bytes: exact }] });
    await guideButton(page, 'choose').click();
    token = await beginRecompute(page);
    await guideButton(page, 'confirm').click();
    await waitForRecompute(page, token);
    await expect(guideButton(page, 'reselect')).toBeEnabled();
    await guideButton(page, 'reselect').click();
    await expect(weldDialog(page)).toBeVisible();
    await expect(field(page, 'fillet-weld-prompt')).toHaveText(uiMessage('assembly', 'assembly.filletWeld.pickFirstFace'));
    await expect(field(page, 'fillet-weld-commit')).toBeDisabled();
    await clickWorldPointChecked(page, meshPoint);
    await expect(guide(page)).toHaveCount(0);
    await expect(field(page, 'fillet-weld-prompt')).toHaveText(uiMessage('assembly', 'assembly.filletWeld.pickEdge'));
    await expect(field(page, 'fillet-weld-commit')).toBeDisabled();
    await weldDialog(page).getByRole('button', { name: uiMessage('assembly', 'assembly.filletWeld.cancel'), exact: true }).click();
    const after = await saved(page, info, 'mesh-weld-replaced');
    expect(after.schemaVersion).toBe(before.schemaVersion);
    expect(after.components).toHaveLength(3);
    expect(after.components[0].id).toBe(before.components[0].id);
    expect(after.components[0].source).not.toEqual(before.components[0].source);
    expect(after.components[0].placement).toEqual(before.components[0].placement);
    expect(after.components[1]).toEqual(before.components[1]);
    expect(after.components[2]).toEqual(before.components[2]);
    expect(after.jointOccurrenceConnections).toEqual(before.jointOccurrenceConnections);
    await resetAssemblyFileGateway(page);
  });
}
