/**
 * 寸法の表の開口の寸法(P-19): 開放形リニアブシュの開口の幅・開口の角度・溝底の径・両側の溝の外端の間隔を単位つきで出し、
 * 値を持たない族の表には足さない事。同じ開口の幅の鍵を持つ E 形止め輪にも同じ名前で出る事。
 */
import { PRODUCT_CATALOG_REGISTRY } from '@pointercad/model';
import { beforeAll, describe, expect, it } from 'vitest';

import { t } from '../i18n/t.js';
import { familyFigurePart } from './dimensionTable.js';

beforeAll(async () => { await PRODUCT_CATALOG_REGISTRY.ensure(['linear-bush-open-metric', 'wrapped-bush', 'e-ring']); });

function rowsOf(familyId: string, rowKey: string) {
  const family = PRODUCT_CATALOG_REGISTRY.loaded(familyId);
  const row = family?.rows.find((candidate) => candidate.key === rowKey);
  if (family === undefined || row === undefined) throw new Error(`行が無い: ${familyId}/${rowKey}`);
  return familyFigurePart(family, row, {}).rows;
}

describe('開口の寸法の表', () => {
  it('開放形リニアブシュは開口の幅・角度と溝の寸法を、行の順に単位つきで出す', () => {
    expect(rowsOf('linear-bush-open-metric', 'd13-D23-L32').map((item) => [item.key, t(item.label), item.value, item.unit]))
      .toEqual([
        ['innerDiameter', '内径', 13, 'mm'], ['outerDiameter', '外径', 23, 'mm'], ['length', '長さ', 32, 'mm'],
        ['openingWidth', '開口の幅', 9, 'mm'], ['openingAngle', '開口の角度', 80, '°'], ['grooveWidth', '溝幅 m', 1.3, 'mm'],
        ['grooveBottomDiameter', '溝底の径', 22, 'mm'], ['grooveOuterEdgeSpan', '両側の溝の外端の間隔', 23, 'mm'],
      ]);
  });

  it('開口の寸法を持たない巻きブシュの表は、内径・外径・肉厚・長さのまま', () => {
    expect(rowsOf('wrapped-bush', 'd3-L3').map((item) => item.key))
      .toEqual(['innerDiameter', 'outerDiameter', 'wallThickness', 'length']);
  });

  it('開口の幅を持つ E 形止め輪にも、開口の幅を mm で出す', () => {
    expect(rowsOf('e-ring', '0.8').filter((item) => item.key === 'openingWidth')
      .map((item) => [t(item.label), item.value, item.unit])).toEqual([['開口の幅', 0.7, 'mm']]);
  });
});
