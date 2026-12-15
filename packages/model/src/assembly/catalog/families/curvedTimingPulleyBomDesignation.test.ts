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

describe('curved timing pulley designation', () => {
  it('puts the H tooth profile in the BOM item name', async () => {
    const curved = await firstRowOf('timing-pulley-jis-h');
    const document = place(createAssemblyDocument('BOM'), curved);
    const byQuantity = new Map(buildBom(document, NO_BODIES).map(row => [row.quantity, row]));
    expect(byQuantity.get(1)?.name).toContain('歯付きプーリー H歯形');
  });
});
