import { describe, expect, it } from 'vitest';

import { RESIN_PIPE_FAMILY } from './resinPipeCatalog.js';
import { RESIN_PIPE_ORACLE } from './resinPipeOracle.fixture.js';

const family = RESIN_PIPE_FAMILY;

function printedDiameter(value: string): number {
  const diameter = /^φ([0-9]+)$/u.exec(value)?.[1];
  if (diameter === undefined) throw new Error('断面図の直径を読めない');
  return Number(diameter);
}

describe('資料2の樹脂管の製品行と独立の読み', () => {
  it('二つの行の外径・内径・材質・単位質量と切断可能長さが原表に一致する', () => {
    expect(family.rows.map((row) => row.key)).toEqual(RESIN_PIPE_ORACLE.rows.map((row) => row.key));
    const [min, max] = RESIN_PIPE_ORACLE.cutLength.split('〜').map(Number);
    expect(family.options.find((option) => option.key === 'length')).toMatchObject({ kind: 'lengthExpression', min, max });
    for (const expected of RESIN_PIPE_ORACLE.rows) {
      const row = family.rows.find((candidate) => candidate.key === expected.key);
      expect(row?.dims).toEqual({
        outerDiameter: printedDiameter(expected.outside),
        innerDiameter: printedDiameter(expected.inside),
        unitMassKgPerM: Number(expected.gramsPerMetre) / 1000,
      });
      expect(row?.materialLabel).toBe(expected.material);
      expect(row?.evidence.locator).toContain(`PDF ${RESIN_PIPE_ORACLE.page} 頁`);
    }
  });

  it('両方の管を実寸の円環で押し出し、切断長を体積と質量にも使う', () => {
    const [min, max] = RESIN_PIPE_ORACLE.cutLength.split('〜').map(Number);
    if (min === undefined || max === undefined) throw new Error('切り売りの範囲を読めない');
    for (const expected of RESIN_PIPE_ORACLE.rows) {
      const row = family.rows.find((candidate) => candidate.key === expected.key);
      if (row === undefined) throw new Error(expected.key);
      const outer = printedDiameter(expected.outside) / 2;
      const inner = printedDiameter(expected.inside) / 2;
      for (const length of [min, 600, max]) {
        const values = { length: String(length) };
        const part = family.build(row, values);
        if (part === null) throw new Error(`${row.key}: ${length}`);
        expect(part.sketches.flatMap((sketch) => sketch.features.flatMap((feature) =>
          feature.kind === 'arc' ? [feature.radius.value] : []))).toEqual([outer, outer, inner, inner]);
        expect(part.solids.map((feature) => feature.kind)).toEqual(['extrude', 'extrude', 'boolean']);
        expect(part.solids.flatMap((feature) => feature.kind === 'extrude' ? [feature.distance.value] : [])).toEqual([length, length]);
        const [stock, core, cut] = part.solids;
        expect(cut).toMatchObject({ operation: 'subtract', targetFeatureId: stock?.id, toolFeatureId: core?.id });
        expect(family.nominalVolume(row, values)).toBeCloseTo(Math.PI * (outer ** 2 - inner ** 2) * length, 6);
        expect(family.nominalMassG?.(row, values)).toBeCloseTo(Number(expected.gramsPerMetre) * length / 1000, 9);
      }
      for (const length of [min - 1, max + 1]) {
        expect(family.build(row, { length: String(length) })).toBeNull();
      }
    }
  });
});