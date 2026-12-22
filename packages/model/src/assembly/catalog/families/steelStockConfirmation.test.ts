import { beforeAll, expect, it } from 'vitest';

import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';
import { MANUFACTURER_SECTION_READINGS, STANDARD_SECTION_READINGS } from './steelStockConfirmation.fixture.js';

/** 族ごとの、寸法を確かめた行の数。ここに無い鋼材の族は 0 行。 */
const CONFIRMED_ROWS: Readonly<Record<string, number>> = {
  'steel-stock-flat-bars': 109,
  'steel-stock-rebars': 15,
  'steel-stock-rect-tubes': 152,
  'steel-stock-round-bars': 37,
  'steel-stock-round-tubes': 30,
  'x14-light-sections': 67,
  'x14-rails': 1,
  'x14-rolled-sections': 139,
};

/** 寸法が表に在っても、鋼種の規格がその表に従う事を確かめていない鋼種。印を付けない。 */
const UNCONFIRMED_GRADES: ReadonlySet<string> = new Set(['SR235', 'SN400B', 'SM490A', 'SN490B']);

type Reading = readonly [table: string, ...sizes: number[]];

/** 行の寸法を、読んだ表の名と欄の並びにする(平鋼は欄ごとに表が在る)。どの表で照らすかを決められない行は空。 */
function readings(familyId: string, row: CatalogItemRow): readonly Reading[] {
  const { diameter, width, height, thickness, webThickness, wallThickness } = row.dims;
  const grade = row.materialLabel ?? '';
  if (UNCONFIRMED_GRADES.has(grade)) return [];
  switch (familyId) {
    case 'steel-stock-round-bars':
      return row.omitDefaultDensity === true ? [] : [['roundBar', diameter]];
    case 'steel-stock-flat-bars':
      return [['flatBarThickness', thickness], ['flatBarWidth', width]];
    case 'steel-stock-rect-tubes':
      return [[grade, Math.max(width, height), Math.min(width, height), wallThickness]];
    case 'steel-stock-round-tubes':
      return [[grade, row.dims.outsideDiameter, wallThickness]];
    case 'steel-stock-rebars':
      return [['rebar', row.dims.nominalDiameter, diameter, row.dims.nominalArea, row.dims.pitchMax, row.dims.riseMin,
        row.dims.riseMax, row.dims.gapMax]];
    case 'x14-rails':
      return [['rail', height, width, row.dims.headWidth, webThickness]];
    case 'x14-rolled-sections':
    case 'x14-light-sections':
      return [sectionReading(row)];
    default:
      return [];
  }
}

function sectionReading({ key, dims: { height, width, thickness, lip, webThickness, flangeThickness } }: CatalogItemRow): Reading {
  const kind = key.split('-')[0];
  switch (kind) {
    case 'swh400':
      return [kind, height, width, webThickness, flangeThickness];
    case 'equalAngle':
    case 'unequalAngle':
      return [kind, height, width, thickness];
    case 'lipChannel':
      return [kind, height, width, lip, thickness];
    case 'lightChannel':
      return [kind, height, width, width, thickness];
    default:
      return [kind, height, width, thickness, flangeThickness];
  }
}

function matches(tables: Readonly<Partial<Record<string, readonly string[]>>>, read: readonly Reading[]): boolean {
  return read.length > 0 && read.every(([table, ...sizes]) => (tables[table] ?? []).includes(sizes.join('×')));
}

function steelFamilies(): readonly CatalogFamily[] {
  return PRODUCT_CATALOG_REGISTRY.entries.flatMap((entry) => {
    const family = PRODUCT_CATALOG_REGISTRY.loaded(entry.id);
    return family?.group === 'steel' ? [family] : [];
  });
}

beforeAll(async () => {
  await PRODUCT_CATALOG_REGISTRY.ensure(PRODUCT_CATALOG_REGISTRY.entries.map((entry) => entry.id));
});

it('確かめた印は、別に読んだ規格か製造元の表と全部の寸法が一致する行だけに付き、一致する行の全部に付く', () => {
  const wrong: string[] = [];
  for (const family of steelFamilies()) {
    for (const row of family.rows) {
      const read = readings(family.id, row);
      const expected = matches(STANDARD_SECTION_READINGS, read) ? 'draft'
        : matches(MANUFACTURER_SECTION_READINGS, read) ? 'manufacturer-catalog' : 'unverified';
      if (row.verification !== expected || row.verified !== (expected !== 'unverified')) wrong.push(row.key);
    }
  }
  expect(wrong).toEqual([]);
});

it('族ごとの確かめた行の数は、読みの照らしの結果と同じで、残りの行も選べるまま', () => {
  const families = steelFamilies();
  const counts = Object.fromEntries(families
    .map((family): [string, number] => [family.id, family.rows.filter((row) => row.verified).length])
    .filter(([, count]) => count !== 0));
  expect(counts).toEqual(CONFIRMED_ROWS);
  expect(families.flatMap((family) => family.rows).filter((row) => row.listed === false)).toEqual([]);
});
