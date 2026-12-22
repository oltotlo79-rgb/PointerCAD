import { describe, expect, it } from 'vitest';
import { functionPlotStopped, functionPlotWorkerFailure } from './functionPlotFailure.js';

describe('関数作図の計算が期限内に答えなかった理由', () => {
  it.each(['curve', 'surface', 'implicitCurve', 'implicitSurface'] as const)(
    '%s: 始まらなかった時と、始まった後に期限を過ぎた時を別の鍵にする', kind => {
      expect(functionPlotWorkerFailure(kind, { status: 'deadline', unstarted: true }).text)
        .toEqual({ key: 'math.notStarted', parameters: {} });
      expect(functionPlotWorkerFailure(kind, { status: 'deadline' }).text).toEqual(functionPlotStopped(kind, 'deadline').text);
    });
});
