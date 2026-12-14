/**
 * P-07 の完了条件（docs/次の版の作業一覧.md の P-07 の行）の「部品表に呼びが出る」を、歯付きプーリーの 2 族で見る。
 * 置く時の名前は族の部品名（componentNames.ts の placedPartName と同じ道）で、部品表の行の名前はそこから採番を落とした物。
 * 期待は、入れた行の呼び（size）と規格の表示（standardLabel）、置いた数から決まる。
 */
import { describe, expect, it } from 'vitest';

import { addComponent, createComponentFor } from '../../assemblyEdit.js';
import { buildBom, type BomResolvedData } from '../../bom.js';
import { placedPartName } from '../../componentNames.js';
import { createAssemblyDocument } from '../../createAssemblyDocument.js';
import type { AssemblyDocument } from '../../types.js';
import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import { createCatalogItemSource } from '../source.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

/** 形を数えない部品表（名前・数・規格の欄だけを見る）。 */
const NO_BODIES: BomResolvedData = { partKeys: new Map(), bodies: new Map() };

interface FamilyRow {
  readonly family: CatalogFamily;
  readonly row: CatalogItemRow;
}

async function firstRowOf(id: string): Promise<FamilyRow> {
  await PRODUCT_CATALOG_REGISTRY.ensure([id]);
  const family = PRODUCT_CATALOG_REGISTRY.loaded(id);
  const row = family?.rows[0];
  if (family === undefined || row === undefined) throw new Error(`族がありません: ${id}`);
  return { family, row };
}

/** 選ぶ窓で置いた時と同じく、族の部品名を名前の頭にして置く。 */
function place(document: AssemblyDocument, { family, row }: FamilyRow): AssemblyDocument {
  const source = createCatalogItemSource(family, row);
  const partName = placedPartName(source, { registry: PRODUCT_CATALOG_REGISTRY, buildStandardPartFromSource: () => null });
  if (partName === null) throw new Error(`部品名がありません: ${row.key}`);
  return addComponent(document, createComponentFor(document, source, { partName }));
}

describe('歯付きプーリーの族の部品表の呼び（P-07）', () => {
  it('台形歯形を 2 つ、曲線歯形を 1 つ置くと、部品表は 2 行で、名前に行の呼び、規格の番号に行の規格が出る', async () => {
    const trapezoidal = await firstRowOf('timing-pulley-trapezoidal');
    const curved = await firstRowOf('timing-pulley-jis-h');
    let document = createAssemblyDocument('組立');
    for (const entry of [trapezoidal, trapezoidal, curved]) document = place(document, entry);
    const rows = buildBom(document, NO_BODIES);
    expect(rows).toHaveLength(2);
    const byQuantity = new Map(rows.map(row => [row.quantity, row]));
    expect(byQuantity.get(2)?.name).toContain(trapezoidal.row.size);
    expect(byQuantity.get(2)?.standardDetails?.number).toBe(trapezoidal.row.standardLabel);
    expect(byQuantity.get(1)?.name).toContain(curved.row.size);
    expect(byQuantity.get(1)?.standardDetails?.number).toBe(curved.row.standardLabel);
  });
});
