// 規格資料の出典は規格番号と一般名で照合する。
/**
 * P-14 リニアシャフト(寸法を指定して作る汎用の形): 規格の行を名乗らない事、指定の欄、形が成り立つ条件、形と体積、保存の形の検査。
 * 表を持たない族なので、照合の fixture は無い(オイルシールの族の検査 oilSeal.test.ts と同じ形)。
 */
import { describe, expect, it } from 'vitest';

import { createCatalogItemSource } from '../source.js';
import { LINEAR_SHAFT_FAMILY } from './linearShaft.js';

const ROWS = LINEAR_SHAFT_FAMILY.rows;
const DEFAULTS = { diameter: '20', length: '200' };
const rod = (diameter: number, length: number): number => Math.PI * (diameter / 2) ** 2 * length;

describe('P-14 リニアシャフト(寸法指定)', () => {
  it('族の版と指定の欄を凍結し、行は寸法指定の 1 行だけで、規格・資料の値を名乗らず、質量は鋼の概算', () => {
    expect([LINEAR_SHAFT_FAMILY.id, LINEAR_SHAFT_FAMILY.kindKey, LINEAR_SHAFT_FAMILY.catalogRevision,
      LINEAR_SHAFT_FAMILY.generatorRevision, LINEAR_SHAFT_FAMILY.diagram, LINEAR_SHAFT_FAMILY.stock]).toEqual(['linear-shaft-specified',
      'catalog.mechanical.kind.linearShaft', 'linear-shaft-specified-2026-12-r1', 'pin-1', 'linearShaft', 'count']);
    expect(LINEAR_SHAFT_FAMILY.options.map((spec) => [spec.key, spec.kind, spec.labelKey, spec.min, spec.max, spec.defaultValue])).toEqual([
      ['diameter', 'lengthExpression', 'catalog.mechanical.linearShaft.diameter', undefined, undefined, '20'],
      ['length', 'lengthExpression', 'catalog.mechanical.length', undefined, undefined, '200']]);
    expect(ROWS.map((row) => [row.key, row.size, row.standardLabel, row.materialLabel, row.densityMaterialId, row.verification,
      row.verified, Object.keys(row.dims).length])).toEqual([['specified', '寸法指定', '寸法指定(規格の行ではない)', '鋼', 'steel',
      'unverified', false, 0]]);
    const evidence = ROWS[0]?.evidence;
    expect(evidence?.reference).toBe('');
    expect(evidence?.title).toContain('規格の値を使わない');
  });

  it('形は軸径・長さの円柱で、体積は π/4 d² L、長さは入れた式のまま形と名前に残す', () => {
    const row = ROWS[0];
    if (row === undefined) throw new Error('row is missing');
    const part = LINEAR_SHAFT_FAMILY.build(row, DEFAULTS);
    expect(part?.name).toBe('リニアシャフト(寸法指定) 軸径20×長さ200');
    expect(part?.solids.map((feature) => feature.kind)).toEqual(['primitive']);
    const values = { diameter: '12.5', length: '150*2' };
    const cylinder = LINEAR_SHAFT_FAMILY.build(row, values)?.solids[0];
    if (cylinder?.kind !== 'primitive' || cylinder.shape.kind !== 'cylinder') throw new Error('not a cylinder');
    expect([cylinder.shape.radius.value, cylinder.shape.height.value, cylinder.shape.height.source]).toEqual([6.25, 300, '150*2']);
    expect(LINEAR_SHAFT_FAMILY.partName(row, values)).toBe('リニアシャフト(寸法指定) 軸径12.5×長さ150*2');
    expect(LINEAR_SHAFT_FAMILY.nominalVolume(row, DEFAULTS)).toBeCloseTo(rod(20, 200), 9);
    expect(LINEAR_SHAFT_FAMILY.nominalVolume(row, values)).toBeCloseTo(rod(12.5, 300), 9);
    expect(createCatalogItemSource(LINEAR_SHAFT_FAMILY, row).options).toEqual({ family: 'linear-shaft-specified', item: 'specified',
      ...DEFAULTS });
  });

  it('軸径か長さが 0 以下、式として読めない値は作らない', () => {
    const row = ROWS[0];
    if (row === undefined) throw new Error('row is missing');
    const bads: readonly Readonly<Record<string, string>>[] = [{ diameter: '0' }, { diameter: '-3' }, { length: '0' },
      { length: '-10' }, { diameter: 'abc' }, { length: 'abc' }];
    for (const bad of bads) {
      const values = { ...DEFAULTS, ...bad };
      expect(LINEAR_SHAFT_FAMILY.build(row, values)).toBeNull();
      expect(LINEAR_SHAFT_FAMILY.nominalVolume(row, values)).toBeNull();
    }
  });
});
