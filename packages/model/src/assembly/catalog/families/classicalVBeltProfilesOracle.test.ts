/**
 * 一般用 V ベルト(JIS K 6323:2008)の族の値と、V プーリーの族を輪として読む口(driveCatalog.ts の wheel)の検査。
 * 期待の値は、表 1 と表 2 の別の読みから書いた物(製品の表からは作らない)。長さは呼び番号(インチ)× 25.4 を 1 mm に丸めた値と
 * 同じになる事が読みで確かめられているので、呼び番号の並びだけを書く。
 */
import { describe, expect, it } from 'vitest';

import { PRODUCT_DRIVE_CATALOG } from '../../drive/driveCatalog.js';
import { CATALOG_FAMILY_ID } from '../familyIds.js';
import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import { buildCatalogItemPart, createCatalogItemSource } from '../source.js';
import { DRIVE_CLASSICAL_V_FAMILY, DRIVE_CLASSICAL_V_PROFILES } from './classicalVBeltProfiles.js';

/** 連続する呼び番号(両端を含む)。 */
const run = (first: number, last: number): readonly number[] => Array.from({ length: last - first + 1 }, (_, index) => first + index);

const ORACLE = [
  { key: 'M', topWidth: 10, height: 5.5, callouts: run(20, 50) },
  { key: 'A', topWidth: 12.5, height: 9, callouts: [...run(20, 100), 102, 105, 108, 110, 112, 115, 118, 120, 122, 125, 128, 130, 135, 140,
    145, 150, 155, 160, 170, 180] },
  { key: 'B', topWidth: 16.5, height: 11, callouts: [...run(30, 100), 102, 105, 108, 110, 112, 115, 118, 120, 122, 125, 128, 130, 132, 135,
    138, 140, 145, 150, 155, 160, 165, 170, 180, 190, 200, 210] },
  { key: 'C', topWidth: 22, height: 14, callouts: [45, 48, 50, 52, 54, 55, 58, 60, 62, 65, 68, 70, 72, 75, 78, 80, 82, 85, 88, 90, 92, 95, 98,
    100, 102, 105, 108, 110, 112, 115, 118, 120, 122, 125, 128, 130, 132, 135, 138, 140, 142, 145, 148, 150, 155, 160, 165, 170, 180, 190,
    200, 210, 220, 230, 240, 250] },
] as const;

const ROUNDING = { boreDiameter: '20', mouthRadius: '0.3', grooveRootRadius: '1', edgeRadius: '2' };

async function wheelOf(key: string, datumDiameter: string) {
  const id = CATALOG_FAMILY_ID.classicalVPulley;
  await PRODUCT_CATALOG_REGISTRY.ensure([id]);
  const family = PRODUCT_CATALOG_REGISTRY.loaded(id);
  const row = family?.rows.find((candidate) => candidate.key === key);
  if (family === undefined || row === undefined) throw new Error(`V プーリーの行がありません: ${key}`);
  return PRODUCT_DRIVE_CATALOG.wheel(createCatalogItemSource(family, row, { ...ROUNDING, datumDiameter }));
}

describe('一般用 V ベルトの族', () => {
  it('断面と長さの系列が、表の別の読みと同じ', () => {
    expect(DRIVE_CLASSICAL_V_PROFILES.map(({ row, series }) => ({
      key: row.key, topWidth: row.dims.topWidth, height: row.dims.height, angle: row.dims.angle, series,
    }))).toEqual(ORACLE.map(({ key, topWidth, height, callouts }) => ({
      key, topWidth, height, angle: 40, series: callouts.map((callout) => Math.round(callout * 25.4)),
    })));
    expect(DRIVE_CLASSICAL_V_FAMILY.rows.map(({ listed }) => listed)).toEqual([false, false, false, false]);
  });

  it('どの種類も、欄の初めの値で掃き出し 1 つの形になる', async () => {
    await PRODUCT_CATALOG_REGISTRY.ensure([DRIVE_CLASSICAL_V_FAMILY.id]);
    for (const row of DRIVE_CLASSICAL_V_FAMILY.rows) {
      expect(buildCatalogItemPart(createCatalogItemSource(DRIVE_CLASSICAL_V_FAMILY, row))?.solids, row.key).toMatchObject([{ kind: 'sweep' }]);
    }
  });
});

describe('V プーリーの族を V ベルトの輪として読む', () => {
  // 溝のピッチは A 15・B 19・C 25.5 mm。原点は面の幅の中央。奇数の溝は中央の溝、偶数の溝は中央の隣の +Z 側の溝に掛ける。
  it.each([['A-1', '100', 0], ['A-2', '100', 7.5], ['A-3', '100', 0], ['B-2', '160', 9.5], ['B-4', '160', 9.5], ['B-5', '160', 0],
    ['C-3', '250', 0], ['C-4', '250', 12.75], ['C-6', '250', 12.75]])('%s は呼び径の輪で、溝の中央の面が z = %3$s', async (key, diameter, z) => {
    expect(await wheelOf(key, diameter)).toEqual({ size: { type: 'referenceDiameter', diameter: Number(diameter) },
      center: [0, 0, z], axis: [0, 0, 1], catalogBeltSection: key[0] });
  });

  it('M は、長さを数える線が外周に在るので、呼び径からのずれを持つ', async () => {
    expect(await wheelOf('M-1', '60')).toEqual({ size: { type: 'referenceDiameter', diameter: 60, lineOffset: 2.7 },
      center: [0, 0, 0], axis: [0, 0, 1], catalogBeltSection: 'M' });
  });

  it('呼び径が表の最小より小さく、形が作れない時は輪にしない', async () => {
    expect(await wheelOf('A-3', '70')).toBeNull();
  });
});
