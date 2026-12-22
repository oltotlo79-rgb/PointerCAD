/**
 * 安全柵の足のアジャスター(X-15f): 柵を置く時、足のアジャスターのおねじの形は設定「ねじ山の形(置く時)」に従う(選ぶ窓で置く時と同じ
 * `withPlacementRepresentation`)。設定が実際の形なら欄に実際の形を書き、省いた形なら欄を書かない(欄より前の保存と同じ)。
 * 足の板(ねじ山の無い族)は設定によらず欄を持たない。
 */
import { createAssemblyDocument, EMPTY_PART_LIBRARY, PRODUCT_CATALOG_REGISTRY, type ThreadRepresentation } from '@pointercad/model';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { FENCE_FOOT_FAMILIES, FENCE_PANEL_FAMILY, INITIAL_SAFETY_FENCE, safetyFenceView } from './safetyFenceInput.js';
import { placeSafetyFence } from './safetyFencePlacement.js';

const POST = { kind: 'catalogItem', familyId: 't-slot-frame-series', itemKey: 's6-20x20', values: {} } as const;
const SQUARE = ['0 0', '600 0', '600 400', '0 400'].join('\n');

function firstRow(familyId: string): string {
  const row = PRODUCT_CATALOG_REGISTRY.loaded(familyId)?.rows[0];
  if (row === undefined) throw new Error(`${familyId} が読めません`);
  return row.key;
}

beforeAll(async () => {
  await PRODUCT_CATALOG_REGISTRY.ensure(['t-slot-frame-series', FENCE_PANEL_FAMILY, FENCE_FOOT_FAMILIES.base, FENCE_FOOT_FAMILIES.adjuster]);
});
beforeEach(resetTestStore);

/** 足の種類と設定で柵を置き、置いた足の部品の保存の欄を返す。 */
function placedFeetOptions(footKind: 'adjuster' | 'base', setting: ThreadRepresentation): readonly Readonly<Record<string, string>>[] {
  const familyId = FENCE_FOOT_FAMILIES[footKind];
  const pad = PRODUCT_CATALOG_REGISTRY.loaded(familyId)?.rows[0]?.dims.padThickness ?? 0;
  const view = safetyFenceView({ ...INITIAL_SAFETY_FENCE, pointsText: SQUARE, height: '600', railHeights: '100, 500',
    panelItemKey: firstRow(FENCE_PANEL_FAMILY), footKind, footItemKey: firstRow(familyId), footHeight: String(pad + 20) }, POST);
  if (view.kind !== 'ready') throw new Error(view.kind === 'error' ? view.message : view.kind);
  useAppStore.getState().setDisplaySettings({ ...useAppStore.getState().displaySettings, placementThreadRepresentation: setting });
  useAppStore.getState().openAssembly(createAssemblyDocument('柵'), EMPTY_PART_LIBRARY);
  const placed = placeSafetyFence(view.request);
  if (!placed.ok) throw new Error(placed.reason);
  return (useAppStore.getState().assembly?.components ?? []).flatMap(({ source }) =>
    source.kind === 'standardPart' && source.options.family === familyId ? [source.options] : []);
}

describe('安全柵の足のねじ山の形(X-15f)', () => {
  it('設定が実際の形なら、足のアジャスターは全部、欄に実際の形を書く', () => {
    const feet = placedFeetOptions('adjuster', 'modeled');
    expect(feet).toHaveLength(4);
    for (const options of feet) expect(options.representation).toBe('modeled');
  });

  it('設定が省いた形なら、足のアジャスターは欄を書かない(欄より前の保存と同じ)', () => {
    const feet = placedFeetOptions('adjuster', 'simplified');
    expect(feet).toHaveLength(4);
    for (const options of feet) expect(options.representation).toBeUndefined();
  });

  it('足の板はねじ山の無い族なので、設定が実際の形でも欄を書かない', () => {
    const feet = placedFeetOptions('base', 'modeled');
    expect(feet).toHaveLength(4);
    for (const options of feet) expect(options.representation).toBeUndefined();
  });
});
