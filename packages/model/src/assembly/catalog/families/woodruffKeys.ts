import { catalogStandardFields } from '../catalogStandardCitation.js';
import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { CATALOG_FAMILY_ID } from '../familyIds.js';
import { buildWoodruffKey } from '../profiles/woodruffAndTaperKeys.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

import { WOODRUFF_KEY_ROWS } from './woodruffKeyRows.js';

const title = CATALOG_EVIDENCE_TITLES.woodruffKey;
const standard = catalogStandardFields({ numbers: ['JIS B 1301:1996'], amendment: { sequence: 1, year: 2009 } });

interface KeyForm {
  readonly id: string;
  readonly kindKey: string;
  readonly caption: string;
  readonly form: 'WA' | 'WB';
}

function woodruffFamily(identity: KeyForm): CatalogFamily {
  const flat = identity.form === 'WB';
  const rows = WOODRUFF_KEY_ROWS.map(([key, width, diameter, parentHeight, flatHeight, page, row]) => ({
    key, size: key.replace('x', '×'), ...standard, verified: true, verification: 'final-standard',
    dims: { width, diameter, height: flat ? flatHeight : parentHeight, parentHeight },
    evidence: { title, edition: '1996＋追補1:2009', locator: `付表3 ${page} 頁 第${row}行 ${identity.form}`,
      reference: standard.standardLabel },
    note: '', omitDefaultDensity: true, simplified: ['呼び寸法の円弧と底面で作成します。角の面取り・丸みと公差は形に含みません。'],
  } satisfies CatalogItemRow));
  const partName = (row: CatalogItemRow): string => `半月キー ${identity.caption} ${row.size}`;
  return {
    id: identity.id, group: 'mechanical', kindKey: identity.kindKey, catalogRevision: `${identity.id}-r1`,
    generatorRevision: 'woodruff-circular-segment-r1', options: [], diagram: 'key', stock: 'count', rows, partName,
    filterFields: [
      { key: 'width', labelKey: 'catalog.dimension.width', kind: 'range', unit: 'mm' },
      { key: 'diameter', labelKey: 'catalog.dimension.diameter', kind: 'range', unit: 'mm' },
      { key: 'height', labelKey: 'catalog.dimension.height', kind: 'range', unit: 'mm' },
    ],
    build(row) {
      const { width, diameter, height, parentHeight } = row.dims;
      return buildWoodruffKey({ width: width ?? NaN, parentDiameter: diameter ?? NaN, height: parentHeight ?? NaN,
        ...(flat ? { flatHeight: height ?? NaN } : {}) }, partName(row));
    },
    nominalVolume: () => null,
    mechanicalBomDetails: (row) => ({ kind: 'catalogWoodruffKey', designation: row.size, form: flat ? 'flat' : 'round' }),
  };
}

export const WOODRUFF_KEY_ROUND_BOTTOM = woodruffFamily({
  id: CATALOG_FAMILY_ID.woodruffKeyRoundBottom, kindKey: 'catalog.mechanical.kind.woodruffKeyRoundBottom',
  caption: '丸底', form: 'WA',
});

export const WOODRUFF_KEY_FLAT_BOTTOM = woodruffFamily({
  id: CATALOG_FAMILY_ID.woodruffKeyFlatBottom, kindKey: 'catalog.mechanical.kind.woodruffKeyFlatBottom',
  caption: '平底', form: 'WB',
});
