import { describe, expect, it } from 'vitest';
import { expressionValueFromNumber } from '@pointercad/expression';
import { validateSectionSpec, type SectionSpec } from '@pointercad/model';
import { t } from '../i18n/t.js';

const plane: SectionSpec['plane'] = { kind: 'workPlane', planeId: 'xy', offset: expressionValueFromNumber(0) };
const issueOf = (boundary: NonNullable<SectionSpec['boundary']>): string | null =>
  validateSectionSpec({ kind: 'local', plane, keepSide: 'positive', boundary });

describe('図の輪郭を断る案内', () => {
  it('理由ごとの鍵を返し、画面の文になる', () => {
    expect(issueOf([[0, 0], [1, 0]])).toBe('drawing.error.polygonPointCount');
    expect(t('drawing.error.polygonPointCount')).toBe('輪郭は3〜256点で指定してください。');
    expect(issueOf([[0, 0], [1, 0], [0, Number.NaN]])).toBe('drawing.error.polygonCoordinates');
    expect(t('drawing.error.polygonCoordinates')).toBe('輪郭の座標を有限の値で指定してください。');
    expect(issueOf([[0, 0], [0, 0], [0, 0]])).toBe('drawing.error.polygonExtent');
    expect(t('drawing.error.polygonExtent')).toBe('輪郭には広がりが必要です。');
    expect(issueOf([[0, 0], [0, 0], [20, 0], [0, 20]])).toBe('drawing.error.polygonAdjacentPoints');
    expect(t('drawing.error.polygonAdjacentPoints')).toBe('隣り合う点を離してください。始点は末尾に繰り返しません。');
    expect(issueOf([[0, 0], [20, 0], [10, 0], [10, 20], [0, 20]])).toBe('drawing.error.polygonFoldedEdge');
    expect(t('drawing.error.polygonFoldedEdge')).toBe('輪郭の辺を折り返して重ねることはできません。');
    expect(issueOf([[0, 0], [20, 20], [0, 20], [20, 0]])).toBe('drawing.error.polygonCrossingEdges');
    expect(t('drawing.error.polygonCrossingEdges')).toBe('輪郭の辺を交差させたり、途中で接触させたりすることはできません。');
  });
  // 面積だけが足りない輪郭は、先の条件で断られるので、文だけを確かめる。
  it('面積が足りない時の文を持つ', () => {
    expect(t('drawing.error.polygonArea')).toBe('輪郭には面積が必要です。');
  });
});
