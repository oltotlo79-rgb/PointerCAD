import { DISC_SPRING_ENTRY } from '../registry/p13Identity.js';
import { buildDiscSpringPart, type DiscSpringDimensions } from '../profiles/discSpring.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

import { DISC_SPRING_CATALOG_ROWS } from './discSpringCatalogRows.js';

const title = '皿ばねの公称寸法表';

const rows = DISC_SPRING_CATALOG_ROWS.map(([key, innerDiameter, outerDiameter, thickness, effectiveHeight, freeHeight, page]) => ({
  key,
  size: `d${innerDiameter} × D${outerDiameter} × t${thickness} × h${effectiveHeight} × Ho${freeHeight} mm`,
  standardLabel: '皿ばね（公称寸法）',
  materialLabel: 'ばね用鋼（鋼種未指定）',
  omitDefaultDensity: true,
  dims: { innerDiameter, outerDiameter, thickness, effectiveHeight, freeHeight },
  evidence: { title, edition: null, locator: page === undefined ? '' : `公称寸法表 p.${page}、d・D・t・h・Ho`, reference: '' },
  verification: 'manufacturer-catalog',
  verified: true,
  note: '',
  simplified: ['公称自由形状。端の丸み・接触面の加工は省略。有効高さ h は表の値です。'],
} satisfies CatalogItemRow));

function dimensionsOf(row: CatalogItemRow): DiscSpringDimensions {
  return {
    innerDiameter: row.dims.innerDiameter ?? NaN,
    outerDiameter: row.dims.outerDiameter ?? NaN,
    thickness: row.dims.thickness ?? NaN,
    effectiveHeight: row.dims.effectiveHeight ?? NaN,
    freeHeight: row.dims.freeHeight ?? NaN,
  };
}

function partName(row: CatalogItemRow): string {
  return `皿ばね ${row.size}`;
}

export const DISC_SPRING_CATALOG_FAMILY: CatalogFamily = {
  ...DISC_SPRING_ENTRY,
  catalogRevision: 'disc-spring-catalog-r1',
  generatorRevision: 'disc-spring-free-profile-r1',
  stock: 'count',
  options: [],
  diagram: null,
  rows,
  filterFields: [
    { key: 'innerDiameter', labelKey: 'catalog.dimension.innerDiameter', kind: 'range', unit: 'mm' },
    { key: 'outerDiameter', labelKey: 'catalog.dimension.outerDiameter', kind: 'range', unit: 'mm' },
    { key: 'thickness', labelKey: 'catalog.dimension.thickness', kind: 'range', unit: 'mm' },
    { key: 'freeHeight', labelKey: 'catalog.dimension.springFreeHeight', kind: 'range', unit: 'mm' },
    { key: 'effectiveHeight', labelKey: 'catalog.dimension.springEffectiveHeight', kind: 'range', unit: 'mm' },
  ],
  build: (row) => buildDiscSpringPart(dimensionsOf(row), partName(row)),
  nominalVolume: () => null,
  partName,
};
