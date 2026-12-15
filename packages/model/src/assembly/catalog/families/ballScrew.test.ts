import { describe, expect, it } from 'vitest';

import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import { buildCatalogItemPart, catalogItemRejection, createCatalogItemSource } from '../source.js';
import { BALL_SCREW_FAMILY } from './ballScrew.js';

const VALUES = { shaftDiameter: '20', shaftLength: '60*2', lead: '5', grooveDepth: '1', endMargin: '10',
  nutDiameter: '34', nutBore: '20.5', nutLength: '24', nutStart: '37' };

describe('P-14c ボールねじ（寸法指定）', () => {
  it('元入力を保存し、端を残した溝と同軸のナットへ復元する', async () => {
    await PRODUCT_CATALOG_REGISTRY.ensure(['ball-screw-specified']);
    expect(PRODUCT_CATALOG_REGISTRY.loaded('ball-screw-specified')).toBe(BALL_SCREW_FAMILY);
    const row = BALL_SCREW_FAMILY.rows[0];
    if (row === undefined) throw new Error('specified row is missing');
    expect(BALL_SCREW_FAMILY.options.every(({ defaultValue }) => defaultValue === '')).toBe(true);
    expect(row).toMatchObject({ verified: false, evidence: { reference: '' }, omitDefaultDensity: true });
    const source = createCatalogItemSource(BALL_SCREW_FAMILY, row, VALUES);
    expect(source.options).toEqual({ family: 'ball-screw-specified', item: 'specified', ...VALUES });
    const document = buildCatalogItemPart(source);
    expect(document?.name).toBe('ボールねじ（寸法指定）軸径20×全長60*2 リード5');
    const helix = document?.solids.find((feature) => feature.kind === 'spring');
    expect(helix).toMatchObject({ axis: { kind: 'world', axis: 'z' }, length: { value: 100 }, pitch: { value: 5 },
      turns: { value: 20 }, coilDiameter: { value: 20 }, wireDiameter: { value: 2 } });
    const cutter = document?.solids.find((feature) => feature.kind === 'transform');
    expect(cutter?.kind === 'transform' ? cutter.translation.map((value) => value.value) : null).toEqual([0, 0, 10]);
    const cylinders = document?.solids.flatMap((feature) => feature.kind === 'primitive' && feature.shape.kind === 'cylinder'
      ? [[feature.shape.radius.value, feature.shape.height.value]] : []);
    expect(cylinders).toEqual([[10, 120], [17, 24], [10.25, 24]]);
    expect(document?.solids.filter((feature) => feature.kind === 'boolean').map(({ operation }) => operation)).toEqual(['subtract', 'subtract']);
    expect(BALL_SCREW_FAMILY.nominalVolume(row, VALUES)).toBeNull();
  });

  it('溝の干渉、軸とのすき間なし、配置範囲外、巻数超過を同じ契約で断る', async () => {
    await PRODUCT_CATALOG_REGISTRY.ensure(['ball-screw-specified']);
    const row = BALL_SCREW_FAMILY.rows[0];
    if (row === undefined) throw new Error('specified row is missing');
    const allowed = { ...VALUES, lead: '1', grooveDepth: '0.2', shaftLength: '220' };
    expect(buildCatalogItemPart(createCatalogItemSource(BALL_SCREW_FAMILY, row, allowed))).not.toBeNull();
    const invalid = [
      [{ lead: '2' }, 'grooveDepth'], [{ endMargin: '0.5' }, 'endMargin'], [{ nutBore: '20' }, 'nutBore'],
      [{ endMargin: '1.00000001' }, 'endMargin'], [{ nutBore: '20.00000001' }, 'nutBore'],
      [{ nutStart: '100' }, 'nutStart'], [{ shaftLength: '220.01', lead: '1', grooveDepth: '0.2' }, 'shaftLength'],
    ] as const;
    for (const [change, field] of invalid) {
      const values = { ...VALUES, ...change };
      const source = createCatalogItemSource(BALL_SCREW_FAMILY, row, values);
      const rejection = catalogItemRejection(source);
      expect(rejection?.code).toBe('invalid-option-value');
      expect(rejection?.fields).toContain(field);
      expect(buildCatalogItemPart(source)).toBeNull();
      expect(BALL_SCREW_FAMILY.build(row, values)).toBeNull();
    }
  });
});
