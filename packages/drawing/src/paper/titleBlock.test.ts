import { describe, expect, it } from 'vitest';
import { drawingSymbol } from '../annotation/symbols.js';
import {
  DEFAULT_TITLE_BLOCK_FIELDS,
  TITLE_BLOCK_PROJECTION_FIELD_KEY,
  createTitleBlock,
  formatDrawingScale,
  titleBlockProjectionSymbol,
} from './titleBlock.js';

describe('表題欄', () => {
  it('A3横の内枠右下へ180×56で置く', () => {
    expect(createTitleBlock({ paper: 'A3-landscape' })).toMatchObject({
      left: 230, bottom: 10, right: 410, top: 66, width: 180, height: 56,
    });
  });
  it('A4縦にも幅180のまま入る', () => {
    expect(createTitleBlock({ paper: 'A4-portrait' })).toMatchObject({ left: 20, right: 200, width: 180 });
  });
  it('既定の項目は10個', () => expect(DEFAULT_TITLE_BLOCK_FIELDS).toHaveLength(10));
  it('項目を差し替えられる', () => {
    const fields = [{ key: 'custom', label: '任意', fixedText: '固定' }];
    expect(createTitleBlock({ paper: 'A3-landscape', fields })?.fields[0]?.field).toBe(fields[0]);
  });
  it.each([[1, '1:1'], [0.5, '1:2'], [2, '2:1']] as const)('縮尺%sを%sと書く', (scale, text) => {
    expect(formatDrawingScale(scale)).toBe(text);
  });
  it('既定の投影法の欄は固定の文字を持たず、鍵は保存の形の projection のまま(S-02)', () => {
    expect(DEFAULT_TITLE_BLOCK_FIELDS.find(({ key }) => key === TITLE_BLOCK_PROJECTION_FIELD_KEY)).toEqual({ key: 'projection', label: '投影法' });
  });
  it('投影法の記号は投影法の欄の下段の中央へ、共通定義の二重円と円錐台で、図面の投影法に従って描く(S-02)', () => {
    const layout = createTitleBlock({ paper: 'A3-landscape', fields: [{ key: TITLE_BLOCK_PROJECTION_FIELD_KEY, label: '投影法' }] })!;
    const third = titleBlockProjectionSymbol(layout, 'third');
    expect(third).toEqual(drawingSymbol('thirdAngle', 3.5, [320, 24]));
    expect(third?.lines).toHaveLength(4);
    expect(third?.arcs).toHaveLength(4);
    expect(third?.centerLines).toHaveLength(2);
    expect(titleBlockProjectionSymbol(layout, 'first')).toEqual(drawingSymbol('firstAngle', 3.5, [320, 24]));
  });
  it('狭い投影法の欄では、記号を欄の幅から左右1mmずつ引いた幅へ縮める(S-02)', () => {
    const layout = createTitleBlock({ paper: 'A3-landscape' })!;
    const cell = layout.fields.find(({ field }) => field.key === TITLE_BLOCK_PROJECTION_FIELD_KEY)!;
    const symbol = titleBlockProjectionSymbol(layout, 'third')!;
    // 第三角法の記号の左端は外の円の左、右端は円錐台の大径の端(symbols.ts)。
    expect(Math.min(...symbol.arcs.map((arc) => arc.center[0] - arc.radius))).toBeCloseTo(cell.left + 1, 9);
    expect(Math.max(...symbol.lines.flatMap((line) => [line.from[0], line.to[0]]))).toBeCloseTo(cell.right - 1, 9);
    expect(symbol.arcs.map((arc) => arc.center[1])).toEqual([24, 24, 24, 24]);
  });
  it('投影法の欄が無い表題欄には記号を描かない(S-02)', () => {
    const layout = createTitleBlock({ paper: 'A3-landscape', fields: [{ key: 'title', label: '図名' }] })!;
    expect(titleBlockProjectionSymbol(layout, 'first')).toBeNull();
  });
  it('入らない幅はnull', () => expect(createTitleBlock({ paper: 'A4-portrait', widthMm: 191 })).toBeNull());
  it('不正な縮尺は疑問符', () => expect(formatDrawingScale(0)).toBe('？'));
});
