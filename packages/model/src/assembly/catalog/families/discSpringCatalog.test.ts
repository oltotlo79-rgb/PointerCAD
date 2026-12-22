import { describe, expect, it } from 'vitest';

import { discSpringSection } from '../profiles/discSpring.js';
import { createCatalogRegistry } from '../registry.js';
import { P13_CATALOG_FAMILIES } from '../registry/p13.js';
import { createCatalogItemSource } from '../source.js';
import { DISC_SPRING_CATALOG_FAMILY } from './discSpringCatalog.js';

const DIMENSION_KEYS = ['innerDiameter', 'outerDiameter', 'thickness', 'effectiveHeight', 'freeHeight'] as const;

describe('Catalog disc springs', () => {
  it('keeps the 82 independently admitted models and all five dimension columns', async () => {
    const registry = createCatalogRegistry(P13_CATALOG_FAMILIES);
    await registry.ensure(['disc-spring-catalog']);
    const family = registry.loaded('disc-spring-catalog');
    expect(family).toBe(DISC_SPRING_CATALOG_FAMILY);
    const rows = DISC_SPRING_CATALOG_FAMILY.rows.filter(row => row.key !== 'disc-spring-011');
    expect(rows).toHaveLength(82);
    expect(new Set(rows.map(row => row.key)).size).toBe(82);
    expect(rows[0]).toMatchObject({
      key: 'disc-spring-002', size: 'd3.2 × D6 × t0.3 × h0.15 × Ho0.45 mm',
      dims: { innerDiameter: 3.2, outerDiameter: 6, thickness: 0.3, effectiveHeight: 0.15, freeHeight: 0.45 },
    });
    expect(rows.at(-1)).toMatchObject({
      key: 'disc-spring-136', size: 'd127 × D250 × t16 × h5.8 × Ho21.8 mm',
      dims: { innerDiameter: 127, outerDiameter: 250, thickness: 16, effectiveHeight: 5.8, freeHeight: 21.8 },
    });
    expect(DISC_SPRING_CATALOG_FAMILY.partName(rows[0], {})).toBe('皿ばね d3.2 × D6 × t0.3 × h0.15 × Ho0.45 mm');
    expect(createCatalogItemSource(DISC_SPRING_CATALOG_FAMILY, rows[0])).toMatchObject({
      catalog: 'catalogItem', size: 'd3.2 × D6 × t0.3 × h0.15 × Ho0.45 mm', options: { family: 'disc-spring-catalog', item: 'disc-spring-002' },
    });
    expect(rows.every(row => DIMENSION_KEYS.every(key => Number.isFinite(row.dims[key])))).toBe(true);
  });

  it('adds only the one independently matched nominal size', async () => {
    const registry = createCatalogRegistry(P13_CATALOG_FAMILIES);
    await registry.ensure(['disc-spring-catalog']);
    const family = registry.loaded('disc-spring-catalog');
    expect(family).toBe(DISC_SPRING_CATALOG_FAMILY);
    const rows = DISC_SPRING_CATALOG_FAMILY.rows;
    expect(rows).toHaveLength(83);
    expect(new Set(rows.map(row => row.key)).size).toBe(83);
    expect(rows.find(row => row.key === 'disc-spring-011')).toMatchObject({
      dims: { innerDiameter: 5.2, outerDiameter: 12, thickness: 0.4, effectiveHeight: 0.4, freeHeight: 0.8 },
    });
  });

  it('preserves the exact diameter and axial bounds without substituting effective height for plate geometry', () => {
    const { innerDiameter, outerDiameter, thickness, effectiveHeight, freeHeight } =
      { innerDiameter: 3.2, outerDiameter: 6, thickness: 0.2, effectiveHeight: 0.2, freeHeight: 0.4 };
    const dimensions = { innerDiameter, outerDiameter, thickness, effectiveHeight, freeHeight };
    const section = discSpringSection(dimensions);
    expect(section).not.toBeNull();
    if (section === null) throw new Error('Expected the first recorded model to have a section');
    const radial = section.map(([radius]) => 2 * radius);
    const axial = section.map(([, height]) => height);
    expect(Math.min(...radial)).toBe(innerDiameter);
    expect(Math.max(...radial)).toBe(outerDiameter);
    expect(Math.min(...axial)).toBe(0);
    expect(Math.max(...axial)).toBe(freeHeight);
    const [innerLower, outerLower, outerUpper] = section;
    const run = outerLower[0] - innerLower[0];
    const rise = outerLower[1] - innerLower[1];
    const radialWall = outerUpper[0] - outerLower[0];
    const axialWall = outerUpper[1] - outerLower[1];
    expect(Math.abs(run * axialWall - rise * radialWall) / Math.hypot(run, rise)).toBeCloseTo(thickness, 12);
    expect(innerLower[1]).not.toBe(effectiveHeight);
    expect(discSpringSection({ ...dimensions, outerDiameter: innerDiameter })).toBeNull();
    expect(discSpringSection({ ...dimensions, freeHeight: thickness })).toBeNull();
    expect(discSpringSection({ ...dimensions, effectiveHeight: NaN })).toBeNull();
  });
});
