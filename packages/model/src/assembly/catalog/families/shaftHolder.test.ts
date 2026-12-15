import { describe, expect, it } from 'vitest';

import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import { buildCatalogItemPart, catalogItemRejection, createCatalogItemSource } from '../source.js';
import { SHAFT_HOLDER_FAMILY } from './shaftHolder.js';

const VALUES = { width: '64', depth: '24', height: '36', shaftDiameter: '10+6', mountDiameter: '6', mountSpacing: '44' };

describe('P-14b シャフトホルダー（寸法指定）', () => {
  it('登録口から元入力を保存し、軸向きと取付穴の向き、取付基準を形に戻す', async () => {
    await PRODUCT_CATALOG_REGISTRY.ensure(['shaft-holder-specified']);
    expect(PRODUCT_CATALOG_REGISTRY.loaded('shaft-holder-specified')).toBe(SHAFT_HOLDER_FAMILY);
    const row = SHAFT_HOLDER_FAMILY.rows[0];
    if (row === undefined) throw new Error('specified row is missing');
    expect(SHAFT_HOLDER_FAMILY.options.map((spec) => spec.defaultValue)).toEqual(['', '', '', '', '', '']);
    expect(row).toMatchObject({ verified: false, evidence: { reference: '' }, omitDefaultDensity: true });
    const source = createCatalogItemSource(SHAFT_HOLDER_FAMILY, row, VALUES);
    expect(source.options).toEqual({ family: 'shaft-holder-specified', item: 'specified', ...VALUES });
    const document = buildCatalogItemPart(source);
    expect(document?.name).toBe('シャフトホルダー（寸法指定）軸径10+6 幅64×奥行24×高さ36');
    const holes = document?.solids.flatMap((feature) => feature.kind === 'primitive' && feature.shape.kind === 'cylinder'
      ? [[feature.axis, feature.shape.radius.value, feature.shape.height.value]] : []);
    expect(holes).toEqual([
      [{ kind: 'world', axis: 'y' }, 8, 24], [{ kind: 'world', axis: 'z' }, 3, 36], [{ kind: 'world', axis: 'z' }, 3, 36],
    ]);
    const moved = document?.solids.at(-1);
    expect(moved?.kind === 'transform' ? moved.translation.map((value) => value.value) : null).toEqual([-32, -12, 0]);
    expect(SHAFT_HOLDER_FAMILY.nominalVolume(row, VALUES)).toBeCloseTo(64 * 24 * 36 - Math.PI * (8 ** 2 * 24 + 2 * 3 ** 2 * 36), 9);
  });

  it('断面に出る穴、取付穴との干渉、外縁に出る穴を理由つきで断る', async () => {
    await PRODUCT_CATALOG_REGISTRY.ensure(['shaft-holder-specified']);
    const row = SHAFT_HOLDER_FAMILY.rows[0];
    if (row === undefined) throw new Error('specified row is missing');
    const invalid = [
      [{ shaftDiameter: '36' }, 'shaftDiameter'], [{ mountSpacing: '20' }, 'mountSpacing'],
      [{ mountSpacing: '58' }, 'mountSpacing'], [{ mountDiameter: '24' }, 'mountDiameter'], [{ depth: '' }, 'depth'],
      [{ mountSpacing: '22.00000001' }, 'mountSpacing'], [{ mountSpacing: '57.99999999' }, 'mountSpacing'],
    ] as const;
    for (const [change, field] of invalid) {
      const values = { ...VALUES, ...change };
      const source = createCatalogItemSource(SHAFT_HOLDER_FAMILY, row, values);
      const rejection = catalogItemRejection(source);
      expect(rejection?.code).toBe('invalid-option-value');
      expect(rejection?.fields).toContain(field);
      expect(buildCatalogItemPart(source)).toBeNull();
      expect(SHAFT_HOLDER_FAMILY.build(row, values)).toBeNull();
    }
  });
});
