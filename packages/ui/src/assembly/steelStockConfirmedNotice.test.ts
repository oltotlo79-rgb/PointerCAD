import { PRODUCT_CATALOG_REGISTRY } from '@pointercad/model';
import { beforeAll, expect, it } from 'vitest';

import { familyFigurePart } from './dimensionTable.js';

/** 寸法のほかの但し書きの種類ごとに、それを持つ族と文の一部。 */
const NOTICES = [
  ['steel-stock-rect-tubes', '実物の角部を照合してください'],
  ['steel-stock-round-bars', '在庫は未確認です'],
  ['steel-stock-flat-bars', '公称値です'],
  ['steel-stock-rebars', '実測値の入力が必要です'],
  ['x14-rolled-sections', '現物と供給状況は未確認です'],
  ['x14-light-sections', '現物と供給状況は未確認です'],
  ['x14-light-sections', '溶接ビードと現物は未確認です'],
  ['x14-rails', '端穴のない参照形状です'],
] as const;

beforeAll(async () => { await PRODUCT_CATALOG_REGISTRY.ensure(PRODUCT_CATALOG_REGISTRY.entries.map((entry) => entry.id)); });

function firstMark(familyId: string, rowKey: string) {
  const family = PRODUCT_CATALOG_REGISTRY.loaded(familyId);
  const row = family?.rows.find((candidate) => candidate.key === rowKey);
  return family === undefined || row === undefined ? undefined : familyFigurePart(family, row, {}).marks[0];
}

it.each(NOTICES)('寸法を確かめた行にも、寸法のほかの但し書きを残す: %s %s', (familyId, notice) => {
  const row = PRODUCT_CATALOG_REGISTRY.loaded(familyId)?.rows.find((candidate) => candidate.verified && candidate.note.includes(notice));
  expect(row).toBeDefined();
  if (row !== undefined) expect(firstMark(familyId, row.key)).toEqual({ kind: 'confirmed', parts: [row.note] });
});

it('鋼材の全部の行が、確かめた行もそうでない行も、行の文を省かずに出す', () => {
  const wrong = PRODUCT_CATALOG_REGISTRY.entries.flatMap(({ id }) => {
    const family = PRODUCT_CATALOG_REGISTRY.loaded(id);
    return (family?.rows ?? []).filter((row) => row.steelStock !== undefined).filter((row) => {
      const mark = firstMark(id, row.key);
      return mark === undefined || mark.kind !== (row.verified ? 'confirmed' : 'unverified') || mark.parts.join() !== row.note;
    }).map((row) => `${id}/${row.key}`);
  });
  expect(wrong).toEqual([]);
});
