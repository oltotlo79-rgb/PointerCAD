import { createEmptyPartDocument, recomputeSheetFlat, resolveSheetFlatOutline } from '@pointercad/model';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import sheetMetalMessages from '../i18n/ja/sheetMetal.json';
import { t } from '../i18n/t.js';
import { createSheetOutputComputer, type SheetOutputRequest } from './sheetOutputComputer.js';
import type {
  AssemblyKernelBridge, ResolvedCurve, ResolvedSheetBody, SheetFlatGeometry, SheetFlatResult,
} from '@pointercad/model';
import type * as ImportedModelTypes from '@pointercad/model';

/**
 * 板金の展開 DXF の書き出しで、曲げ線と DXF の要素の断りが鍵の文になる事(L-11: 断りの文を鍵と値へ移した所)。
 * 計算部を要る 2 つ(展開の再計算・展開の輪郭)だけを差し替え、曲げ線と DXF の要素は model の実物で作る。
 */
vi.mock('@pointercad/model', async (importOriginal) => {
  const actual = await importOriginal<typeof ImportedModelTypes>();
  return { ...actual, recomputeSheetFlat: vi.fn(), resolveSheetFlatOutline: vi.fn() };
});

const releasePart = vi.fn(() => Promise.resolve());
const bridge = { releasePart } as unknown as AssemblyKernelBridge;
const request: SheetOutputRequest = {
  document: createEmptyPartDocument(), sheet: {} as unknown as ResolvedSheetBody,
  definition: { sourceFeatureId: 'sheet-1', fixedPanelId: 'panel-1', seamConnectionIds: [] },
  importedShapes: new Map<string, Uint8Array>(), format: 'flatDxf', requestId: 'failure-text',
};
const panel = { id: 'panel-1', normal: [0, 0, 1] as const, outer: [], holes: [] };

function flat(geometry: SheetFlatGeometry): SheetFlatResult {
  return { ok: true, bodyKey: 'flat-body', geometry } as unknown as SheetFlatResult;
}
function outline(curves: readonly ResolvedCurve[]): Awaited<ReturnType<typeof resolveSheetFlatOutline>> {
  return { ok: true, value: { loops: curves.length === 0 ? [] : [{ kind: 'outer', curves }], toleranceMm: 0.01 } };
}

beforeEach(() => {
  releasePart.mockClear();
  vi.mocked(recomputeSheetFlat).mockReset();
  vi.mocked(resolveSheetFlatOutline).mockReset();
});

describe('展開 DXF の書き出しの断り(鍵 → 文)', () => {
  it('曲げ中心線の長さが 0 の時は sheetMetal.flatBendLineLength の文で断り、作業の形を手放す', async () => {
    vi.mocked(recomputeSheetFlat).mockResolvedValue(flat({ thickness: 1, fixedPanelId: 'panel-1', panels: [], joins: [],
      bends: [{ id: 'bend-1', panel, from: [5, 0, 0], to: [5, 0, 0], angle: 90, radius: 1, allowance: 0 }] }));
    vi.mocked(resolveSheetFlatOutline).mockResolvedValue(outline([]));
    const compute = createSheetOutputComputer(bridge, () => false);
    const failure = await compute(request, () => false).then(() => null, (error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe(sheetMetalMessages['sheetMetal.flatBendLineLength']);
    expect(t('sheetMetal.flatBendLineLength')).toBe(sheetMetalMessages['sheetMetal.flatBendLineLength']);
    expect(releasePart).toHaveBeenCalledWith('sheet-export:failure-text');
  });

  it('精密断面以外の曲線(スプライン)は sheetMetal.flatDxfCurveKind の文で断る', async () => {
    vi.mocked(recomputeSheetFlat).mockResolvedValue(flat({ thickness: 1, fixedPanelId: 'panel-1', panels: [], joins: [], bends: [] }));
    vi.mocked(resolveSheetFlatOutline).mockResolvedValue(outline([{ kind: 'spline', featureId: 'curve-1', mode: 'interpolate',
      points: [[0, 0, 0], [5, 5, 0], [10, 0, 0]], closed: false }]));
    const compute = createSheetOutputComputer(bridge, () => false);
    const failure = await compute(request, () => false).then(() => null, (error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe(sheetMetalMessages['sheetMetal.flatDxfCurveKind']);
    expect(t('sheetMetal.flatDxfCurveKind')).toBe(sheetMetalMessages['sheetMetal.flatDxfCurveKind']);
    expect(releasePart).toHaveBeenCalledOnce();
  });
});
