import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import type { CatalogItemRow } from '../types.js';

const STANDARD = { pressureAngle: 20, addendum: 1,
  dedendum: 1.25, clearance: 0.25, rootRadius: 0.38 } as const;
const FIRST = [0.1,0.2,0.3,0.4,0.5,0.6,0.8,1,1.25,1.5,2,2.5,3,4,5,6,8,10,12,16,20,25,32,40,50] as const;
const SECOND = [0.15,0.25,0.35,0.45,0.55,0.65,0.7,0.75,0.9,1.125,1.375,1.75,2.25,2.75,3.5,4.5,5.5,6.5,7,9,11,14,18,22,28,36,45] as const;

export const BASIC_RACK = STANDARD;
/**
 * モジュールの記号(呼びの頭の m)。文字の 'm' に + を続けて書くと、使われていない鍵の検査(i18n.test.ts)が
 * それを鍵の頭と読み、m で始まる鍵を全部使っていると数えるので、名前の付いた値で持つ。
 */
export const MODULE_SYMBOL = 'm';
export const NORMAL_MODULE_ROWS: readonly CatalogItemRow[] = [
  ...FIRST.map(module => ({ module, series: 'I' })),
  ...SECOND.map(module => ({ module, series: 'II' })),
].sort((left, right) => left.module - right.module).map(({ module, series }) => ({
  key: 'jis-normal-' + series + '-' + module, size: MODULE_SYMBOL + module + ' (' + series + ')', materialLabel: '鋼', densityMaterialId: 'steel',
  standardLabel: 'JIS B 1701-1 / JIS B 1701-2',
  dims: { normalModule: module, addendum: module * BASIC_RACK.addendum, dedendum: module * BASIC_RACK.dedendum },
  verified: false, verification: 'unverified',
  evidence: { title: CATALOG_EVIDENCE_TITLES.normalModuleGear, edition: '2012 / 2017', locator: 'B 1701-1 Fig. 1/Table 2; B 1701-2 Tables 1/2',
    reference: 'JIS B 1701-2:2017' },
  note: module === 6.5 ? '標準値の注により、できるだけ避けるモジュール。' : 'モジュールと基準ラックはJISの値。歯数や歯幅は設計で指定。',
}));
