/// <reference lib="dom" />
import { writeFile } from 'node:fs/promises';
import { expect, test as base, type ElectronApplication, type Locator, type Page, type TestInfo } from '@playwright/test';
import { choice, startAssembly } from './aluminumFrameCatalogFlow.js';
import { boxPartFile, chooseToolMenuItem, installAssemblyFileGateway, readAssemblyStats, resetAssemblyFileGateway, twoBoxAssemblyFile,
  showStandardPartFields } from './assemblyTestSupport.js';
import { clickWorldPointChecked, componentRows, expectVectorClose, goHome, homeViewPagePoint } from './boltedJointTestSupport.js';
import type { WorldPoint } from './homeViewProjection.js';
import { expectPlacementPosition, fillPlacementAngles, fillPlacementPosition } from './placementPoseFields.js';
import { beginRecompute, waitForRecompute } from './recompute.js';
import { openSaveFlowFile, saveFlowFile } from './saveResponsivenessFlow.js';
import { uiMessage } from './uiMessages.js';

/*
 * G1 規格部品を 3D の画面で押した所に置く: 設定の一覧で方眼を固定 20 mm × 20 本にし(gridFixedPlacementFlow.ts と同じ手順)、
 * 箱 2 つの組立で規格部品の窓を開く。
 * - 既定の分類(六角ボルト)で「3D で置く所を押す」を押し、格子点 (20, -40, 0) の近く (20.3, -39.7, 0) を押すと、ボルトの原点が (20, -40, 0) に置かれる。
 * - 族の分類(アルミフレーム)へ替えて同じ釦を押し、(60.2, -39.8, 0) を押すと、フレームの原点が (60, -40, 0) に置かれる。
 * 押した点は高さ 0 の水平な面の上で、格子点へ吸い付く(頂点の吸着より遠い。箱は x -10〜10 と 30〜50、y・z は -10〜10)。
 * 置くたびに頼みは閉じ(釦は押していない状態に戻る)、窓は開いたまま。押す前に、その画素の一番上が canvas である事を確かめる。
 * R-02: 釦を押した後(焦点は窓の釦)に X・Shift+Z を押すと、置く前に回した向きで置かれる。案内の帯に今効くキーが出る。
 * R-03: 置く間の右クリック(押して離す)で置く途中の 8 つの輪が出る。輪の Z +90° で回し、輪の「角度を数で」で開いた欄に軸と式を打つと
 * 予告の文が動き、Enter で決まって欄が閉じる。押すとその向きで置かれる。
 * R-05: 同じ固定の方眼の箱 2 つの組立で、規格部品以外の置き方にも同じ回しが効く。
 * - 部品のファイル(「部品を置く」で箱の部品のファイルを選んだ置く窓): 「3D で押して入れる」→ X → 押すと欄に 20・-40・0 と、置く向きの文が
 *   出る。「置く」でその向きで置かれる。
 * - 複写: 2 つ目の箱を選ぶと右の欄の部品の節に「複写して 3D で置く」が出る。Shift+Z → 押すと同じ部品がその向きで足され、選択が移る。
 * R-06: 初めて置く六角ボルト M8×30 の仮の姿は、部品の元から見積もった箱を破線で出す(placementPreview.ts:43-52 の ghostAt が表示の網の
 * 箱の無い時だけ placementGhost.ts:70-78 の見積もりを使い、createPlacementGhostLayer.ts:177-180 が破線の箱へ替える)。画素ではなく検査専用の
 * 口 window.pcadViewportPlacementGhost(viewportCanvasDiagnostics.ts:206-211。描いた線から読む createPlacementGhostLayer.ts:201-214)で、
 * 箱が実線か破線か・部品の座標の箱の中心と大きさを確かめる。見積もりは X ±13/√3・Y ±6.5・Z −5.5〜30(大きさ 26/√3 × 13 × 35.5、中心 Z 12.25)。
 * 置いた後にもう一度点で置く頼みを開くと、同じ形のボルトが表示に在るので、その網の実三角形を仮表示し、大きさと中心は見積もりと同じ。
 * 置いた後の waitForRecompute(recompute.ts:186-221。最新の依頼の世代が成功で終わり、計算部の待ちが 0 になるまで)が済んだ時には、置いた
 * ボルトの網が表示に入っている(attachAssembly.ts:1018-1027 が、完了の世代・結末と表示の網 bodies を同じ 1 回の setState で出し、検査専用の口
 * pcadRecomputeStats〔PointerCadApp.tsx:151-161〕はその同じ欄を読む)。2 回目の頼みはその後に開くので、仮の姿は置いた後の表示を読む。
 * X-13 位置と向きを数で打って置く: 部品のファイルの置く窓と、規格部品の窓の「位置と向きを調整」の欄(PlacementPoseFields.tsx:22-37。
 * data-placement-pose-field で名指す)に、位置と X・Y・Z 軸まわりの角度を式で打つ。角度は世界の軸の X、Y、Z の順に掛ける
 * (placementRotation.ts:88-94)。欄を打つ・3D の画面で押して欄へ入れると、店の購読(attachAssemblyInteraction.ts:1066-1074)が同じ操作の
 * 中で仮の姿を欄の点と向きへ出し直す(placementPreview.ts:47-78)。その点と向きを検査専用の口 pcadViewportPlacementGhost の origin・rotation
 * (createPlacementGhostLayer.ts:142-146 の ghostPose。仮の姿の入れ物の位置と回転)で読み、置いた後の resolved と照らす(点は同じ数、向きは
 * expectVectorClose の既定の 6 桁)。角度の欄は点より先に打つので、点が揃うまで待てば向きも揃っている。取消(置く窓の「取消」、調整の釦を
 * もう一度押す)では部品が増えず、仮の姿も消える。調整の頼みの間に 3D の画面で押した点は欄へ入るだけで置かない(componentPickActions.ts:513-519)。
 * 規格部品は置いた後も窓が開いたまま(standardPartPlacementActions.ts:75-80)で、調整の釦を押し直して続けて置ける。保存して開き直しても、
 * 置いた部品は同じ id・同じ点と向き。
 * X-13 と R-02 の重ね: 「位置と向きを調整」の頼みも点で置く頼みなので、置く前に回すキーが効く(R-02 と同じく案内の帯が出る)。
 * 角度の欄はキーで回した向きの後から掛かる(componentPickActions.ts の adjustedPlacementPose が placementRotationWithAngles を呼ぶ)。
 * X の後に Z 90 を打つと、仮の姿も置いた部品も Rz90·Rx90 の向き。
 */
const pickerOf = (page: Page): Locator =>
  page.getByRole('dialog', { name: uiMessage('assembly', 'assembly.standardPart.title'), exact: true });

/** 検査専用の口 window.pcadViewportPlacementGhost が返す、今描いている仮の姿(箱の中心と大きさは部品の座標)。 */
interface PlacementGhostView {
  readonly shown: boolean;
  readonly box: string;
  readonly surface?: true;
  readonly center: readonly number[] | null;
  readonly size: readonly number[] | null;
}

async function placementGhostView(page: Page): Promise<PlacementGhostView> {
  return page.evaluate((): PlacementGhostView => {
    const read: unknown = Reflect.get(window, 'pcadViewportPlacementGhost');
    const value: unknown = typeof read === 'function' ? read() : null;
    if (value === null || typeof value !== 'object') throw new Error('検査専用の口 pcadViewportPlacementGhost が見つかりません。');
    const vector = (name: string): number[] | null => {
      const entry: unknown = Reflect.get(value, name);
      if (entry === null) return null;
      if (!Array.isArray(entry) || entry.length !== 3) throw new Error(`pcadViewportPlacementGhost の ${name} の型が違います。`);
      const items: unknown[] = entry;
      return items.map((item) => {
        if (typeof item !== 'number') throw new Error(`pcadViewportPlacementGhost の ${name} の型が違います。`);
        return item;
      });
    };
    const shown: unknown = Reflect.get(value, 'shown');
    const box: unknown = Reflect.get(value, 'box');
    if (typeof shown !== 'boolean' || typeof box !== 'string') throw new Error('pcadViewportPlacementGhost の欄の型が違います。');
    const surface = Reflect.get(value, 'surface') === true;
    return { shown, box, ...(surface ? { surface: true } : {}), center: vector('center'), size: vector('size') };
  });
}

/** 点で置く頼みを開き、ワールドの点の上へポインタを動かして、仮の姿の箱が `box` の種類で出るまで待って返す。 */
async function hoverGhost(page: Page, button: Locator, world: WorldPoint, shape: 'surface' | 'dashed'): Promise<PlacementGhostView> {
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  const [x, y] = await homeViewPagePoint(page, world);
  await page.mouse.move(x, y);
  await expect.poll(async () => {
    const view = await placementGhostView(page);
    return view.surface === true ? 'surface' : view.box;
  }).toBe(shape);
  const view = await placementGhostView(page);
  expect(view.shown).toBe(true);
  return view;
}

/** 既定のキーを入れた、置く前に回すキーの案内(commandLabels.ts の placementTurnHint と同じ並び)。 */
function defaultTurnHint(): string {
  const separator = uiMessage('commands', 'command.document.separator');
  return uiMessage('commands', 'command.placement.turnHint').replace('{forward}', ['X', 'Y', 'Z'].join(separator))
    .replace('{reverse}', ['Shift+X', 'Shift+Y', 'Shift+Z'].join(separator));
}

/** 設定の一覧で方眼を固定 20 mm × 20 本にし、箱 2 つの組立をホーム視点で開く。 */
async function openTwoBoxesOnFixedGrid(page: Page, info: TestInfo, app: ElectronApplication | undefined): Promise<void> {
  await startAssembly(page, app);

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

  const fixturePath = info.outputPath('two-box-place-point.pcada');
  await writeFile(fixturePath, await twoBoxAssemblyFile(40));
  await openSaveFlowFile(page, fixturePath, app);
  await expect(componentRows(page)).toHaveCount(2);
  await goHome(page);
}

/** 固定の方眼の箱 2 つの組立で、規格部品の窓を開く。 */
async function openPickerOnFixedGrid(page: Page, info: TestInfo, app: ElectronApplication | undefined): Promise<Locator> {
  await openTwoBoxesOnFixedGrid(page, info, app);
  await chooseToolMenuItem(page, uiMessage('assembly', 'assembly.menu.build'), uiMessage('assembly', 'assembly.tool.placeStandardPart'));
  await showStandardPartFields(page);
  const dialog = pickerOf(page);
  await expect(dialog).toBeVisible();
  return dialog;
}

/**
 * 「3D で置く所を押す」を押し、(keys があれば案内の帯を確かめてから、置く前に回すキーを順に押し)ワールドの点を押して置けるまで待ち、
 * 置いた部品の位置を返す。
 */
async function placeAt(page: Page, dialog: Locator, world: WorldPoint, count: number,
  keys: readonly string[] = []): Promise<readonly number[] | undefined> {
  const button = dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.placePoint.label'), exact: true });
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByText(uiMessage('assembly', 'assembly.placePoint.hint'), { exact: true })).toBeVisible();
  if (keys.length > 0) await expect(dialog.getByText(defaultTurnHint(), { exact: true })).toBeVisible();
  for (const key of keys) await page.keyboard.press(key);
  const token = await beginRecompute(page);
  await clickWorldPointChecked(page, world);
  await waitForRecompute(page, token);
  await expect(componentRows(page)).toHaveCount(count);
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await expect(dialog).toBeVisible();
  return (await readAssemblyStats(page)).components[count - 1]?.resolved?.position;
}

/** 検査専用の口 window.pcadViewportPlacementGhost の、仮の姿を置いた点(世界の座標)と置く向き(x・y・z・w)。出していない時は null。 */
interface PlacementGhostPose {
  readonly shown: boolean;
  readonly origin: readonly number[] | null;
  readonly rotation: readonly number[] | null;
}

async function placementGhostPose(page: Page): Promise<PlacementGhostPose> {
  return page.evaluate((): PlacementGhostPose => {
    const read: unknown = Reflect.get(window, 'pcadViewportPlacementGhost');
    const value: unknown = typeof read === 'function' ? read() : null;
    if (value === null || typeof value !== 'object') throw new Error('検査専用の口 pcadViewportPlacementGhost が見つかりません。');
    const numbers = (name: string, length: number): number[] | null => {
      const entry: unknown = Reflect.get(value, name);
      if (entry === null) return null;
      if (!Array.isArray(entry) || entry.length !== length) throw new Error(`pcadViewportPlacementGhost の ${name} の型が違います。`);
      const items: unknown[] = entry;
      return items.map((item) => {
        if (typeof item !== 'number') throw new Error(`pcadViewportPlacementGhost の ${name} の型が違います。`);
        return item;
      });
    };
    const shown: unknown = Reflect.get(value, 'shown');
    if (typeof shown !== 'boolean') throw new Error('pcadViewportPlacementGhost の欄の型が違います。');
    return { shown, origin: numbers('origin', 3), rotation: numbers('rotation', 4) };
  });
}

/** 仮の姿の点が `origin` になるまで待ち、出ている事を確かめて、点と向きを返す。 */
async function settledGhostPose(page: Page, origin: readonly number[]): Promise<PlacementGhostPose> {
  await expect.poll(async () => (await placementGhostPose(page)).origin).toEqual(origin);
  const pose = await placementGhostPose(page);
  expect(pose.shown).toBe(true);
  return pose;
}

/** 仮の姿が消えている(点と向きも無い)。 */
async function expectGhostHidden(page: Page): Promise<void> {
  await expect.poll(() => placementGhostPose(page)).toEqual({ shown: false, origin: null, rotation: null });
}

/** 置いた部品の resolved が、置く前に読んだ仮の姿の点(同じ数)と向き(expectVectorClose の既定の 6 桁)。 */
function expectPlacedAsGhost(resolved: { readonly position: readonly number[]; readonly rotation: readonly number[] } | null,
  ghost: PlacementGhostPose): void {
  expect(resolved).not.toBeNull();
  expect(ghost.origin).not.toBeNull();
  expect(resolved?.position).toEqual(ghost.origin);
  expectVectorClose(resolved?.rotation ?? [], ghost.rotation ?? []);
}

/** 「組む」の「部品を置く」で、検査のファイル口が渡す部品のファイルの置く窓を開く。 */
async function openPartFileDialog(page: Page): Promise<Locator> {
  await chooseToolMenuItem(page, uiMessage('assembly', 'assembly.menu.build'), uiMessage('assembly', 'assembly.tool.placePart'));
  const dialog = page.getByRole('dialog', { name: uiMessage('assembly', 'assembly.place.title'), exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

/**
 * 規格部品の窓の「置く」で、調整の欄の点と向きで置く(調整の頼みの間は pickerFormHandlers.ts:57 が confirmAdjustedPlacement を呼ぶ)。
 * 部品が `count` 個になり、調整の釦は戻り、窓は開いたまま(続けて置ける)で、仮の姿は消える。置いた部品の resolved を返す。
 */
async function placeAdjusted(page: Page, picker: Locator, adjust: Locator, count: number):
  Promise<{ readonly position: readonly number[]; readonly rotation: readonly number[] } | null> {
  const token = await beginRecompute(page);
  await picker.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.place'), exact: true }).click();
  await waitForRecompute(page, token);
  await expect(componentRows(page)).toHaveCount(count);
  await expect(adjust).toHaveAttribute('aria-pressed', 'false');
  await expect(picker).toBeVisible();
  await expectGhostHidden(page);
  return (await readAssemblyStats(page)).components[count - 1]?.resolved ?? null;
}

export function registerPlacePointTests(test: typeof base,
  appForPage: (page: Page) => ElectronApplication | undefined = () => undefined): void {
  test.describe('G1 規格部品を 3D の画面で押した所に置く', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('固定の方眼の上で押すと、ボルトとアルミフレームの原点が格子点に置かれる', async ({ page }, info: TestInfo) => {
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      const dialog = await openPickerOnFixedGrid(page, info, appForPage(page));
      expect(await placeAt(page, dialog, [20.3, -39.7, 0], 3)).toEqual([20, -40, 0]);

      await choice(dialog, 'assembly', 'assembly.standardPart.category').selectOption('aluminumFrame');
      await expect(choice(dialog, 'assembly', 'assembly.standardPart.size')).toBeVisible();
      expect(await placeAt(page, dialog, [60.2, -39.8, 0], 4)).toEqual([60, -40, 0]);
      expect(errors).toEqual([]);
    });

    test('置く前に X と Shift+Z で回すと、その向きで格子点に置き、頼みが閉じた後のキーでは何も回さない(R-02)', async ({ page }, info: TestInfo) => {
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      const dialog = await openPickerOnFixedGrid(page, info, appForPage(page));
      // X で +90°、続けて Shift+Z で Z のまわりに -90°(後の回しを左から掛ける): (0.5, -0.5, -0.5, 0.5)。
      const turned = [0.5, -0.5, -0.5, 0.5];
      expect(await placeAt(page, dialog, [20.3, -39.7, 0], 3, ['x', 'Shift+Z'])).toEqual([20, -40, 0]);
      expectVectorClose((await readAssemblyStats(page)).components[2]?.resolved?.rotation ?? [], turned);
      await page.keyboard.press('x');
      await expect(componentRows(page)).toHaveCount(3);
      expectVectorClose((await readAssemblyStats(page)).components[2]?.resolved?.rotation ?? [], turned);
      // 回しは頼みごとに消える: もう一度押して回さずに置くと、回していない向きになる。
      expect(await placeAt(page, dialog, [60.2, -39.8, 0], 4)).toEqual([60, -40, 0]);
      expectVectorClose((await readAssemblyStats(page)).components[3]?.resolved?.rotation ?? [], [0, 0, 0, 1]);
      expect(errors).toEqual([]);
    });

    test('「位置と向きを調整」で X で回してから角度の欄に Z 90 を打つと、X の回しの後に Z 90° を掛けた向きで仮の姿が出て、その向きで置く(X-13・R-02)',
      async ({ page }, info: TestInfo) => {
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        const dialog = await openPickerOnFixedGrid(page, info, appForPage(page));
        const adjust = dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.place.adjust'), exact: true });
        await adjust.click();
        await expect(adjust).toHaveAttribute('aria-pressed', 'true');
        // 焦点は調整の釦(R-02 の「3D で置く所を押す」と同じく窓の釦)。案内の帯に今効くキーが出てから X を押し、その後に角度の欄を打つ。
        await expect(dialog.getByText(defaultTurnHint(), { exact: true })).toBeVisible();
        await page.keyboard.press('x');
        await fillPlacementAngles(dialog, ['', '', '90']);
        await fillPlacementPosition(dialog, ['-20', '20', '0']);
        // X で +90° (√½, 0, 0, √½) の後に、角度の Z +90° (0, 0, √½, √½) を左から掛ける: Rz90·Rx90 = (½, ½, ½, ½)。
        // 角度だけで X 90・Z 90 を打った向き(下の X-13 の検査の 1)と同じ。
        const turned = [0.5, 0.5, 0.5, 0.5];
        const ghost = await settledGhostPose(page, [-20, 20, 0]);
        expectVectorClose(ghost.rotation ?? [], turned);
        const placed = await placeAdjusted(page, dialog, adjust, 3);
        expectPlacedAsGhost(placed, ghost);
        expectVectorClose(placed?.rotation ?? [], turned);
        expect(errors).toEqual([]);
      });

    test('置く途中に右クリックの輪で Z +90° 回し、輪の「角度を数で」の欄で X と 15*2 を打って Enter で決めると、その向きで格子点に置く(R-03)',
      async ({ page }, info: TestInfo) => {
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        const dialog = await openPickerOnFixedGrid(page, info, appForPage(page));
        const button = dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.placePoint.label'), exact: true });
        await button.click();
        await expect(button).toHaveAttribute('aria-pressed', 'true');
        const ring = page.getByRole('menu', { name: uiMessage('commands', 'radial.title'), exact: true });
        const world: WorldPoint = [20.3, -39.7, 0];
        const [x, y] = await homeViewPagePoint(page, world);
        await page.mouse.move(x, y);
        await page.mouse.click(x, y, { button: 'right' });
        await expect(ring.locator('[data-command-id]')).toHaveCount(8);
        await ring.locator('[data-command-id="placement.turnZPlus"]').click();
        await expect(ring).toHaveCount(0);
        await page.mouse.click(x, y, { button: 'right' });
        await ring.locator('[data-command-id="placement.angleInput"]').click();
        const entry = page.getByRole('dialog', { name: uiMessage('assembly', 'assembly.placeAngle.title'), exact: true });
        const angle = entry.locator('input');
        await expect(angle).toBeFocused();
        await entry.locator('select').selectOption('0');
        await angle.fill('15*2');
        await expect(entry.getByRole('status')).toHaveText(uiMessage('assembly', 'assembly.placeAngle.preview')
          .replace('{axis}', uiMessage('assembly', 'assembly.dimensionMove.axis.x')).replace('{angle}', '30'));
        await angle.press('Enter');
        await expect(entry).toHaveCount(0);
        await expect(button).toHaveAttribute('aria-pressed', 'true');
        const token = await beginRecompute(page);
        await clickWorldPointChecked(page, world);
        await waitForRecompute(page, token);
        await expect(componentRows(page)).toHaveCount(3);
        await expect(button).toHaveAttribute('aria-pressed', 'false');
        const placed = (await readAssemblyStats(page)).components[2]?.resolved;
        expect(placed?.position).toEqual([20, -40, 0]);
        // Z のまわりに +90° の後に X のまわりに +30°(後の回しを左から掛ける): (s·sin15°, -s·sin15°, s·cos15°, s·cos15°)、s = √½。
        expectVectorClose(placed?.rotation ?? [], [0.183013, -0.183013, 0.683013, 0.683013]);
        expect(errors).toEqual([]);
      });

    test('部品のファイルの置く窓で X で回してから押すと、欄と置く向きが窓に入り、置くとその向きで格子点に置く(R-05)', async ({ page }, info: TestInfo) => {
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      await openTwoBoxesOnFixedGrid(page, info, appForPage(page));
      await installAssemblyFileGateway(page, { parts: [{ fileName: '箱.pcad', bytes: boxPartFile() }] });
      await chooseToolMenuItem(page, uiMessage('assembly', 'assembly.menu.build'), uiMessage('assembly', 'assembly.tool.placePart'));
      const dialog = page.getByRole('dialog', { name: uiMessage('assembly', 'assembly.place.title'), exact: true });
      await expect(dialog).toBeVisible();
      const button = dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.placePoint.fileLabel'), exact: true });
      await button.click();
      await expect(button).toHaveAttribute('aria-pressed', 'true');
      await expect(dialog.getByText(defaultTurnHint(), { exact: true })).toBeVisible();
      await page.keyboard.press('x');
      await clickWorldPointChecked(page, [20.3, -39.7, 0]);
      await expect(button).toHaveAttribute('aria-pressed', 'false');
      const fields = dialog.locator('input.pcad-field__input');
      await expect(fields.nth(0)).toHaveValue('20');
      await expect(fields.nth(1)).toHaveValue('-40');
      await expect(fields.nth(2)).toHaveValue('0');
      const turn = uiMessage('assembly', 'assembly.place.turn').replace('{axis}', uiMessage('assembly', 'assembly.dimensionMove.axis.x'))
        .replace('{angle}', '90');
      await expect(dialog.getByText(uiMessage('assembly', 'assembly.place.rotation').replace('{turns}', turn), { exact: true })).toBeVisible();
      await expect(componentRows(page)).toHaveCount(2);
      const token = await beginRecompute(page);
      await dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.place.commit'), exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await waitForRecompute(page, token);
      await expect(componentRows(page)).toHaveCount(3);
      const placed = (await readAssemblyStats(page)).components[2]?.resolved;
      expect(placed?.position).toEqual([20, -40, 0]);
      // X のまわりに +90°: (sin45°, 0, 0, cos45°)。
      expectVectorClose(placed?.rotation ?? [], [Math.SQRT1_2, 0, 0, Math.SQRT1_2]);
      expect(errors).toEqual([]);
    });

    test('右の欄の「複写して 3D で置く」で Shift+Z で回してから押すと、同じ部品をその向きで格子点に足し、選択が移る(R-05)', async ({ page }, info: TestInfo) => {
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      await openTwoBoxesOnFixedGrid(page, info, appForPage(page));
      await componentRows(page).nth(1).click();
      await expect(componentRows(page).nth(1)).toHaveAttribute('aria-pressed', 'true');
      const button = page.getByRole('button', { name: uiMessage('assembly', 'assembly.placePoint.copyLabel'), exact: true });
      await button.click();
      await expect(button).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByText(defaultTurnHint(), { exact: true })).toBeVisible();
      await page.keyboard.press('Shift+Z');
      const token = await beginRecompute(page);
      await clickWorldPointChecked(page, [20.3, -39.7, 0]);
      await waitForRecompute(page, token);
      await expect(componentRows(page)).toHaveCount(3);
      await expect(componentRows(page).nth(2)).toHaveAttribute('aria-pressed', 'true');
      await expect(button).toHaveAttribute('aria-pressed', 'false');
      const stats = await readAssemblyStats(page);
      expect(stats.components[2]?.resolved?.position).toEqual([20, -40, 0]);
      // 元の向き(回していない)に Z のまわりの -90° を重ねる: (0, 0, -sin45°, cos45°)。
      expectVectorClose(stats.components[2]?.resolved?.rotation ?? [], [0, 0, -Math.SQRT1_2, Math.SQRT1_2]);
      expect(stats.components[1]?.resolved?.position).toEqual([40, 0, 0]);
      expect(errors).toEqual([]);
    });

    test('初めて置くボルトの仮の姿は見積もりの破線の箱で、置いた後は表示の網の実線の箱になり、大きさと中心は見積もりと同じ(R-06)', async ({ page }, info: TestInfo) => {
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      const dialog = await openPickerOnFixedGrid(page, info, appForPage(page));
      const button = dialog.getByRole('button', { name: uiMessage('assembly', 'assembly.placePoint.label'), exact: true });
      const first: WorldPoint = [20.3, -39.7, 0];
      const estimate = await hoverGhost(page, button, first, 'dashed');
      expectVectorClose(estimate.size ?? [], [26 / Math.sqrt(3), 13, 35.5]);
      expectVectorClose(estimate.center ?? [], [0, 0, 12.25]);
      const token = await beginRecompute(page);
      await clickWorldPointChecked(page, first);
      await waitForRecompute(page, token);
      await expect(componentRows(page)).toHaveCount(3);
      await expect(button).toHaveAttribute('aria-pressed', 'false');
      await expect.poll(() => placementGhostView(page)).toEqual({ shown: false, box: 'none', center: null, size: null });
      // 同じ形のボルトが表示に在るので、表示の網の外接箱(実線)。網は単精度なので小数 2 桁で見積もりと照らす。
      const shown = await hoverGhost(page, button, [60.2, -39.8, 0], 'surface');
      expectVectorClose(shown.size ?? [], estimate.size ?? [], 2);
      expectVectorClose(shown.center ?? [], estimate.center ?? [], 2);
      expect(errors).toEqual([]);
    });

    test('部品のファイルと規格部品の欄で位置と X・Y・Z の角度を式で打つと仮の姿がその点と向きに出て、取消では置かず、置くとその点と向きで置かれ、規格部品は続けて置け、保存して開き直しても同じ(X-13)',
      async ({ page }, info: TestInfo) => {
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        const app = appForPage(page);
        await openTwoBoxesOnFixedGrid(page, info, app);
        await installAssemblyFileGateway(page, { parts: [{ fileName: '箱.pcad', bytes: boxPartFile() }, { fileName: '箱.pcad', bytes: boxPartFile() }] });

        // 1) 部品のファイル: 角度 X 45*2・Z 90 と位置 10+15・-15・5 を打つと、仮の姿は (25, -15, 5) に、X、Y、Z の順に回した向き
        //    (Z 90° × X 90° = (½, ½, ½, ½))で出る。「取消」では置かず、仮の姿も消える。
        const cancelled = await openPartFileDialog(page);
        await fillPlacementAngles(cancelled, ['45*2', '', '90']);
        await fillPlacementPosition(cancelled, ['10+15', '-15', '5']);
        expectVectorClose((await settledGhostPose(page, [25, -15, 5])).rotation ?? [], [0.5, 0.5, 0.5, 0.5]);
        await cancelled.getByRole('button', { name: uiMessage('assembly', 'assembly.place.cancel'), exact: true }).click();
        await expect(cancelled).toHaveCount(0);
        await expectGhostHidden(page);
        await expect(componentRows(page)).toHaveCount(2);

        // 2) 部品のファイル: 角度 Y 15*2 を打ってから「3D で押して入れる」で (20.3, -39.7, 0) を押すと、格子点 (20, -40, 0) に吸い付いて
        //    欄へ入り、仮の姿はその点と Y 30° の向き(0, sin15°, 0, cos15°)。「置く」でその点と向きに置かれる。
        const fileDialog = await openPartFileDialog(page);
        await fillPlacementAngles(fileDialog, ['', '15*2', '']);
        const pickPoint = fileDialog.getByRole('button', { name: uiMessage('assembly', 'assembly.placePoint.fileLabel'), exact: true });
        await pickPoint.click();
        await expect(pickPoint).toHaveAttribute('aria-pressed', 'true');
        await clickWorldPointChecked(page, [20.3, -39.7, 0]);
        await expect(pickPoint).toHaveAttribute('aria-pressed', 'false');
        await expectPlacementPosition(fileDialog, ['20', '-40', '0']);
        const fileGhost = await settledGhostPose(page, [20, -40, 0]);
        expectVectorClose(fileGhost.rotation ?? [], [0, Math.sin(Math.PI / 12), 0, Math.cos(Math.PI / 12)]);
        const token = await beginRecompute(page);
        await fileDialog.getByRole('button', { name: uiMessage('assembly', 'assembly.place.commit'), exact: true }).click();
        await expect(fileDialog).toHaveCount(0);
        await waitForRecompute(page, token);
        await expect(componentRows(page)).toHaveCount(3);
        await expectGhostHidden(page);
        expectPlacedAsGhost((await readAssemblyStats(page)).components[2]?.resolved ?? null, fileGhost);
        await resetAssemblyFileGateway(page);

        // 3) 規格部品(既定の六角ボルト): 「位置と向きを調整」の欄に角度 Z 90 と位置 30・10・0 を打つと、仮の姿はその点と Z 90° の向き
        //    (0, 0, √½, √½)。調整の釦をもう一度押すと取消で、置かず、仮の姿も消え、窓は開いたまま。
        await chooseToolMenuItem(page, uiMessage('assembly', 'assembly.menu.build'), uiMessage('assembly', 'assembly.tool.placeStandardPart'));
        const picker = await showStandardPartFields(page);
        const adjust = picker.getByRole('button', { name: uiMessage('assembly', 'assembly.place.adjust'), exact: true });
        await adjust.click();
        await expect(adjust).toHaveAttribute('aria-pressed', 'true');
        await fillPlacementAngles(picker, ['', '', '90']);
        await fillPlacementPosition(picker, ['30', '10', '0']);
        expectVectorClose((await settledGhostPose(page, [30, 10, 0])).rotation ?? [], [0, 0, Math.SQRT1_2, Math.SQRT1_2]);
        await adjust.click();
        await expect(adjust).toHaveAttribute('aria-pressed', 'false');
        await expectGhostHidden(page);
        await expect(componentRows(page)).toHaveCount(3);
        await expect(picker).toBeVisible();

        // 4) 調整の釦を押し直し、角度 X 90・Y -90 と位置 -20・20・5*2 を打って窓の「置く」で置くと、仮の姿の点 (-20, 20, 10) と向き
        //    (Y -90° × X 90° = (½, -½, ½, ½))で置かれ、窓は開いたまま。
        await adjust.click();
        await expect(adjust).toHaveAttribute('aria-pressed', 'true');
        await fillPlacementAngles(picker, ['90', '-90', '']);
        await fillPlacementPosition(picker, ['-20', '20', '5*2']);
        const firstGhost = await settledGhostPose(page, [-20, 20, 10]);
        expectVectorClose(firstGhost.rotation ?? [], [0.5, -0.5, 0.5, 0.5]);
        expectPlacedAsGhost(await placeAdjusted(page, picker, adjust, 4), firstGhost);

        // 5) 続けて置く: 調整の釦を押し直し、角度 Z -90 を打ってから 3D の画面で (60.2, -39.8, 0) を押すと、格子点 (60, -40, 0) に吸い付いて
        //    欄へ入るだけで置かない。「置く」でその点と Z -90° の向き(0, 0, -√½, √½)に置かれる。
        await adjust.click();
        await expect(adjust).toHaveAttribute('aria-pressed', 'true');
        await fillPlacementAngles(picker, ['', '', '-90']);
        await clickWorldPointChecked(page, [60.2, -39.8, 0]);
        await expectPlacementPosition(picker, ['60', '-40', '0']);
        await expect(componentRows(page)).toHaveCount(4);
        const secondGhost = await settledGhostPose(page, [60, -40, 0]);
        expectVectorClose(secondGhost.rotation ?? [], [0, 0, -Math.SQRT1_2, Math.SQRT1_2]);
        expectPlacedAsGhost(await placeAdjusted(page, picker, adjust, 5), secondGhost);

        // 6) 保存して開き直しても、置いた 3 つの部品は同じ id・同じ点と向き(X-13 #2)。
        const placed = (await readAssemblyStats(page)).components.slice(2);
        await picker.getByRole('button', { name: uiMessage('assembly', 'assembly.standardPart.close'), exact: true }).click();
        await expect(picker).toHaveCount(0);
        const savedPath = info.outputPath('numeric-placement.pcada');
        await saveFlowFile(page, savedPath, app);
        await openSaveFlowFile(page, savedPath, app);
        await expect(componentRows(page)).toHaveCount(5);
        const reopened = (await readAssemblyStats(page)).components.slice(2);
        expect(reopened.map(component => component.id)).toEqual(placed.map(component => component.id));
        for (const [index, component] of placed.entries()) {
          const before = component.resolved;
          const after = reopened[index]?.resolved ?? null;
          expect(before).not.toBeNull();
          expect(after).not.toBeNull();
          expect(after?.position).toEqual(before?.position);
          expectVectorClose(after?.rotation ?? [], before?.rotation ?? []);
        }
        expect(errors).toEqual([]);
      });
  });
}
