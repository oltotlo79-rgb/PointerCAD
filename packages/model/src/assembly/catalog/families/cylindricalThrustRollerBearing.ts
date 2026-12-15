import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { CATALOG_FAMILY_ID } from '../familyIds.js';
import { buildBushPart } from '../profiles/bush.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

import { CYLINDRICAL_THRUST_ROLLER_ROWS } from './cylindricalThrustRollerBearingRows.js';

const title = CATALOG_EVIDENCE_TITLES.cylindricalThrustRollerBearing;
const rows = CYLINDRICAL_THRUST_ROLLER_ROWS.map(([key, boreDiameter, outsideDiameter, height, first, second]) => ({
  key, size: key, standardLabel: title, verification: 'manufacturer-catalog', verified: true, note: '',
  dims: { boreDiameter, outsideDiameter, height }, omitDefaultDensity: true,
  evidence: { title, edition: null, locator: `公開寸法表 ${first}／公開寸法表 ${second} の完成品 d・D・T（H）`, reference: '' },
  simplified: ['軸心を基準に、両端面間の全高を軸方向に取った外形です。座金・ころ・面取りの詳細は表しません。'],
} satisfies CatalogItemRow));

function partName(row: CatalogItemRow): string {
  return `スラスト円筒ころ軸受 ${row.size}`;
}

export const CYLINDRICAL_THRUST_ROLLER_BEARING: CatalogFamily = {
  id: CATALOG_FAMILY_ID.cylindricalThrustRollerBearing, group: 'mechanical',
  kindKey: 'catalog.mechanical.kind.cylindricalThrustRollerBearing', catalogRevision: 'thrust-roller-envelope-r1',
  generatorRevision: 'axial-envelope-r1', stock: 'count', options: [], diagram: 'bearing', rows, partName,
  filterFields: [
    { key: 'boreDiameter', labelKey: 'catalog.dimension.innerDiameter', kind: 'range', unit: 'mm' },
    { key: 'outsideDiameter', labelKey: 'catalog.dimension.outerDiameter', kind: 'range', unit: 'mm' },
    { key: 'height', labelKey: 'catalog.dimension.height', kind: 'range', unit: 'mm' },
  ],
  build(row) {
    return buildBushPart({ innerDiameter: row.dims.boreDiameter ?? NaN,
      outerDiameter: row.dims.outsideDiameter ?? NaN, length: row.dims.height ?? NaN }, partName(row));
  },
  nominalVolume: () => null,
};
