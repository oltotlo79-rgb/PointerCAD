// 規格資料の出典は規格番号と一般名で照合する。
/**
 * P-14 軸用カラー(寸法を指定して作る汎用の形): 規格の行を名乗らない事、指定の欄、形が成り立つ条件、形と体積、保存の形の検査。
 * 表を持たない族なので、照合の fixture は無い(オイルシールの族の検査 oilSeal.test.ts と同じ形)。
 */
import { describe, expect, it } from 'vitest';

import { createCatalogItemSource } from '../source.js';
import { SHAFT_COLLAR_FAMILY } from './shaftCollar.js';

const ROWS = SHAFT_COLLAR_FAMILY.rows;
const DEFAULTS = { innerDiameter: '20', outerDiameter: '40', width: '15' };
const ring = (inner: number, outer: number, width: number): number => Math.PI * ((outer / 2) ** 2 - (inner / 2) ** 2) * width;

describe('P-14 軸用カラー(寸法指定)', () => {
  it('族の版と指定の欄を凍結し、行は寸法指定の 1 行だけで、規格・資料の値を名乗らず、質量は鋼の概算', () => {
    expect([SHAFT_COLLAR_FAMILY.id, SHAFT_COLLAR_FAMILY.kindKey, SHAFT_COLLAR_FAMILY.catalogRevision,
      SHAFT_COLLAR_FAMILY.generatorRevision, SHAFT_COLLAR_FAMILY.diagram, SHAFT_COLLAR_FAMILY.stock]).toEqual(['shaft-collar-specified',
      'catalog.mechanical.kind.shaftCollar', 'shaft-collar-specified-2026-12-r1', 'bush-1', 'shaftCollar', 'count']);
    expect(SHAFT_COLLAR_FAMILY.options.map((spec) => [spec.key, spec.kind, spec.labelKey, spec.min, spec.max, spec.defaultValue])).toEqual([
      ['innerDiameter', 'lengthExpression', 'catalog.mechanical.ring.innerDiameter', undefined, undefined, '20'],
      ['outerDiameter', 'lengthExpression', 'catalog.mechanical.ring.outerDiameter', undefined, undefined, '40'],
      ['width', 'lengthExpression', 'catalog.mechanical.ring.width', undefined, undefined, '15']]);
    expect(ROWS.map((row) => [row.key, row.size, row.standardLabel, row.materialLabel, row.densityMaterialId, row.verification,
      row.verified, Object.keys(row.dims).length])).toEqual([['specified', '寸法指定', '寸法指定(規格の行ではない)', '鋼', 'steel',
      'unverified', false, 0]]);
    const evidence = ROWS[0]?.evidence;
    expect(evidence?.reference).toBe('');
    expect(evidence?.title).toContain('規格の値を使わない');
  });

  it('形は内径・外径・幅の輪で、体積は π/4 (D² − d²) b、名前に寸法を入れる', () => {
    const row = ROWS[0];
    if (row === undefined) throw new Error('row is missing');
    const part = SHAFT_COLLAR_FAMILY.build(row, DEFAULTS);
    expect(part?.name).toBe('軸用カラー(寸法指定) 内径20×外径40×幅15');
    expect(SHAFT_COLLAR_FAMILY.partName(row, DEFAULTS)).toBe('軸用カラー(寸法指定) 内径20×外径40×幅15');
    expect(part?.solids.map((feature) => feature.kind)).toEqual(['primitive', 'primitive', 'boolean']);
    expect(SHAFT_COLLAR_FAMILY.nominalVolume(row, DEFAULTS)).toBeCloseTo(ring(20, 40, 15), 9);
    const values = { innerDiameter: '12.5', outerDiameter: '16*2', width: '8' };
    expect(SHAFT_COLLAR_FAMILY.nominalVolume(row, values)).toBeCloseTo(ring(12.5, 32, 8), 9);
    expect(createCatalogItemSource(SHAFT_COLLAR_FAMILY, row).options).toEqual({ family: 'shaft-collar-specified', item: 'specified',
      ...DEFAULTS });
  });

  it('内径が外径以上、どれかが 0 以下、式として読めない値は作らない', () => {
    const row = ROWS[0];
    if (row === undefined) throw new Error('row is missing');
    const bads: readonly Readonly<Record<string, string>>[] = [{ innerDiameter: '40' }, { innerDiameter: '45' }, { width: '0' },
      { outerDiameter: '-5' }, { innerDiameter: '0' }, { width: 'abc' }];
    for (const bad of bads) {
      const values = { ...DEFAULTS, ...bad };
      expect(SHAFT_COLLAR_FAMILY.build(row, values)).toBeNull();
      expect(SHAFT_COLLAR_FAMILY.nominalVolume(row, values)).toBeNull();
    }
  });
});
