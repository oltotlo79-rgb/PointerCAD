/**
 * 外ねじの規格部品を指す図面の参照に、選んだ時の形の表し方が入る事(X-15h)。省いた形が呼び径の円柱だけで外ねじの段を持たない族
 * (カムフォロア・アジャスター・スタッド)も、外ねじの段を持つ族(六角ボルト)と同じに扱う。
 * 表し方を切り替えられる全部の族の確かめは partRepresentationReference.test.ts に在る。
 */
import {
  createCatalogItemSource, createStandardPartSource, PRODUCT_CATALOG_REGISTRY, type ComponentSource, type DrawingDimensionInstance,
  type DrawingSourceResolution,
} from '@pointercad/model';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { t } from '../i18n/t.js';
import { beginReferenceRepair, commitReferenceRepair } from '../solid/referenceRepair.js';
import { currentRepairSlots } from '../solid/referenceRepairContext.js';
import { ReferenceRepairSection } from '../solid/referenceRepairPanel.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { renderCurrentStore } from '../store/testing/renderCurrentStore.testSupport.js';
import { useAppStore } from '../store/useAppStore.js';
import {
  assemblyWith, dimensionOf, drawingWith, edgeTarget, openInStore, sourceOf, switched,
} from './assemblyDrawingReference.testSupport.js';

/** 省いた形が外ねじの段を持たない族。 */
const PLAIN_SHAFT_FAMILIES = ['cam-follower-stud-metric', 't-slot-adjuster', 't-slot-stud'] as const;
/** 形の表し方の欄を持つが、外ねじでない族(めねじ)。 */
const INTERNAL_THREAD_FAMILY = 't-slot-knurled-nut';

function catalogSource(familyId: string): ComponentSource {
  const family = PRODUCT_CATALOG_REGISTRY.loaded(familyId);
  const row = family?.rows[0];
  if (family === undefined || row === undefined) throw new Error(`族か行が無い: ${familyId}`);
  return createCatalogItemSource(family, row);
}

function onlyInstance(source: DrawingSourceResolution): DrawingDimensionInstance {
  const instances = source.dimensionInstances ?? [];
  expect(instances).toHaveLength(1);
  return instances[0];
}

beforeAll(async () => { await PRODUCT_CATALOG_REGISTRY.ensure([...PLAIN_SHAFT_FAMILIES, INTERNAL_THREAD_FAMILY]); });
beforeEach(resetTestStore);
afterEach(resetTestStore);

describe('外ねじの規格部品を指す図面の参照の表し方(X-15h)', () => {
  it.each(PLAIN_SHAFT_FAMILIES)('%s: 省いた形も実際の形も、選んだ時の表し方を参照に入れる', async (familyId) => {
    const simplified = assemblyWith(catalogSource(familyId));
    expect(edgeTarget(onlyInstance(await sourceOf(simplified))).threadRepresentation).toBe('simplified');
    expect(edgeTarget(onlyInstance(await sourceOf(switched(simplified, 'modeled')))).threadRepresentation).toBe('modeled');
  });

  it('六角ボルトは今までどおり外ねじの印つきで表し方を入れ、めねじの部品は表し方だけを入れる', async () => {
    const bolt = assemblyWith(createStandardPartSource('hexBolt', 'M8', { length: '40' }));
    for (const [document, form] of [[bolt, 'simplified'], [switched(bolt, 'modeled'), 'modeled']] as const) {
      const instance = onlyInstance(await sourceOf(document));
      expect(instance.threadRepresentation).toBe(form);
      expect(instance.representationSwitch?.()).toEqual({ differs: true, externalThread: true });
    }
    const nut = assemblyWith(catalogSource(INTERNAL_THREAD_FAMILY));
    for (const [document, form] of [[nut, 'simplified'], [switched(nut, 'modeled'), 'modeled']] as const) {
      const instance = onlyInstance(await sourceOf(document));
      expect(instance.representationSwitch?.()).toEqual({ differs: true, externalThread: false });
      expect(edgeTarget(instance).threadRepresentation).toBe(form);
    }
  });

  it.each(PLAIN_SHAFT_FAMILIES)('%s: 表し方を替えると見つからないと知らせ、選び直すと解ける', async (familyId) => {
    const simplified = assemblyWith(catalogSource(familyId));
    const before = await sourceOf(simplified), after = await sourceOf(switched(simplified, 'modeled'));
    const document = drawingWith(edgeTarget(onlyInstance(before)));
    expect(dimensionOf(document, before)).toMatchObject({ status: 'resolved', value: 20 });
    expect(dimensionOf(document, after)).toMatchObject({ status: 'unresolved', value: null, reason: 'target' });

    openInStore(document, after);
    const slot = currentRepairSlots(useAppStore.getState())[0];
    expect(slot.requiresReselection).toBe(true);
    expect(renderCurrentStore(ReferenceRepairSection)).toContain(t('propertyPanel.repair.threadReferenceMissing'));
    const session = beginReferenceRepair(slot.key);
    if (session === null) throw new Error('参照の修復を始められません');
    expect(session.candidates).toHaveLength(1);
    expect(commitReferenceRepair(session, session.candidates[0])).toBe('applied');
    const repaired = useAppStore.getState().drawing;
    if (repaired === null) throw new Error('図面なし');
    expect(repaired.dimensions[0].targets[0]).toMatchObject({ kind: 'subShape', threadRepresentation: 'modeled' });
    expect(dimensionOf(repaired, after)).toMatchObject({ status: 'resolved', value: 20 });
  });

  it('図面の元を解く間に開いている文書が替わったら、検査の支えは古い元を渡さずに失敗する', async () => {
    const document = assemblyWith(catalogSource(INTERNAL_THREAD_FAMILY));
    const pending = sourceOf(document);
    useAppStore.getState().openAssembly(document);
    await expect(pending).rejects.toThrow('開いている文書が替わりました');
  });

  it('表し方の欄が無い旧い参照は、部品の表し方を替えた後も今までどおり形の照合で解き、選び直しを求めない', async () => {
    const simplified = assemblyWith(catalogSource('cam-follower-stud-metric'));
    const { threadRepresentation, ...old } = edgeTarget(onlyInstance(await sourceOf(simplified)));
    expect(threadRepresentation).toBe('simplified');
    const after = await sourceOf(switched(simplified, 'modeled'));
    const document = drawingWith(old);
    expect(dimensionOf(document, after)).toMatchObject({ status: 'resolved', value: 20 });
    openInStore(document, after);
    expect(currentRepairSlots(useAppStore.getState())[0].requiresReselection).toBeUndefined();
  });
});
