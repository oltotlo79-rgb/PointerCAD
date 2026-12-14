/**
 * ねじの細線を出せない形がある時の知らせ(S-03 の「出せない形は理由を出す」)。
 *
 * 図の解決の結果を手で置き、状態欄(DrawingStatusBar)に drawing.thread.omitted の文が出るかを見る。
 * 数を作る所は model の threadOmitted.test.ts が見る。
 */
import { createDrawingDocument, type ResolvedDrawingView } from '@pointercad/model';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { t } from '../i18n/t.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { renderCurrentStore } from '../store/testing/renderCurrentStore.testSupport.js';
import { useAppStore } from '../store/useAppStore.js';
import { DrawingStatusBar } from './DrawingWorkspace.js';

const NOTICE = t('drawing.thread.omitted');

function resolvedView(id: string, threadOmitted?: number): ResolvedDrawingView {
  return { viewId: id, name: id, position: [100, 100], scale: 1, visible: [], hidden: [], cuttingCurves: [],
    ...(threadOmitted === undefined ? {} : { threadOmitted }) };
}

function show(views: ResolvedDrawingView[], busy = false): number {
  const document = createDrawingDocument('ねじ', { sourceRef: 'source', sourceKind: 'part', fileName: 'screw.pcad',
    path: '', contentHash: 'hash', importedAt: '' });
  useAppStore.getState().openDrawing(document);
  useAppStore.setState({ drawingBusy: busy, drawingResolution: { ok: true, document,
    projection: { ok: true, views, failures: [], cancelled: false }, dimensions: [], unresolvedCount: 0, sourceChangedExternally: false } });
  return renderCurrentStore(DrawingStatusBar).split(NOTICE).length - 1;
}

beforeEach(resetTestStore);
afterEach(resetTestStore);

describe('ねじの細線を出せない形の知らせ(S-03)', () => {
  it('知らせの文が在る', () => {
    expect(NOTICE).not.toBe('drawing.thread.omitted');
    expect(NOTICE.length).toBeGreaterThan(0);
  });

  it('どの図にも出せない形が無ければ、知らせを出さない', () => {
    expect(show([resolvedView('front'), resolvedView('top')])).toBe(0);
  });

  it('1 つの図に出せない形が在れば、知らせを 1 回出す', () => {
    expect(show([resolvedView('front'), resolvedView('top', 1)])).toBe(1);
  });

  it('2 つの図に出せない形が在っても、知らせは 1 回', () => {
    expect(show([resolvedView('front', 2), resolvedView('top', 1)])).toBe(1);
  });

  it('計算の途中は、前の結果の知らせを出さない', () => {
    expect(show([resolvedView('front', 1)], true)).toBe(0);
  });
});
