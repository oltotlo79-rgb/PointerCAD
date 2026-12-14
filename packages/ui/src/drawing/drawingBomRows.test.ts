/**
 * S-04(風船の番号が部品表と一致)を純粋な関数で見る。風船は drawingBomRowsForOccurrences(tableDisplay.ts:72-74)が
 * 返す行の番号を出し(:167・tableCommands.ts:69-70)、行への属し方は occurrenceBelongsToRow(:63-70)が決める。
 * 期待は、組み立てた行の番号と出現の道から決まる。
 */
import type { BomRow, DrawingSourceResolution } from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { drawingBomRowsForOccurrences } from './tableDisplay.js';

function row(number: number, componentIds: readonly string[],
  occurrencePaths: readonly (readonly string[])[] = componentIds.map((id) => [id])): BomRow {
  return { rowKey: `row-${number}`, number, name: `部品${number}`, configurationName: '標準', quantity: componentIds.length,
    materialId: 'aluminum', materialName: 'aluminum', massEach: 0.25, massTotal: 0.25 * componentIds.length,
    componentIds, occurrencePath: occurrencePaths[0] ?? [], occurrencePaths };
}

const SOURCE: DrawingSourceResolution = { bodyIds: [], center: [0, 0, 0], bomRows: [
  row(1, ['a', 'b']), row(2, ['c']), row(3, ['sub-1'], [['sub-1', 'p']]), row(4, ['d'], []),
] };
const numbers = (ids: readonly string[]): readonly number[] => drawingBomRowsForOccurrences(SOURCE, ids).map(({ number }) => number);

describe('風船の番号と部品表の行(S-04)', () => {
  it('選んだ出現が全部属する行の番号を返し、行をまたぐ選び・空の選びは行を返さない', () => {
    expect([numbers(['b']), numbers(['a', 'b']), numbers(['c']), numbers(['a', 'c']), numbers([])])
      .toEqual([[1], [1], [2], [], []]);
  });

  it('入れ子の出現は道(親/子)で行に属し、同じ頭の別の親(sub-10)は属さない。道を持たない行は部品の id で照らす', () => {
    expect([numbers(['sub-1/p']), numbers(['sub-1/p/q']), numbers(['sub-10/p']), numbers(['d'])])
      .toEqual([[3], [3], [], [4]]);
    expect(drawingBomRowsForOccurrences(null, ['a'])).toEqual([]);
  });
});
