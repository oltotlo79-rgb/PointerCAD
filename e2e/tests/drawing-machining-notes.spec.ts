/// <reference lib="dom" />
import { Buffer } from 'node:buffer';
import { mkdir, readFile } from 'node:fs/promises';
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { beginRecompute, KERNEL_TIMEOUT_MS, waitForRecompute, waitForSettledRecompute } from './recompute.js';
import { openToolMenu, toolMenuPanel } from './assemblyTestSupport.js';
import { legacyMachiningNoteDrawing, savedMachiningNotes } from './drawingTestSupport.js';
import { expectDrawingStroke, waitForDrawingReady } from './drawingManufacturingFixture.js';
import { observeDrawingPrint } from './observeDrawingPrint.js';
import { FIREFOX_GRAPHICS_PREFS } from '../firefoxLaunch.js';
import { disableFilePickers } from './filePickers.js';
import { waitForStartupHealth } from './startupHealth.js';
import { cancelPopover, clickWorldPoint, commitPopover, drawRectangle, extrudeFace, fillFields, makeFace, popover, popoverTitle,
  propertyPanel, selectionKindLabel, sketchTool, treeRow } from './solidCaptureSupport.js';

// 加工の注記(S-01)の画面検査。p8-drawing.spec.ts は説明書の撮影の台本で、撮影の記録がその中身の SHA-256 を
// 持つので、撮り直すまで中身を変えない。新しい図面の検査はこのファイルに置く。

/** 最後に使った道具で読み上げ名が変わっても、区画名から同じ共通メニューを開く。 */
async function chooseDrawingMenu(page: Page, group: string, item: string): Promise<void> {
  const menu = page.locator('.pcad-toolbar .pcad-toolbar__group').filter({
    has: page.locator('.pcad-toolbar__group-label', { hasText: new RegExp(`^${group}$`, 'u') }),
  });
  await menu.locator('.pcad-menu__trigger').click();
  await menu.getByRole('button', { name: item, exact: true }).click();
}

/**
 * 投影図に実際に描いた線から座標を取る。穴は最大の実線円周を使う。
 * 面取りは実線と隣接する実線の間の面内で、内部隠れ線の投影と左右端を避けた区間を使う。
 * 値や対象はアプリ内部へ注入しない。
 */
type MachiningNotePick = 'largestCircle' | 'chamferFace';

interface DrawingScreenPoint {
  readonly x: number;
  readonly y: number;
  readonly visibleClearancePx: number;
}

interface ChamferFaceReference {
  readonly viewId: string;
  readonly edges: readonly [middle: string, lip: string];
  readonly holes: readonly string[];
  readonly side: 'left' | 'right';
  readonly local: readonly [number, number];
}

type DrawingPointRequest =
  | { readonly kind: 'hole' | 'chooseChamfer'; readonly viewId: string }
  | { readonly kind: 'reference'; readonly reference: ChamferFaceReference };

interface ChamferFaceSelection {
  readonly point: DrawingScreenPoint;
  readonly reference: ChamferFaceReference;
}

const DRAWING_PICK_RADIUS_PX = 7;
const POINTER_ROUNDING_PX = 1;
const DRAWING_FACE_CLEARANCE_PX = DRAWING_PICK_RADIUS_PX + POINTER_ROUNDING_PX;
// Default paper navigation, also exercised independently by drawingNavigationFlow.
const DRAWING_ZOOM_PER_NOTCH = 1.1;
const DRAWING_ZOOM_MIN = 200 / 100_000;
const DRAWING_ZOOM_MAX = 200 / 0.1;
const WHEEL_NOTCH_PX = 100;

async function measureDrawingPoint(page: Page, request: DrawingPointRequest) {
  const paths = page.locator('.pcad-drawing-svg [data-view-id][data-layer-id] path');
  return paths.evaluateAll((elements, options) => {
    const { request, clearance } = options;
    const reference = request.kind === 'reference' ? request.reference : null;
    const viewId = request.kind === 'reference' ? request.reference.viewId : request.viewId;
    const curves = elements.flatMap((element) => {
      const path = element instanceof SVGPathElement ? element : null;
      const matrix = path?.getScreenCTM() ?? null;
      const group = path?.closest('[data-layer-id]');
      const layer = group?.getAttribute('data-layer-id');
      const view = group?.getAttribute('data-view-id');
      const id = path?.getAttribute('d');
      if (path === null || matrix === null || !id || (layer !== 'layer-1' && layer !== 'layer-2')) return [];
      const bounds = path.getBoundingClientRect();
      const length = path.getTotalLength();
      const at = (distance: number): { x: number; y: number } => {
        const local = path.getPointAtLength(distance), point = new DOMPoint(local.x, local.y).matrixTransform(matrix);
        return { x: point.x, y: point.y };
      };
      return length > 0 ? [{ view, layer, bounds, id, matrix, circle: /C/u.test(id), length,
        start: at(0), end: at(length), middle: at(length / 2) }] : [];
    });
    const outlines = curves.filter(curve => curve.layer === 'layer-1');
    const localOutlines = outlines.filter(curve => curve.view === viewId);
    if (request.kind === 'hole') {
      const chosen = localOutlines.filter(curve => curve.circle).sort((a, b) => a.length - b.length).at(-1);
      if (chosen === undefined) throw new Error('投影された円周がありません');
      return { kind: 'hole' as const, point: { ...chosen.middle, visibleClearancePx: 0 } };
    }
    const lines = localOutlines.filter((curve) => !curve.circle && Math.abs(curve.end.y - curve.start.y) < 0.5)
      .map((curve) => ({ id: curve.id, matrix: curve.matrix, width: Math.abs(curve.end.x - curve.start.x), middle: curve.middle,
        left: Math.min(curve.start.x, curve.end.x), right: Math.max(curve.start.x, curve.end.x) }));
    function band(): readonly [middle: typeof lines[number], lip: typeof lines[number]] {
      if (reference !== null) {
        const match = (id: string): typeof lines[number] => {
          const hits = lines.filter((line) => line.id === id);
          if (hits.length !== 1) throw new Error('初回に選んだ面取りの帯を一意に再取得できません');
          return hits[0];
        };
        return [match(reference.edges[0]), match(reference.edges[1])];
      }
      const widest = Math.max(...lines.map((line) => line.width));
      const full = lines.filter((line) => line.width > widest * 0.99).sort((a, b) => a.middle.y - b.middle.y);
      const rows: typeof full = [];
      for (const line of full) {
        const last = rows.at(-1);
        if (last === undefined || line.middle.y - last.middle.y > 0.5) rows.push(line);
      }
      if (rows.length !== 3) throw new Error(`全幅の水平線の段が3つではありません: ${rows.map((line) => line.middle.y.toFixed(1)).join(', ')}`);
      const [top, middle, bottom] = rows;
      const upper = middle.middle.y - top.middle.y, lower = bottom.middle.y - middle.middle.y;
      if (Math.abs(upper - lower) <= 0.5) throw new Error('正面図で面取りの帯を一意に区別できません');
      return [middle, upper < lower ? top : bottom];
    }
    const [middle, lip] = band();
    const leftEdge = Math.max(middle.left, lip.left), rightEdge = Math.min(middle.right, lip.right);
    const internal = curves.filter(curve => curve.view === viewId && curve.layer === 'layer-2').flatMap(curve => {
      const { left, right } = curve.bounds;
      const matches = reference === null ? left > leftEdge + clearance && right < rightEdge - clearance : reference.holes.includes(curve.id);
      return matches ? [{ id: curve.id, left, right }] : [];
    });
    if (internal.length === 0) throw new Error('穴の内部隠れ線の投影がありません');
    const holes = internal.map(({ id }) => id).sort();
    if (reference !== null && JSON.stringify(holes) !== JSON.stringify(reference.holes)) {
      throw new Error('初回に選んだ面取りに隣接する穴の投影が変わりました');
    }
    const leftLimit = Math.min(...internal.map(value => value.left));
    const rightLimit = Math.max(...internal.map(value => value.right));
    const side = reference === null ? (leftLimit - leftEdge >= rightEdge - rightLimit ? 'left' : 'right') : reference.side;
    const [left, right] = side === 'left' ? [leftEdge, leftLimit] : [rightLimit, rightEdge];
    if (right - left <= 2 * clearance) throw new Error('穴の投影を避けた面取り面が狭すぎます');
    const candidate = reference === null ? new DOMPoint((left + right) / 2, (middle.middle.y + lip.middle.y) / 2)
      : new DOMPoint(reference.local[0], reference.local[1]).matrixTransform(middle.matrix);
    const { x, y } = candidate;
    const firstY = Math.min(middle.middle.y, lip.middle.y), lastY = Math.max(middle.middle.y, lip.middle.y);
    if (!(left < x && x < right && firstY < y && y < lastY)) throw new Error('初回の面取り位置を現在の側と帯で再取得できません');
    if (document.elementFromPoint(candidate.x, candidate.y)?.closest('.pcad-drawing-sheet') == null) {
      throw new Error('選んだ面取り位置が図面上にありません');
    }
    // A screen-space path box contains every point on its curve. This is a conservative clearance from all visible curves.
    const visibleClearancePx = Math.min(...outlines.map(({ bounds }) => Math.hypot(
      Math.max(0, bounds.left - candidate.x, candidate.x - bounds.right),
      Math.max(0, bounds.top - candidate.y, candidate.y - bounds.bottom),
    )));
    let selected = reference;
    if (selected === null) {
      const local = candidate.matrixTransform(middle.matrix.inverse());
      selected = { viewId, edges: [middle.id, lip.id], holes, side, local: [local.x, local.y] };
    }
    if (!selected.local.every(Number.isFinite)) throw new Error('面取り位置の図面座標を取得できません');
    return { kind: 'chamfer' as const, point: { x, y, visibleClearancePx }, reference: selected };
  }, { request, clearance: DRAWING_FACE_CLEARANCE_PX });
}

async function drawnHolePoint(page: Page, viewId: string): Promise<DrawingScreenPoint> {
  const result = await measureDrawingPoint(page, { kind: 'hole', viewId });
  if (result.kind !== 'hole') throw new Error('穴の参照位置を取得できません');
  return result.point;
}

async function chooseChamferFace(page: Page, viewId: string): Promise<ChamferFaceSelection> {
  const result = await measureDrawingPoint(page, { kind: 'chooseChamfer', viewId });
  if (result.kind !== 'chamfer') throw new Error('面取りの参照位置を取得できません');
  return result;
}

async function measureChamferFace(page: Page, reference: ChamferFaceReference): Promise<DrawingScreenPoint> {
  const result = await measureDrawingPoint(page, { kind: 'reference', reference });
  if (result.kind !== 'chamfer') throw new Error('面取りの同じ参照位置を再取得できません');
  return result.point;
}

function faceZoom(point: DrawingScreenPoint, before: readonly number[]): { readonly delta: number; readonly scale: number } {
  if (!Number.isFinite(point.visibleClearancePx) || point.visibleClearancePx <= 0) {
    throw new Error('面取り面に外形線から離れた位置がありません');
  }
  const currentScale = Math.hypot(before[0], before[1]);
  const ratio = DRAWING_FACE_CLEARANCE_PX / point.visibleClearancePx;
  // One full notch beyond the clearance boundary avoids landing on it after pointer rounding.
  const notches = Math.max(1, Math.ceil(Math.log(ratio) / Math.log(DRAWING_ZOOM_PER_NOTCH)) + 1);
  const scale = currentScale / DRAWING_ZOOM_PER_NOTCH ** -notches;
  if (currentScale < DRAWING_ZOOM_MIN || !Number.isFinite(scale) || scale >= DRAWING_ZOOM_MAX
    || point.visibleClearancePx * scale / currentScale <= DRAWING_FACE_CLEARANCE_PX) {
    throw new Error(`面取り面に必要な画面距離を図面の倍率範囲で取れません: ${point.visibleClearancePx}px, ${currentScale}→${scale}`);
  }
  return { delta: -notches * WHEEL_NOTCH_PX, scale };
}

async function zoomDrawingAt(page: Page, point: DrawingScreenPoint, delta: number,
  reached: (matrix: readonly number[]) => boolean): Promise<void> {
  const sheet = page.locator('.pcad-drawing-sheet');
  await page.mouse.move(point.x, point.y);
  await page.keyboard.down('Control');
  try {
    await page.mouse.wheel(0, delta);
  } finally {
    await page.keyboard.up('Control');
  }
  // The wheel event can complete before the displayed transform is committed.
  await expect.poll(async () => reached(await drawingScreenTransform(sheet))).toBe(true);
}

async function openChamferFace(page: Page, selection: ChamferFaceSelection) {
  const { point: anchor, reference } = selection;
  const previous = await drawingScreenTransform(page.locator('.pcad-drawing-sheet'));
  const holeBefore = await drawnHolePoint(page, 'view-2');
  const { delta, scale } = faceZoom(anchor, previous);
  await zoomDrawingAt(page, anchor, delta, current => Math.abs(Math.hypot(current[0], current[1]) / scale - 1) < 1e-5);
  const point = await measureChamferFace(page, reference);
  expect(point.visibleClearancePx).toBeGreaterThan(DRAWING_FACE_CLEARANCE_PX);
  const restore = async (): Promise<void> => {
    await zoomDrawingAt(page, anchor, -delta,
      current => Math.max(...current.map((value, index) => Math.abs(value - previous[index]))) < 0.5);
    const faceAfter = await measureChamferFace(page, reference);
    const holeAfter = await drawnHolePoint(page, 'view-2');
    expect(Math.hypot(faceAfter.x - anchor.x, faceAfter.y - anchor.y)).toBeLessThan(POINTER_ROUNDING_PX);
    expect(Math.hypot(holeAfter.x - holeBefore.x, holeAfter.y - holeBefore.y)).toBeLessThan(POINTER_ROUNDING_PX);
  };
  return { point, restore };
}

async function drawingScreenTransform(sheet: Locator): Promise<readonly number[]> {
  return sheet.evaluate(element => {
    const style = getComputedStyle(element).transform;
    const matrix = new DOMMatrixReadOnly(style === 'none' ? undefined : style);
    return [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f];
  });
}

test.describe('P8 図面の出力と文字注記', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('座ぐりの貫通穴と直角の面取りの実フィーチャーから加工の注記を作り、由来と旧版の型なし注記を再開・印刷・Undo一回で保つ(S-01)', async ({ page, browserName, playwright, baseURL }, testInfo) => {
    // 印刷は「図面の印刷ボタンが実寸の紙面を渡し…」と同じ作り。Firefox の window.print() は印刷の窓を開き Playwright から
    // 操作できないので、無音で PDF の擬似プリンターへ出す Firefox で同じ流れ全体を動かす。出力はこの実行の置き場だけへ書く。
    const firefoxPdf = testInfo.outputPath('machining-note-firefox-print.pdf');
    if (browserName === 'firefox') await mkdir(testInfo.outputDir, { recursive: true });
    // 起動と文脈は solid.spec.ts の R18(launch と withR18ColdPage)と同じ形にする: project の起動の設定に印刷の設定だけを
    // 足し、文脈には project の use の各項目を渡し、操作と移動の上限も fixture の page と同じにする。大きさだけは、この
    // describe の test.use(1440×900)が project の値を上書きしているので、fixture の page の実効の値を渡す。
    const use = testInfo.project.use;
    const printer = browserName !== 'firefox' ? null : await playwright.firefox.launch({ ...use.launchOptions,
      ...(use.headless === undefined ? {} : { headless: use.headless }), ...(use.channel === undefined ? {} : { channel: use.channel }),
      firefoxUserPrefs: { ...FIREFOX_GRAPHICS_PREFS, ...use.launchOptions?.firefoxUserPrefs,
        'print.always_print_silent': true, print_printer: 'Mozilla Save to PDF',
        'print.printer_Mozilla_Save_to_PDF.print_to_file': true, 'print.printer_Mozilla_Save_to_PDF.print_to_filename': firefoxPdf } });
    // 文脈は開いた側が finally で先に閉じる。閉じる時に runner がこの文脈の trace を止めて書き、失敗の時の画面の写しも
    // 残す(withR18ColdPage と同じ)。browser を閉じるだけでは、この文脈の trace と写しは残らない。
    let printContext: BrowserContext | null = null;
    try {
      printContext = printer === null ? null : await printer.newContext({ baseURL, viewport: page.viewportSize(),
        userAgent: use.userAgent, deviceScaleFactor: use.deviceScaleFactor, isMobile: use.isMobile, hasTouch: use.hasTouch,
        locale: use.locale, colorScheme: use.colorScheme, acceptDownloads: use.acceptDownloads });
      printContext?.setDefaultTimeout(use.actionTimeout ?? 0); printContext?.setDefaultNavigationTimeout(use.navigationTimeout ?? 0);
      const target = printContext === null ? page : await printContext.newPage();
      const errors: string[] = []; target.on('pageerror', (error) => errors.push(error.message));
      const holeTexts = ['φ6', 'φ11', '4'];
      const note = (id: string): Locator => target.locator(`.pcad-drawing-svg [data-owner-id="${id}"]`);
      /** 注記ごとの文字が 1 つずつ描かれ、引出線か記号の実線があり、どの注記も未解決の「？」で出ない。 */
      const expectNotes = async (expected: Readonly<Record<string, readonly string[]>>): Promise<void> => {
        for (const [id, texts] of Object.entries(expected)) {
          for (const text of texts) await expect(note(id).locator(`[aria-label="${text}"]`)).toHaveCount(1, { timeout: KERNEL_TIMEOUT_MS });
          await expectDrawingStroke(note(id).locator('path'));
        }
        await expect(target.locator('.pcad-drawing-svg [data-owner-id^="note-"] [aria-label="？"]')).toHaveCount(0);
      };

      // 1) 40×30×10 の板に、点1 を中心に φ6 の貫通穴(入口はざぐり φ11・深さ 4)をあけ、上面の手前の辺を距離 2 で面取りする
      //    (板・点・穴は holeCaptureFlow.ts と boltedJointMultiFlow.ts、面取りは filletChamferCaptureFlow.ts と同じ手順)。
      await disableFilePickers(target);
      await target.goto('/');
      // 3D の画面が WebGL2 で立ち上がった事を、押す前に確かめる(R18 の cylinderSubshapeColdFlow.ts の createHoleRimScenario と同じ)。
      await waitForStartupHealth(target, testInfo);
      await expect(target.locator('.pcad-viewport__empty-state')).toContainText('点をプロット');
      await drawRectangle(target, ['0', '0'], ['40', '30']);
      await makeFace(target, ['線分1', '線分2', '線分3', '線分4']);
      await extrudeFace(target, '面1', '10');
      await waitForSettledRecompute(target);
      await sketchTool(target, '点').click();
      await expect(popoverTitle(target)).toHaveText('点を作る');
      await fillFields(target, ['20', '15', '0']);
      await commitPopover(target);
      await cancelPopover(target);
      await expect(treeRow(target, '点1')).toBeVisible();
      await openToolMenu(target, '加工');
      const machining = toolMenuPanel(target, '加工');
      const holeButton = machining.getByRole('button', { name: '穴', exact: true });
      await expect(holeButton).toBeDisabled();
      await holeButton.click({ force: true });
      await expect(selectionKindLabel(target)).toHaveText('選ぶもの 面');
      await clickWorldPoint(target, [10, 7.5, 10]);
      await treeRow(target, '点1').click({ modifiers: ['Shift'] });
      await openToolMenu(target, '加工');
      await expect(holeButton).toBeEnabled();
      await holeButton.click();
      await expect(popoverTitle(target)).toHaveText('穴をあける');
      const holeForm = popover(target);
      await holeForm.getByLabel('直径', { exact: true }).fill('6');
      const through = holeForm.getByRole('switch', { name: '貫通', exact: true });
      await through.click();
      await expect(through).toHaveAttribute('aria-checked', 'true');
      await holeForm.getByRole('group', { name: '入口', exact: true }).getByRole('button', { name: 'ざぐり', exact: true }).click();
      await holeForm.getByLabel('ざぐりの径', { exact: true }).fill('11');
      await holeForm.getByLabel('ざぐりの深さ', { exact: true }).fill('4');
      const holeToken = await beginRecompute(target);
      await commitPopover(target);
      await expect(popover(target)).toHaveCount(0);
      await waitForRecompute(target, holeToken);
      await expect(treeRow(target, '穴1')).toBeVisible();
      // 穴の作り直しが落ち着き、穴をあけた後の体積が出てから 3D の辺を拾う(filletChamferCaptureFlow.ts と同じ理由。体積の
      // 確かめは R18 の cylinderSubshapeColdFlow.ts の buildCurrentHoleWallPart と同じ形で、式は makeHole.test.ts の
      // 「φ6 の貫通穴 + φ11 深さ 4 のざぐり」と同じ)。
      await waitForSettledRecompute(target);
      const property = (key: RegExp): Locator => propertyPanel(target).locator('dt.pcad-properties__key').filter({ hasText: key })
        .locator('xpath=following-sibling::dd[1]');
      const holeVolume = 12000 - Math.PI * 9 * 10 - (Math.PI * 5.5 * 5.5 - Math.PI * 9) * 4;
      await treeRow(target, '穴1').click();
      await expect.poll(async () => {
        const volume = property(/^体積$/u);
        return Math.abs(Number.parseFloat(((await volume.getAttribute('title')) ?? (await volume.innerText())).replaceAll(',', '')) - holeVolume);
      }, { timeout: KERNEL_TIMEOUT_MS }).toBeLessThanOrEqual(0.01);
      await sketchTool(target, '選択').click();
      await target.keyboard.press('2');
      await expect(selectionKindLabel(target)).toHaveText('選ぶもの 辺');
      await clickWorldPoint(target, [20, 0, 10]);
      // 押した辺が選択に入った事を、加工の釦より先に、測定の節の「選んでいるもの」で確かめる(appearance.spec.ts の
      // selectTopFace と同じ読み取り口)。落ちた時に、辺の拾いで欠けたのか、釦の判定で欠けたのかが記録に残る。
      await expect(property(/^選んでいるもの$/u)).toHaveText('辺');
      await openToolMenu(target, '加工');
      const chamferButton = machining.getByRole('button', { name: 'C面取り', exact: true });
      await expect(chamferButton).toBeEnabled();
      await chamferButton.click();
      await expect(popoverTitle(target)).toHaveText('面を取る');
      await popover(target).getByLabel('距離', { exact: true }).fill('2');
      const chamferToken = await beginRecompute(target);
      await commitPopover(target);
      await expect(popover(target)).toHaveCount(0);
      await waitForRecompute(target, chamferToken);
      await expect(treeRow(target, 'C面取り1')).toBeVisible();

      // 2) この部品から図面を作り、注記の道具を選んでから、平面図の座ぐりの縁の円周(上面と座ぐりの壁の稜線)と正面図の面取りの
      //    稜線を押して、加工の注記を 1 つずつ置く。注記の道具で押すと、由来の無い稜線でも隣の加工の面 1 つを対象にする。
      //    その場の入力は種類が「加工・ねじの注記」で開き、置く前の文字は実フィーチャーの現在の値から作られる。
      await target.locator('.pcad-toolbar').getByRole('button', { name: /^ファイル/u }).first().click();
      await target.getByRole('button', { name: 'この部品から図面を作成', exact: true }).click();
      for (const id of ['view-1', 'view-2']) {
        await expect.poll(() => target.locator(`.pcad-drawing-svg [data-owner-id="${id}"] path`).count(), { timeout: KERNEL_TIMEOUT_MS }).toBeGreaterThan(0);
      }
      await waitForDrawingReady(target);
      const annotationForm = target.getByRole('form', { name: '注記', exact: true });
      const addMachiningNote = async (viewId: string, pick: MachiningNotePick, preview: string): Promise<void> => {
        const machiningKind = pick === 'largestCircle' ? 'hole' : 'chamfer';
        await chooseDrawingMenu(target, '記入', '注記');
        const view = pick === 'chamferFace' ? await openChamferFace(target, await chooseChamferFace(target, viewId)) : null;
        const point = view?.point ?? await drawnHolePoint(target, viewId);
        await target.mouse.click(point.x, point.y);
        await expect(annotationForm).toHaveCount(1);
        await expect(annotationForm.getByRole('combobox', { name: '注記の種類', exact: true })).toHaveValue('machining');
        await expect(annotationForm).toHaveAttribute('data-drawing-annotation-view', viewId);
        const expectedPick = pick === 'chamferFace' ? /^face:\d+$/u : /^(edge|face):\d+$/u;
        await expect(annotationForm).toHaveAttribute('data-drawing-annotation-pick', expectedPick);
        await expect(annotationForm).toHaveAttribute('data-drawing-annotation-machining-kind', machiningKind);
        await expect(annotationForm).toHaveAttribute('data-drawing-annotation-machining-feature', `${machiningKind}-1`);
        if (pick === 'chamferFace') await expect(annotationForm).toHaveAttribute('data-drawing-annotation-origin', 'blend-face');
        await expect(annotationForm.locator('output')).toHaveText(preview);
        await annotationForm.getByRole('button', { name: '決定', exact: true }).click();
        if (view !== null) await view.restore();
      };
      await addMachiningNote('view-2', 'largestCircle', 'φ6 ⌴ φ11 ↧ 4');
      await expectNotes({ 'note-1': holeTexts });
      await addMachiningNote('view-1', 'chamferFace', 'C2');
      await expectNotes({ 'note-1': holeTexts, 'note-2': ['C2'] });

      // 3) 元に戻す 1 回で、最後に置いた面取りの注記だけが消え、穴の注記は残る。やり直すで戻す。
      await target.getByRole('button', { name: '元に戻す', exact: true }).click();
      await expect(note('note-2')).toHaveCount(0);
      await expectNotes({ 'note-1': holeTexts });
      await target.getByRole('button', { name: 'やり直す', exact: true }).click();
      await expectNotes({ 'note-1': holeTexts, 'note-2': ['C2'] });

      // 4) 保存した注記は型の印(穴・面取り)と、参照元に保存した実フィーチャーの id を持つ。開き直しても同じ注記を出す。
      const save = async (): Promise<Uint8Array> => {
        const saving = target.waitForEvent('download'); await target.keyboard.press('Control+s');
        const download = await saving; expect(download.suggestedFilename()).toMatch(/[.]pcadd$/u);
        const path = await download.path(); if (path === null) throw new Error('図面を保存できませんでした');
        return readFile(path);
      };
      const reopen = async (name: string, bytes: Uint8Array): Promise<void> => {
        await target.reload();
        const opening = target.waitForEvent('filechooser');
        await target.getByRole('button', { name: '開く', exact: true }).click();
        await (await opening).setFiles({ name, mimeType: 'application/zip', buffer: Buffer.from(bytes) });
        await waitForDrawingReady(target);
      };
      const holeOrigin = { featureKind: 'hole', entry: 'counterbore' }, chamferOrigin = { featureKind: 'chamfer', entry: null };
      const typed = await save();
      const typedNotes = await savedMachiningNotes(typed);
      expect(typedNotes.featureSchema).toBe(true);
      expect(typedNotes.notes).toEqual([{ id: 'note-1', noteKind: 'hole', ...holeOrigin }, { id: 'note-2', noteKind: 'chamfer', ...chamferOrigin }]);
      // 表示の文字は元部品から作り、注記へ複製して保存しない(drawing の types.ts の machiningFeatureId の注)。保存した text は空。
      expect(typedNotes.texts).toEqual(['', '']);
      await reopen('加工の注記.pcadd', typed);
      await expectNotes({ 'note-1': holeTexts, 'note-2': ['C2'] });

      // 5) 同じ図面から型の印だけを外した旧版の図面(由来の id だけを持つ注記)を開いても同じ注記を出す。新しく足した注記だけが
      //    型の印を持ち、旧版の 2 つは型なしのまま保存される。
      const legacy = await legacyMachiningNoteDrawing(typed);
      const legacyNotes = await savedMachiningNotes(legacy);
      expect(legacyNotes.featureSchema).toBe(false);
      expect(legacyNotes.schemaVersion).toBe(typedNotes.priorSchemaVersion);
      expect(legacyNotes.notes).toEqual([{ id: 'note-1', noteKind: null, ...holeOrigin }, { id: 'note-2', noteKind: null, ...chamferOrigin }]);
      await reopen('型なしの注記.pcadd', legacy);
      await expectNotes({ 'note-1': holeTexts, 'note-2': ['C2'] });
      await addMachiningNote('view-2', 'largestCircle', 'φ6 ⌴ φ11 ↧ 4');
      await expectNotes({ 'note-1': holeTexts, 'note-2': ['C2'], 'note-3': holeTexts });
      const mixedNotes = await savedMachiningNotes(await save());
      expect(mixedNotes.featureSchema).toBe(true);
      expect(mixedNotes.priorSchemaVersion).toBe(legacyNotes.schemaVersion);
      expect(mixedNotes.notes).toEqual([...legacyNotes.notes, { id: 'note-3', noteKind: 'hole', ...holeOrigin }]);
      expect(mixedNotes.texts).toEqual(['', '', '']);

      // 6) 印刷へ渡す紙面にも 3 つの注記が同じ文字で載り、印刷の後も図面は残る。
      await observeDrawingPrint(target);
      await chooseDrawingMenu(target, 'ファイル', '図面を印刷');
      await expect.poll(() => target.locator('html').evaluate((element) => ({
        status: element.dataset.printStatus, error: element.dataset.printError ?? null,
      }))).toEqual({ status: 'ready', error: null });
      await expect(target.locator('html')).toHaveAttribute('data-print-violations', '[]');
      const printed = await target.locator('html').evaluate((element) => element.dataset.printSvg ?? '');
      const occurrences = (text: string): number => printed.split(`aria-label="${text}"`).length - 1;
      expect({ hole: occurrences('φ11'), chamfer: occurrences('C2'), unresolved: occurrences('？') }).toEqual({ hole: 2, chamfer: 1, unresolved: 0 });
      await expect(target.locator('.pcad-drawing-print-sheet')).toHaveCount(0);
      await expectNotes({ 'note-1': holeTexts, 'note-2': ['C2'], 'note-3': holeTexts });

      // 7) 元に戻す 1 回で新しい注記だけが消え、保存すると旧版の型なしの 2 つと旧版の版へ戻る。
      await target.getByRole('button', { name: '元に戻す', exact: true }).click();
      await expect(note('note-3')).toHaveCount(0);
      await expectNotes({ 'note-1': holeTexts, 'note-2': ['C2'] });
      expect(await savedMachiningNotes(await save())).toEqual(legacyNotes);
      expect(errors).toEqual([]);
    } finally {
      try { await printContext?.close(); } finally { await printer?.close(); }
    }
  });
});
