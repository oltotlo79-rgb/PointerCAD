/**
 * Q-04b（docs/次の版の作業一覧.md の Q-04 の行）の「掛けた物が部品表に呼びと長さで出る」を、今ある呼び（台形歯形の歯付きベルト
 * XL・L・H）で見る。歯付きプーリー（台形歯形）を 2 つ置き、ベルトを掛ける命令（applyDrive.ts の planDriveCommand）で 2 つ目の輪を
 * 選んだ歯数に合う中心距離へ動かして掛け、その文書の部品表を作る。
 * 期待は、呼びの行（driveCatalog.ts の表）・選んだ幅の呼びと歯数・置いたプーリーの行から決まる。ベルトの行の規格の番号は、
 * 行の規格の表示（2 つの規格を並べた形）がそのまま部品表の規格の番号の欄に出る。部品の名前を替えても規格の欄は変わらない。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import { addComponent, createComponentFor } from '../assemblyEdit.js';
import { buildBom, type BomResolvedData } from '../bom.js';
import { DRIVE_TIMING_FAMILY_ID } from '../catalog/families/timingBeltProfiles.js';
import { CATALOG_FAMILY_ID } from '../catalog/familyIds.js';
import { PRODUCT_CATALOG_REGISTRY } from '../catalog/registry.js';
import { createCatalogItemSource } from '../catalog/source.js';
import type { CatalogFamily, CatalogItemRow } from '../catalog/types.js';
import { placedPartName } from '../componentNames.js';
import { createAssemblyDocument } from '../createAssemblyDocument.js';
import { rigidPlacementOf } from '../fastening/frames.js';
import type { RigidPlacement } from '../placementMath.js';
import type { AssemblyDocument, Placement } from '../types.js';
import { planDriveCommand } from './applyDrive.js';
import { driveProfileOf, driveWidthOf, PRODUCT_DRIVE_CATALOG } from './driveCatalog.js';
import type { DriveRecordMember } from './driveRecord.js';

/** 形を数えない部品表（名前・数・規格の欄だけを見る）。 */
const NO_BODIES: BomResolvedData = { partKeys: new Map(), bodies: new Map() };
const MEMBERS: readonly [DriveRecordMember, DriveRecordMember] = [{ componentId: 'component-1' }, { componentId: 'component-2' }];
const mm = (value: number) => expressionValueFromNumber(value);
const at = (x: number): Placement => ({ position: [mm(x), mm(0), mm(0)], rotation: [0, 0, 0, 1] });

interface FamilyRow {
  readonly family: CatalogFamily;
  readonly row: CatalogItemRow;
}

function placementsOf(document: AssemblyDocument): Map<string, RigidPlacement> {
  return new Map(document.components.map((component) => [component.id, rigidPlacementOf(component.placement)]));
}

async function pulleyRow(key: string): Promise<FamilyRow> {
  const id = CATALOG_FAMILY_ID.timingPulleyTrapezoidal;
  await PRODUCT_CATALOG_REGISTRY.ensure([id, DRIVE_TIMING_FAMILY_ID]);
  const family = PRODUCT_CATALOG_REGISTRY.loaded(id);
  const row = family?.rows.find((candidate) => candidate.key === key);
  if (family === undefined || row === undefined) throw new Error(`歯付きプーリーの行がありません: ${key}`);
  return { family, row };
}

/** 選ぶ窓で置いた時と同じく、族の部品名（欄は既定の値）を名前の頭にして置く。 */
function place(document: AssemblyDocument, { family, row }: FamilyRow, placement: Placement): AssemblyDocument {
  const source = createCatalogItemSource(family, row);
  const partName = placedPartName(source, { registry: PRODUCT_CATALOG_REGISTRY, buildStandardPartFromSource: () => null });
  if (partName === null) throw new Error(`部品名がありません: ${row.key}`);
  return addComponent(document, createComponentFor(document, source, { partName, placement }));
}

describe('歯付きベルトを掛けた組立の部品表（Q-04b）', () => {
  // 呼び・幅の呼び・歯数は呼びの行の表（timingBeltProfiles.ts の BASE）に在る組。プーリーは同じ歯形・同じ幅の呼びの歯数 20 の行。
  // 2 つ目の輪は、選んだ歯数に合う中心距離（XL 203.2・L 371.475・H 444.5 mm）より近くに置き、命令に動かさせる。
  it.each([
    { profileKey: 'XL', widthKey: '031', teeth: 100, pulleyKey: 'XL-031-20', secondX: 150 },
    { profileKey: 'L', widthKey: '050', teeth: 98, pulleyKey: 'L-050-20', secondX: 300 },
    { profileKey: 'H', widthKey: '100', teeth: 90, pulleyKey: 'H-100-20', secondX: 300 },
  ])('$profileKey $widthKey 歯数$teeth: 部品表は 2 行で、ベルトの名前に呼び・歯数・幅、プーリーの名前に行の呼びが出る',
    async ({ profileKey, widthKey, teeth, pulleyKey, secondX }) => {
      const pulley = await pulleyRow(pulleyKey);
      let document = createAssemblyDocument('組立');
      document = place(document, pulley, at(0));
      document = place(document, pulley, at(secondX));
      const result = planDriveCommand(document, placementsOf(document), PRODUCT_DRIVE_CATALOG,
        { kind: 'timingBelt', members: MEMBERS, profileKey, widthKey, selection: teeth, move: 1 });
      if (!result.ok || result.document === null) throw new Error(`掛けられません: ${profileKey} ${widthKey} 歯数${String(teeth)}`);
      expect(result.componentIds).toHaveLength(1);

      const profile = driveProfileOf(PRODUCT_DRIVE_CATALOG, 'timingBelt', profileKey);
      const width = profile === null ? null : driveWidthOf(profile, widthKey);
      if (profile === null || width === null) throw new Error(`呼びがありません: ${profileKey} ${widthKey}`);
      const rows = buildBom(result.document, NO_BODIES);
      expect(rows).toHaveLength(2);
      const byQuantity = new Map(rows.map(row => [row.quantity, row]));
      expect(byQuantity.get(1)?.name).toBe(`歯付きベルト ${profile.row.size} 歯数${String(teeth)} 幅${String(width)}`);
      expect(byQuantity.get(1)?.standardDetails?.confirmation).toBe(profile.row.verification);
      expect(byQuantity.get(1)?.standardDetails).toMatchObject({
        number: profile.row.standardLabel,
        mechanical: { kind: 'timingBelt', designation: profileKey, teeth, widthMm: width },
      });
      const renamed = { ...result.document, components: result.document.components.map((component) =>
        component.id === result.componentIds[0] ? { ...component, name: '交換用ベルト' } : component) };
      expect(buildBom(renamed, NO_BODIES).find((row) => row.quantity === 1)).toMatchObject({
        name: '交換用ベルト', standardDetails: byQuantity.get(1)?.standardDetails,
      });
      expect(byQuantity.get(2)?.name).toBe(`歯付きプーリー ${pulley.row.size} 穴径4`);
      expect(byQuantity.get(2)?.standardDetails?.number).toBe(pulley.row.standardLabel);
    });
});
