import type { CatalogFamilyEntry } from '../types.js';

export const X14_BARS_AND_PIPES: readonly CatalogFamilyEntry[] = [
  { id: 'steel-stock-round-bars', group: 'steel', kindKey: 'catalog.steelStock.roundBars',
    load: async () => (await import('../families/steelStock/barAndPipeFamily.js')).ROUND_BAR_STOCK_FAMILY },
  { id: 'steel-stock-square-bars', group: 'steel', kindKey: 'catalog.steelStock.squareBars',
    load: async () => (await import('../families/steelStock/barAndPipeFamily.js')).SQUARE_BAR_STOCK_FAMILY },
  { id: 'steel-stock-flat-bars', group: 'steel', kindKey: 'catalog.steelStock.flatBars',
    load: async () => (await import('../families/steelStock/barAndPipeFamily.js')).FLAT_BAR_STOCK_FAMILY },
  { id: 'steel-stock-rebars', group: 'steel', kindKey: 'catalog.steelStock.rebar',
    load: async () => (await import('../families/steelStock/rebarStockFamily.js')).REBAR_STOCK_FAMILY },
  { id: 'steel-stock-single-bevel-bars', group: 'steel', kindKey: 'catalog.steelStock.bevelBars',
    load: async () => (await import('../families/steelStock/barAndPipeFamily.js')).BEVEL_BAR_STOCK_FAMILY },
  { id: 'steel-stock-rect-tubes', group: 'steel', kindKey: 'catalog.steelStock.rectTubes',
    load: async () => (await import('../families/steelStock/barAndPipeFamily.js')).RECT_TUBE_STOCK_FAMILY },
  { id: 'steel-stock-small-rect-tubes', group: 'steel', kindKey: 'catalog.steelStock.smallTubes',
    load: async () => (await import('../families/steelStock/barAndPipeFamily.js')).SMALL_TUBE_STOCK_FAMILY },
  { id: 'steel-stock-round-tubes', group: 'steel', kindKey: 'catalog.steelStock.roundTubes',
    load: async () => (await import('../families/steelStock/barAndPipeFamily.js')).ROUND_TUBE_STOCK_FAMILY },
  { id: 'steel-stock-column-backing-sets', group: 'steel', kindKey: 'catalog.steelStock.columnBackingSets', requiresSolidPlacement: 2,
    load: async () => (await import('../families/steelStock/columnBackingStockFamily.js')).COLUMN_BACKING_STOCK_FAMILY },
];
