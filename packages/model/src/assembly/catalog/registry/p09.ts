import { ALL_DEEP_GROOVE_BALL_BEARINGS } from '../../standard/bearings.js';
import type { CatalogFamilyEntry } from '../types.js';

export const LEGACY_DEEP_GROOVE_PICKER_ROWS = ALL_DEEP_GROOVE_BALL_BEARINGS;

/** P-09 深溝玉軸受の従来の入口。窓には出さず、命令からだけ使う。族の本体はこの id・分類・種類の鍵を読む。 */
export const LEGACY_DEEP_GROOVE_ENTRY =
  { id: 'deep-groove-bearing-60-62-63', group: 'mechanical', kindKey: 'assembly.standardPart.deepGrooveBallBearing',
    commandOnly: true,
    load: async () => (await import('../families/legacyDeepGrooveBearing.js')).LEGACY_DEEP_GROOVE_FAMILY } satisfies CatalogFamilyEntry;

/** 登録口が並べる P-09 の包み(包みの一覧の名前は包みの番号)。 */
export const P09_CATALOG_FAMILIES: readonly CatalogFamilyEntry[] = [LEGACY_DEEP_GROOVE_ENTRY];
