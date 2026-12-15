import { expect, it } from 'vitest';
import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import { CYLINDRICAL_THRUST_ROLLER_BEARING as family } from './cylindricalThrustRollerBearing.js';

const INDEPENDENT_COMPLETE_BEARING_ROWS = [
  ["81102", 15, 28, 9],
  ["81103", 17, 30, 9],
  ["81104", 20, 35, 10],
  ["81105", 25, 42, 11],
  ["81106", 30, 47, 11],
  ["81107", 35, 52, 12],
  ["81108", 40, 60, 13],
  ["81109", 45, 65, 14],
  ["81110", 50, 70, 14],
  ["81111", 55, 78, 16],
  ["81112", 60, 85, 17],
  ["81113", 65, 90, 18],
  ["81114", 70, 95, 18],
  ["81115", 75, 100, 19],
  ["81116", 80, 105, 19],
  ["81117", 85, 110, 19],
  ["81118", 90, 120, 22],
  ["81120", 100, 135, 25],
  ["81122", 110, 145, 25],
  ["81124", 120, 155, 25],
  ["81126", 130, 170, 30],
  ["81128", 140, 180, 31],
  ["81130", 150, 190, 31],
  ["81132", 160, 200, 31],
  ["81206", 30, 52, 16],
  ["81207", 35, 62, 18],
  ["81208", 40, 68, 19],
  ["81209", 45, 73, 20],
  ["81210", 50, 78, 22],
  ["81211", 55, 90, 25],
  ["81212", 60, 95, 26],
  ["81213", 65, 100, 27],
  ["81214", 70, 105, 27],
  ["81215", 75, 110, 27],
  ["81216", 80, 115, 28],
  ["81217", 85, 125, 31],
  ["81218", 90, 135, 35],
  ["81220", 100, 150, 38],
  ["81222", 110, 160, 38],
  ["81224", 120, 170, 39],
  ["81226", 130, 190, 45],
  ["81228", 140, 200, 46],
];

it('811・812の完成品の外形と軸方向の全高を登録し、座金単体や片出典を含めない', async () => {
  await PRODUCT_CATALOG_REGISTRY.ensure([family.id]);
  expect(PRODUCT_CATALOG_REGISTRY.loaded(family.id)).toBe(family);
  expect(family.rows.map((row) => [row.key, row.dims.boreDiameter, row.dims.outsideDiameter, row.dims.height]))
    .toEqual(INDEPENDENT_COMPLETE_BEARING_ROWS);
  expect(family.stock).toBe('count');
  const row = family.rows.find((entry) => entry.key === '81102');
  if (row === undefined) throw new Error('Published 81102 is missing');
  expect(row.dims).toEqual({ boreDiameter: 15, outsideDiameter: 28, height: 9 });
  expect(row.evidence.locator).toContain('B-250');
  expect(row.evidence.locator).toContain('888');
  expect(family.build(row, {})?.solids.map((solid) => solid.kind)).toEqual(['primitive', 'primitive', 'boolean']);
  expect(family.nominalVolume(row, {})).toBeNull();
});
