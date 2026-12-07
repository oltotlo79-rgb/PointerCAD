/**
 * 接合チェックの窓の「ベルト・チェーン」の行の文(Q-05)。追従(model の syncDrives.ts)が返す理由と知らせの符号から、Q-04 の文の表と
 * 追従だけの 2 つの鍵で文を作る事を確かめる。輪の番号は 1 から、数は有効 6 桁、角は度。
 * 予告の文(Q-04)は driveBeltDraft.test.ts が確かめる。
 */
import type { DriveCheck } from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { driveCheckText } from './driveBeltText.js';

const ROW = { recordId: 'drive-1', memberIds: ['component-1', 'component-2'] } as const;

describe('ベルト・チェーンの追従の文', () => {
  it('命令・計算・形の理由は Q-04 の文をそのまま使う(輪の番号は 1 から、数は有効 6 桁、角は度)', () => {
    const cases: readonly (readonly [DriveCheck, string])[] = [
      [{ ...ROW, kind: 'issue', code: 'unknownComponent', detail: { wheel: 1 } }, '輪 2 の部品が組立にありません。'],
      [{ ...ROW, kind: 'issue', code: 'centerNotAtSelection', detail: { centerDistance: 310, selectedCenterDistance: 300.0000000001 } },
        '今の中心距離 310 mm が、選んだ長さに合う中心距離 300 mm と合いません。'],
      [{ ...ROW, kind: 'issue', code: 'axesNotParallel', detail: { angleRadians: Math.PI / 18 } }, '2 つの輪の軸が平行ではありません（10° ずれています）。'],
      [{ ...ROW, kind: 'issue', code: 'notCoplanar', detail: { offset: 5 } }, '2 つの輪の溝・歯の中央の面が 5 mm ずれています。同じ面にそろえてください。'],
      [{ ...ROW, kind: 'issue', code: 'unknownProfile', detail: {} }, '呼びが規格の表にありません。呼びを選び直してください。'],
    ];
    for (const [check, text] of cases) expect(driveCheckText(check)).toBe(text);
  });

  it('追従だけの理由: 掛ける部品が 2 つでない記録・作った部品の数が合わない記録', () => {
    expect(driveCheckText({ ...ROW, kind: 'issue', code: 'membersNotSupported', detail: { count: 3 } }))
      .toBe('掛ける部品が 3 個の記録は、この版では作り直せません。');
    expect(driveCheckText({ ...ROW, kind: 'issue', code: 'partsMismatch', detail: { expected: 70, found: 69 } }))
      .toBe('作ったベルト・チェーンの部品の数が記録と合いません（要る数 70、ある数 69）。残っている部品を消すと記録も外れます。');
  });

  it('知らせは Q-04 の知らせの文(系列に無い長さ・巻き付け角)', () => {
    expect(driveCheckText({ ...ROW, kind: 'notice', code: 'lengthNotInSeries', detail: { selection: 600 + 100 * Math.PI } }))
      .toBe('長さ 914.159 は呼びの長さの系列にありません。');
    expect(driveCheckText({ ...ROW, kind: 'notice', code: 'wrapTooSmall',
      detail: { wheel: 0, wrapAngleRadians: (150 * Math.PI) / 180, minimumWrapAngleRadians: (160 * Math.PI) / 180 } }))
      .toBe('輪 1 の巻き付け角 150° が下限 160° を下回ります。');
  });
});
