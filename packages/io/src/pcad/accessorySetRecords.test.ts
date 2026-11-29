import { expressionValueFromNumber } from '@pointercad/expression';
import {
  accessoryCandidates, addComponent, applyAccessorySet, createAssemblyDocument, createCatalogItemSource, createComponentFor, PRODUCT_CATALOG_REGISTRY,
  syncAccessorySets,
  type AssemblyDocument,
} from '@pointercad/model';
import { beforeAll, describe, expect, it } from 'vitest';

import { readAssemblyDocument, writeAssemblyDocument } from './assemblyJson.js';

const SAVED_AT = '2026-11-19T00:00:00.000Z';
const registry = PRODUCT_CATALOG_REGISTRY;

beforeAll(async () => {
  await registry.ensure(['t-slot-frame-s6', 't-slot-frame-s10', 't-slot-frame-cap', 'pipe-frame', 'pipe-frame-cap']);
});

/** 溝幅 6 の 20×20 を長さ 1000 で 1 本置いた文書。 */
function plainDocument(familyId = 't-slot-frame-s6', itemKey = 's6-20x20', values: Readonly<Record<string, string>> = { length: '1000' }):
{ readonly document: AssemblyDocument; readonly hostId: string } {
  const family = registry.loaded(familyId);
  const row = family?.rows.find((candidate) => candidate.key === itemKey);
  if (family === undefined || row === undefined) throw new Error('frame family not loaded');
  const empty = createAssemblyDocument('accessory-records');
  const host = createComponentFor(empty, createCatalogItemSource(family, row, values), { partName: 'host',
    placement: { position: [expressionValueFromNumber(0), expressionValueFromNumber(0), expressionValueFromNumber(0)], rotation: [0, 0, 0, 1] } });
  return { document: addComponent(empty, host), hostId: host.id };
}

function withCaps(): AssemblyDocument {
  const { document, hostId } = plainDocument();
  const applied = applyAccessorySet(document, hostId, 'frame-end-caps', { ends: 'both', endReference: 'overall', itemKey: 's6-20x20' }, registry);
  if (!applied.ok) throw new Error(applied.reason);
  return applied.value.document;
}

describe('付属の組の記録の保存(版 23 の V-b)', () => {
  it('記録の無い文書は欄を書かず、版も上げない', () => {
    const text = writeAssemblyDocument(plainDocument().document, { savedAt: SAVED_AT });
    expect(text).not.toContain('accessorySets');
    expect((JSON.parse(text) as { readonly schema: number }).schema).toBe(plainDocument().document.schemaVersion);
  });

  it('記録は往復で同じに戻り、書き直しは同じ文になる', () => {
    const document = withCaps();
    const text = writeAssemblyDocument(document, { savedAt: SAVED_AT });
    const read = readAssemblyDocument(text);
    if (!read.ok) throw new Error('read refused');
    expect(read.document.accessorySets).toEqual(document.accessorySets);
    expect(read.document.schemaVersion).toBe(23);
    expect(writeAssemblyDocument(read.document, { savedAt: SAVED_AT })).toBe(text);
  });

  it.each([
    ['t-slot-frame-s6', 's6-40x60-t2s3', 's6-60x40'],
    ['t-slot-frame-s10', 's10-45x60-t1s1', 's10-60x45-lock'],
  ])('輪郭指定の既存支持材%sのキャップを選び、実配置と保存復元を保つ', (familyId, hostKey, capKey) => {
    const { document, hostId } = plainDocument(familyId, hostKey);
    const options = accessoryCandidates(document, hostId, 'frame-end-caps', registry);
    if (!options.ok) throw new Error(options.reason);
    expect(options.value.map(({ itemKey, thicknessMm, quarterTurn }) => [itemKey, thicknessMm, quarterTurn]))
      .toEqual([[capKey, 3, 1]]);
    const result = applyAccessorySet(document, hostId, 'frame-end-caps',
      { ends: 'both', endReference: 'overall', itemKey: capKey }, registry);
    if (!result.ok) throw new Error(result.reason);
    expect(result.value.document.components.map(({ placement }) => placement.position[2].value)).toEqual([3, 0, 997]);
    const text = writeAssemblyDocument(result.value.document, { savedAt: SAVED_AT });
    const read = readAssemblyDocument(text);
    if (!read.ok) throw new Error('read refused');
    expect(read.document.schemaVersion).toBe(23);
    expect(read.document.accessorySets?.[0]?.choices.itemKey).toBe(capKey);
    expect(read.document.components[0]?.source).toMatchObject({ kind: 'standardPart', options: { length: '994' } });
    expect(read.document.components.slice(1).map(({ source }) => source))
      .toEqual(result.value.document.components.slice(1).map(({ source }) => source));
    expect(writeAssemblyDocument(read.document, { savedAt: SAVED_AT })).toBe(text);
  });

  it('版 22 では書かず、版 22 のファイルに欄があれば読まない', () => {
    const document = withCaps();
    expect(() => writeAssemblyDocument({ ...document, schemaVersion: 22 }, { savedAt: SAVED_AT })).toThrow(RangeError);
    const text = writeAssemblyDocument(document, { savedAt: SAVED_AT });
    const older = text.replace('"schema": 23', '"schema": 22').replace('"schemaVersion": 23', '"schemaVersion": 22');
    expect(readAssemblyDocument(older).ok).toBe(false);
  });

  it('ボルトの座金とナットの組の記録(役目と締め付ける厚さ・ばね座金の欄)も往復し、欄の値が正でない時は読まない', () => {
    const parsed = JSON.parse(writeAssemblyDocument(withCaps(), { savedAt: SAVED_AT })) as {
      document: { accessorySets: { setId: string; accessories: { componentId: string; role: string }[]; choices: Record<string, unknown> }[] } };
    const record = parsed.document.accessorySets[0];
    if (record === undefined) throw new Error('record missing');
    record.setId = 'bolt-washer-nut';
    record.accessories = record.accessories.map((item, index) => ({ ...item, role: index === 0 ? 'headWasher' : 'nut' }));
    record.choices = { ends: 'both', endReference: 'member', itemKey: 'M8', gripMm: 12.5, springWasher: true };
    const text = JSON.stringify(parsed, null, 2) + String.fromCharCode(10);
    const read = readAssemblyDocument(text);
    if (!read.ok) throw new Error('read refused');
    expect(read.document.accessorySets?.[0]?.choices).toEqual({ ends: 'both', endReference: 'member', itemKey: 'M8', gripMm: 12.5, springWasher: true });
    expect(writeAssemblyDocument(read.document, { savedAt: SAVED_AT })).toBe(text);
    record.choices = { ...record.choices, gripMm: -1 };
    expect(readAssemblyDocument(JSON.stringify(parsed, null, 2) + String.fromCharCode(10)).ok).toBe(false);
  });

  it('付属が空・役目や端が知らない値・id が重なる記録は読まない', () => {
    const text = writeAssemblyDocument(withCaps(), { savedAt: SAVED_AT });
    expect(readAssemblyDocument(text.replace(/"accessories": \[[^\]]*\]/u, '"accessories": []')).ok).toBe(false);
    expect(readAssemblyDocument(text.replace('"role": "startCap"', '"role": "middle"')).ok).toBe(false);
    expect(readAssemblyDocument(text.replace('"ends": "both"', '"ends": "all"')).ok).toBe(false);
    const parsed = JSON.parse(text) as { document: { accessorySets: unknown[] } };
    parsed.document.accessorySets = [parsed.document.accessorySets[0], parsed.document.accessorySets[0]];
    expect(readAssemblyDocument(JSON.stringify(parsed, null, 2) + String.fromCharCode(10)).ok).toBe(false);
  });
});

describe('Published straight pipe frame end caps', () => {
  const cases = [
    { host: 'pipe-28-standard', cap: 'p28-end-cap-q28x28x3-mix', count: 3, thickness: 3, reference: 'member', input: '91', member: '91', z: [0, -3, 91] },
    { host: 'pipe-28-standard', cap: 'p28-insert-cap-q28x28x3-mix', count: 3, thickness: 3, reference: 'overall', input: '97', member: '91', z: [3, 0, 94] },
    { host: 'pipe-43-standard', cap: 'p43-end-cap-q43x43x3-mix', count: 1, thickness: 3, reference: 'member', input: '100', member: '100', z: [0, -3, 100] },
    { host: 'pipe-28-standard', cap: 'p28-end-cap-r29.4x3-mix', count: 3, thickness: 3, reference: 'member', input: '91', member: '91', z: [0, -3, 91] },
    { host: 'pipe-53-standard', cap: 'p53-end-cap-r55x5-al-dc', count: 1, thickness: 5, reference: 'overall', input: '110', member: '100', z: [5, 0, 105] },
  ] as const;

  it.each(cases)('preserves the chosen $cap across placement and reopening', ({ host, cap, count, thickness, reference, input, member, z }) => {
    const { document, hostId } = plainDocument('pipe-frame', host, { length: input });
    const candidates = accessoryCandidates(document, hostId, 'frame-end-caps', registry);
    if (!candidates.ok) throw new Error(candidates.reason);
    expect(candidates.value).toHaveLength(count);
    expect(candidates.value).toContainEqual(expect.objectContaining({ familyId: 'pipe-frame-cap', itemKey: cap, thicknessMm: thickness }));
    const choices = { ends: 'both', endReference: reference, itemKey: cap } as const;
    const applied = applyAccessorySet(document, hostId, 'frame-end-caps', choices, registry);
    if (!applied.ok) throw new Error(applied.reason);
    const bytes = writeAssemblyDocument(applied.value.document, { savedAt: SAVED_AT });
    const read = readAssemblyDocument(bytes);
    if (!read.ok) throw new Error('read refused');
    const [body, ...caps] = read.document.components;
    expect(body?.source).toMatchObject({ catalog: 'catalogItem', options: { family: 'pipe-frame', item: host, length: member } });
    expect(caps).toHaveLength(2);
    for (const { source } of caps) {
      expect(source).toEqual(expect.objectContaining({ catalog: 'catalogItem', options: { family: 'pipe-frame-cap', item: cap } }));
    }
    expect(read.document.components.map(({ placement }) => placement.position.map(({ value }) => value))).toEqual(z.map((value) => [0, 0, value]));
    expect(read.document.accessorySets?.[0]).toMatchObject({
      setId: 'frame-end-caps', hostComponentId: hostId, choices, accessories: [{ role: 'startCap' }, { role: 'endCap' }],
    });
    const synced = syncAccessorySets(read.document, registry);
    if (!synced.ok) throw new Error(synced.reason);
    expect(writeAssemblyDocument(synced.document, { savedAt: SAVED_AT })).toBe(bytes);
  });

  it('withholds flat caps from an oblique cut, while retaining the standard straight host', () => {
    const { document, hostId } = plainDocument('pipe-frame', 'pipe-28-standard', { length: '100', startMiter: 'x+' });
    expect(accessoryCandidates(document, hostId, 'frame-end-caps', registry)).toEqual({ ok: false, reason: 'notFrame' });
  });
});
