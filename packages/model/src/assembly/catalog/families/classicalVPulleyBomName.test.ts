/**
 * P-07 の完了条件（docs/次の版の作業一覧.md の P-07c の行）の「部品表に呼びが出る」を、V プーリーの族で見る。
 * 置く時の名前は族の部品名（classicalVPulley.ts の partName。呼び・呼び径・穴径）で、部品表の行の名前はそこから採番を落とした物。
 * 期待は、置いた行の呼び（size）・指定した呼び径と穴径・行の規格の表示（standardLabel）と、置いた数から決まる。
 */
import { describe, expect, it } from 'vitest';

import { addComponent, createComponentFor } from '../../assemblyEdit.js';
import { buildBom, type BomResolvedData } from '../../bom.js';
import { placedPartName } from '../../componentNames.js';
import { createAssemblyDocument } from '../../createAssemblyDocument.js';
import type { AssemblyDocument } from '../../types.js';
import { CATALOG_FAMILY_ID } from '../familyIds.js';
import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import { createCatalogItemSource } from '../source.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

/** 形を数えない部品表（名前・数・規格の欄だけを見る）。 */
const NO_BODIES: BomResolvedData = { partKeys: new Map(), bodies: new Map() };
/** 溝の縁・溝の底・リムの端の丸み。A 形と B 形のどちらも許す範囲の中（classicalVPulley.ts の PROFILES）。 */
const RADII = { mouthRadius: '0.3', grooveRootRadius: '1', edgeRadius: '2' } as const;

interface FamilyRow {
  readonly family: CatalogFamily;
  readonly row: CatalogItemRow;
}

async function vPulleyRow(key: string): Promise<FamilyRow> {
  const id = CATALOG_FAMILY_ID.classicalVPulley;
  await PRODUCT_CATALOG_REGISTRY.ensure([id]);
  const family = PRODUCT_CATALOG_REGISTRY.loaded(id);
  const row = family?.rows.find((candidate) => candidate.key === key);
  if (family === undefined || row === undefined) throw new Error(`V プーリーの行がありません: ${key}`);
  return { family, row };
}

/** 選ぶ窓で置いた時と同じく、族の部品名を名前の頭にして置く。 */
function place(document: AssemblyDocument, { family, row }: FamilyRow,
  values: Readonly<Record<string, string>>): AssemblyDocument {
  const source = createCatalogItemSource(family, row, values);
  const partName = placedPartName(source, { registry: PRODUCT_CATALOG_REGISTRY, buildStandardPartFromSource: () => null });
  if (partName === null) throw new Error(`部品名がありません: ${row.key}`);
  return addComponent(document, createComponentFor(document, source, { partName }));
}

describe('V プーリーの族の部品表の呼び（P-07c）', () => {
  it('A 3 溝を 2 つ、B 1 溝を 1 つ置くと、部品表は 2 行で、名前に行の呼び・呼び径・穴径、規格の番号に行の規格が出る', async () => {
    const threeGrooves = await vPulleyRow('A-3');
    const singleGroove = await vPulleyRow('B-1');
    const small = { ...RADII, datumDiameter: '100', boreDiameter: '20' };
    const large = { ...RADII, datumDiameter: '160', boreDiameter: '25' };
    let document = createAssemblyDocument('組立');
    document = place(document, threeGrooves, small);
    document = place(document, threeGrooves, small);
    document = place(document, singleGroove, large);
    const rows = buildBom(document, NO_BODIES);
    expect(rows).toHaveLength(2);
    const byQuantity = new Map(rows.map(row => [row.quantity, row]));
    expect(byQuantity.get(2)?.name).toBe(`Vプーリー ${threeGrooves.row.size} 呼び径100 穴径20`);
    expect(byQuantity.get(2)?.standardDetails?.number).toBe(threeGrooves.row.standardLabel);
    expect(byQuantity.get(1)?.name).toBe(`Vプーリー ${singleGroove.row.size} 呼び径160 穴径25`);
    expect(byQuantity.get(1)?.standardDetails?.number).toBe(singleGroove.row.standardLabel);
  });

  it('同じ呼びでも呼び径が違えば部品表の行が分かれ、それぞれの名前に呼び径が出る', async () => {
    const threeGrooves = await vPulleyRow('A-3');
    let document = createAssemblyDocument('組立');
    document = place(document, threeGrooves, { ...RADII, datumDiameter: '100', boreDiameter: '20' });
    document = place(document, threeGrooves, { ...RADII, datumDiameter: '125', boreDiameter: '20' });
    const rows = buildBom(document, NO_BODIES);
    expect(rows.map(row => row.quantity)).toEqual([1, 1]);
    expect(new Set(rows.map(row => row.name))).toEqual(new Set([
      `Vプーリー ${threeGrooves.row.size} 呼び径100 穴径20`,
      `Vプーリー ${threeGrooves.row.size} 呼び径125 穴径20`,
    ]));
  });
});
