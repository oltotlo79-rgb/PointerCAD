import type { CatalogFamilyEntry } from '../types.js';

export const X14_EXPANDED: readonly CatalogFamilyEntry[] = [
  { id: 'steel-stock-expanded-sheets', group: 'steel', kindKey: 'catalog.steelStock.expandedSheets', requiresSolidPlacement: 1,
    hint: { key: 'catalog.steelStock.expandedHint', rowLabel: 'default' },
    load: async () => (await import('../families/steelStock/expandedStockFamily.js')).EXPANDED_STOCK_FAMILY },
];
