/**
 * ローラチェーン(JIS B 1801:2020 表 1 の A 系)の族の値の検査。期待の値は、同じ表の別の読みから書いた物(製品の表からは作らない)。
 */
import { describe, expect, it } from 'vitest';

import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import { buildCatalogItemPart, createCatalogItemSource } from '../source.js';
import { DRIVE_ROLLER_CHAIN_FAMILY, DRIVE_ROLLER_CHAIN_PROFILES } from './rollerChainProfiles.js';

/** 内リンク外幅(最大)と外リンク内幅(最小)は形に使わない。描く板の並びが規格の限度と矛盾しない事を見るために持つ。 */
const ORACLE = [
  { size: '25', p: 6.35, d1: 3.3, b1: 3.1, d2: 2.31, d3: 2.33, h2: 6.02, h3: 5.21, b2: 4.8, b3: 4.85, b4: 9.1, b0: 0.75 },
  { size: '35', p: 9.525, d1: 5.08, b1: 4.68, d2: 3.6, d3: 3.61, h2: 9.05, h3: 7.81, b2: 7.46, b3: 7.52, b4: 13.2, b0: 1.25 },
  { size: '41', p: 12.7, d1: 7.77, b1: 6.25, d2: 3.6, d3: 3.62, h2: 9.91, h3: 8.51, b2: 9.06, b3: 9.12, b4: 14, b0: 1.25 },
  { size: '40', p: 12.7, d1: 7.92, b1: 7.85, d2: 3.98, d3: 4, h2: 12.07, h3: 10.42, b2: 11.17, b3: 11.23, b4: 17.8, b0: 1.5 },
  { size: '50', p: 15.875, d1: 10.16, b1: 9.4, d2: 5.09, d3: 5.12, h2: 15.09, h3: 13.02, b2: 13.84, b3: 13.89, b4: 21.8, b0: 2 },
  { size: '60', p: 19.05, d1: 11.91, b1: 12.57, d2: 5.96, d3: 5.98, h2: 18.1, h3: 15.62, b2: 17.75, b3: 17.81, b4: 26.9, b0: 2.4 },
  { size: '80', p: 25.4, d1: 15.88, b1: 15.75, d2: 7.94, d3: 7.96, h2: 24.13, h3: 20.83, b2: 22.6, b3: 22.66, b4: 33.5, b0: 3.2 },
] as const;

describe('ローラチェーンの族', () => {
  it('寸法が、表の別の読みと同じ', () => {
    expect(DRIVE_ROLLER_CHAIN_PROFILES.map(({ kind, row }) => ({ kind, key: row.key, size: row.size, dims: row.dims })))
      .toEqual(ORACLE.map((read) => ({ kind: 'rollerChain', key: read.size, size: read.size, dims: {
        pitch: read.p, rollerDiameter: read.d1, innerWidth: read.b1, pinDiameter: read.d2, bushingBore: read.d3,
        innerPlateHeight: read.h2, outerPlateHeight: read.h3, pinLength: read.b4,
        innerPlateThickness: read.b0, outerPlateThickness: read.b0,
      } })));
  });

  it('描く内リンクの外幅は規格の最大値を超えず、板 4 枚はピンの長さに収まる', () => {
    for (const { size, b0, b1, b2, b3, b4 } of ORACLE) {
      expect(b2 - (b1 + 2 * b0), size).toBeGreaterThan(0);
      expect(b3 - b2, size).toBeGreaterThan(0);
      expect(b4 - (b1 + 4 * b0), size).toBeGreaterThan(0);
    }
  });

  it('規格の番号と、限度の寸法で描く事の知らせを持ち、選ぶ窓には出さない', () => {
    for (const row of DRIVE_ROLLER_CHAIN_FAMILY.rows) {
      expect(row).toMatchObject({ listed: false, standardLabel: 'JIS B 1801:2020', verification: 'final-standard', verified: true });
      expect(row.note).toContain('規格の限度の寸法');
      expect(row.simplified).toContain('規格の最大値・最小値で描いた寸法');
    }
  });

  it.each(['25', '35', '41', '40', '50', '60', '80'])('%s の内リンクと外リンクが形になる', async (key) => {
    await PRODUCT_CATALOG_REGISTRY.ensure([DRIVE_ROLLER_CHAIN_FAMILY.id]);
    const row = DRIVE_ROLLER_CHAIN_FAMILY.rows.find((candidate) => candidate.key === key);
    if (row === undefined) throw new Error(`行がありません: ${key}`);
    for (const [link, name] of [['inner', '内リンク'], ['outer', '外リンク']] as const) {
      const part = buildCatalogItemPart(createCatalogItemSource(DRIVE_ROLLER_CHAIN_FAMILY, row, { link, links: '56' }), PRODUCT_CATALOG_REGISTRY);
      expect(part?.name).toBe(`ローラチェーン ${key} ${name}（56リンク）`);
    }
  });
});
