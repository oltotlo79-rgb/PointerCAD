import { expect, it } from 'vitest';

import type { CatalogFamily } from '../types.js';
import { STEEL_CHECKER_PLATE_FAMILY } from './steelCheckerPlate.js';
import { STEEL_PLATE_STOCK_FAMILY } from './steelPlateStock.js';
import { STEEL_ROAD_PLATE_FAMILY } from './steelRoadPlate.js';
import {
  BEVEL_BAR_STOCK_FAMILY, FLAT_BAR_STOCK_FAMILY, RECT_TUBE_STOCK_FAMILY, ROUND_BAR_STOCK_FAMILY,
  ROUND_TUBE_STOCK_FAMILY, SMALL_TUBE_STOCK_FAMILY, SQUARE_BAR_STOCK_FAMILY,
} from './steelStock/barAndPipeFamily.js';
import { COLUMN_BACKING_STOCK_FAMILY } from './steelStock/columnBackingStockFamily.js';
import { EXPANDED_STOCK_FAMILY } from './steelStock/expandedStockFamily.js';
import { REBAR_STOCK_FAMILY } from './steelStock/rebarStockFamily.js';
import { X14_ANTI_SLIP_PLATE_FAMILY } from './x14Sections/antiSlipPlateFamily.js';
import { X14_CHANNEL_DESIGN_FAMILY } from './x14Sections/channelDesignFamily.js';
import { X14_DECK_FAMILY } from './x14Sections/deckFamily.js';
import { X14_MEASURED_50_RAIL_FAMILY, X14_MEASURED_JOINT_FAMILY } from './x14Sections/measuredRailFamilies.js';
import { X14_PARALLEL_CHANNEL_FAMILY } from './x14Sections/parallelChannelFamily.js';
import { X14_RAIL_FAMILY } from './x14Sections/railFamily.js';
import { X14_LIGHT_SECTIONS, X14_ROLLED_SECTIONS } from './x14Sections/stockFamilies.js';

type Dims = Readonly<Record<string, number>>;
type Geometry = 'measured' | 'referenceDesign';

function rowOf(family: CatalogFamily, key: string, published: Dims) {
  const row = family.rows.find(item => item.key === key);
  expect(row?.dims, key).toMatchObject(published);
  if (row === undefined) throw new Error(`The published row is missing: ${key}`);
  expect(row.evidence.locator, key).not.toBe('');
  return row;
}

/** The published dimensions describe a stock item, before any optional measured geometry. */
const SUPPLIER_ROWS = [
  [STEEL_PLATE_STOCK_FAMILY, 'sheet-98ede7be687d27a568', { thickness: 1.6, width: 914, length: 1829 }],
  [ROUND_BAR_STOCK_FAMILY, 'round-SS400-28', { diameter: 28 }],
  [SQUARE_BAR_STOCK_FAMILY, 'square-SS400-9.52', { width: 9.52, height: 9.52 }],
  [FLAT_BAR_STOCK_FAMILY, 'flat-SS400-13-3', { width: 13, thickness: 3 }],
  [RECT_TUBE_STOCK_FAMILY, 'd-ff49790053f16b56', { width: 30, height: 50, wallThickness: 1.6 }],
  [ROUND_TUBE_STOCK_FAMILY, 'd-bb8893f2b1660a3d', { outsideDiameter: 21.7, wallThickness: 1.9 }],
  [X14_ROLLED_SECTIONS, 'equalAngle-SS400-3×20×20-黒', { thickness: 3, width: 20, height: 20 }],
  [X14_LIGHT_SECTIONS, 'swh400-3.2x4.5x150x75', { webThickness: 3.2, flangeThickness: 4.5, width: 75, height: 150 }],
  [X14_RAIL_FAMILY, 'x14-rail-9kg-plain', { width: 63.5, height: 63.5, webThickness: 5.9, headWidth: 32.1 }],
] as const satisfies readonly (readonly [CatalogFamily, string, Dims])[];

const INPUT_ROWS = [
  [REBAR_STOCK_FAMILY, 'rebar-d10-SD295', { diameter: 9.53, nominalDiameter: 10, nominalArea: 71.33 }, 'measured', 'coreDiameter'],
  [BEVEL_BAR_STOCK_FAMILY, 'kb6-SS400-9x25', { width: 25, thickness: 9 }, 'measured', 'bevelRun'],
  [SMALL_TUBE_STOCK_FAMILY, 'd-d7abb67f97ea0273', { width: 16, height: 16, wallThickness: 1.6 }, 'measured', 'outsideRadius'],
  [COLUMN_BACKING_STOCK_FAMILY, 'd-column-backing-6-200', { width: 200, height: 200, wallThickness: 6 }, 'measured', 'opening'],
  [X14_PARALLEL_CHANNEL_FAMILY, 'x14-parallel-channel-ss400-4.9x100x50',
    { width: 50, height: 100, webThickness: 4.9, flangeThickness: 5 }, 'measured', 'rootRadius'],
  [X14_CHANNEL_DESIGN_FAMILY, 'channel-SS400-13×380×100-黒',
    { width: 100, height: 380, webThickness: 13 }, 'referenceDesign', 'profileSelection'],
  [X14_DECK_FAMILY, 'deck-KP-黒', { workingWidth: 650, height: 25, thickness: 1.2 }, 'referenceDesign', 'profileSelection'],
  [X14_MEASURED_50_RAIL_FAMILY, 'x14-rail-50kg-measured', {}, 'measured', 'measurements'],
  [X14_MEASURED_JOINT_FAMILY, 'x14-rail-joint-1', {}, 'measured', 'measurements'],
  [STEEL_ROAD_PLATE_FAMILY, 'road-plate-19-1524-3048',
    { thickness: 19, width: 1524, length: 3048 }, 'measured', 'holes'],
  [STEEL_CHECKER_PLATE_FAMILY, 'checker-plate-2.3-914-1829-uncoated',
    { thickness: 2.3, width: 914, length: 1829 }, 'measured', 'treads'],
  [EXPANDED_STOCK_FAMILY, 'expanded-0c9ed2a2a654650f',
    { width: 914, length: 1829, thickness: 1.2 }, 'measured', 'phaseLong'],
  [X14_ANTI_SLIP_PLATE_FAMILY, 'x14-e-7701ba385c5dd799',
    { width: 914, length: 1829, thickness: 2 }, 'measured', 'measurements'],
] as const satisfies readonly (readonly [CatalogFamily, string, Dims, Geometry, string])[];

it('keeps the supplier stock dimensions and derives simple section volumes independently', () => {
  for (const [family, key, published] of SUPPLIER_ROWS) rowOf(family, key, published);
  const length = 50;
  const cases = [
    [ROUND_BAR_STOCK_FAMILY, 'round-SS400-28', Math.PI * (28 / 2) ** 2 * length],
    [SQUARE_BAR_STOCK_FAMILY, 'square-SS400-9.52', 9.52 ** 2 * length],
    [FLAT_BAR_STOCK_FAMILY, 'flat-SS400-13-3', 3 * 13 * length],
    [ROUND_TUBE_STOCK_FAMILY, 'd-bb8893f2b1660a3d', Math.PI * ((21.7 / 2) ** 2 - (21.7 / 2 - 1.9) ** 2) * length],
    [X14_LIGHT_SECTIONS, 'swh400-3.2x4.5x150x75', (2 * 75 * 4.5 + (150 - 2 * 4.5) * 3.2) * length],
  ] as const;
  for (const [family, key, volume] of cases) {
    const row = rowOf(family, key, {});
    expect(family.build(row, { length: '25*2' }), key).not.toBeNull();
    expect(family.nominalVolume(row, { length: '25*2' }), key).toBeCloseTo(volume, 6);
  }
  const sheet = rowOf(STEEL_PLATE_STOCK_FAMILY, 'sheet-98ede7be687d27a568', {});
  expect(STEEL_PLATE_STOCK_FAMILY.nominalVolume(sheet, {})).toBeCloseTo(1.6 * 914 * 1829, 6);
});

it('keeps measured and reference profiles explicit instead of inventing dimensions from the supplier row', () => {
  for (const [family, key, published, classification, dimension] of INPUT_ROWS) {
    const row = rowOf(family, key, published);
    expect(row.steelStock?.geometry, key).toBe(classification);
    expect(family.options.find(option => option.key === dimension)?.defaultValue, key).toBe('');
    expect(family.build(row, { length: '50' }), key).toBeNull();
  }
});
