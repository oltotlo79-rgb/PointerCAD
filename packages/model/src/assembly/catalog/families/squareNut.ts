import { findMetricThread, threadMinorDiameter } from '../../../thread/metricThread.js';
import { buildSquareNutBody } from '../../standard/partPrimitives.js';
import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { CATALOG_FAMILY_ID } from '../familyIds.js';
import { threadRepresentationOf, threadRepresentationOptionSpec } from '../lengthOption.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

const STANDARD = 'JIS B 1163:2009';

// 表5の m と s の基準寸法(mm)。注cで四角部の面取りを省略できる M10 以下を収録する。
const SOURCE_ROWS: readonly (readonly [designation: string, acrossFlats: number, height: number, sourceRow: number])[] = [
  ['M3', 5.5, 2.4, 1],
  ['M4', 7, 3.2, 2],
  ['M5', 8, 4, 3],
  ['M6', 10, 5, 4],
  ['M8', 13, 6.5, 5],
  ['M10', 17, 8, 6],
];

const rows: readonly CatalogItemRow[] = SOURCE_ROWS.map(([size, acrossFlats, height, sourceRow]) => {
  const thread = findMetricThread(size);
  if (thread === undefined) throw new Error(`unknownMetricThread: ${size}`);
  return {
    key: size, size, standardLabel: STANDARD, verified: true, verification: 'final-standard', note: '',
    dims: { nominalDiameter: thread.diameter, pitch: thread.coarsePitch, acrossFlats, height },
    evidence: { title: CATALOG_EVIDENCE_TITLES.squareNut, edition: '2009',
      locator: `5頁 表5 第${sourceRow}行`, reference: STANDARD },
    omitDefaultDensity: true,
    simplified: ['四角部の面取りは表5の注cに従い省略。内ねじは基本内径 D1 の通し穴で簡略表示し、入口面取りと公差は形に含みません。'],
  };
});

function partName(row: CatalogItemRow): string {
  return `四角ナット ${row.size}`;
}

function build(row: CatalogItemRow, values: Readonly<Record<string, string>>) {
  const { nominalDiameter, pitch, acrossFlats, height } = row.dims;
  if (nominalDiameter === undefined || pitch === undefined || acrossFlats === undefined || height === undefined) return null;
  return buildSquareNutBody({ designation: row.size, nominalDiameter, acrossFlats, height }, { series: 'coarse', pitch }, partName(row),
    threadRepresentationOf(values));
}

/** 省いた形の台本どおりの体積。実際の形(ねじ穴にねじ山を削る)は式で出さず null。 */
function nominalVolume(row: CatalogItemRow, values: Readonly<Record<string, string>>): number | null {
  if (threadRepresentationOf(values) === 'modeled') return null;
  const { nominalDiameter, pitch, acrossFlats, height } = row.dims;
  if (nominalDiameter === undefined || pitch === undefined || acrossFlats === undefined || height === undefined) return null;
  const radius = threadMinorDiameter(nominalDiameter, pitch) / 2;
  return (acrossFlats ** 2 - Math.PI * radius ** 2) * height;
}

export const SQUARE_NUT_FAMILY: CatalogFamily = {
  id: CATALOG_FAMILY_ID.squareNut, group: 'mechanical', kindKey: 'catalog.mechanical.kind.squareNut',
  catalogRevision: 'jis-b-1163-2009-r1', generatorRevision: 'square-nut-nominal-r1',
  stock: 'count', diagram: 'nut', rows, options: [threadRepresentationOptionSpec()],
  filterFields: [
    { key: 'nominalDiameter', labelKey: 'catalog.dimension.nominalDiameter', unit: 'mm', kind: 'exact' },
    { key: 'acrossFlats', labelKey: 'catalog.dimension.acrossFlats', unit: 'mm', kind: 'exact' },
    { key: 'height', labelKey: 'catalog.dimension.height', unit: 'mm', kind: 'range' },
  ],
  build, nominalVolume, partName,
  mechanicalBomDetails(row) {
    const { acrossFlats, height, pitch } = row.dims;
    if (acrossFlats === undefined || height === undefined || pitch === undefined) return null;
    return { kind: 'catalogSquareNut', designation: row.size, acrossFlatsMm: acrossFlats, heightMm: height, pitchMm: pitch };
  },
};
