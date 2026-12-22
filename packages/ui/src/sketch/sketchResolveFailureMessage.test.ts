import { describe, expect, it } from 'vitest';

import { failureMessage } from '../i18n/failureMessage.js';

/** スケッチの解決が返す鍵と値が、画面の文になること(文は文言の表が持つ)。 */
describe('スケッチの解決の失敗の文', () => {
  const label = (key: string) => ({ key, parameters: {} });

  it.each([
    ['sketch.error.polygonSides', {}, '辺の数は 3 以上にしてください。'],
    ['sketch.error.polygonTooSmall', {}, '半径が小さすぎて正多角形になりません。'],
    ['sketch.error.slotWidth', {}, '幅は 0 より大きい必要があります。'],
    ['sketch.error.ellipseTooSmall', {}, '半径が小さすぎて楕円になりません。'],
    ['sketch.error.ellipseRadiiOrder', {}, '長軸の半径は短軸の半径より大きくしてください。'],
    ['sketch.error.faceNoBoundary', {}, '面の境界が選ばれていません。'],
    ['sketch.error.faceConstruction', {}, '構築線は面の境界に使えません。'],
    ['sketch.error.boundaryCurveMissing', { id: 'r1#4' }, '境界の曲線が見つかりません: r1#4'],
    ['sketch.error.boundaryElementMissing', { id: 'l1' }, '境界の要素が見つかりません: l1'],
    ['sketch.error.boundaryPointMissing', { id: 'p1' }, '境界の点が見つかりません: p1'],
    ['sketch.error.faceMixed', {}, '点と線を混ぜて面を張ることはできません。'],
    ['sketch.error.faceRepeatedPoint', {}, '同じ点が続いています。'],
    ['sketch.error.faceCollinear', {}, '選んだ点が一直線に並んでいるため、面を張れませんでした。3 点目を線から外してください。'],
    ['sketch.error.facePointsNotPlanar', {}, '選んだ点が同じ平面に乗っていません。'],
    ['sketch.error.faceLinesNotPlanar', {}, '選んだ線が同じ平面に乗っていません。'],
    ['sketch.error.faceSingleCurveOpen', {}, '1 本では閉じた形になりません。'],
    ['sketch.error.faceNotReturned', {}, '最後の端が最初の端に戻っていません。'],
    ['sketch.error.splineTooFewOpen', {}, 'スプラインには点が 2 個以上必要です。'],
    ['sketch.error.splineTooFewClosed', {}, '閉じたスプラインには点が 3 個以上必要です。'],
    ['sketch.error.splineTooMany', { maximum: '100' }, 'スプラインの点は 100 個以下にしてください。'],
    ['sketch.error.splineDuplicatePoint', {}, '同じ位置の点が続いているため、通過点のスプラインを作れません。点をずらしてください。'],
    ['sketch.error.sectionEmpty', {}, 'ソリッドと作図面が交わりません。作図面の位置を見直してください。'],
    ['sketch.error.projectionEmpty', {}, '投影しても線になりませんでした。作図面の向きを見直してください。'],
    ['partError.sketchState.needsWorkPlane', { label: label('toolbar.tool.rectangle') },
      '3D スケッチでは矩形を作れません。作図面を選んでから作ってください。'],
    ['partError.sketchState.needsWorkPlane', { label: label('sketch.label.intersection') },
      '3D スケッチでは交差を作れません。作図面を選んでから作ってください。'],
    ['partError.sketchGrid.axisCount', { label: label('math.palette.component.keyword1') }, '行の個数は 1 以上の整数にしてください。'],
    ['partError.sketchGrid.axisCount', { label: label('math.palette.component.keyword2') }, '列の個数は 1 以上の整数にしてください。'],
    ['partError.coordinate.notFinite', { label: label('numericInput.field.latitude') }, '緯度の値が数になっていません。'],
  ])('%s', (key, parameters, expected) => {
    expect(failureMessage({ key, parameters })).toBe(expected);
  });
});
