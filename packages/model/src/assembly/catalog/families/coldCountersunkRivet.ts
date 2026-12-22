import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { exactExpressionValueFromNumber } from '@pointercad/expression';

import { appendSolid, createEmptyPartDocument, createPrimitiveFeature } from '../../../part/createPartDocument.js';
import { SKETCH_TOLERANCE_MM } from '../../../sketch/vec3.js';
import { appendBoolean, appendCylinder, origin, withName } from '../../standard/partPrimitives.js';
import { steelLength } from '../../standard/steelCatalog.js';
import { lengthOptionSpec, lengthText } from '../lengthOption.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

interface RivetRow extends CatalogItemRow {
  readonly dims: { readonly nominalDiameter: number; readonly headDiameter: number; readonly height: number; readonly countersinkAngle: number };
}

type CountersunkDimensions = readonly [diameter: number, headDiameter: number];

// 規格の表の値。90° の断面は d と Dk から作る(表の K は丸めた近似値)。
const DIAMETERS = [
  [1, 2], [1.2, 2.4], [1.4, 2.8], [1.6, 3.2], [1.7, 3.4],
  [2, 4], [2.3, 4.6], [2.5, 5], [2.6, 5.2], [3, 6], [3.5, 7],
  [4, 8], [4.5, 9], [5, 10], [6, 12], [8, 16],
] as const;

function countersunkRows(diameters: readonly CountersunkDimensions[], angle: 75 | 90): readonly RivetRow[] {
  return diameters.map(([nominalDiameter, headDiameter]) => ({
  key: `d-${nominalDiameter}`,
  size: `⌀${nominalDiameter}`,
  standardLabel: 'JIS B 1213:1995',
  dims: { nominalDiameter, headDiameter, countersinkAngle: angle, height: angle === 90 ? (headDiameter - nominalDiameter) / 2
      : (headDiameter - nominalDiameter) / (2 * Math.tan(angle * Math.PI / 360)) },
  omitDefaultDensity: true,
  evidence: { title: CATALOG_EVIDENCE_TITLES.coldRivet, edition: '1995',
    locator: `皿リベット d=${nominalDiameter} / Dk / ${String(angle)}°`, reference: '' },
  verification: 'manufacturer-catalog',
  verified: true, note: '',
  simplified: ['頭の丸み・公差。長さは頭を含む設計値で、取扱寸法の表示ではありません。'],
}));
}

interface CountersunkSeries {
  readonly angle: 75 | 90;
  readonly id: CatalogFamily<RivetRow>['id'];
  readonly kindKey: CatalogFamily<RivetRow>['kindKey'];
  readonly catalogRevision: string;
  readonly generatorRevision: string;
}

const partName: CatalogFamily<RivetRow>['partName'] = (row, values) =>
  `冷間成形皿リベット ${row.size}×${lengthText(values)}`;

function geometry(row: RivetRow, values: Readonly<Record<string, string>>) {
  const length = steelLength(values.length ?? '');
  if (length === null || length.value - row.dims.height <= SKETCH_TOLERANCE_MM) return null;
  return { height: row.dims.height, totalLength: length.value, shankLength: length.value - row.dims.height,
    headRadius: row.dims.headDiameter / 2, shankRadius: row.dims.nominalDiameter / 2 };
}

function countersunkFamily(series: CountersunkSeries, diameters: readonly CountersunkDimensions[]): CatalogFamily<RivetRow> {
  const { angle, ...identity } = series;
  const seriesName: typeof partName = angle === 90 ? partName : (row, values) => `${partName(row, values)} (75°)`;
  return {
  ...identity, group: 'mechanical',
  rows: countersunkRows(diameters, angle), options: [{ ...lengthOptionSpec('20'), labelKey: 'catalog.mechanical.coldRivetTotalLength' }],
  stock: 'count', diagram: null, partName: seriesName,
  filterFields: [
    { key: 'nominalDiameter', labelKey: 'catalog.dimension.nominalDiameter', unit: 'mm', kind: 'exact' },
    { key: 'headDiameter', labelKey: 'catalog.dimension.headDiameter', unit: 'mm', kind: 'range' },
  ],
  invalidOptionFields: (row, values) => geometry(row, values) === null ? ['length'] : [],
  mechanicalBomDetails(row, values) {
    const section = geometry(row, values);
    return section === null ? null : { kind: 'catalogCountersunkRivet', designation: row.size,
      lengthMm: section.totalLength, headDiameterMm: row.dims.headDiameter, includedAngle: angle };
  },
  build(row, values) {
    const section = geometry(row, values);
    if (section === null) return null;
    const part = createEmptyPartDocument();
    const cone = createPrimitiveFeature(part, 'cone', origin(0, 0, 0));
    const head = appendSolid(part, {
      ...cone, shape: { kind: 'cone', bottomRadius: exactExpressionValueFromNumber(section.headRadius),
        topRadius: exactExpressionValueFromNumber(section.shankRadius), height: exactExpressionValueFromNumber(section.height) },
    });
    const shank = appendCylinder(head, section.shankRadius, exactExpressionValueFromNumber(section.shankLength), section.height);
    return withName(appendBoolean(shank.document, 'union', cone.id, shank.feature.id).document, seriesName(row, values));
  },
  nominalVolume(row, values) {
    const section = geometry(row, values);
    if (section === null) return null;
    const { headRadius, shankRadius, height, shankLength } = section;
    return Math.PI * (shankRadius * shankRadius * shankLength
      + height * (headRadius * headRadius + headRadius * shankRadius + shankRadius * shankRadius) / 3);
  },
  };
}

export const COLD_COUNTERSUNK_RIVET_FAMILY = countersunkFamily({
  angle: 90, id: 'cold-countersunk-rivet-90', kindKey: 'catalog.mechanical.kind.coldCountersunkRivet',
  catalogRevision: 'cold-countersunk-rivet-b1213-1995-90-r1', generatorRevision: 'cold-countersunk-nominal-section-1',
}, DIAMETERS);

// Same drawing and length datum. K is an approximate reference value, not the nominal 75° construction.
export const COLD_COUNTERSUNK_RIVET_75_FAMILY = countersunkFamily({
  angle: 75, id: 'cold-countersunk-rivet-75', kindKey: 'catalog.mechanical.kind.coldCountersunkRivet75',
  catalogRevision: 'cold-countersunk-rivet-b1213-1995-75-r1', generatorRevision: 'cold-countersunk-nominal-section-1',
}, [[10, 16], [12, 19], [13, 21], [14, 22]]);
