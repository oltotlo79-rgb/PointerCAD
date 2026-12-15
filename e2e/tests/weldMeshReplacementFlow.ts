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
    const { mesh, mixed, exact } = await sameNamedWeldParts(await meshOnlyBoxPart(page, info));
    let token = await beginRecompute(page);
    await chooseToolMenuItem(page, 'ファイルのほかの操作', '新しいアセンブリ');
    await waitForRecompute(page, token);
    await installAssemblyFileGateway(page, { parts: [
      { fileName: '箱.pcad', bytes: mesh }, { fileName: '箱.pcad', bytes: exact }, { fileName: '箱.pcad', bytes: mixed },
    ] });
    await placeQueuedPart(page, ['', '', '']);
    // The camera looks from +X, -Y, +Z. The rear box is translated along the same ray.
    await placeQueuedPart(page, ['-30', '30', '-30']);
    await placeQueuedPart(page, ['28', '28', '0']);
    await expect(componentRows(page)).toHaveCount(3);
    const before = await saved(page, info, 'mesh-weld-before');
    await goHome(page);
    // The offset aims inside the front box face, away from its common corner.
    const meshPoint = [0, 1, 2] as const, coveredPoint = [-30, 31, -28] as const;
    const mixedMeshPoint = [28, 29, 2] as const, mixedCoveredPoint = [-2, 59, -28] as const;
    await expectSameViewRay(page, meshPoint, coveredPoint);
    await expectSameViewRay(page, mixedMeshPoint, mixedCoveredPoint);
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
