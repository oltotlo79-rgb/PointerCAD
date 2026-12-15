import type { PartDocument } from '../../../part/types.js';
import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { CATALOG_FAMILY_ID } from '../familyIds.js';
import { buildTaperedBearingEnvelope } from '../profiles/taperedBearingEnvelope.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

const title = CATALOG_EVIDENCE_TITLES.selfAligningBallTaperedBore;
const SOURCE: readonly (readonly [number: string, d: number, D: number, B: number,
  r: number, firstPage: string, secondPage: string])[] = [
  ["1204K", 20, 47, 14, 1, "B-82", "195"],
  ["1205K", 25, 52, 15, 1, "B-82", "195"],
  ["1206K", 30, 62, 16, 1, "B-82", "195"],
  ["1207K", 35, 72, 17, 1.1, "B-82", "195"],
  ["1208K", 40, 80, 18, 1.1, "B-84", "195"],
  ["1209K", 45, 85, 19, 1.1, "B-84", "197"],
  ["1210K", 50, 90, 20, 1.1, "B-84", "197"],
  ["1211K", 55, 100, 21, 1.5, "B-84", "197"],
  ["1212K", 60, 110, 22, 1.5, "B-84", "197"],
  ["1213K", 65, 120, 23, 1.5, "B-84", "197"],
  ["1215K", 75, 130, 25, 1.5, "B-84", "197"],
  ["1216K", 80, 140, 26, 2, "B-86", "197"],
  ["1217K", 85, 150, 28, 2, "B-86", "199"],
  ["1218K", 90, 160, 30, 2, "B-86", "199"],
  ["1219K", 95, 170, 32, 2.1, "B-86", "199"],
  ["1220K", 100, 180, 34, 2.1, "B-86", "199"],
  ["1222K", 110, 200, 38, 2.1, "B-86", "199"],
  ["1304K", 20, 52, 15, 1.1, "B-82", "195"],
  ["1305K", 25, 62, 17, 1.1, "B-82", "195"],
  ["1306K", 30, 72, 19, 1.1, "B-82", "195"],
  ["1307K", 35, 80, 21, 1.5, "B-82", "195"],
  ["1309K", 45, 100, 25, 1.5, "B-84", "197"],
  ["1310K", 50, 110, 27, 2, "B-84", "197"],
  ["1311K", 55, 120, 29, 2, "B-84", "197"],
  ["1312K", 60, 130, 31, 2.1, "B-84", "197"],
  ["1313K", 65, 140, 33, 2.1, "B-84", "197"],
  ["1315K", 75, 160, 37, 2.1, "B-84", "197"],
  ["1316K", 80, 170, 39, 2.1, "B-86", "197"],
  ["1317K", 85, 180, 41, 3, "B-86", "199"],
  ["1318K", 90, 190, 43, 3, "B-86", "199"],
  ["1319K", 95, 200, 45, 3, "B-86", "199"],
  ["1320K", 100, 215, 47, 3, "B-86", "199"],
  ["1322K", 110, 240, 50, 3, "B-86", "199"],
  ["2204K", 20, 47, 18, 1, "B-82", "195"],
  ["2205K", 25, 52, 18, 1, "B-82", "195"],
  ["2206K", 30, 62, 20, 1, "B-82", "195"],
  ["2207K", 35, 72, 23, 1.1, "B-82", "195"],
  ["2208K", 40, 80, 23, 1.1, "B-84", "195"],
  ["2209K", 45, 85, 23, 1.1, "B-84", "197"],
  ["2210K", 50, 90, 23, 1.1, "B-84", "197"],
  ["2211K", 55, 100, 25, 1.5, "B-84", "197"],
  ["2212K", 60, 110, 28, 1.5, "B-84", "197"],
  ["2213K", 65, 120, 31, 1.5, "B-84", "197"],
  ["2215K", 75, 130, 31, 1.5, "B-84", "197"],
  ["2216K", 80, 140, 33, 2, "B-86", "197"],
  ["2217K", 85, 150, 36, 2, "B-86", "199"],
  ["2218K", 90, 160, 40, 2, "B-86", "199"],
  ["2219K", 95, 170, 43, 2.1, "B-86", "199"],
  ["2220K", 100, 180, 46, 2.1, "B-86", "199"],
  ["2222K", 110, 200, 53, 2.1, "B-86", "199"],
  ["2304K", 20, 52, 21, 1.1, "B-82", "195"],
  ["2305K", 25, 62, 24, 1.1, "B-82", "195"],
  ["2306K", 30, 72, 27, 1.1, "B-82", "195"],
  ["2307K", 35, 80, 31, 1.5, "B-82", "195"],
  ["2309K", 45, 100, 36, 1.5, "B-84", "197"],
  ["2310K", 50, 110, 40, 2, "B-84", "197"],
  ["2311K", 55, 120, 43, 2, "B-84", "197"],
  ["2312K", 60, 130, 46, 2.1, "B-84", "197"],
  ["2313K", 65, 140, 48, 2.1, "B-84", "197"],
  ["2315K", 75, 160, 55, 2.1, "B-84", "197"],
  ["2316K", 80, 170, 58, 2.1, "B-86", "197"],
  ["2317K", 85, 180, 60, 3, "B-86", "199"],
  ["2318K", 90, 190, 64, 3, "B-86", "199"],
  ["2319K", 95, 200, 67, 3, "B-86", "199"],
  ["2320K", 100, 215, 73, 3, "B-86", "199"],
  ["2322K", 110, 240, 80, 3, "B-86", "199"],
];

const rows = SOURCE.map(([key, boreDiameter, outsideDiameter, width, minimumChamfer, first, second]) => ({
  key, size: key, standardLabel: title, verification: 'manufacturer-catalog', verified: true, note: '',
  dims: { boreDiameter, outsideDiameter, width, minimumChamfer }, omitDefaultDensity: true,
  evidence: { title, edition: null, locator: `冊子 2203/E ${first}／冊子 B2100E-4 ${second} 円すい穴1:12の小径端 d・D・B`, reference: '' },
  simplified: ['内径欄は小径端の値です。小径端から軸方向に大きくなる円すい穴で、内輪・玉・保持器の詳細や締まり代は表しません。寸法に記した最小面取りは形に加えません。'],
} satisfies CatalogItemRow));

function partName(row: CatalogItemRow): string {
  return `自動調心玉軸受 円すい穴 1:12 ${row.size}`;
}

function build(row: CatalogItemRow): PartDocument | null {
  return buildTaperedBearingEnvelope(row.dims, partName(row));
}

export const SELF_ALIGNING_BALL_TAPERED_BORE: CatalogFamily = {
  id: CATALOG_FAMILY_ID.selfAligningBallTaperedBore, group: 'mechanical', kindKey: 'catalog.mechanical.kind.selfAligningBallTaperedBore',
  catalogRevision: 'self-aligning-ball-tapered-1-12-r1', generatorRevision: 'tapered-bore-envelope-r1',
  options: [], stock: 'count', diagram: 'bearing', rows, partName, build, nominalVolume: () => null,
  filterFields: [
    { key: 'boreDiameter', labelKey: 'catalog.dimension.innerDiameter', kind: 'range', unit: 'mm' },
    { key: 'outsideDiameter', labelKey: 'catalog.dimension.outerDiameter', kind: 'range', unit: 'mm' },
    { key: 'width', labelKey: 'catalog.dimension.width', kind: 'range', unit: 'mm' },
  ],
};
