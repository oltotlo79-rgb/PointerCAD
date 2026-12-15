import type { CatalogFamilyEntry } from '../types.js';

export const X14_SECTIONS: readonly CatalogFamilyEntry[] = [
  { id: 'x14-rolled-sections', group: 'steel', kindKey: 'catalog.x14.rolledSections',
    load: async () => (await import('../families/x14Sections/stockFamilies.js')).X14_ROLLED_SECTIONS },
  { id: 'x14-parallel-channel', group: 'steel', kindKey: 'catalog.x14.parallelChannel',
    load: async () => (await import('../families/x14Sections/parallelChannelFamily.js')).X14_PARALLEL_CHANNEL_FAMILY },
  { id: 'x14-channel-designs', group: 'steel', kindKey: 'catalog.x14.channelDesigns',
    load: async () => (await import('../families/x14Sections/channelDesignFamily.js')).X14_CHANNEL_DESIGN_FAMILY },
  { id: 'x14-rails', group: 'steel', kindKey: 'catalog.x14.rails',
    load: async () => (await import('../families/x14Sections/railFamily.js')).X14_RAIL_FAMILY },
  { id: 'x14-light-sections', group: 'steel', kindKey: 'catalog.x14.lightSections',
    load: async () => (await import('../families/x14Sections/stockFamilies.js')).X14_LIGHT_SECTIONS },
  { id: 'x14-deck-sections', group: 'steel', kindKey: 'catalog.x14.deck',
    load: async () => (await import('../families/x14Sections/deckFamily.js')).X14_DECK_FAMILY },
];
