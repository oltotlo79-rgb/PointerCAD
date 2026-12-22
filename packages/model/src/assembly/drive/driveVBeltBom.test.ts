/**
 * V プーリー(JIS B 1854)を 2 つ置き、製品の表の V ベルト(JIS K 6323)を掛けて、長さの線・部品表・溝の面の確かめを見る(Q-04d)。
 * 長さの線の期待は、規格の長さ測定用プーリー(表 5)の定数 K(同じ径の輪 2 つに掛けた長さ − 中心距離の 2 倍)から決まる。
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

const BELT_FAMILY_ID = 'drive-v-belt-jis-k6323';
const ROUNDING = { boreDiameter: '20', mouthRadius: '0.3', grooveRootRadius: '1', edgeRadius: '2' };

interface PlacedPulley {
  readonly key: string;
  readonly datumDiameter: string;
  readonly x: number;
}

async function pulleys(placed: readonly PlacedPulley[]): Promise<AssemblyDocument> {
  await PRODUCT_CATALOG_REGISTRY.ensure([CATALOG_FAMILY_ID.classicalVPulley, BELT_FAMILY_ID]);
  const family = PRODUCT_CATALOG_REGISTRY.loaded(CATALOG_FAMILY_ID.classicalVPulley);
  let document = createAssemblyDocument('組立');
  for (const { key, datumDiameter, x } of placed) {
    const row = family?.rows.find((candidate) => candidate.key === key);
    if (family === undefined || row === undefined) throw new Error(`V プーリーの行がありません: ${key}`);
    const values = { ...ROUNDING, datumDiameter };
    document = addComponent(document, createComponentFor(document, createCatalogItemSource(family, row, values), {
      partName: family.partName(row, values),
      placement: { position: [expressionValueFromNumber(x), expressionValueFromNumber(0), expressionValueFromNumber(0)], rotation: [0, 0, 0, 1] },
    }));
  }
  return document;
}

function hang(document: AssemblyDocument,
  request: Pick<DriveCommandRequest, 'profileKey' | 'selection' | 'move'> & Partial<Pick<DriveCommandRequest, 'members'>>) {
  const placements = new Map(document.components.map(({ id, placement }) => [id, rigidPlacementOf(placement)]));
  return planDriveCommand(document, placements, PRODUCT_DRIVE_CATALOG,
    { kind: 'vBelt', members: [{ componentId: 'component-1' }, { componentId: 'component-2' }], ...request });
}

describe('V プーリー 2 つに V ベルトを掛ける(Q-04d)', () => {
  // 呼び径は表 5 のデータム径。M だけは有効径 63.66 の周が K になる。
  it.each([['M', 'M-1', '58.27', 200], ['A', 'A-1', '95.49', 300], ['B', 'B-1', '127.32', 400], ['C', 'C-3', '222.82', 700]])(
    '%s: 同じ径の輪 2 つに掛けた長さは、中心距離の 2 倍 + 定数 K', async (profileKey, key, datumDiameter, constant) => {
      const document = await pulleys([{ key, datumDiameter, x: 0 }, { key, datumDiameter, x: 500 }]);
      const result = hang(document, { profileKey });
      if (!result.ok) throw new Error(result.failure.code);
      // 定数は丸めた値で、径は 0.01 mm まで。M の径は 58.27 + 2 × 2.7 = 63.67 で、周は K と 0.03 mm 違う。
      expect(Math.abs(result.plan.path.length - 1000 - constant)).toBeLessThan(0.05);
    });

  it('長さを選んで掛けると、部品表に規格の番号と、種類・呼び番号・長さが出る', async () => {
    const document = await pulleys([{ key: 'A-3', datumDiameter: '100', x: 0 }, { key: 'A-3', datumDiameter: '200', x: 250 }]);
    const result = hang(document, { profileKey: 'A', selection: 1016, move: 1 });
    if (!result.ok || result.document === null) throw new Error('掛けられません');
    expect(result.plan.notices).toEqual([]);
    const belt = buildBom(result.document, { partKeys: new Map(), bodies: new Map() }).find(({ name }) => name === 'Vベルト A 長さ1016');
    expect(belt).toMatchObject({ quantity: 1, standardDetails: { number: 'JIS K 6323:2008',
      mechanical: { kind: 'vBelt', designation: 'A 40', lengthMm: 1016 } } });
  });

  it('表に無い長さでも掛けられるが、知らせを出し、部品表に規格の番号を付けない', async () => {
    const document = await pulleys([{ key: 'A-1', datumDiameter: '100', x: 0 }, { key: 'A-1', datumDiameter: '200', x: 250 }]);
    const result = hang(document, { profileKey: 'A', selection: 1000, move: 1 });
    if (!result.ok || result.document === null) throw new Error('掛けられません');
    expect(result.plan.notices.map(({ code }) => code)).toEqual(['lengthNotInSeries']);
    const belt = buildBom(result.document, { partKeys: new Map(), bodies: new Map() }).find(({ name }) => name === 'Vベルト A 長さ1000');
    expect(belt?.standardDetails).toEqual({ number: '', confirmation: 'unverified' });
  });

  it('溝の種類がベルトと違うプーリーは、何番目の輪かを付けて断り、大きさを手で入れた輪は通す', async () => {
    const document = await pulleys([{ key: 'B-1', datumDiameter: '125', x: 0 }, { key: 'A-1', datumDiameter: '125', x: 400 }]);
    expect(hang(document, { profileKey: 'B' })).toEqual({ ok: false, failure: { code: 'beltSectionMismatch', detail: { wheel: 1 } } });
    expect(hang(document, { profileKey: 'A' })).toEqual({ ok: false, failure: { code: 'beltSectionMismatch', detail: { wheel: 0 } } });
    const originAxis = { kind: 'origin', componentId: 'component-2', element: 'z' } as const;
    expect(hang(document, { profileKey: 'B', members: [{ componentId: 'component-1' }, { componentId: 'component-2', axis: originAxis }] }))
      .toMatchObject({ ok: false, failure: { code: 'beltSectionMismatch', detail: { wheel: 1 } } });
    const size = { type: 'referenceDiameter', diameter: 125 } as const;
    expect(hang(document, { profileKey: 'B', members: [{ componentId: 'component-1' }, { componentId: 'component-2', size }] }).ok).toBe(true);
    expect(hang(document, { profileKey: 'B', members: [{ componentId: 'component-1' },
      { componentId: 'component-2', axis: originAxis, size }] }).ok).toBe(true);
  });

  it('偶数の溝どうしは同じ側の溝に掛かり、奇数の溝と並べた時は溝の面が揃っていないと断る', async () => {
    const even = await pulleys([{ key: 'A-2', datumDiameter: '100', x: 0 }, { key: 'A-2', datumDiameter: '200', x: 400 }]);
    expect(hang(even, { profileKey: 'A' }).ok).toBe(true);
    const mixed = await pulleys([{ key: 'A-1', datumDiameter: '100', x: 0 }, { key: 'A-2', datumDiameter: '200', x: 400 }]);
    expect(hang(mixed, { profileKey: 'A' })).toMatchObject({ ok: false, failure: { code: 'notCoplanar', detail: { offset: 7.5 } } });
  });
});
