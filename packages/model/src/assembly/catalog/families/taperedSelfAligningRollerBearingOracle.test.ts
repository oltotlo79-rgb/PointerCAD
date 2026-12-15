import { expect, it } from 'vitest';

import { resolvePart } from '../../../part/resolvePart.js';
import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';

const READING = [
  ["22205K", 25, 52, 18, 1],
  ["22206K", 30, 62, 20, 1],
  ["22207K", 35, 72, 23, 1.1],
  ["22208K", 40, 80, 23, 1.1],
  ["22209K", 45, 85, 23, 1.1],
  ["22210K", 50, 90, 23, 1.1],
  ["22211K", 55, 100, 25, 1.5],
  ["22212K", 60, 110, 28, 1.5],
  ["22213K", 65, 120, 31, 1.5],
  ["22214K", 70, 125, 31, 1.5],
  ["22215K", 75, 130, 31, 1.5],
  ["22216K", 80, 140, 33, 2],
  ["22217K", 85, 150, 36, 2],
  ["22218K", 90, 160, 40, 2],
  ["22219K", 95, 170, 43, 2.1],
  ["22220K", 100, 180, 46, 2.1],
  ["22222K", 110, 200, 53, 2.1],
  ["22224K", 120, 215, 58, 2.1],
  ["22226K", 130, 230, 64, 3],
  ["22228K", 140, 250, 68, 3],
  ["22230K", 150, 270, 73, 3],
  ["22232K", 160, 290, 80, 3],
  ["22234K", 170, 310, 86, 4],
  ["22236K", 180, 320, 86, 4],
  ["22238K", 190, 340, 92, 4],
  ["22240K", 200, 360, 98, 4],
  ["22244K", 220, 400, 108, 4],
  ["22248K", 240, 440, 120, 4],
  ["22252K", 260, 480, 130, 5],
  ["22256K", 280, 500, 130, 5],
  ["22260K", 300, 540, 140, 5],
  ["22264K", 320, 580, 150, 5],
  ["22308K", 40, 90, 33, 1.5],
  ["22309K", 45, 100, 36, 1.5],
  ["22310K", 50, 110, 40, 2],
  ["22311K", 55, 120, 43, 2],
  ["22312K", 60, 130, 46, 2.1],
  ["22313K", 65, 140, 48, 2.1],
  ["22314K", 70, 150, 51, 2.1],
  ["22315K", 75, 160, 55, 2.1],
  ["22316K", 80, 170, 58, 2.1],
  ["22317K", 85, 180, 60, 3],
  ["22318K", 90, 190, 64, 3],
  ["22319K", 95, 200, 67, 3],
  ["22320K", 100, 215, 73, 3],
  ["22322K", 110, 240, 80, 3],
  ["22324K", 120, 260, 86, 3],
  ["22326K", 130, 280, 93, 4],
  ["22328K", 140, 300, 102, 4],
  ["22330K", 150, 320, 108, 4],
  ["22332K", 160, 340, 114, 4],
  ["22334K", 170, 360, 120, 4],
  ["22336K", 180, 380, 126, 4],
  ["22338K", 190, 400, 132, 5],
  ["22340K", 200, 420, 138, 5],
  ["22344K", 220, 460, 145, 5],
  ["22348K", 240, 500, 155, 5],
  ["22352K", 260, 540, 165, 6],
  ["22356K", 280, 580, 175, 6],
  ["22360K", 300, 620, 185, 7.5],
  ["230/500K", 500, 720, 167, 6],
  ["230/530K", 530, 780, 185, 6],
  ["230/560K", 560, 820, 195, 6],
  ["230/600K", 600, 870, 200, 6],
  ["23022K", 110, 170, 45, 2],
  ["23024K", 120, 180, 46, 2],
  ["23026K", 130, 200, 52, 2],
  ["23028K", 140, 210, 53, 2],
  ["23030K", 150, 225, 56, 2.1],
  ["23032K", 160, 240, 60, 2.1],
  ["23034K", 170, 260, 67, 2.1],
  ["23036K", 180, 280, 74, 2.1],
  ["23038K", 190, 290, 75, 2.1],
  ["23040K", 200, 310, 82, 2.1],
  ["23044K", 220, 340, 90, 3],
  ["23048K", 240, 360, 92, 3],
  ["23052K", 260, 400, 104, 4],
  ["23056K", 280, 420, 106, 4],
  ["23060K", 300, 460, 118, 4],
  ["23064K", 320, 480, 121, 4],
  ["23068K", 340, 520, 133, 5],
  ["23072K", 360, 540, 134, 5],
  ["23076K", 380, 560, 135, 5],
  ["23080K", 400, 600, 148, 5],
  ["23084K", 420, 620, 150, 5],
  ["23088K", 440, 650, 157, 6],
  ["23092K", 460, 680, 163, 6],
  ["23096K", 480, 700, 165, 6],
];

it('独立した寸法表で一致するKの呼びだけを小端径と公称1:12の外形に使う', async () => {
  const identity = 'self-aligning-roller-bearing-tapered-1-12';
  await PRODUCT_CATALOG_REGISTRY.ensure([identity]);
  const family = PRODUCT_CATALOG_REGISTRY.loaded(identity);
  if (!family) throw new Error('The verified tapered roller family was not registered');
  expect(family.rows.map((row) => [row.key, row.dims.boreDiameter, row.dims.outsideDiameter, row.dims.width, row.dims.minimumChamfer]))
    .toEqual(READING);
  expect(family.stock).toBe('count');
  const row = family.rows.find((entry) => entry.key === '22205K');
  if (!row) throw new Error('Missing 22205K');
  expect(row.evidence.locator).toContain('B-218／305');
  const part = family.build(row, {});
  if (!part) throw new Error('Missing nominal envelope');
  const [outer, bore, cut] = part.solids;
  expect(outer).toMatchObject({ kind: 'primitive', shape: { kind: 'cylinder', radius: { value: 26 } } });
  expect(bore).toMatchObject({ kind: 'primitive', shape: { kind: 'cone', bottomRadius: { value: 12.5 }, height: { value: 18 } } });
  if (bore?.kind !== 'primitive' || bore.shape.kind !== 'cone') throw new Error('Enclosed bore is not an analytic taper');
  expect(bore.shape.topRadius.value).toBeCloseTo((25 + 18 / 12) / 2, 12);
  expect(cut).toMatchObject({ kind: 'boolean', operation: 'subtract' });
  expect(resolvePart(part).errors).toEqual([]);
  expect(family.nominalVolume(row, {})).toBeNull();
});
