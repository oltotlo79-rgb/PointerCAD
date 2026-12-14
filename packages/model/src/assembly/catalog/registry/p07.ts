import type { CatalogFamilyEntry } from '../types.js';

/**
 * 包み P-07 の族の登録の一覧: 歯付きプーリー(台形歯形)。1 行の形は `k5.ts` と同じ。id の文字は族の id の定数
 * (`families/timingPulleyWheel.ts` の `TIMING_PULLEY_FAMILY_ID`)と同じで、登録口が読み込みの時に照らす。
 * 表は `load` の中の動的な読み込みで必要な時だけ読む(起動の時に読まない)。
 */
export const P07_CATALOG_FAMILIES: readonly CatalogFamilyEntry[] = [
  { id: 'timing-pulley-jis-h', group: 'mechanical', kindKey: 'catalog.mechanical.kind.curvedTimingPulley',
    load: async () => (await import('../families/curvedTimingPulley.js')).CURVED_TIMING_PULLEY },
  { id: 'drive-timing-belt-trapezoidal', group: 'mechanical', kindKey: 'catalog.mechanical.kind.driveTimingBelt', commandOnly: true,
    load: async () => (await import('../families/timingBeltProfiles.js')).DRIVE_TIMING_FAMILY },
  { id: 'timing-pulley-trapezoidal', group: 'mechanical', kindKey: 'catalog.mechanical.kind.timingPulley',
    hint: { key: 'catalog.mechanical.timingPulley.hint', rowLabel: 'simplified' },
    load: async () => (await import('../families/timingPulley.js')).TIMING_PULLEY_FAMILY },
];
