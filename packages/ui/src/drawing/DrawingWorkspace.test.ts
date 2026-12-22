import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ja } from '../i18n/ja.js';
import { failureMessage } from '../i18n/failureMessage.js';
import { t } from '../i18n/t.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { renderCurrentStore } from '../store/testing/renderCurrentStore.testSupport.js';
import { useAppStore } from '../store/useAppStore.js';
import { DRAWING_PROPERTY_KEYS, DRAWING_TOOL_GROUPS, DRAWING_TREE_KEYS, DrawingStatusBar } from './DrawingWorkspace.js';
import { DRAWING_FILE_BUTTON_ACTIONS } from './drawingToolbarItems.js';

const refusalMessages = [
  ['drawing.error.selectSource', 'もとにする部品を選んでください。'],
  ['drawing.error.partTooLarge', 'この部品はこの用紙に入りません。用紙を大きくしてください。'],
  ['drawing.error.scaleOverflow', 'この縮尺では用紙からはみ出します。'],
  ['drawing.error.viewFailed', 'この形からは図を作れませんでした。ビューの向きを変えるか、元の部品を取り込み直してください。'],
  ['drawing.error.noSolid', '図にできるソリッドがありません。'],
  ['drawing.error.noSection', 'この位置では切り口ができません。切断線を動かしてください。'],
  ['drawing.error.detailOutside', 'この円は図の外にあります。図の上に置いてください。'],
  ['drawing.error.dimensionSourceMissing', 'この寸法のもとになった形が見つかりません。'],
  ['drawing.error.dimensionUnsupported', 'この組み合わせでは寸法を記入できません。'],
  ['drawing.error.parallelAngle', '平行な 2 本の間には角度を記入できません。距離を使ってください。'],
  ['drawing.error.dimensionReadOnly', '寸法の数値は形から自動で決まります。'],
  ['drawing.error.toleranceOrder', '上の許容差は下の許容差より大きくしてください。'],
  ['drawing.error.fitUnavailable', 'このはめあい記号は用意されていません。'],
  ['drawing.error.itemMissing', 'この番号の部品が見つかりません。'],
  ['drawing.error.fontFailed', '字体を読み込めませんでした。文字は表示されません。'],
  ['drawing.error.rasterTooLarge', 'この大きさでは画像にできません。解像度を下げてください。'],
  ['drawing.error.outputFailed', '図面を書き出せませんでした。'],
  ['drawing.export.dxfDetails', 'DXFを保存しました。省略 {omitted}件、近似した色 {colors}件、折れ線にした曲線 {curves}件、輪郭線にした文字 {outlines}件。線の太さは保存されません。'],
  ['drawing.error.sourceMissing', 'もとのファイルが見つかりません。取り込んだ形で開いています。'],
  ['drawing.error.sourceUpdated', 'もとの部品が更新されています。取り込み直しますか。'],
  ['drawing.layer.deleteConfirm', '「{name}」と、その中の図・寸法・注記・表など{count}件を削除します。'],
  ['drawing.error.noPrintDrawing', '印刷する図面がありません。'],
] as const;

describe('図面画面の5区画に入る内容', () => {
  it('図面の案内に内部実装の用語を出さない(P8-65)', () => {
    const internalTerms = /隠線処理|ベジェ|xref|グリフ|中間表現/iu;
    expect(Object.entries(ja).filter(([key, value]) => key.startsWith('drawing.') && internalTerms.test(value))).toEqual([]);
  });
  it('木は5つの束を持つ', () => expect(DRAWING_TREE_KEYS).toHaveLength(5));
  it('ツールバーは5メニューへ図・寸法・記入・見た目・ファイルを収める', () => {
    expect(DRAWING_TOOL_GROUPS.map((group) => group.label)).toEqual([
      'toolbar.file.title', 'drawing.toolbar.views', 'drawing.toolbar.dimensions', 'drawing.toolbar.annotations', 'toolbar.look.groupLabel',
    ]);
    const tools = DRAWING_TOOL_GROUPS.flatMap((group) => [...group.items]);
    expect(new Set(tools.map((tool) => tool.id)).size).toBe(tools.length);
    expect(tools.map((tool) => tool.id)).toEqual(expect.arrayContaining(['section', 'detail', 'auxiliary', 'partial', 'broken', 'note', 'annotation', 'centerMark']));
    for (const tool of tools) expect(ja[tool.tooltipKey].length).toBeGreaterThan(8);
  });
  it('▾のファイルの一覧は部品と同じ名前で、上の段の図柄のボタン(開く・保存)を重ねない', () => {
    const fileGroup = DRAWING_TOOL_GROUPS[0];
    expect(fileGroup.label).toBe('toolbar.file.title');
    expect(fileGroup.menuLabel).toBe('toolbar.fileMenu.groupLabel');
    // 部品の▾(Toolbar.tsx)も同じ鍵で名前を引く。どちらかだけ変えると説明書が1つの名前で書けなくなる。
    const partToolbar = readFileSync(fileURLToPath(new URL('../shell/Toolbar.tsx', import.meta.url)), 'utf8');
    expect(partToolbar).toContain('groupLabelKey="toolbar.fileMenu.groupLabel"');
    const inMenu: readonly string[] = fileGroup.items.map((item) => item.id);
    for (const action of DRAWING_FILE_BUTTON_ACTIONS) expect(inMenu, action).not.toContain(action);
    expect(inMenu).toEqual(['savePoints', 'saveAs', 'refreshSource', 'export', 'svg', 'print', 'return']);
    expect(fileGroup.items[0]).toMatchObject({ id: 'savePoints', labelKey: 'toolbar.history.savePoints',
      tooltipKey: 'toolbar.history.savePointsTooltip' });
    const drawingToolbar = readFileSync(fileURLToPath(new URL('./DrawingToolbar.tsx', import.meta.url)), 'utf8');
    for (const action of DRAWING_FILE_BUTTON_ACTIONS) expect(drawingToolbar).toContain(`onClick={() => choose('${action}')}`);
  });
  it('プロパティは6つの節を持つ', () => expect(DRAWING_PROPERTY_KEYS).toHaveLength(6));
  it.each(refusalMessages)('図面の案内を対応する鍵で正本へ収録する: %s', (key, message) => {
    expect(ja[key]).toBe(message);
  });
  it('図面の種類に応じた表の案内を収録する', () => {
    expect(ja['drawing.table.selectSource']).toBe('部品表は組図、穴表は部品の図面で使用できます。');
  });
  it('表が入らない断りも収録する', () => {
    expect(ja['drawing.error.tableOverflow']).toBe('この表は用紙に入りません。列を減らすか用紙を大きくしてください。');
  });
  it('図面の配置の断りは鍵と値から表示する', () => {
    expect(failureMessage({ key: 'drawing.error.detailOutside', parameters: {} })).toBe(ja['drawing.error.detailOutside']);
    expect(failureMessage({ key: 'drawing.error.breakIntervalCount', parameters: { count: '1' } }))
      .toBe('破断区間は1つだけ指定してください。');
    expect(failureMessage({ key: 'drawing.error.breakIntervalInvalid', parameters: {} }))
      .toBe('破断区間の端と、残す隙間を正しく指定してください。');
  });
});

describe('図面の帯の知らせの詳しい文(L-24)', () => {
  beforeEach(resetTestStore);
  afterEach(resetTestStore);

  it('自動保存の失敗は、詳しい文と次にできる事の全部を行とツールチップの両方へ渡す', () => {
    const detail = t('autoSave.detail.referenceOrigin') + t('autoSave.action.drawingReference');
    useAppStore.getState().setFileMessage({ key: 'autoSave.failed', failed: true, detail });
    const full = `${t('autoSave.failed')} ${detail}`;
    expect(renderCurrentStore(DrawingStatusBar)).toContain(`<span class="pcad-statusbar__text" title="${full}">${full}</span>`);
  });

  it('詳しい文が無い知らせは、今までどおり文だけを出す', () => {
    useAppStore.getState().setFileMessage({ key: 'autoSave.failed', failed: true });
    expect(renderCurrentStore(DrawingStatusBar)).toContain(`<span class="pcad-statusbar__text">${t('autoSave.failed')}</span>`);
  });
});
