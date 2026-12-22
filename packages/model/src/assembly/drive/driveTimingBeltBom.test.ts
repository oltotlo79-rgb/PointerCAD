/**
 * Q-04b（docs/次の版の作業一覧.md の Q-04 の行）の「掛けた物が部品表に呼びと長さで出る」を、今ある呼び（台形歯形の歯付きベルト
 * XL・L・H と、円弧歯形の H3M・H5M・H8M）で見る。同じ歯形の歯付きプーリーを 2 つ置き、ベルトを掛ける命令（applyDrive.ts の planDriveCommand）で 2 つ目の輪を
 * 選んだ歯数に合う中心距離へ動かして掛け、その文書の部品表を作る。
 * 期待は、呼びの行（driveCatalog.ts の表）・選んだ幅の呼びと歯数・置いたプーリーの行から決まる。ベルトの行の規格の番号は、
 * 行の規格の表示（2 つの規格を並べた形）がそのまま部品表の規格の番号の欄に出る。部品の名前を替えても規格の欄は変わらない。
 * 掛けた後の追従（Q-05。syncDrives.ts）も、検査だけの表でなく製品の表で見る。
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
import type { AssemblyComponent, AssemblyDocument, Placement } from '../types.js';
import { planDriveCommand } from './applyDrive.js';
import { driveProfileOf, driveWidthOf, PRODUCT_DRIVE_CATALOG } from './driveCatalog.js';
import type { DriveRecordMember } from './driveRecord.js';
import { driveChecks, syncDrives } from './syncDrives.js';

/** 形を数えない部品表（名前・数・規格の欄だけを見る）。 */
const NO_BODIES: BomResolvedData = { partKeys: new Map(), bodies: new Map() };
const MEMBERS: readonly [DriveRecordMember, DriveRecordMember] = [{ componentId: 'component-1' }, { componentId: 'component-2' }];
const mm = (value: number) => expressionValueFromNumber(value);
const at = (x: number): Placement => ({ position: [mm(x), mm(0), mm(0)], rotation: [0, 0, 0, 1] });

interface FamilyRow {
  readonly family: CatalogFamily;
  readonly row: CatalogItemRow;
  /** 既定から替える欄の値。 */
  readonly values?: Readonly<Record<string, string>>;
}

interface HungBelt {
  readonly profileKey: string;
  readonly widthKey: string;
  readonly teeth: number;
  readonly pulley: FamilyRow;
  readonly secondX: number;
}

function placementsOf(document: AssemblyDocument): Map<string, RigidPlacement> {
  return new Map(document.components.map((component) => [component.id, rigidPlacementOf(component.placement)]));
}

async function pulleyRow(key: string, id: string = CATALOG_FAMILY_ID.timingPulleyTrapezoidal,
  beltFamilyId: string = DRIVE_TIMING_FAMILY_ID): Promise<FamilyRow> {
  await PRODUCT_CATALOG_REGISTRY.ensure([id, beltFamilyId]);
  const family = PRODUCT_CATALOG_REGISTRY.loaded(id);
  const row = family?.rows.find((candidate) => candidate.key === key);
  if (family === undefined || row === undefined) throw new Error(`歯付きプーリーの行がありません: ${key}`);
  return { family, row };
}

/** 選ぶ窓で置いた時と同じく、族の部品名（欄は既定の値）を名前の頭にして置く。 */
function place(document: AssemblyDocument, { family, row, values }: FamilyRow, placement: Placement): AssemblyDocument {
  const source = createCatalogItemSource(family, row, values);
  const partName = placedPartName(source, { registry: PRODUCT_CATALOG_REGISTRY, buildStandardPartFromSource: () => null });
  if (partName === null) throw new Error(`部品名がありません: ${row.key}`);
  return addComponent(document, createComponentFor(document, source, { partName, placement }));
}

/** 円弧歯形の歯付きプーリーの行。ベルトの幅が面の幅を超えると掛けられないので、面の幅を選ぶ。 */
async function curvedPulley(key: string, profileKey: string, faceWidth: string): Promise<FamilyRow> {
  const beltFamilyId = driveProfileOf(PRODUCT_DRIVE_CATALOG, 'timingBelt', profileKey)?.family.id;
  if (beltFamilyId === undefined) throw new Error(`呼びがありません: ${profileKey}`);
  return { ...await pulleyRow(key, CATALOG_FAMILY_ID.timingPulleyJisH, beltFamilyId), values: { faceWidth } };
}

/** プーリーを 2 つ置き、2 つ目を動かして製品の表のベルトを掛けた文書と、置かれたベルトの id。 */
function hang({ profileKey, widthKey, teeth, pulley, secondX }: HungBelt): { readonly document: AssemblyDocument; readonly beltId: string } {
  const document = place(place(createAssemblyDocument('組立'), pulley, at(0)), pulley, at(secondX));
  const result = planDriveCommand(document, placementsOf(document), PRODUCT_DRIVE_CATALOG,
    { kind: 'timingBelt', members: MEMBERS, profileKey, widthKey, selection: teeth, move: 1 });
  if (!result.ok || result.document === null) throw new Error(`掛けられません: ${profileKey} ${widthKey} 歯数${String(teeth)}`);
  expect(result.componentIds).toHaveLength(1);
  return { document: result.document, beltId: result.componentIds[0] };
}

function componentOf(document: AssemblyDocument, id: string): AssemblyComponent {
  const found = document.components.find((component) => component.id === id);
  if (found === undefined) throw new Error(`部品がありません: ${id}`);
  return found;
}

/** 2 つ目の輪だけを動かした文書。 */
function withSecondWheelAt(document: AssemblyDocument, x: number, y: number): AssemblyDocument {
  const placement: Placement = { position: [mm(x), mm(y), mm(0)], rotation: [0, 0, 0, 1] };
  return { ...document, components: document.components.map((component) =>
    component.id === MEMBERS[1].componentId ? { ...component, placement } : component) };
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

  // 円弧歯形。歯数は長さの系列（curvedTimingBeltRows.ts の series）、幅は基準幅（nominalWidths）に在る組。
  // ピッチ周長は 歯数 × ピッチ（H3M 40 × 3、H5M 60 × 5、H8M 60 × 8 mm）。中心距離は（歯数 − 輪の歯数）× ピッチ ÷ 2。
  it.each([
    { profileKey: 'H3M', widthKey: '6', teeth: 40, pulleyKey: 'H3M-14', secondX: 35, center: 39, pitchLengthMm: 120 },
    { profileKey: 'H5M', widthKey: '9', teeth: 60, pulleyKey: 'H5M-14', secondX: 100, center: 115, pitchLengthMm: 300 },
    { profileKey: 'H8M', widthKey: '20', teeth: 60, pulleyKey: 'H8M-22', secondX: 140, center: 152, pitchLengthMm: 480 },
  ])('$profileKey 幅$widthKey 歯数$teeth: 部品表に長さを含む呼び・歯数・ピッチ周長・幅が出る',
    async ({ profileKey, widthKey, teeth, pulleyKey, secondX, center, pitchLengthMm }) => {
      const pulley = await curvedPulley(pulleyKey, profileKey, widthKey);
      const { document, beltId } = hang({ profileKey, widthKey, teeth, pulley, secondX });
      expect(componentOf(document, MEMBERS[1].componentId).placement.position[0].value).toBeCloseTo(center, 5);
      const rows = buildBom(document, NO_BODIES);
      expect(rows).toHaveLength(2);
      const name = `歯付きベルト ${profileKey} 歯数${String(teeth)} 幅${widthKey}`;
      expect(rows.find(({ componentIds }) => componentIds.includes(beltId))).toMatchObject({
        name, quantity: 1,
        standardDetails: {
          number: 'JIS B 1857-1:2015', confirmation: 'final-standard',
          mechanical: { kind: 'timingBelt', designation: `${String(pitchLengthMm)} ${profileKey} ${widthKey}`, teeth,
            widthMm: Number(widthKey), pitchLengthMm, generatedName: name },
        },
      });
    });

  it.each(['XL', 'H5M'])('%s: 製品の表で掛けたベルトは輪の移動に追従し、合わない所では理由を出して、部品表の呼びと長さを保つ', async (profileKey) => {
    const { document, beltId } = hang(profileKey === 'XL'
      ? { profileKey, widthKey: '031', teeth: 60, pulley: await pulleyRow('XL-031-20'), secondX: 80 }
      : { profileKey, widthKey: '9', teeth: 60, pulley: await curvedPulley('H5M-14', profileKey, '9'), secondX: 100 });
    const beltRow = (current: AssemblyDocument) => buildBom(current, NO_BODIES).find(({ componentIds }) => componentIds.includes(beltId));
    const hungRow = beltRow(document);
    expect(hungRow?.standardDetails?.mechanical).toMatchObject({ kind: 'timingBelt', teeth: 60 });
    expect(driveChecks(document)).toEqual([]);
    const center = componentOf(document, MEMBERS[1].componentId).placement.position[0].value;

    // 同じ中心距離のまま +Y へ回すと、ベルトも Z 軸まわりに 90° 回る。
    const turned = syncDrives(withSecondWheelAt(document, 0, center), undefined, document);
    const { rotation } = componentOf(turned, beltId).placement;
    [0, 0, Math.SQRT1_2, Math.SQRT1_2].forEach((expected, index) => { expect(rotation[index]).toBeCloseTo(expected, 9); });
    expect(driveChecks(turned)).toEqual([]);
    expect(beltRow(turned)).toEqual(hungRow);

    // 選んだ歯数に合わない中心距離では、ベルトを元のまま残して理由を返す。
    const apart = withSecondWheelAt(document, center + 5, 0);
    expect(syncDrives(apart, undefined, document)).toBe(apart);
    expect(driveChecks(apart)).toMatchObject([{ kind: 'issue', code: 'centerNotAtSelection' }]);
    expect(beltRow(apart)).toEqual(hungRow);
  });
});
