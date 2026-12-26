import { createPackageVitestConfig } from '../test-utils/src/vitest.package.testSupport.js';

/**
 * 約 13 万面の展開金網を組み立て、全部の面の妥当性を確かめる検査。計算が 1 本の worker を長く使う。
 * ほかの検査と同時に流すと、Windows の外部検査で決まった上限を越えた。
 * ほかの検査が全部終わった後に 1 本だけで流す。上限・期待値・入力は変えない。
 */
const LOAD_SENSITIVE_TESTS = ['src/pcad/x14SteelStockPersistence.test.ts'];

// 最初の include は全件検査と diag --all が読む対象一覧。
const options = { include: ['src/**/*.test.ts'], serialFiles: LOAD_SENSITIVE_TESTS };

export default createPackageVitestConfig('performance-strict', options);
