import { CATALOG_FAMILY_ID } from '../familyIds.js';
import type { CatalogFamilyEntry } from '../types.js';

/**
 * 包み P-14 の族の登録の一覧: 規格の寸法の表が無い機械要素を、寸法を指定して作る族として置く(軸用カラー・リニアシャフト・シャフトホルダー・ボールねじ)。
 * 1 行の形は `k5.ts` と同じ(寸法を指定して作る族は、説明の 1 行と `rowLabel: 'specified'` を持つ)。
 * 表は `load` の中の動的な読み込みで必要な時だけ読む(起動の時に読まない)。
 */
export const P14_CATALOG_FAMILIES: readonly CatalogFamilyEntry[] = [
  { id: CATALOG_FAMILY_ID.shaftCollarSpecified, group: 'mechanical', kindKey: 'catalog.mechanical.kind.shaftCollar',
    hint: { key: 'catalog.mechanical.shaftCollar.hint', rowLabel: 'specified' },
    load: async () => (await import('../families/shaftCollar.js')).SHAFT_COLLAR_FAMILY },
  { id: CATALOG_FAMILY_ID.linearShaftSpecified, group: 'mechanical', kindKey: 'catalog.mechanical.kind.linearShaft',
    hint: { key: 'catalog.mechanical.linearShaft.hint', rowLabel: 'specified' },
    load: async () => (await import('../families/linearShaft.js')).LINEAR_SHAFT_FAMILY },
  { id: CATALOG_FAMILY_ID.shaftHolderSpecified, group: 'mechanical', kindKey: 'catalog.mechanical.kind.shaftHolder',
    hint: { key: 'catalog.mechanical.shaftHolder.hint', rowLabel: 'specified' },
    load: async () => (await import('../families/shaftHolder.js')).SHAFT_HOLDER_FAMILY },
  { id: CATALOG_FAMILY_ID.ballScrewSpecified, group: 'mechanical', kindKey: 'catalog.mechanical.kind.ballScrew',
    hint: { key: 'catalog.mechanical.ballScrew.hint', rowLabel: 'specified' },
    load: async () => (await import('../families/ballScrew.js')).BALL_SCREW_FAMILY },
];
