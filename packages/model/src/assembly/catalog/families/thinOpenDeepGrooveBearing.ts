import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { CATALOG_FAMILY_ID } from '../familyIds.js';
import { buildRadialBearingPart, radialBearingVolume, type RadialBearingDimensions } from '../profiles/radialBearing.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

import { THIN_OPEN_BEARING_ROWS } from './thinOpenDeepGrooveBearingRows.js';

const TITLE = CATALOG_EVIDENCE_TITLES.thinOpenDeepGrooveBearing;

function radialDimensions(row: CatalogItemRow): RadialBearingDimensions {
  return { boreDiameter: row.dims.boreDiameter ?? NaN, outsideDiameter: row.dims.outsideDiameter ?? NaN,
    width: row.dims.width ?? NaN };
}

function nameOf(row: CatalogItemRow): string {
  return `薄形深溝玉軸受 ${row.size}`;
}

export const THIN_OPEN_DEEP_GROOVE_FAMILY: CatalogFamily = {
  id: CATALOG_FAMILY_ID.thinOpenDeepGrooveBearing,
  group: 'mechanical',
  kindKey: 'catalog.mechanical.kind.thinOpenDeepGrooveBearing',
  catalogRevision: 'thin-open-deep-groove-bearing-68-69-r1',
  generatorRevision: 'radial-bearing-1',
  options: [],
  stock: 'count',
  diagram: 'bearing',
  filterFields: [
    { key: 'boreDiameter', labelKey: 'catalog.dimension.innerDiameter', unit: 'mm', kind: 'range' },
    { key: 'outsideDiameter', labelKey: 'catalog.dimension.outerDiameter', unit: 'mm', kind: 'range' },
    { key: 'width', labelKey: 'catalog.dimension.width', unit: 'mm', kind: 'range' },
  ],
  rows: THIN_OPEN_BEARING_ROWS.map(([key, d, D, B, r, first, second]) => ({
    key, size: key,
    standardLabel: TITLE,
    evidence: { title: TITLE, edition: null,
      locator: first === undefined ? '' : `冊子 2203/E ${first}／冊子 B2100E-4 ${second} 開放形 ${key} d・D・B・r最小`, reference: '' },
    dims: { boreDiameter: d, outsideDiameter: D, width: B, minimumChamfer: r },
    verification: 'manufacturer-catalog',
    verified: true,
    note: '',
    omitDefaultDensity: true,
    simplified: ['内輪・転動体の帯・外輪の簡略形状。表の最小面取りは形に加えない。'],
  } satisfies CatalogItemRow)),
  build: (row) => buildRadialBearingPart(radialDimensions(row), nameOf(row)),
  nominalVolume: (row) => radialBearingVolume(radialDimensions(row)),
  partName: nameOf,
};
