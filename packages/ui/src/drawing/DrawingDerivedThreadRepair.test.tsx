import { useState } from 'react';
import type * as React from 'react';
import type { DrawingDocument } from '@pointercad/drawing';
import { createDrawingDocument } from '@pointercad/model';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { t } from '../i18n/t.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { renderCurrentStore } from '../store/testing/renderCurrentStore.testSupport.js';
import { useAppStore } from '../store/useAppStore.js';
import { DrawingDerivedThreadRepair } from './DrawingDerivedThreadRepair.js';
import type { DerivedThreadRepairOffer, DerivedThreadRepairPreview } from './derivedThreadReferenceEdit.js';
import { readDerivedThreadRepair } from './derivedThreadReferenceHost.js';

vi.mock('react', async importOriginal => {
  const actual = await importOriginal<typeof React>();
  return { ...actual, useState: vi.fn(actual.useState) };
});
vi.mock('./drawingFont.js', () => ({ drawingFont: {
  outline: () => ({ status: 'unloaded', subpaths: [], fillRule: 'nonzero', metrics: null, missingCharacters: [] }),
} }));
vi.mock('./derivedThreadReferenceHost.js', () => ({ readDerivedThreadRepair: vi.fn(), previewDerivedThreadRepair: vi.fn(),
  commitDerivedThreadRepair: vi.fn(), cancelDerivedThreadRepair: vi.fn() }));

beforeEach(resetTestStore);
afterEach(async () => {
  const actual = await vi.importActual<typeof React>('react');
  vi.mocked(useState).mockImplementation(actual.useState);
  resetTestStore();
});

/** 親図を開き終えた状態(preview あり・phase は ready)の窓を、指定した図面で描く。 */
async function renderOpened(change: (base: DrawingDocument) => DrawingDocument): Promise<string> {
  const actual = await vi.importActual<typeof React>('react');
  const drawing = change(createDrawingDocument('図面', { sourceRef: 'source', sourceKind: 'assembly', fileName: 'box.pcad',
    path: '', contentHash: '', importedAt: '' }));
  useAppStore.getState().openDrawing(drawing);
  useAppStore.setState({ drawingBusy: false, drawingResolution: { ok: false, message: '' } });
  const offer: DerivedThreadRepairOffer = { document: drawing, documentId: 'document', documentVersion: useAppStore.getState().documentVersion,
    plan: { viewId: 'section', parentViewId: 'front', parentViewIds: ['front'], targetIndices: [0], remainingCount: 1 } };
  const front = { id: 'front', name: 'front', kind: 'front' as const, position: [100, 100] as const, scale: 1,
    direction: [0, 1, 0] as const, xDir: [1, 0, 0] as const, showHidden: false, showCenterLines: false, layerId: 'layer-1' };
  const preview: DerivedThreadRepairPreview = { offer, plan: offer.plan, working: drawing,
    document: { ...drawing, views: [front] }, source: { bodyIds: [], center: [0, 0, 0], dimensionInstances: [] },
    projection: { ok: true, views: [{ viewId: 'front', name: 'front', position: [100, 100], scale: 1,
      visible: [], hidden: [], cuttingCurves: [] }], failures: [], cancelled: false } };
  vi.mocked(readDerivedThreadRepair).mockReturnValue(offer);
  vi.mocked(useState).mockImplementation((initial?: unknown) => {
    const real = actual.useState(initial);
    return initial === null ? [preview, real[1]] : initial === 'idle' ? ['ready', real[1]] : real;
  });
  return renderCurrentStore(DrawingDerivedThreadRepair);
}

it('図を作れない時は、理由と次にできる事を知らせとして出し、やめる釦を残す', async () => {
  const color = await renderOpened(base => ({ ...base,
    layers: base.layers.map(layer => layer.id === 'layer-7' ? { ...layer, color: 'rgb(0, 0, 0)' } : layer) }));
  expect(color).toContain(`<p role="alert">${t('drawing.threadRepair.undrawable')}</p>`);
  expect(color).not.toContain('<svg');
  expect(color).toContain(t('drawing.threadRepair.cancel'));
  const paper = await renderOpened(base => ({ ...base, sheet: { ...base.sheet, paperSizeId: 'unknown-paper' } }));
  expect(paper).toContain(`<p role="alert">${t('drawing.threadRepair.paperUnsupported')}</p>`);
  expect(paper).not.toContain('<svg');
  expect(paper).toContain(t('drawing.threadRepair.cancel'));
});

it('図を作れる時は、今までどおり図と選んだ数を出し、知らせは出さない', async () => {
  const html = await renderOpened(base => base);
  expect(html).toContain('<svg');
  expect(html).toContain(t('drawing.threadRepair.picked').replace('{count}', '0').replace('{total}', '1'));
  expect(html).not.toContain('role="alert"');
});
