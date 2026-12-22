/**
 * 寸法指定のスプロケットを 2 つ置き、製品の表のローラチェーン(JIS B 1801)を掛けて、コマの数と部品表を見る(Q-04f)。
 * 同じ歯数の輪 2 つの長さは 歯数 + 2 × 中心距離 ÷ ピッチ(リンク)。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import { addComponent, createComponentFor } from '../assemblyEdit.js';
import { buildBom } from '../bom.js';
import { CATALOG_FAMILY_ID } from '../catalog/familyIds.js';
import { PRODUCT_CATALOG_REGISTRY } from '../catalog/registry.js';
import { createCatalogItemSource } from '../catalog/source.js';
import { createAssemblyDocument } from '../createAssemblyDocument.js';
import { rigidPlacementOf } from '../fastening/frames.js';
import type { AssemblyDocument } from '../types.js';
import { planDriveCommand, type DriveCommandRequest } from './applyDrive.js';
import { PRODUCT_DRIVE_CATALOG } from './driveCatalog.js';

const TEETH = 15;
const PITCH = 12.7;
/** 形になる寸法の例(規格の歯形ではない)。 */
const SPROCKET = { teeth: String(TEETH), pitch: String(PITCH), tipDiameter: '66', rootDiameter: '50', seatRadius: '4', seatAngle: '110',
  tipChord: '2', faceWidth: '7', boreDiameter: '16' };

async function sprockets(centerDistance: number): Promise<AssemblyDocument> {
  await PRODUCT_CATALOG_REGISTRY.ensure([CATALOG_FAMILY_ID.measuredSprocket, 'drive-roller-chain-jis-b1801']);
  const family = PRODUCT_CATALOG_REGISTRY.loaded(CATALOG_FAMILY_ID.measuredSprocket);
  const row = family?.rows[0];
  if (family === undefined || row === undefined) throw new Error('スプロケットの族がありません');
  let document = createAssemblyDocument('組立');
  for (const x of [0, centerDistance]) {
    document = addComponent(document, createComponentFor(document, createCatalogItemSource(family, row, SPROCKET), {
      partName: family.partName(row, SPROCKET),
      placement: { position: [expressionValueFromNumber(x), expressionValueFromNumber(0), expressionValueFromNumber(0)], rotation: [0, 0, 0, 1] },
    }));
  }
  return document;
}

function hang(document: AssemblyDocument, request: Pick<DriveCommandRequest, 'profileKey' | 'selection' | 'move'>) {
  const placements = new Map(document.components.map(({ id, placement }) => [id, rigidPlacementOf(placement)]));
  return planDriveCommand(document, placements, PRODUCT_DRIVE_CATALOG,
    { kind: 'rollerChain', members: [{ componentId: 'component-1' }, { componentId: 'component-2' }], ...request });
}

describe('スプロケット 2 つにローラチェーンを掛ける(Q-04f)', () => {
  it('コマをリンク数だけ作り、部品表に規格の番号と、番号・内外・リンク数が出る', async () => {
    const result = hang(await sprockets(260), { profileKey: '40', selection: 56, move: 1 });
    if (!result.ok || result.document === null) throw new Error('掛けられません');
    // 56 リンクに合う中心距離は (56 − 15) × 12.7 ÷ 2。
    expect(result.plan.selected?.centerDistance).toBeCloseTo((56 - TEETH) * PITCH / 2, 6);
    expect(result.componentIds).toHaveLength(56);
    const bom = buildBom(result.document, { partKeys: new Map(), bodies: new Map() });
    for (const [link, name] of [['inner', '内リンク'], ['outer', '外リンク']] as const) {
      expect(bom.find((line) => line.name === `ローラチェーン 40 ${name}（56リンク）`)).toMatchObject({ quantity: 28, standardDetails: {
        number: 'JIS B 1801:2020', confirmation: 'final-standard', mechanical: { kind: 'rollerChain', designation: '40', link, links: 56 },
      } });
    }
  });

  it('ピッチの違う呼びは、何番目の輪かを付けて断る', async () => {
    expect(hang(await sprockets(260), { profileKey: '50' })).toEqual({ ok: false, failure: { code: 'profilePitchMismatch',
      detail: { wheel: 0, pitch: PITCH, profilePitch: 15.875 } } });
  });
});
