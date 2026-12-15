import { expect, it } from 'vitest';

import { resolvePart } from '../../../part/resolvePart.js';
import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import { SELF_ALIGNING_BALL_TAPERED_BORE as family } from './taperedSelfAligningBallBearing.js';

const SOURCE = [
  ["1204K", 20, 47, 14, 1],
  ["1205K", 25, 52, 15, 1],
  ["1206K", 30, 62, 16, 1],
  ["1207K", 35, 72, 17, 1.1],
  ["1208K", 40, 80, 18, 1.1],
  ["1209K", 45, 85, 19, 1.1],
  ["1210K", 50, 90, 20, 1.1],
  ["1211K", 55, 100, 21, 1.5],
  ["1212K", 60, 110, 22, 1.5],
  ["1213K", 65, 120, 23, 1.5],
  ["1215K", 75, 130, 25, 1.5],
  ["1216K", 80, 140, 26, 2],
  ["1217K", 85, 150, 28, 2],
  ["1218K", 90, 160, 30, 2],
  ["1219K", 95, 170, 32, 2.1],
  ["1220K", 100, 180, 34, 2.1],
  ["1222K", 110, 200, 38, 2.1],
  ["1304K", 20, 52, 15, 1.1],
  ["1305K", 25, 62, 17, 1.1],
  ["1306K", 30, 72, 19, 1.1],
  ["1307K", 35, 80, 21, 1.5],
  ["1309K", 45, 100, 25, 1.5],
  ["1310K", 50, 110, 27, 2],
  ["1311K", 55, 120, 29, 2],
  ["1312K", 60, 130, 31, 2.1],
  ["1313K", 65, 140, 33, 2.1],
  ["1315K", 75, 160, 37, 2.1],
  ["1316K", 80, 170, 39, 2.1],
  ["1317K", 85, 180, 41, 3],
  ["1318K", 90, 190, 43, 3],
  ["1319K", 95, 200, 45, 3],
  ["1320K", 100, 215, 47, 3],
  ["1322K", 110, 240, 50, 3],
  ["2204K", 20, 47, 18, 1],
  ["2205K", 25, 52, 18, 1],
  ["2206K", 30, 62, 20, 1],
  ["2207K", 35, 72, 23, 1.1],
  ["2208K", 40, 80, 23, 1.1],
  ["2209K", 45, 85, 23, 1.1],
  ["2210K", 50, 90, 23, 1.1],
  ["2211K", 55, 100, 25, 1.5],
  ["2212K", 60, 110, 28, 1.5],
  ["2213K", 65, 120, 31, 1.5],
  ["2215K", 75, 130, 31, 1.5],
  ["2216K", 80, 140, 33, 2],
  ["2217K", 85, 150, 36, 2],
  ["2218K", 90, 160, 40, 2],
  ["2219K", 95, 170, 43, 2.1],
  ["2220K", 100, 180, 46, 2.1],
  ["2222K", 110, 200, 53, 2.1],
  ["2304K", 20, 52, 21, 1.1],
  ["2305K", 25, 62, 24, 1.1],
  ["2306K", 30, 72, 27, 1.1],
  ["2307K", 35, 80, 31, 1.5],
  ["2309K", 45, 100, 36, 1.5],
  ["2310K", 50, 110, 40, 2],
  ["2311K", 55, 120, 43, 2],
  ["2312K", 60, 130, 46, 2.1],
  ["2313K", 65, 140, 48, 2.1],
  ["2315K", 75, 160, 55, 2.1],
  ["2316K", 80, 170, 58, 2.1],
  ["2317K", 85, 180, 60, 3],
  ["2318K", 90, 190, 64, 3],
  ["2319K", 95, 200, 67, 3],
  ["2320K", 100, 215, 73, 3],
  ["2322K", 110, 240, 80, 3],
];

it('小径端から 1:12 の円すい穴にした K 呼びだけを登録する', async () => {
  await PRODUCT_CATALOG_REGISTRY.ensure([family.id]);
  expect(PRODUCT_CATALOG_REGISTRY.loaded(family.id)).toBe(family);
  expect(family.stock).toBe('count');
  expect(family.rows.map((row) => [row.key, row.dims.boreDiameter, row.dims.outsideDiameter, row.dims.width, row.dims.minimumChamfer]))
    .toEqual(SOURCE);
  const row = family.rows.find((entry) => entry.key === '1204K');
  if (row === undefined) throw new Error('Missing checked tapered row 1204K');
  expect(row.evidence.locator).toBe('冊子 2203/E B-82／冊子 B2100E-4 195 円すい穴1:12の小径端 d・D・B');
  const built = family.build(row, {});
  if (built === null) throw new Error('Missing published tapered envelope');
  const [outer, cone, difference] = built.solids;
  expect(outer).toMatchObject({ kind: 'primitive', shape: { kind: 'cylinder', radius: { value: 23.5 } } });
  expect(cone).toMatchObject({ kind: 'primitive', shape: { kind: 'cone', bottomRadius: { value: 10 }, height: { value: 14 } } });
  if (cone?.kind !== 'primitive' || cone.shape.kind !== 'cone') throw new Error('Profile must use an analytical taper');
  expect(cone.shape.topRadius.value).toBeCloseTo((20 + 14 / 12) / 2, 12);
  expect(difference).toMatchObject({ kind: 'boolean', operation: 'subtract' });
  expect(resolvePart(built).errors).toEqual([]);
  expect(family.nominalVolume(row, {})).toBeNull();
});
