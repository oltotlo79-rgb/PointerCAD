/// <reference lib="dom" />
import { statSync } from 'node:fs';

import { expect, test, type Locator, type Page } from '@playwright/test';
import { collectErrors } from './runtimeErrors.js';
import { disableFilePickers } from './filePickers.js';
import { openToolMenu, toolMenuPanel } from './toolMenus.js';
import { fillFields, popover, popoverInputs } from './popoverFields.js';
import { clickWorldPoint } from './homeViewProjection.js';
import { uiMessage } from './uiMessages.js';

import {
  beginRecompute,
  KERNEL_TIMEOUT_MS,
  readRecomputeStats,
  waitForRecompute,
  waitForSettledRecompute,
} from './recompute.js';
import { fieldByLabel } from './fieldByLabel.js';

/**
 * 外観(FR-1106〜1110、要件§4.12)を、実際のブラウザで通しで確かめる
 * (計画書 docs/plans/P5-高度なソリッド・外観と測定.md タスク56 の (a)(b)、§0.a-0.53)。
 * **ヘッドレスで実行する。**
 *
 * ここで押さえるのは 2 つ。
 *
 * (a) 立体に「アルミ」、面 1 枚に「ガラス」を割り当てて**保存 → 新規 → 開き直しても
 *     割り当てが残る**(FR-1106、FR-1110、要件§9 P5 の完了条件)。
 * (b) **色や材質を変えても再計算が走らない**(§2.3 の要)。走っていないことは、
 *     ①作り直さずに済んだ段の数(`cacheHits`)が増えない、②計算中の帯が一度も出ない、
 *     ③三角形の数と体積が 1 も変わらない、の 3 つで確かめる。
 *
 * 補助関数は `e2e/tests/solid.spec.ts` / `e2e/tests/p5-primitive-pick.spec.ts` と同じ作りで、
 * 共有ファイルを作らずここへ書き写す(P1 からの作りに合わせる)。選択子は `data-testid` を
 * 足さず role / aria / class で引く。**CPU 絞りは使わない**(並列作業中の CPU 競合で
 * ゆらぐ検査を作らない。docs/報告記録.md 2026-09-04 06:10 の⑥)。
 */

/** ja.json の propertyPanel.unitCubicMillimeter。 */
const VOLUME_UNIT = 'mm³';

/** 40 × 30 の面を 10 押し出した板の体積。 */
const PLATE_VOLUME = 40 * 30 * 10;
/** その板の三角形の数(6 面 × 2 枚)。外観を変えても 1 枚も増えない。 */
const PLATE_TRIANGLES = '12';

/** 板の上面(z = 10)の真ん中。ここを押して面 1 枚を選ぶ。 */
const PLATE_TOP_CENTER: readonly [number, number, number] = [20, 15, 10];

declare global {
  interface Window {
    /**
     * **検査専用**。計算中の帯が出ていた瞬間に積む控え(この spec だけが読み書きする)。
     * `solid.spec.ts` の `pcadProgressSightings` と同じ仕掛けだが、名前を分けてあるのは
     * e2e の spec が 1 つの型検査の単位に入っており、同じ名前で別の型を書けないため。
     */
    pcadAppearanceProgress?: string[];
  }
}

/** 保存していない変更の確認（画面内の日本語3択、NFR-UX-3）に「保存せずに続ける」で答える(「新規」「開く」で出る)。 */
async function acceptConfirms(page: Page): Promise<void> {
  // 画面の中の確認(NFR-UX-3。ブラウザー標準の confirm から置き換えた)は、次の操作・確かめの前に答える。
  await page.addLocatorHandler(page.getByRole('alertdialog', { name: '保存していない変更があります' }), async (dialog) => {
    await dialog.getByRole('button', { name: '保存せずに続ける', exact: true }).click();
  });
}

/**
 * 計算中の帯が出た瞬間を残らず控える見張りを仕込む(NFR-PF-4)。
 * 「一度も出ていない」は、その場で数えるだけでは一瞬の点滅を見逃すため。
 */
async function watchProgress(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen: string[] = [];
    window.pcadAppearanceProgress = seen;
    new MutationObserver(() => {
      const bar = document.querySelector('[role="progressbar"]');
      if (bar === null) {
        return;
      }
      const line = document.querySelector('.pcad-statusbar__text');
      const text = line === null ? '' : (line.textContent ?? '');
      if (seen[seen.length - 1] !== text) {
        seen.push(text);
      }
    }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
  });
}

/** 見張りの控えを取り出して空にする(次の場面と混ざらないように)。 */
async function takeProgress(page: Page): Promise<readonly string[]> {
  return page.evaluate(() => {
    const seen = window.pcadAppearanceProgress;
    return seen === undefined ? [] : seen.splice(0, seen.length);
  });
}

/** ツールバーの「スケッチ」区画の道具。 */
function sketchTool(page: Page, label: string): Locator {
  return page
    .getByRole('group', { name: 'スケッチ' })
    .getByRole('button', { name: label, exact: true });
}

/** 開いた一覧の中の道具。 */
function menuTool(page: Page, menu: string, label: string): Locator {
  return toolMenuPanel(page, menu).getByRole('button', { name: label, exact: true });
}

/** ツールバーの「ファイル」区画のボタン(新規・開く・保存)。 */
function fileAction(page: Page, label: string): Locator {
  return page
    .getByRole('group', { name: 'ファイル' })
    .getByRole('button', { name: label, exact: true });
}

function popoverTitle(page: Page): Locator {
  return page.locator('.pcad-popover__title');
}

async function commitPopover(page: Page): Promise<void> {
  await popoverInputs(page).first().press('Enter');
}

async function cancelPopover(page: Page): Promise<void> {
  await popoverInputs(page).first().press('Escape');
  await expect(popover(page)).toHaveCount(0);
}

/** 左のモデルブラウザ。 */
function featureTree(page: Page): Locator {
  return page.locator('.pcad-panel--left');
}

function treeSection(page: Page, title: string): Locator {
  return featureTree(page).locator('.pcad-tree__sections > li').filter({ hasText: title });
}

function treeRow(page: Page, name: string): Locator {
  return featureTree(page).getByRole('button', { name, exact: true });
}

function solidRow(page: Page, name: string): Locator {
  return treeSection(page, 'ソリッド').getByRole('button', { name, exact: true });
}

/** 右のプロパティ。 */
function propertyPanel(page: Page): Locator {
  return page.locator('.pcad-panel--right');
}

function propertyValue(page: Page, key: string): Locator {
  return propertyPanel(page)
    .locator('dt.pcad-properties__key', { hasText: key })
    .locator('xpath=following-sibling::dd[1]');
}

/** ステータスバーの下端の 1 文。 */
function statusText(page: Page): Locator {
  return page.locator('.pcad-statusbar__text');
}

/**
 * 外観の節の選択肢(材質・柄・樹種)の枠。見出しの語で 1 つに絞る
 * (質量特性の節にも同じ作りの選択肢「材料」があるので、語を完全一致で見る)。
 */
function appearanceChoice(page: Page, label: string): Locator {
  return propertyPanel(page)
    .locator('.pcad-choice')
    .filter({ has: page.locator('.pcad-choice__label', { hasText: new RegExp(`^${label}$`) }) });
}

/** いま選ばれている選択肢の読み(引き金に出ている語)。 */
function appearanceChoiceValue(page: Page, label: string): Locator {
  return appearanceChoice(page, label).locator('.pcad-menu__count');
}

/** 選択肢を開いて 1 つ選ぶ。 */
async function chooseAppearance(page: Page, label: string, option: string, atScrollportEnd = false): Promise<void> {
  const choice = appearanceChoice(page, label);
  const trigger = choice.locator('.pcad-menu__trigger');
  if (atScrollportEnd) {
    // Move the real trigger to the lower edge using the owning panel's native scroll position.
    await expect.poll(() => trigger.evaluate((button) => {
      const owner = button.closest('.pcad-panel__body');
      if (!(owner instanceof HTMLElement)) return false;
      const top = owner.getBoundingClientRect().top + owner.clientTop;
      const end = top + owner.clientHeight;
      owner.scrollTop += button.getBoundingClientRect().bottom - end + 4;
      const moved = button.getBoundingClientRect();
      const remaining = end - moved.bottom;
      return moved.top >= top && remaining >= 1 && remaining <= 8;
    })).toBe(true);
  }
  const expanded = await trigger.getAttribute('aria-expanded');
  if (expanded === 'false') await trigger.click();
  else expect(expanded).toBe('true');
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  const menu = choice.locator('.pcad-menu__panel');
  if (atScrollportEnd) {
    // offsetTop excludes the fit translation. Even the fitted menu's height would cross the old clipping edge.
    await expect.poll(() => menu.evaluate((element) => {
      const owner = element.closest('.pcad-panel__body');
      if (!(element instanceof HTMLElement)) return false;
      const anchor = element.offsetParent;
      if (!(owner instanceof HTMLElement) || !(anchor instanceof HTMLElement) || !owner.contains(anchor)) return false;
      const end = owner.getBoundingClientRect().top + owner.clientTop + owner.clientHeight;
      const cssTop = anchor.getBoundingClientRect().top + anchor.clientTop + element.offsetTop;
      return cssTop + element.getBoundingClientRect().height > end + 1;
    })).toBe(true);
  }
  await expect.poll(() => menu.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const scrollport = element.closest('.pcad-panel__body');
    const panel = element.closest('.pcad-panel');
    if (!(scrollport instanceof HTMLElement) || !(panel instanceof HTMLElement)) return false;
    return [scrollport, panel, document.documentElement].every((clip) => {
      const rect = clip.getBoundingClientRect();
      return bounds.left >= rect.left + clip.clientLeft - 1 && bounds.top >= rect.top + clip.clientTop - 1
        && bounds.right <= rect.left + clip.clientLeft + clip.clientWidth + 1
        && bounds.bottom <= rect.top + clip.clientTop + clip.clientHeight + 1;
    });
  })).toBe(true);
  await choice.getByRole('menuitem', { name: option, exact: true }).click();
  await expect(appearanceChoiceValue(page, label)).toHaveText(option);
}

/** 外観の節の数の欄(色・透過率・光沢・粗さ・模様の大きさ)。 */
function appearanceField(page: Page, label: string): Locator {
  return fieldByLabel(page, propertyPanel(page), label, { controlSelector: 'input.pcad-field__input' });
}

/* ------------------------------------------------------------------ *
 * 板を 1 枚作る
 * ------------------------------------------------------------------ */

/** 閉じた長方形を線分 4 本でかく(FR-304、FR-307)。 */
async function drawRectangle(
  page: Page,
  origin: readonly [string, string],
  size: readonly [string, string],
): Promise<void> {
  await sketchTool(page, '線分').click();
  await expect(popoverTitle(page)).toHaveText('線分の始点');
  await fillFields(page, [origin[0], origin[1], '0']);
  await commitPopover(page);

  await expect(popoverTitle(page)).toHaveText('線分の終点');
  await fillFields(page, [size[0], null, null]);
  await commitPopover(page);
  await fillFields(page, [null, size[1], null]);
  await commitPopover(page);
  await fillFields(page, [`-${size[0]}`, null, null]);
  await commitPopover(page);
  await fillFields(page, [null, `-${size[1]}`, null]);
  await commitPopover(page);

  await cancelPopover(page);
}

/**
 * 線分を順に選んで面を張る(FR-106、FR-309)。張る前に、いまの文書の再計算が終わるのを待つ
 * (境界の種類は再計算の後に届く解決済みのスケッチから決まり、届く前の Enter は製品が
 * 「まだ計算が終わっていません」と断って面を作らない。sketchCommands.ts の commitFace)。
 */
async function makeFace(page: Page, lineNames: readonly string[]): Promise<void> {
  await waitForRecompute(page);
  await treeRow(page, lineNames[0]).click();
  for (const name of lineNames.slice(1)) {
    await treeRow(page, name).click({ modifiers: ['Shift'] });
  }
  await sketchTool(page, '面').click();
  await page.locator('canvas.pcad-viewport__canvas').press('Enter');
}

/**
 * 40 × 30 の面を 10 押し出した板を 1 枚作り、体積が出るまで待つ。
 * カーネル(約 50MB)の読み込みはこの中で終わる。
 */
async function makePlate(page: Page): Promise<void> {
  await drawRectangle(page, ['0', '0'], ['40', '30']);
  await makeFace(page, ['線分1', '線分2', '線分3', '線分4']);
  await treeRow(page, '面1').click();
  await openToolMenu(page, '作る');
  await menuTool(page, '作る', '押し出し').click();
  await expect(popoverTitle(page)).toHaveText('押し出す');
  const token = await beginRecompute(page);
  await commitPopover(page);
  await expect(popover(page)).toHaveCount(0);

  await solidRow(page, '押し出し1').click();
  await waitForRecompute(page, token);
  await expect(propertyValue(page, '体積')).toHaveAttribute('title', `${String(PLATE_VOLUME)} ${VOLUME_UNIT}`, {
    timeout: KERNEL_TIMEOUT_MS,
  });
  await expect(propertyValue(page, '三角形の数')).toHaveText(PLATE_TRIANGLES);
}

/** 選ぶ種類を「面」にして、板の上面を 1 枚選ぶ。 */
async function selectTopFace(page: Page): Promise<void> {
  await sketchTool(page, '選択').click();
  await page.keyboard.press('3');
  await expect(page.locator('.pcad-statusbar__state').first()).toHaveText('選ぶもの 面');
  await clickWorldPoint(page, PLATE_TOP_CENTER);
  // 「選んでいるもの」が面になっていれば、上面 1 枚が選べている(測定の節の読み取り口)。
  await expect(propertyValue(page, '選んでいるもの')).toHaveText('面');
}

test.describe('P5 外観', () => {
  // 窓の大きさは他の P5 の検査と同じ 1440×900 に固定する(当たり判定は画素で決まる)。
  test.use({ viewport: { width: 1440, height: 900 } });

  test('立体に「アルミ」・面に「ガラス」を割り当て、保存して開き直しても残る(FR-1106、FR-1110)', async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page);
    await acceptConfirms(page);
    await disableFilePickers(page);

    await page.goto('/');
    await expect(page.locator('.pcad-viewport__empty-state')).toContainText('点をプロット');

    await makePlate(page);

    // 1) 立体を選んだままの状態で「材質」を「アルミ」にする(外観の節は選んだだけで出る)。
    await expect(appearanceChoiceValue(page, '材質')).toHaveText('既定');
    await page.setViewportSize({ width: 1440, height: 480 });
    await chooseAppearance(page, '材質', 'アルミ', true);
    await page.setViewportSize({ width: 1440, height: 900 });

    /*
     * 2) 上面 1 枚を選ぶ。この時点で欄に出るのは**立体に付けたアルミ**(§2.2.2 の
     *    「面 → 立体 → 既定」の優先順位で、面にはまだ何も付いていないため)。
     *    そこへ「ガラス」を割り当てると、面の割り当てが立体の割り当てより優先される。
     */
    await selectTopFace(page);
    await expect(appearanceChoiceValue(page, '材質')).toHaveText('アルミ');
    await chooseAppearance(page, '材質', 'ガラス');
    // ガラスの既定の透過率が欄に入る(FR-1109、`materialPresets.ts` の glass)。
    await expect(appearanceField(page, '透過率')).toHaveValue('92');

    // 3) 保存する(File System Access API を消してあるのでダウンロードで落ちる)。
    const downloadPromise = page.waitForEvent('download');
    await fileAction(page, '保存').click();
    const download = await downloadPromise;
    const savedPath = testInfo.outputPath('appearance.pcad');
    await download.saveAs(savedPath);
    expect(statSync(savedPath).size).toBeGreaterThan(0);
    await expect(statusText(page)).toHaveText('保存しました');

    // 4) 新規で空にしてから、保存したファイルを開き直す。
    await fileAction(page, '新規').click();
    await expect(featureTree(page)).toContainText('まだ何もありません。');

    const chooserPromise = page.waitForEvent('filechooser');
    await fileAction(page, '開く').click();
    const chooser = await chooserPromise;
    const openToken = await beginRecompute(page);
    await chooser.setFiles(savedPath);

    await expect(solidRow(page, '押し出し1')).toBeVisible();
    await solidRow(page, '押し出し1').click();
    await waitForRecompute(page, openToken);
    await expect(propertyValue(page, '体積')).toHaveAttribute('title', `${String(PLATE_VOLUME)} ${VOLUME_UNIT}`, {
      timeout: KERNEL_TIMEOUT_MS,
    });

    // 5) 立体の割り当てが残っている。
    await expect(appearanceChoiceValue(page, '材質')).toHaveText('アルミ');

    // 6) 面の割り当ても、**同じ面**に残っている(形が変わっていないので選び直しも起きない)。
    await selectTopFace(page);
    await expect(appearanceChoiceValue(page, '材質')).toHaveText('ガラス');
    // 「色を付けた面が見つかりません」の知らせは出ていない(§2.2.3)。
    await expect(propertyPanel(page)).not.toContainText('見つからない割り当て');

    expect(errors).toEqual([]);
  });

  test('色や材質を変えても再計算が走らない(FR-1106、§2.3)', async ({ page }) => {
    const errors = collectErrors(page);
    await disableFilePickers(page);
    await watchProgress(page);

    await page.goto('/');
    await expect(page.locator('.pcad-viewport__empty-state')).toContainText('点をプロット');

    await makePlate(page);

    /*
     * 1) ここまでの形の計算で出た帯と控えは捨て、**外観を変える直前**の様子を控える。
     *    `cacheHits` は「作り直さずに済んだ段の数」なので、再計算が 1 度でも走れば必ず増える
     *    (板は 1 段だけなので、同じ形の計算し直しは必ず控えに当たる)。
     */
    await takeProgress(page);
    const before = await readRecomputeStats(page);

    /*
     * 2) 材質・色・光沢・粗さ・透過率を続けて変える(どれも形は 1 ミリも動かさない)。
     *    アルミは色を持つ材質(`colorEditable: false`)なので、色を打ち替えると材質の読みは
     *    「自分で決める」へ移る(`appearanceWithColor`)。ここで見たいのは再計算が
     *    走らないことなので、材質の読みは追わない。
     */
    await chooseAppearance(page, '材質', 'アルミ');
    await appearanceField(page, 'カラーコード').fill('#ff8800');
    await expect(appearanceField(page, 'カラーコード')).toHaveValue('#ff8800');
    await appearanceField(page, '光沢').fill('80');
    await expect(appearanceField(page, '光沢')).toHaveValue('80');
    await appearanceField(page, '粗さ').fill('5*2');
    await expect(appearanceField(page, '粗さ')).toHaveValue('5*2');
    await chooseAppearance(page, '材質', 'ガラス');
    await appearanceField(page, '透過率').fill('50');
    await expect(appearanceField(page, '透過率')).toHaveValue('50');

    /*
     * 3) 走っていないことの確かめ。
     *    ①作り直さずに済んだ段の数が 1 つも増えていない = 計算そのものが始まっていない。
     *    ②計算中の帯が一度も出ていない。
     *    ③形の出力(体積・三角形の数)が 1 も変わっていない。
     */
    const after = await readRecomputeStats(page);
    expect(after.cacheHits).toBe(before.cacheHits);
    expect(after.requestedGeneration).toBe(before.requestedGeneration);
    expect(after.completedGeneration).toBe(before.completedGeneration);
    expect(after.lastOutcome).toBe(before.lastOutcome);
    expect(await takeProgress(page)).toEqual([]);
    await expect(page.locator('[role="progressbar"]')).toHaveCount(0);
    await expect(propertyValue(page, '体積')).toHaveAttribute('title', `${String(PLATE_VOLUME)} ${VOLUME_UNIT}`);
    await expect(propertyValue(page, '三角形の数')).toHaveText(PLATE_TRIANGLES);

    /*
     * 4) 取り消し(Ctrl+Z)で外観の変更だけが戻る。ここでも形は変わらないので
     *    再計算は走らない(§2.3。取り消しの段は外観の変更ごとに 1 段ずつ積まれている)。
     *
     *    **先に木の行を押して焦点を欄から外す。** 元に戻す・やり直すは、入力欄に焦点が
     *    あるときは効かない(`AppShell.tsx` の `isTextEntry` の除外。打っている途中の
     *    文字を巻き戻さないため)。行の押し直しは選択を同じ 1 つに置き直すだけ。
     */
    await solidRow(page, '押し出し1').click();
    await page.keyboard.press('Control+z');
    // ガラスの既定(92)へ戻る。50 を打つ前の値がそのまま返ってくる。
    await expect(appearanceField(page, '透過率')).toHaveValue('92');
    const undone = await readRecomputeStats(page);
    expect(undone.cacheHits).toBe(before.cacheHits);
    expect(await takeProgress(page)).toEqual([]);

    expect(errors).toEqual([]);
  });

  /*
   * X-11: 長い選択欄。プロパティの選択肢は 6 個を超えると畳んだ一覧になり、開いた一覧を useViewportFit で寄せる
   * (PropertyPanel.tsx の ChoiceButtons。ねじの呼びは 28 個)。作りは外観の材質と同じ .pcad-choice > .pcad-menu なので、
   * 同じ chooseAppearance で、所有パネルの下端へ送った呼びを開き、旧位置なら溢れる状態から実四辺と実選択を確かめる。
   * 窓の高さは 400: 呼びの上には立体の節・6 つの欄・入口の選択肢が在り、区画の見えている高さを超えるので、呼びを区画の
   * 下端へ送れる。
   */
  test('ねじの呼びの長い選択欄はプロパティの下端で開いても四辺が収まり、選んだ呼びが形に入る(X-11)', async ({ page }) => {
    const errors = collectErrors(page);
    await disableFilePickers(page);
    await page.goto('/');
    await expect(page.locator('.pcad-viewport__empty-state')).toContainText('点をプロット');
    await makePlate(page);

    // 板の真ん中に点を打ち、上面と点を選んでねじ穴をあける。板は 10 なので、深さとねじ部の長さを 6 にして底を板の中に残す。
    await sketchTool(page, '点').click();
    await fillFields(page, ['20', '15', '0']);
    await commitPopover(page);
    await cancelPopover(page);
    await waitForSettledRecompute(page);
    await selectTopFace(page);
    await treeRow(page, '点1').click({ modifiers: ['Shift'] });
    await openToolMenu(page, '加工');
    await expect(menuTool(page, '加工', 'ねじ穴')).toBeEnabled();
    await menuTool(page, '加工', 'ねじ穴').click();
    await expect(popoverTitle(page)).toHaveText('ねじ穴をあける');
    await fillFields(page, ['6', '6']);
    const token = await beginRecompute(page);
    await commitPopover(page);
    await expect(popover(page)).toHaveCount(0);
    await solidRow(page, 'ねじ穴1').click();
    await waitForRecompute(page, token);
    const pitch = fieldByLabel(page, propertyPanel(page), 'ピッチ', { controlSelector: 'input.pcad-field__input' });
    await expect(appearanceChoiceValue(page, '呼び')).toHaveText('M6');
    await expect(pitch).toHaveValue('1');

    // 低い画面で 28 個の一覧を所有パネルの下端から開き、四辺と M10 の選択を確かめる。選んだ呼びは形のピッチに入る。
    await page.setViewportSize({ width: 1440, height: 400 });
    await chooseAppearance(page, '呼び', 'M10', true);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(pitch).toHaveValue('1.5');
    expect(errors).toEqual([]);
  });

  /*
   * X-11: 名前付き視点の一覧(NamedViewsMenu.tsx。ツールバーの details の下に開く .pcad-menu__panel を useViewportFit で寄せる)。
   * デスクトップ版の最小の窓(apps/desktop/src/main/main.ts の minWidth 960・minHeight 600)で開き、開いたまま、一覧の CSS の
   * 最小幅 150px(appShell.css の .pcad-drawing-tools > .pcad-menu__panel)より狭い 160px の窓へ縮める。極狭では最小幅が画面へ
   * 譲り(draggableWindowLayout.ts の attachViewportFit)、どちらの窓でも四辺が画面の内側に収まって、名前を打って保存できる。
   */
  test('名前付き視点の一覧は極狭の窓でも画面の中に収まり、そのまま保存できる(X-11)', async ({ page }) => {
    const errors = collectErrors(page);
    await disableFilePickers(page);
    await page.goto('/');
    await expect(page.locator('.pcad-viewport__empty-state')).toContainText('点をプロット');
    const menu = page.locator('.pcad-named-views');
    const panel = menu.locator('.pcad-menu__panel');
    const nameField = menu.getByRole('textbox', { name: uiMessage('view', 'view.named.name'), exact: true });
    const save = menu.getByRole('button', { name: uiMessage('view', 'view.named.save'), exact: true });
    const saveView = async (name: string): Promise<void> => {
      await nameField.fill(name);
      await expect(save).toBeEnabled();
      await save.click();
      await expect(menu.getByRole('option', { name, exact: true })).toHaveCount(1);
      await expect(nameField).toHaveValue('');
      await expect(panel).toBeInViewport({ ratio: 1 });
    };

    await page.setViewportSize({ width: 960, height: 600 });
    await menu.locator('summary').click();
    await expect(panel).toBeInViewport({ ratio: 1 });
    await saveView('narrow-960');

    await page.setViewportSize({ width: 160, height: 600 });
    await expect(panel).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => (await panel.boundingBox())?.width ?? Number.POSITIVE_INFINITY).toBeLessThan(150);
    await saveView('narrow-160');
    expect(errors).toEqual([]);
  });
});
