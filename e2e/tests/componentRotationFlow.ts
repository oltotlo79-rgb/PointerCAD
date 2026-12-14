/// <reference lib="dom" />
import { writeFile } from 'node:fs/promises';
import { expect, test as base, type ElectronApplication, type Locator, type Page, type TestInfo } from '@playwright/test';
import { startAssembly } from './aluminumFrameCatalogFlow.js';
import { expectHoveredRow } from './assemblyCoupledDragFlow.js';
import {
  boxPartFile, chooseToolMenuItem, fastenedBoxesAssemblyFile, installAssemblyFileGateway, readAssemblyStats, resetAssemblyFileGateway,
  showStandardPartFields, twoBoxAssemblyFile, type AssemblyBrowserStats,
} from './assemblyTestSupport.js';
import { componentRows, goHome, homeViewPagePoint, placeQueuedPart, statusText } from './boltedJointTestSupport.js';
import { fillPlacementAngles, fillPlacementPosition } from './placementPoseFields.js';
import { beginRecompute, waitForRecompute, waitForSettledRecompute } from './recompute.js';
import { openSaveFlowFile } from './saveResponsivenessFlow.js';
import { uiMessage, uiMessagePattern } from './uiMessages.js';

/*
 * 部品を回す(F22): 箱 2 つ(1 辺 20 mm で、中心が部品の原点。配置の X が 0 と 40。1 つ目は最初に置いたので固定)の組立で 2 つ目を選び、
 * プロパティ区画の部品の節の畳んだ見出し「部品を回す」を開く(ComponentRotationForm.tsx。開いた時だけ欄を作る)。初めの欄(Z 軸・
 * 部品の中心・90°。componentRotation.ts の INITIAL_COMPONENT_ROTATION_DRAFT)の予告は、中心 (40, 0, 0)(箱の範囲 X 30〜50・Y −10〜10・
 * Z −10〜10 の中央。手で解いた値)と部品 1 個。「回す」で向きが Z 軸の 90° の (0, 0, sin45°, cos45°) = (0, 0, 0.707107, 0.707107)
 * になり、位置は (40, 0, 0) のまま(中心が部品の原点なので動かない)。元に戻す 1 回で (0, 0, 0, 1) に戻る。1 つ目は固定でも
 * 回せて(W-02。利用者の指示 2026-12-07 で固定の断りを外した)、予告は中心 (0, 0, 0)・部品 1 個、回した後も固定のまま。
 * 窓・欄は役割と名前で探す(名前は ja の文言から。uiMessage)。
 * R-04: 2 つ目の箱を選んで 3D で右クリックすると、輪の右上(既定は「規格部品を置く」)が「選んだ部品を回す」に替わり
 * (radialCommandItems.ts の radialCommandIds)、押すと同じ欄が開いて同じ予告が出て、角度の欄に焦点が移る(ComponentRotationForm.tsx)。
 *
 * X-04(位置と向きを打つ。ComponentPoseForm.tsx・componentPose.ts): 置いた部品の節の畳んだ見出し「位置と向きを打つ」を開くと、
 * 位置 X・Y・Z と X・Y・Z 軸まわりの角度の欄が今の値で出る。欄で Enter を押して動かすと、作り直した欄の同じ欄に焦点が残り、
 * 「動かす」と「取り消す」の後は見出しに焦点が戻る。確定は文書を 1 回だけ入れ(元に戻す 1 回で戻る)、締結の組は同じ相対の
 * 姿勢のまま組ごと動く。組の中のほかの部品が固定の時・動いた後の値が数の範囲を超える時・欄が数の範囲を超える時は、何も変えずに
 * 理由を出す(「動かす」は押せず、Enter でも文書と履歴は変わらない)。期待の配置は手で解いた値。
 * X-04(3D で掴む): 位置と向きの欄を開いたまま、置いた箱を 3D の画面で掴んで動かすと(attachAssemblyInteraction.ts の押下 →
 * dragComponentActions.ts の beginComponentDrag・finishComponentDrag)、欄が着いた点で作り直され、元に戻す 1 回で戻る。固定の箱は
 * 掴めずに理由を出す。掴む前に、その点で木の行に指した印が付く事で 3D の当たりを確かめる(assemblyCoupledDragFlow.ts と同じ)。
 * X-13(数で置いた部品の置いた後の操作): 規格部品の窓の「位置と向きを調整」と部品のファイルの置く窓で、角度を打って置いた部品
 * (置く向きは世界の X、Y、Z の順。placementRotation.ts の placementRotationWithAngles)も、名前で選ぶと「位置と向きを打つ」の欄が
 * 置いた点と角度で出て(componentPose.ts の componentPoseDraft。角度は R = Rz·Ry·Rx の分け方)、両方の入口の部品で「動かす」と
 * 「部品を回す」が効き、向きの付いた箱は 3D の画面で掴んで動かせて向きが残る(上の X-04 の掴みと同じ道)。回す中心は「部品の原点」
 * (配置の位置。componentRotation.ts の rotationCenter)にして、点が変わらない事を数の一致で見る。
 */
const TITLE_KEY = 'propertyPanel.assemblyRotate.title';
const ROTATE_COMMAND = 'assembly.rotateComponent';
const message = (key: string): string => uiMessage('propertyPanel', key);
const HALF = Math.SQRT1_2;

/** 部品の節の畳んだ見出し(`key` の文言。「部品を回す」「位置と向きを打つ」)。 */
function sectionSummary(page: Page, key: string): Locator {
  return page.locator('.pcad-panel--right summary', { hasText: uiMessagePattern('propertyPanel', key) });
}

/** 部品の節の畳んだ見出しを開き、欄(form。名前は見出しと同じ文言)を返す。 */
async function openSection(page: Page, key: string): Promise<Locator> {
  await sectionSummary(page, key).click();
  const form = page.getByRole('form', { name: message(key), exact: true });
  await expect(form).toBeVisible();
  return form;
}

/** 部品の節の「部品を回す」を開き、欄(form)を返す。 */
async function openRotation(page: Page): Promise<Locator> {
  return openSection(page, TITLE_KEY);
}

/** 箱 2 つの組立(配置の X が 0 と 40)を開き、部品の行が 2 つ出るまで待つ。 */
async function openTwoBoxes(page: Page, info: TestInfo, app: ElectronApplication | undefined): Promise<void> {
  await startAssembly(page, app);
  const fixturePath = info.outputPath('two-box-component-rotation.pcada');
  await writeFile(fixturePath, await twoBoxAssemblyFile(40));
  await openSaveFlowFile(page, fixturePath, app);
  await expect(componentRows(page)).toHaveCount(2);
}

/** 初めの欄の予告(中心 (x, y, 0)・部品 1 個。2 つ目の箱は x = 40、固定の 1 つ目は x = 0。X-13 の 2 つは回す中心を部品の原点にした)。 */
function initialPreview(x = '40', y = '0'): string {
  const center = message('propertyPanel.assemblyRotate.center').replace('{x}', x).replace('{y}', y).replace('{z}', '0');
  return `${center} ${message('propertyPanel.assemblyRotate.summary').replace('{count}', '1')}`;
}

async function expectRotation(page: Page, expected: readonly number[], which = 1): Promise<void> {
  const resolved = (await readAssemblyStats(page)).components[which]?.resolved;
  expected.forEach((value, index) => { expect(resolved?.rotation[index]).toBeCloseTo(value, 6); });
  [which === 1 ? 40 : 0, 0, 0].forEach((value, index) => { expect(resolved?.position[index]).toBeCloseTo(value, 6); });
}

const POSE_TITLE_KEY = 'propertyPanel.assemblyPose.title';
const POSE_COMMIT_KEY = 'propertyPanel.assemblyPose.commit';
const POSITION_KEYS = ['propertyPanel.assemblyPose.positionX', 'propertyPanel.assemblyPose.positionY',
  'propertyPanel.assemblyPose.positionZ'] as const;
const ANGLE_KEYS = ['propertyPanel.assemblyPose.angleX', 'propertyPanel.assemblyPose.angleY',
  'propertyPanel.assemblyPose.angleZ'] as const;
const [POSITION_X, POSITION_Y, POSITION_Z] = POSITION_KEYS;
const ANGLE_Z = ANGLE_KEYS[2];
/** 締結した箱の組立の「遠い箱」の x(mm)。数の範囲(約 1.8e308)の内側で、同じだけ動かすと範囲を超える。 */
const FAR_X = 1e308;

/** 木の「部品」の行(選ぶ釦)を、名前の全体で探す。 */
function componentRow(page: Page, name: string): Locator {
  return componentRows(page).filter({ has: page.getByText(name, { exact: true }) });
}

/** 部品を名前で選び、部品の節の「位置と向きを打つ」を開いて欄を返す。 */
async function openPose(page: Page, name: string): Promise<Locator> {
  const row = componentRow(page, name);
  await row.click();
  await expect(row).toHaveAttribute('aria-pressed', 'true');
  return openSection(page, POSE_TITLE_KEY);
}

function poseField(form: Locator, key: string): Locator {
  return form.getByLabel(message(key), { exact: true });
}

function poseButton(form: Locator, key: string): Locator {
  return form.getByRole('button', { name: message(key), exact: true });
}

function undoButton(page: Page): Locator {
  return page.getByRole('button', { name: uiMessage('toolbar', 'toolbar.history.undo'), exact: true });
}

/** 欄の位置 X・Y・Z と X・Y・Z 軸まわりの角度の文字。 */
async function expectPoseFields(form: Locator, position: readonly string[], angles: readonly string[]): Promise<void> {
  for (const [index, key] of POSITION_KEYS.entries()) await expect(poseField(form, key)).toHaveValue(position[index] ?? '');
  for (const [index, key] of ANGLE_KEYS.entries()) await expect(poseField(form, key)).toHaveValue(angles[index] ?? '');
}

/** 予告の「部品 n 個を動かします」。 */
function moveSummary(count: number): string {
  return message('propertyPanel.assemblyPose.summary').replace('{count}', String(count));
}

/** 名前の部品の解いた配置(位置 mm と向きの四元数)を 6 桁で照らす。 */
function expectPose(stats: AssemblyBrowserStats, name: string, position: readonly number[], rotation: readonly number[]): void {
  const resolved = stats.components.find((component) => component.name === name)?.resolved;
  position.forEach((value, index) => { expect(resolved?.position[index], `${name} の位置 ${String(index)}`).toBeCloseTo(value, 6); });
  rotation.forEach((value, index) => { expect(resolved?.rotation[index], `${name} の向き ${String(index)}`).toBeCloseTo(value, 6); });
}

/** 「動かす」が押せる欄で Enter を押して確定し、再計算を待つ。 */
async function commitWithEnter(page: Page, form: Locator, key: string): Promise<void> {
  await expect(poseButton(form, POSE_COMMIT_KEY)).toBeEnabled();
  const token = await beginRecompute(page);
  await poseField(form, key).press('Enter');
  await waitForRecompute(page, token);
}

/** 元に戻すを 1 回押して再計算を待つ(元に戻すと選択は外れる。assemblyDocumentActions.ts の applyHistory)。 */
async function undoOnce(page: Page): Promise<void> {
  const token = await beginRecompute(page);
  await undoButton(page).click();
  await waitForRecompute(page, token);
}

/** 断った欄: 「動かす」は押せず、欄で Enter を押しても文書(解いた配置)も履歴(元に戻せない)も変わらない。 */
async function expectRefused(page: Page, form: Locator, key: string, before: AssemblyBrowserStats): Promise<void> {
  await expect(poseButton(form, POSE_COMMIT_KEY)).toBeDisabled();
  await poseField(form, key).press('Enter');
  await expect(undoButton(page)).toHaveAttribute('aria-disabled', 'true');
  expect(await readAssemblyStats(page)).toEqual(before);
}

/** 規格部品の窓を開き、初めの選び方のまま 1 つ置いて閉じる(p7-standard-parts.spec.ts の (d) と同じ入口。置く点を選ばないので原点)。 */
async function placeDefaultStandardPart(page: Page): Promise<void> {
  await chooseToolMenuItem(page, '組む', uiMessage('assembly', 'assembly.tool.placeStandardPart'));
  const picker = await showStandardPartFields(page);
  const placed = await beginRecompute(page);
  await picker.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.place'), exact: true }).click();
  await waitForRecompute(page, placed);
  await picker.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.close'), exact: true }).click();
  await expect(picker).toHaveCount(0);
  await expect(componentRows(page)).toHaveCount(1);
}

/** 締結した箱の組立(fastenedBoxesAssemblyFile)を開く。開いた直後は元に戻せない(assemblyDocumentActions.ts の openAssembly)。 */
async function openFastenedBoxes(page: Page, info: TestInfo, app: ElectronApplication | undefined, farX?: number): Promise<void> {
  await startAssembly(page, app);
  const fixturePath = info.outputPath('fastened-boxes.pcada');
  await writeFile(fixturePath, await fastenedBoxesAssemblyFile(farX));
  await openSaveFlowFile(page, fixturePath, app);
  await expect(componentRows(page)).toHaveCount(farX === undefined ? 4 : 6);
  await expect(undoButton(page)).toHaveAttribute('aria-disabled', 'true');
}

export function registerComponentRotationTests(test: typeof base,
  appForPage: (page: Page) => ElectronApplication | undefined = () => undefined): void {
  test.describe('部品を回す(F22)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('箱を部品の中心で Z 軸のまわりに 90° 回すと向きが (0, 0, 0.707107, 0.707107) になり、元に戻す 1 回で戻る。固定の箱も回せて固定は残る',
      async ({ page }, info: TestInfo) => {
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        await openTwoBoxes(page, info, appForPage(page));

        await componentRows(page).nth(1).click();
        const form = await openRotation(page);
        await expect(form.getByRole('status')).toHaveText(initialPreview());
        const turned = await beginRecompute(page);
        await form.getByRole('button', { name: message('propertyPanel.assemblyRotate.commit'), exact: true }).click();
        await waitForRecompute(page, turned);
        await expectRotation(page, [0, 0, HALF, HALF]);

        const undo = await beginRecompute(page);
        await page.getByRole('button', { name: uiMessage('toolbar', 'toolbar.history.undo'), exact: true }).click();
        await waitForRecompute(page, undo);
        await expectRotation(page, [0, 0, 0, 1]);

        await componentRows(page).nth(0).click();
        const fixed = await openRotation(page);
        await expect(fixed.getByRole('status')).toHaveText(initialPreview('0'));
        const turnedFixed = await beginRecompute(page);
        await fixed.getByRole('button', { name: message('propertyPanel.assemblyRotate.commit'), exact: true }).click();
        await waitForRecompute(page, turnedFixed);
        await expectRotation(page, [0, 0, HALF, HALF], 0);
        expect((await readAssemblyStats(page)).components[0]?.fixed).toBe(true);
        expect(errors).toEqual([]);
      });

    test('箱を選んで 3D で右クリックすると輪の右上が「選んだ部品を回す」になり、押すと「部品を回す」の欄が開いて予告が出て、角度の欄に焦点が移る(R-04)',
      async ({ page }, info: TestInfo) => {
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        await openTwoBoxes(page, info, appForPage(page));

        await componentRows(page).nth(1).click();
        const bounds = await page.locator('canvas.pcad-viewport__canvas').boundingBox();
        if (bounds === null) throw new Error('3D の作業画面がありません。');
        await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, { button: 'right' });
        const menu = page.getByRole('menu', { name: uiMessage('commands', 'radial.title'), exact: true });
        await expect(menu.locator('[role="menuitem"][data-radial-slot="1"]')).toHaveAttribute('data-command-id', ROTATE_COMMAND);
        await expect(menu.locator(`[data-command-id="${ROTATE_COMMAND}"]`)).toHaveText(uiMessage('commands', 'command.assembly.rotateComponent'));
        await menu.locator(`[data-command-id="${ROTATE_COMMAND}"]`).click();
        await expect(menu).toHaveCount(0);

        const form = page.getByRole('form', { name: message(TITLE_KEY), exact: true });
        await expect(form).toBeVisible();
        await expect(form.getByRole('status')).toHaveText(initialPreview());
        await expect(form.getByTitle(message('propertyPanel.assemblyRotate.angleGuide'), { exact: true })).toBeFocused();
        expect(errors).toEqual([]);
      });
  });

  test.describe('位置と向きを打つ(X-04)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });
    test.afterEach(async ({ page }) => { await resetAssemblyFileGateway(page); });

    test('規格部品と自作の箱を置くと、位置 3 つと 3 軸の角度が今の値で出る。Enter で動かすと同じ欄に焦点が残り、「動かす」「取り消す」の後は見出しへ戻る。「部品を回す」で回すと欄が作り直され、固定の規格部品も動かせて固定は残り、元に戻す 1 回で戻る',
      async ({ page }) => {
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        await startAssembly(page, appForPage(page));
        await placeDefaultStandardPart(page);
        await installAssemblyFileGateway(page, { parts: [{ fileName: '箱.pcad', bytes: boxPartFile() }] });
        await placeQueuedPart(page, ['60', '0', '0']);
        await expect(componentRows(page)).toHaveCount(2);
        const placed = await readAssemblyStats(page);
        const standard = placed.components.find((component) => component.sourceKind === 'standardPart');
        const box = placed.components.find((component) => component.sourceKind === 'part');
        if (standard === undefined || box === undefined) throw new Error('規格部品と自作の箱が置かれていません。');
        expect([standard.fixed, box.fixed]).toEqual([true, false]);

        // 1) 最初に置いた規格部品(原点・固定)。何も変えていない予告は「動かしません」で、「動かす」は押せない。
        const fixed = await openPose(page, standard.name);
        await expectPoseFields(fixed, ['0', '0', '0'], ['0', '0', '0']);
        await expect(fixed.getByText(message('propertyPanel.assemblyPose.fixedGuide'), { exact: true })).toBeVisible();
        await expect(fixed.getByRole('status')).toHaveText(message('propertyPanel.assemblyPose.reason.noChange'));
        await expect(poseButton(fixed, POSE_COMMIT_KEY)).toBeDisabled();
        //    位置 Y に 25 を打って Enter: 1 個だけ動き、作り直した欄の位置 Y に焦点が残る。固定は残る。
        await poseField(fixed, POSITION_Y).fill('25');
        await expect(fixed.getByRole('status')).toHaveText(moveSummary(1));
        await commitWithEnter(page, fixed, POSITION_Y);
        await expect(poseField(fixed, POSITION_Y)).toBeFocused();
        await expectPoseFields(fixed, ['0', '25', '0'], ['0', '0', '0']);
        const lifted = await readAssemblyStats(page);
        expectPose(lifted, standard.name, [0, 25, 0], [0, 0, 0, 1]);
        expect(lifted.components.find((component) => component.name === standard.name)?.fixed).toBe(true);
        await undoOnce(page);
        expectPose(await readAssemblyStats(page), standard.name, [0, 0, 0], [0, 0, 0, 1]);

        // 2) 自作の箱(60, 0, 0)。固定の案内は出ない。既にある「部品を回す」(初めの欄は Z 軸・部品の中心・90°)で回すと、
        //    欄が今の向きで作り直されて Z 軸まわりが 90 になる(中心が部品の原点なので位置は 60, 0, 0 のまま)。
        const free = await openPose(page, box.name);
        await expectPoseFields(free, ['60', '0', '0'], ['0', '0', '0']);
        await expect(free.getByText(message('propertyPanel.assemblyPose.fixedGuide'), { exact: true })).toHaveCount(0);
        const rotation = await openRotation(page);
        await expect(rotation.getByRole('status')).toHaveText(initialPreview('60'));
        const turned = await beginRecompute(page);
        await rotation.getByRole('button', { name: message('propertyPanel.assemblyRotate.commit'), exact: true }).click();
        await waitForRecompute(page, turned);
        await expectPoseFields(free, ['60', '0', '0'], ['0', '0', '90']);
        //    位置 X に 75 を打って「動かす」: 焦点は見出しへ戻り、向きは今のまま。
        await poseField(free, POSITION_X).fill('75');
        await expect(free.getByRole('status')).toHaveText(moveSummary(1));
        const committed = await beginRecompute(page);
        await poseButton(free, POSE_COMMIT_KEY).click();
        await waitForRecompute(page, committed);
        await expect(sectionSummary(page, POSE_TITLE_KEY)).toBeFocused();
        await expectPoseFields(free, ['75', '0', '0'], ['0', '0', '90']);
        expectPose(await readAssemblyStats(page), box.name, [75, 0, 0], [0, 0, HALF, HALF]);
        //    位置 Y を打ちかけて「取り消す」: 欄が閉じて焦点は見出しへ。開き直すと今の値(打ちかけは残らない)。
        await poseField(free, POSITION_Y).fill('5');
        await poseButton(free, 'propertyPanel.assemblyPose.cancel').click();
        await expect(free).toHaveCount(0);
        await expect(sectionSummary(page, POSE_TITLE_KEY)).toBeFocused();
        await expectPoseFields(await openSection(page, POSE_TITLE_KEY), ['75', '0', '0'], ['0', '0', '90']);
        //    元に戻す 1 回で、動かす前(回した後)の (60, 0, 0) へ戻る。
        await undoOnce(page);
        expectPose(await readAssemblyStats(page), box.name, [60, 0, 0], [0, 0, HALF, HALF]);
        expect(errors).toEqual([]);
      });

    test('締結の組の部品を打つと組ごと同じ相対の姿勢で動き、元に戻す 1 回で戻る。固定の部品を打つと組の相手も動いて固定は残る。固定を含む組のほかの部品は、文書も履歴も変えずに理由を出す',
      async ({ page }, info: TestInfo) => {
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        await openFastenedBoxes(page, info, appForPage(page));

        // 1) 固定の無い組: 「動く箱」(0, 60, 0)を X 20・Z 軸まわり 90° へ打つと、組の「回した箱」((40, 60, 0)・Z 90°)も相対の姿勢のまま
        //    (20, 60, 0) + Rz90·(40, 0, 0) = (20, 100, 0)、向き Rz90·Rz90 = (0, 0, 1, 0) へ動く。
        const mover = await openPose(page, '動く箱');
        await expectPoseFields(mover, ['0', '60', '0'], ['0', '0', '0']);
        await poseField(mover, POSITION_X).fill('20');
        await poseField(mover, ANGLE_Z).fill('90');
        await expect(mover.getByRole('status')).toHaveText(moveSummary(2));
        await commitWithEnter(page, mover, ANGLE_Z);
        await expect(poseField(mover, ANGLE_Z)).toBeFocused();
        await expectPoseFields(mover, ['20', '60', '0'], ['0', '0', '90']);
        const moved = await readAssemblyStats(page);
        expectPose(moved, '動く箱', [20, 60, 0], [0, 0, HALF, HALF]);
        expectPose(moved, '回した箱', [20, 100, 0], [0, 0, 1, 0]);
        await expect(undoButton(page)).toHaveAttribute('aria-disabled', 'false');
        //    元に戻す 1 回で 2 つとも戻り、ほかに戻せる段は無い(確定は 1 段)。
        await undoOnce(page);
        const restored = await readAssemblyStats(page);
        expectPose(restored, '動く箱', [0, 60, 0], [0, 0, 0, 1]);
        expectPose(restored, '回した箱', [40, 60, 0], [0, 0, HALF, HALF]);
        await expect(undoButton(page)).toHaveAttribute('aria-disabled', 'true');

        // 2) 固定の部品: 「固定の箱」の位置 Z に 30 を打つと、組の「相手の箱」(40, 0, 0)も Z 30 へ動き、固定は残る。
        const anchor = await openPose(page, '固定の箱');
        await expect(anchor.getByText(message('propertyPanel.assemblyPose.fixedGuide'), { exact: true })).toBeVisible();
        await poseField(anchor, POSITION_Z).fill('30');
        await expect(anchor.getByRole('status')).toHaveText(moveSummary(2));
        await commitWithEnter(page, anchor, POSITION_Z);
        const raised = await readAssemblyStats(page);
        expectPose(raised, '固定の箱', [0, 0, 30], [0, 0, 0, 1]);
        expectPose(raised, '相手の箱', [40, 0, 30], [0, 0, 0, 1]);
        expect(raised.components.find((component) => component.name === '固定の箱')?.fixed).toBe(true);
        await undoOnce(page);
        await expect(undoButton(page)).toHaveAttribute('aria-disabled', 'true');

        // 3) 固定を含む組のほかの部品: 「相手の箱」を打つと組ごと動かせない理由を出し、組のどれも動かさない。
        const before = await readAssemblyStats(page);
        const partner = await openPose(page, '相手の箱');
        await poseField(partner, POSITION_X).fill('50');
        await expect(partner.getByRole('status')).toHaveText(message('propertyPanel.assemblyPose.reason.groupFixed'));
        await expectRefused(page, partner, POSITION_X, before);
        expect(errors).toEqual([]);
      });

    test('打った数が数の範囲を超える時と、組の相手が動いた後に数の範囲を超える時は、組のどれも動かさず履歴も変えずに理由を出す',
      async ({ page }, info: TestInfo) => {
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        await openFastenedBoxes(page, info, appForPage(page), FAR_X);
        const before = await readAssemblyStats(page);
        const near = await openPose(page, '近い箱');
        // 1e309 は数の範囲を超えるので、欄を読めない理由を出す。
        await poseField(near, POSITION_X).fill(`1${'0'.repeat(309)}`);
        await expect(near.getByRole('status')).toHaveText(message('propertyPanel.assemblyPose.issue.position'));
        await expectRefused(page, near, POSITION_X, before);
        // 1e308 は読めるが、組の「遠い箱」(x = 1e308)が同じだけ動くと 2e308 で範囲を超えるので、組ごと断る。
        await poseField(near, POSITION_X).fill(`1${'0'.repeat(308)}`);
        await expect(near.getByRole('status')).toHaveText(message('propertyPanel.assemblyPose.reason.nonFinitePlacement'));
        await expectRefused(page, near, POSITION_X, before);
        expect(errors).toEqual([]);
      });

    test('位置と向きの欄を開いたまま固定でない箱を 3D の画面で掴んで動かすと、欄が着いた点で作り直され、元に戻す 1 回で戻る。固定の箱は掴んでも動かずに理由を出し、配置も履歴も変えない(X-04)',
      async ({ page }, info: TestInfo) => {
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        const app = appForPage(page);
        await openTwoBoxes(page, info, app);
        await expect(undoButton(page)).toHaveAttribute('aria-disabled', 'true');
        const opened = await readAssemblyStats(page);
        const anchor = opened.components.find((component) => component.fixed);
        const free = opened.components.find((component) => !component.fixed);
        if (anchor === undefined || free === undefined) throw new Error('固定の箱と固定でない箱がありません。');
        expectPose(opened, anchor.name, [0, 0, 0], [0, 0, 0, 1]);
        expectPose(opened, free.name, [40, 0, 0], [0, 0, 0, 1]);

        // 1) 固定でない箱(40, 0, 0)を名前で選んで「位置と向きを打つ」を開き、ホーム視点にする(boltedJointTestSupport.ts の goHome。
        //    homeViewPagePoint はホーム視点の写し)。掴む点は部品の原点(箱の中心)の写しで、押す前に、その点で木の行(選ぶ釦の親)に
        //    指した印(AssemblyTree.tsx の pcad-tree__row--hovered)が付く事で、3D の当たりがこの箱である事を確かめる。印は指す前は無い
        //    (指す前の指し手はホーム視点の釦の上)。
        const form = await openPose(page, free.name);
        await expectPoseFields(form, ['40', '0', '0'], ['0', '0', '0']);
        await goHome(page);
        const freeRow = componentRow(page, free.name).locator('xpath=..');
        await expect(freeRow).not.toHaveClass(/pcad-tree__row--hovered/u);
        await waitForSettledRecompute(page);
        const grab = await homeViewPagePoint(page, [40, 0, 0]);
        await page.mouse.move(...grab);
        await expectHoveredRow(page, info, freeRow, grab, app);

        // 2) 押したまま (50, 10, 0) の写しへ動かして離す。動く面は部品の原点を通り視線に垂直(viewport/dragComponent.ts の
        //    componentDragPlane)で、(50, 10, 0) − (40, 0, 0) = (10, 10, 0) は視線 (1, −1, 1)/√3(ホーム視点)に垂直なので、狙いは
        //    (50, 10, 0)(componentDragTarget)。指す点は CSS の画素に丸まるので、着いた点は狙いから 1 mm 以内で照らす(箱の奥行き約
        //    177 mm で写る高さは約 165 mm、作図領域の高さは 600 画素を超えるので 1 画素は 0.3 mm 未満。始めと終わりで 2 画素まで)。
        //    確定は文書を 1 回だけ入れる(dragComponentActions.ts の finishComponentDrag → applyAssembly)。
        const edit = await beginRecompute(page);
        await page.mouse.down();
        const end = await homeViewPagePoint(page, [50, 10, 0]);
        await page.mouse.move(end[0], end[1], { steps: 12 });
        await page.mouse.up();
        await waitForRecompute(page, edit);
        const reached = (await readAssemblyStats(page)).components.find((component) => component.id === free.id)?.resolved;
        const at = reached?.position ?? [];
        expect(Math.hypot((at[0] ?? Number.NaN) - 50, (at[1] ?? Number.NaN) - 10, at[2] ?? Number.NaN)).toBeLessThan(1);
        [0, 0, 0, 1].forEach((value, index) => { expect(reached?.rotation[index], `向き ${String(index)}`).toBeCloseTo(value, 6); });

        //    箱は選んだまま(押下で選び直す。attachAssemblyInteraction.ts の applyPointerDown の setSelection)で、部品の節は部品の id ごと
        //    (AssemblyPropertyPanel.tsx)なので欄は開いたまま。欄は配置の中身の鍵(ComponentPoseForm.tsx の placementKey)が替わったので
        //    着いた点で作り直される。欄の文字は有効 6 桁(numericInputPresentation.ts の displayNumber)なので、数にして 3 桁で照らす。
        await expect(componentRow(page, free.name)).toHaveAttribute('aria-pressed', 'true');
        for (const [index, key] of POSITION_KEYS.entries()) {
          await expect.poll(async () => Number(await poseField(form, key).inputValue())).toBeCloseTo(at[index] ?? Number.NaN, 3);
        }
        for (const key of ANGLE_KEYS) await expect(poseField(form, key)).toHaveValue('0');

        // 3) 元に戻す 1 回で (40, 0, 0) へ戻り、ほかに戻せる段は無い(ドラッグの確定は 1 段)。
        await undoOnce(page);
        expectPose(await readAssemblyStats(page), free.name, [40, 0, 0], [0, 0, 0, 1]);
        await expect(undoButton(page)).toHaveAttribute('aria-disabled', 'true');

        // 4) 固定の箱(原点)を同じように掴んで (10, 10, 0) の写しへ動かすと、掴めずに理由を出す(dragComponentActions.ts の
        //    beginComponentDrag が 'fixed' で断り、statusText.ts が assemblyError.fixedComponentDrag の文を出す)。2 つの箱の配置も
        //    履歴も変わらない。指す前の指し手は元に戻すの釦の上。
        const anchorRow = componentRow(page, anchor.name).locator('xpath=..');
        await expect(anchorRow).not.toHaveClass(/pcad-tree__row--hovered/u);
        await waitForSettledRecompute(page);
        const press = await homeViewPagePoint(page, [0, 0, 0]);
        await page.mouse.move(...press);
        await expectHoveredRow(page, info, anchorRow, press, app);
        await page.mouse.down();
        const away = await homeViewPagePoint(page, [10, 10, 0]);
        await page.mouse.move(away[0], away[1], { steps: 12 });
        await page.mouse.up();
        await expect(statusText(page)).toHaveText(uiMessage('assembly', 'assemblyError.fixedComponentDrag'));
        const refused = await readAssemblyStats(page);
        expectPose(refused, anchor.name, [0, 0, 0], [0, 0, 0, 1]);
        expectPose(refused, free.name, [40, 0, 0], [0, 0, 0, 1]);
        await expect(undoButton(page)).toHaveAttribute('aria-disabled', 'true');
        expect(errors).toEqual([]);
      });

    test('数の欄で角度を打って置いた部品(規格部品の「位置と向きを調整」・部品のファイルの置く窓)を名前で選ぶと、位置と向きの欄が置いた点と角度で出て、両方の入口の部品で「動かす」と「部品を回す」が効き、向きの付いた箱は 3D の画面で掴んで動かせて向きが残り、元に戻す 1 回ずつで置いた姿勢へ戻る(X-13)',
      async ({ page }, info: TestInfo) => {
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        const app = appForPage(page);
        await startAssembly(page, app);
        // 最初に置いた部品は固定になる(assemblyEdit.ts の createComponentFor)ので、初めの選び方の規格部品を先に 1 つ置き、数で置く 2 つを固定でなくする。
        await placeDefaultStandardPart(page);
        const build = uiMessage('assembly', 'assembly.menu.build');

        // 1) 規格部品の窓の「位置と向きを調整」: 角度 Z 90 と位置 30・10・0 を打って窓の「置く」で置く(調整の頼みの間は
        //    pickerFormHandlers.ts の confirmAdjustedPlacement)。調整の釦は戻り、窓は開いたまま(standardPartPlacementActions.ts)。
        await chooseToolMenuItem(page, build, uiMessage('assembly', 'assembly.tool.placeStandardPart'));
        const picker = await showStandardPartFields(page);
        const adjust = picker.getByRole('button', { name: uiMessage('assembly', 'assembly.place.adjust'), exact: true });
        await adjust.click();
        await expect(adjust).toHaveAttribute('aria-pressed', 'true');
        await fillPlacementAngles(picker, ['', '', '90']);
        await fillPlacementPosition(picker, ['30', '10', '0']);
        const adjusted = await beginRecompute(page);
        await picker.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.place'), exact: true }).click();
        await waitForRecompute(page, adjusted);
        await expect(componentRows(page)).toHaveCount(2);
        await expect(adjust).toHaveAttribute('aria-pressed', 'false');
        await picker.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.close'), exact: true }).click();
        await expect(picker).toHaveCount(0);

        // 2) 部品のファイルの置く窓: 角度 Y 30 と位置 -40・20・0 を打って「置く」。
        await installAssemblyFileGateway(page, { parts: [{ fileName: '箱.pcad', bytes: boxPartFile() }] });
        await chooseToolMenuItem(page, build, uiMessage('assembly', 'assembly.tool.placePart'));
        const fileDialog = page.getByRole('dialog', { name: uiMessage('assembly', 'assembly.place.title'), exact: true });
        await expect(fileDialog).toBeVisible();
        await fillPlacementAngles(fileDialog, ['', '30', '']);
        await fillPlacementPosition(fileDialog, ['-40', '20', '0']);
        const filed = await beginRecompute(page);
        await fileDialog.getByRole('button', { name: uiMessage('assembly', 'assembly.place.commit'), exact: true }).click();
        await expect(fileDialog).toHaveCount(0);
        await waitForRecompute(page, filed);
        await expect(componentRows(page)).toHaveCount(3);

        //    置いた向き: Z 90° は (0, 0, √½, √½)、Y 30° は (0, sin15°, 0, cos15°)。
        const sin15 = Math.sin(Math.PI / 12);
        const cos15 = Math.cos(Math.PI / 12);
        const placed = await readAssemblyStats(page);
        const standard = placed.components.find((component) => component.sourceKind === 'standardPart' && !component.fixed);
        const box = placed.components.find((component) => component.sourceKind === 'part');
        if (standard === undefined || box === undefined) throw new Error('数で置いた規格部品と箱がありません。');
        expect(box.fixed).toBe(false);
        expectPose(placed, standard.name, [30, 10, 0], [0, 0, HALF, HALF]);
        expectPose(placed, box.name, [-40, 20, 0], [0, sin15, 0, cos15]);

        // 3) 調整の道で置いた規格部品を名前で選ぶと、欄は置いた点と角度。位置 Z に 15 を打って「動かす」と、向きはそのまま点だけ動く。
        //    元に戻す 1 回で置いた点へ戻る。
        const standardForm = await openPose(page, standard.name);
        await expectPoseFields(standardForm, ['30', '10', '0'], ['0', '0', '90']);
        await expect(standardForm.getByText(message('propertyPanel.assemblyPose.fixedGuide'), { exact: true })).toHaveCount(0);
        await poseField(standardForm, POSITION_Z).fill('15');
        await expect(standardForm.getByRole('status')).toHaveText(moveSummary(1));
        const moved = await beginRecompute(page);
        await poseButton(standardForm, POSE_COMMIT_KEY).click();
        await waitForRecompute(page, moved);
        await expectPoseFields(standardForm, ['30', '10', '15'], ['0', '0', '90']);
        expectPose(await readAssemblyStats(page), standard.name, [30, 10, 15], [0, 0, HALF, HALF]);
        await undoOnce(page);
        expectPose(await readAssemblyStats(page), standard.name, [30, 10, 0], [0, 0, HALF, HALF]);

        // 4) 部品のファイルで置いた箱を名前で選ぶと、欄は (-40, 20, 0) と Y 30。「部品を回す」で回す中心を「部品の原点」にして
        //    Z 軸のまわりに 90° 回すと、点はそのまま、向きは Z 90° を左から掛けた (−√½·sin15°, √½·sin15°, √½·cos15°, √½·cos15°) で、
        //    欄は作り直されて Y 30・Z 90。元に戻す 1 回で置いた向きへ戻る。
        const boxForm = await openPose(page, box.name);
        await expectPoseFields(boxForm, ['-40', '20', '0'], ['0', '30', '0']);
        const rotation = await openRotation(page);
        await rotation.getByTitle(message('propertyPanel.assemblyRotate.pivotGuide'), { exact: true }).selectOption('origin');
        await expect(rotation.getByRole('status')).toHaveText(initialPreview('-40', '20'));
        const turned = await beginRecompute(page);
        await rotation.getByRole('button', { name: message('propertyPanel.assemblyRotate.commit'), exact: true }).click();
        await waitForRecompute(page, turned);
        await expectPoseFields(boxForm, ['-40', '20', '0'], ['0', '30', '90']);
        expectPose(await readAssemblyStats(page), box.name, [-40, 20, 0], [-HALF * sin15, HALF * sin15, HALF * cos15, HALF * cos15]);
        await undoOnce(page);
        expectPose(await readAssemblyStats(page), box.name, [-40, 20, 0], [0, sin15, 0, cos15]);

        // 5) 調整の道で置いた規格部品も「部品を回す」が効く。回す中心を「部品の原点」、角度の欄を 45 にして Z 軸のまわりに回すと、点は
        //    そのまま、向きは Z 90° に Z 45° を左から掛けた Z 135° の (0, 0, sin67.5°, cos67.5°) で、欄は作り直されて 0・0・135。
        //    元に戻す 1 回で戻る(元に戻すと選択は外れるので、選び直すと節は閉じた所から始まる)。初めの 90° のままだと Z 180° になり、
        //    分け方の Z = atan2(R10, R00)(componentPose.ts の angleValues)が R10 の丸めの符号で 180 か −180 になりうるので、45 にした。
        const standardTurnForm = await openPose(page, standard.name);
        await expectPoseFields(standardTurnForm, ['30', '10', '0'], ['0', '0', '90']);
        const standardRotation = await openRotation(page);
        await standardRotation.getByTitle(message('propertyPanel.assemblyRotate.pivotGuide'), { exact: true }).selectOption('origin');
        await standardRotation.getByTitle(message('propertyPanel.assemblyRotate.angleGuide'), { exact: true }).fill('45');
        await expect(standardRotation.getByRole('status')).toHaveText(initialPreview('30', '10'));
        const standardTurned = await beginRecompute(page);
        await standardRotation.getByRole('button', { name: message('propertyPanel.assemblyRotate.commit'), exact: true }).click();
        await waitForRecompute(page, standardTurned);
        await expectPoseFields(standardTurnForm, ['30', '10', '0'], ['0', '0', '135']);
        const sin675 = Math.sin((3 * Math.PI) / 8);
        const cos675 = Math.cos((3 * Math.PI) / 8);
        expectPose(await readAssemblyStats(page), standard.name, [30, 10, 0], [0, 0, sin675, cos675]);
        await undoOnce(page);
        expectPose(await readAssemblyStats(page), standard.name, [30, 10, 0], [0, 0, HALF, HALF]);

        // 6) 部品のファイルで置いた箱も「動かす」が効く。位置 Z に 15 を打って「動かす」と、向き(Y 30)はそのまま点だけ動く。
        //    元に戻す 1 回で置いた点へ戻る。
        const boxMoveForm = await openPose(page, box.name);
        await expectPoseFields(boxMoveForm, ['-40', '20', '0'], ['0', '30', '0']);
        await poseField(boxMoveForm, POSITION_Z).fill('15');
        await expect(boxMoveForm.getByRole('status')).toHaveText(moveSummary(1));
        const boxMoved = await beginRecompute(page);
        await poseButton(boxMoveForm, POSE_COMMIT_KEY).click();
        await waitForRecompute(page, boxMoved);
        await expectPoseFields(boxMoveForm, ['-40', '20', '15'], ['0', '30', '0']);
        expectPose(await readAssemblyStats(page), box.name, [-40, 20, 15], [0, sin15, 0, cos15]);
        await undoOnce(page);
        expectPose(await readAssemblyStats(page), box.name, [-40, 20, 0], [0, sin15, 0, cos15]);

        // 7) 向きの付いた箱(Y 30)を 3D の画面で掴んで動かす(上の X-04 の掴みと同じ道: attachAssemblyInteraction.ts の押下 →
        //    dragComponentActions.ts の beginComponentDrag・finishComponentDrag)。動く面は部品の原点 (-40, 20, 0) を通り視線
        //    (1, −1, 1)/√3 に垂直(viewport/dragComponent.ts の componentDragPlane)。掴む点は面の上の (-45, 15, 0)(原点から (−5, −5, 0)。
        //    箱の中の点なので、視線は箱の面に当たる)。原点そのものを掴まないのは、原点への視線が固定の六角ボルト(原点。仮の姿の
        //    見積もりの箱 X ±13/√3・Y ±6.5・Z −5.5〜30。placePointFlow.ts の R-06 の注)の箱から 1.4 mm しか離れないため((-45, 15, 0)
        //    なら 7.0 mm。手で解いた値)。狙いは原点 + (指す点 − 掴んだ点)(componentDragTarget)なので、(-35, 25, 0) の写しへ動かすと
        //    (-30, 30, 0)。向きは同じなので元の向きが残る(componentDragDocument)。着いた点は X-04 と同じく 1 mm 以内で照らす。
        //    箱は選んだままで、欄は着いた点で作り直され、角度は Y 30 のまま。元に戻す 1 回で戻る。指す前の指し手はホーム視点の釦の上。
        const boxGrabForm = await openPose(page, box.name);
        await expectPoseFields(boxGrabForm, ['-40', '20', '0'], ['0', '30', '0']);
        await goHome(page);
        const boxRow = componentRow(page, box.name).locator('xpath=..');
        await expect(boxRow).not.toHaveClass(/pcad-tree__row--hovered/u);
        await waitForSettledRecompute(page);
        const grab = await homeViewPagePoint(page, [-45, 15, 0]);
        await page.mouse.move(...grab);
        await expectHoveredRow(page, info, boxRow, grab, app);
        const dragged = await beginRecompute(page);
        await page.mouse.down();
        const end = await homeViewPagePoint(page, [-35, 25, 0]);
        await page.mouse.move(end[0], end[1], { steps: 12 });
        await page.mouse.up();
        await waitForRecompute(page, dragged);
        const reached = (await readAssemblyStats(page)).components.find((component) => component.id === box.id)?.resolved;
        const at = reached?.position ?? [];
        expect(Math.hypot((at[0] ?? Number.NaN) + 30, (at[1] ?? Number.NaN) - 30, at[2] ?? Number.NaN)).toBeLessThan(1);
        [0, sin15, 0, cos15].forEach((value, index) => { expect(reached?.rotation[index], `向き ${String(index)}`).toBeCloseTo(value, 6); });
        await expect(componentRow(page, box.name)).toHaveAttribute('aria-pressed', 'true');
        for (const [index, key] of POSITION_KEYS.entries()) {
          await expect.poll(async () => Number(await poseField(boxGrabForm, key).inputValue())).toBeCloseTo(at[index] ?? Number.NaN, 3);
        }
        const boxAngles = ['0', '30', '0'] as const;
        for (const [index, key] of ANGLE_KEYS.entries()) await expect(poseField(boxGrabForm, key)).toHaveValue(boxAngles[index] ?? '');
        await undoOnce(page);
        expectPose(await readAssemblyStats(page), box.name, [-40, 20, 0], [0, sin15, 0, cos15]);
        expect(errors).toEqual([]);
      });
  });
}
