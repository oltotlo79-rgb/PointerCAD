import { catalogStandardFields } from '../catalogStandardCitation.js';
import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { CATALOG_FAMILY_ID } from '../familyIds.js';
import { lengthOf, lengthOptionSpec, lengthText } from '../lengthOption.js';
import { buildHeadlessTaperKey, headlessTaperKeyOutline, type HeadlessTaperKeyDimensions } from '../profiles/woodruffAndTaperKeys.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

const title = CATALOG_EVIDENCE_TITLES.headlessTaperKey;
const standard = catalogStandardFields({ numbers: ['JIS B 1301:1996'], amendment: { sequence: 1, year: 2009 } });

const SOURCE_ROWS: readonly (readonly [key: string, width: number, height: number,
  min: number, max: number, page: number, line: number])[] = [
  ["2x2", 2, 2, 6, 30, 7, 1],
  ["3x3", 3, 3, 6, 36, 7, 2],
  ["4x4", 4, 4, 8, 45, 7, 3],
  ["5x5", 5, 5, 10, 56, 7, 4],
  ["6x6", 6, 6, 14, 70, 7, 5],
  ["8x7", 8, 7, 18, 90, 7, 7],
  ["10x8", 10, 8, 22, 110, 7, 8],
  ["12x8", 12, 8, 28, 140, 7, 9],
  ["14x9", 14, 9, 36, 160, 7, 10],
  ["16x10", 16, 10, 45, 180, 7, 12],
  ["18x11", 18, 11, 50, 200, 7, 13],
  ["20x12", 20, 12, 56, 220, 7, 14],
  ["22x14", 22, 14, 63, 250, 7, 15],
  ["25x14", 25, 14, 70, 280, 7, 17],
  ["28x16", 28, 16, 80, 320, 7, 18],
  ["32x18", 32, 18, 90, 360, 7, 19],
];

const rows = SOURCE_ROWS.map(([key, width, height, lengthMin, lengthMax, page, line]) => ({
  key, size: key.replace('x', '×'), ...standard, verified: true, verification: 'final-standard', note: '',
  dims: { width, height, lengthMin, lengthMax }, omitDefaultDensity: true,
  evidence: { title, edition: '1996＋追補1:2009', locator: `付表2 ${page} 頁 第${line}行 頭なし T`,
    reference: standard.standardLabel },
  simplified: ['厚い端を原点として、上面に基準のこう配 1:100 を付けます。面取り・丸みと公差は形に含みません。'],
} satisfies CatalogItemRow));

function dimensions(row: CatalogItemRow, values: Readonly<Record<string, string>>): HeadlessTaperKeyDimensions {
  return { width: row.dims.width ?? NaN, heightAtThickEnd: row.dims.height ?? NaN, length: lengthOf(values)?.value ?? NaN,
    minimumLength: row.dims.lengthMin ?? NaN, maximumLength: row.dims.lengthMax ?? NaN };
}

function partName(row: CatalogItemRow, values: Readonly<Record<string, string>>): string {
  return `こう配キー 頭なし ${row.size}×${lengthText(values)}`;
}

export const HEADLESS_TAPER_KEY: CatalogFamily = {
  id: CATALOG_FAMILY_ID.headlessTaperKey, group: 'mechanical', kindKey: 'catalog.mechanical.kind.headlessTaperKey',
  catalogRevision: 'headless-taper-key-r1', generatorRevision: 'nominal-taper-r1', stock: 'count', diagram: 'key', rows,
  options: [{ ...lengthOptionSpec('', (row) => row.dims.lengthMin?.toString() ?? ''),
    guideKey: 'catalog.mechanical.guide.headlessTaperKeyLength' }],
  filterFields: [
    { key: 'width', labelKey: 'catalog.dimension.width', kind: 'range', unit: 'mm' },
    { key: 'height', labelKey: 'catalog.dimension.height', kind: 'range', unit: 'mm' },
  ],
  invalidOptionFields: (row, values) => headlessTaperKeyOutline(dimensions(row, values)) === null ? ['length'] : [],
  build: (row, values) => buildHeadlessTaperKey(dimensions(row, values), partName(row, values)),
  nominalVolume: () => null, partName,
  mechanicalBomDetails(row, values) {
    const measured = dimensions(row, values);
    return headlessTaperKeyOutline(measured) === null ? null
      : { kind: 'catalogTaperKey', designation: row.size, lengthMm: measured.length };
  },
};
