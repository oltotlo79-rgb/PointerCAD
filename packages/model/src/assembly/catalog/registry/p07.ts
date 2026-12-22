import { CATALOG_FAMILY_ID } from '../familyIds.js';
import { P07_CLASSICAL_CATALOG_FAMILIES } from './p07Classical.js';
import type { CatalogFamilyEntry } from '../types.js';

/**
 * 包み P-07 の族の登録の一覧: 歯付きプーリー(台形歯形)。1 行の形は `k5.ts` と同じ。id の文字は族の id の定数
 * (`families/timingPulleyWheel.ts` の `TIMING_PULLEY_FAMILY_ID`)と同じで、登録口が読み込みの時に照らす。
 * 表は `load` の中の動的な読み込みで必要な時だけ読む(起動の時に読まない)。
 */
export const P07_CATALOG_FAMILIES: readonly CatalogFamilyEntry[] = [
  { id: CATALOG_FAMILY_ID.timingPulleyJisH, group: 'mechanical', kindKey: 'catalog.mechanical.kind.curvedTimingPulley',
    load: async () => (await import('../families/curvedTimingPulley.js')).CURVED_TIMING_PULLEY },
  { id: 'drive-timing-belt-trapezoidal', group: 'mechanical', kindKey: 'catalog.mechanical.kind.driveTimingBelt', commandOnly: true,
    load: async () => (await import('../families/timingBeltProfiles.js')).DRIVE_TIMING_FAMILY },
  { id: 'drive-timing-belt-jis-h', group: 'mechanical', kindKey: 'catalog.mechanical.kind.driveTimingBelt', commandOnly: true,
    load: async () => (await import('../families/curvedTimingBeltProfiles.js')).DRIVE_CURVED_TIMING_FAMILY },
  { id: 'drive-v-belt-jis-k6323', group: 'mechanical', kindKey: 'catalog.mechanical.kind.driveVBelt', commandOnly: true,
    load: async () => (await import('../families/classicalVBeltProfiles.js')).DRIVE_CLASSICAL_V_FAMILY },
  { id: 'drive-roller-chain-jis-b1801', group: 'mechanical', kindKey: 'catalog.mechanical.kind.driveRollerChain', commandOnly: true,
    load: async () => (await import('../families/rollerChainProfiles.js')).DRIVE_ROLLER_CHAIN_FAMILY },
  { id: CATALOG_FAMILY_ID.timingPulleyTrapezoidal, group: 'mechanical', kindKey: 'catalog.mechanical.kind.timingPulley',
    hint: { key: 'catalog.mechanical.timingPulley.hint', rowLabel: 'simplified' },
    load: async () => (await import('../families/timingPulley.js')).TIMING_PULLEY_FAMILY },
  ...P07_CLASSICAL_CATALOG_FAMILIES,
  { id: CATALOG_FAMILY_ID.measuredRibbedPulley, group: 'mechanical', kindKey: 'catalog.mechanical.measuredRibbedPulley.kind',
    hint: { key: 'catalog.mechanical.measuredRibbedPulley.hint', rowLabel: 'specified' },
    load: async () => (await import('../families/measuredRibbedPulley.js')).MEASURED_RIBBED_PULLEY_FAMILY },
  { id: CATALOG_FAMILY_ID.measuredSprocket, group: 'mechanical', kindKey: 'catalog.mechanical.measuredSprocket.kind',
    hint: { key: 'catalog.mechanical.measuredSprocket.hint', rowLabel: 'specified' },
    load: async () => (await import('../families/measuredSprocket.js')).MEASURED_SPROCKET_FAMILY },
];
