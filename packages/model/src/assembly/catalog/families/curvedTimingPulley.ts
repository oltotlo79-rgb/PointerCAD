import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { evaluateExpression } from '@pointercad/expression';

import { isSimplifiedRepresentation, representationOf, representationOptionSpec } from '../lengthOption.js';
import { buildCurvedTimingPulley, curvedTimingPulleyEnvelopeVolume } from '../profiles/curvedTimingSection.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

const DIAMETERS = [
  [14, 13.37, 12.61, 22.28, 21.14, null, null],
  [15, 14.32, 13.56, 23.87, 22.73, null, null],
  [16, 15.28, 14.52, 25.46, 24.32, null, null],
  [18, 17.19, 16.43, 28.65, 27.5, null, null],
  [19, 18.14, 17.38, 30.24, 29.1, null, null],
  [20, 19.1, 18.34, 31.83, 30.69, null, null],
  [22, 21.01, 20.25, 35.01, 33.87, 56.02, 54.65],
  [24, 22.92, 22.16, 38.2, 37.05, 61.12, 59.74],
  [26, 24.83, 24.07, 41.38, 40.24, 66.21, 64.84],
  [28, 26.74, 25.98, 44.56, 43.42, 71.3, 70.08],
  [29, 27.69, 26.93, 46.15, 45.01, null, null],
  [30, 28.65, 27.89, 47.75, 46.6, 76.39, 75.13],
  [32, 30.56, 29.8, 50.93, 49.79, 81.49, 80.16],
  [34, 32.47, 31.71, 54.11, 52.97, 86.58, 85.12],
  [36, 34.38, 33.62, 57.3, 56.15, 91.67, 90.3],
  [38, 36.29, 35.53, 60.48, 59.34, 96.77, 95.39],
  [40, 38.2, 37.44, 63.66, 62.52, 101.86, 100.49],
  [44, 42.02, 41.25, 70.03, 68.89, 112.05, 110.67],
  [48, 45.84, 45.07, 76.39, 75.25, 122.23, 120.86],
  [52, 49.66, 48.89, 82.76, 81.62, null, null],
  [56, 53.48, 52.71, 89.13, 87.98, 142.6, 141.23],
  [60, 57.3, 56.53, 95.49, 94.35, null, null],
  [64, 61.12, 60.35, 101.86, 100.72, 162.97, 161.6],
  [68, 64.94, 64.17, 108.23, 107.08, null, null],
  [72, 68.75, 67.99, 114.59, 113.45, 183.35, 181.97],
  [80, 76.39, 75.63, 127.32, 126.18, 203.72, 202.35],
] as const;
const GROOVES = {
  H3M: [
    [10, 11, 0.963, 0.22, 0.218, 0.047, 15],
    [12, 13, 0.938, 0.28, 0.247, 0.053, 16],
    [14, 15, 0.91, 0.31, 0.271, 0.06, 19],
    [16, 18, 0.86, 0.21, 0.353, 0.136, 10],
    [19, 21, 0.828, 0.235, 0.385, 0.147, 11],
    [22, 25, 0.8, 0.26, 0.413, 0.156, 13],
    [26, 31, 0.97, 0.18, 0.257, 0.002, 5.5],
    [32, 39, 0.95, 0.19, 0.277, 0.007, 5.2],
    [40, 47, 0.92, 0.23, 0.307, 0.021, 6.5],
    [48, 59, 0.885, 0.26, 0.342, 0.04, 7.5],
    [60, 80, 0.87, 0.296, 0.357, 0.042, 8.5],
    [81, 116, 0.87, 0.29, 0.362, 0.109, 8.8],
    [117, 200, 0.845, 0.32, 0.387, 0.119, 10.1],
  ],
  H5M: [
    [14, 16, 1.25, 0.46, 0.754, 0.303, 10.5],
    [17, 21, 1.262, 0.48, 0.762, 0.307, 7.5],
    [22, 25, 1.22, 0.54, 0.804, 0.309, 9],
    [26, 31, 1.164, 0.6, 0.86, 0.32, 10.8],
    [32, 46, 1.41, 0.45, 0.622, 0.121, 8],
    [47, 79, 1.353, 0.48, 0.679, 0.132, 11],
    [80, 140, 1.445, 0.54, 0.62, 0.105, 7.9],
    [141, 200, 1.42, 0.56, 0.645, 0.104, 9.7],
  ],
  H8M: [
    [22, 27, 2.675, 0.874, 0.62, 0, 11.3],
    [28, 89, 2.629, 1.024, 0.975, 0, 7],
    [90, 200, 2.639, 1.008, 0.991, 0, 6.6],
  ],
} as const;
const SERIES = ['H3M', 'H5M', 'H8M'] as const;
type Series = typeof SERIES[number];

function rowOf(series: Series, teeth: number, pitchDiameter: number, outsideDiameter: number): CatalogItemRow {
  const groove = GROOVES[series].find(([minimum, maximum]) => minimum <= teeth && teeth <= maximum);
  if (groove === undefined) throw new Error('Missing JIS B 1857-2 groove bounds for ' + series + '/' + teeth);
  const [, , grooveRadius, entranceRadius, centerDepth, centerOffset, flankDegrees] = groove;
  const pitch = { H3M: 3, H5M: 5, H8M: 8 }[series];
  return {
    key: series + '-' + teeth, size: series + ' / ' + teeth, standardLabel: 'JIS B 1857-2:2015',
    dims: { teeth, pitch, pitchDiameter, outsideDiameter, grooveRadius, entranceRadius,
      centerDepth, centerOffset, flankDegrees },
    evidence: { title: CATALOG_EVIDENCE_TITLES.curvedTimingPulley, edition: '2015', locator: 'Tables 3 and 4',
      reference: 'JIS B 1857-2:2015' },
    verified: true, verification: 'final-standard', note: '', omitDefaultDensity: true,
  };
}

const ROWS = SERIES.flatMap((series, index) => DIAMETERS.flatMap((diameters) => {
  const pitchDiameter = diameters[1 + 2 * index];
  const outsideDiameter = diameters[2 + 2 * index];
  return pitchDiameter == null || outsideDiameter == null ? [] : [rowOf(series, diameters[0], pitchDiameter, outsideDiameter)];
}));

function numberOf(value: string | undefined): number {
  const parsed = evaluateExpression(value ?? '');
  return parsed.ok ? parsed.value.value : Number.NaN;
}

function curvedPulleyName(row: CatalogItemRow): string {
  return `歯付きプーリー H歯形 ${row.size}`;
}

/** 形を作る寸法(溝は行、穴と面の幅は欄)。 */
function grooveDimensions(row: CatalogItemRow, values: Readonly<Record<string, string>>) {
  const dim = (key: string): number => row.dims[key] ?? Number.NaN;
  return { toothCount: dim('teeth'), outsideDiameter: dim('outsideDiameter'),
    centerDepth: dim('centerDepth'), centerOffset: dim('centerOffset'), flankDegrees: dim('flankDegrees'),
    grooveRadius: dim('grooveRadius'), entranceRadius: dim('entranceRadius'), boreDiameter: numberOf(values.bore),
    faceWidth: numberOf(values.faceWidth) };
}

export const CURVED_TIMING_PULLEY: CatalogFamily = {
  id: 'timing-pulley-jis-h',
  kindKey: 'catalog.mechanical.kind.curvedTimingPulley',
  catalogRevision: 'timing-pulley-jis-h-2015-1',
  generatorRevision: 'drive-groove-jis-h-1',
  group: 'mechanical',
  rows: ROWS,
  stock: 'count',
  diagram: 'toothedPulley',
  filterFields: [
    { key: 'pitch', labelKey: 'catalog.dimension.pitch', unit: 'mm', kind: 'exact' },
    { key: 'outsideDiameter', labelKey: 'catalog.dimension.outerDiameter', unit: 'mm', kind: 'range' },
  ],
  options: [
    { key: 'bore', kind: 'lengthExpression', labelKey: 'catalog.mechanical.timingPulley.bore', defaultValue: '4' },
    { key: 'faceWidth', kind: 'lengthExpression', labelKey: 'catalog.mechanical.curvedTimingPulley.faceWidth', defaultValue: '12' },
    // 形の表し方の欄(欄が無い時は実際の形。X-15g。省くものは台形歯形の歯付きプーリーと同じ)。
    representationOptionSpec('catalog.mechanical.timingPulley.representationGuide'),
  ],
  partName: curvedPulleyName,
  mechanicalBomDetails: (row, values) => {
    const { faceWidth: faceWidthMm, boreDiameter: boreMm } = grooveDimensions(row, values);
    // 部品表は行と欄の値だけで足りる。歯の輪郭は計算しない。
    return [faceWidthMm, boreMm].every((value) => Number.isFinite(value) && value > 0)
      ? { kind: 'catalogTimingPulley', form: 'curved', designation: row.size, faceWidthMm, boreMm } : null;
  },
  build: (row, values) => buildCurvedTimingPulley(grooveDimensions(row, values), curvedPulleyName(row), representationOf(values)),
  // 実際の形の体積の式は持たない。省いた形(外径の円柱 − 穴)だけ式で出す。
  nominalVolume: (row, values) => isSimplifiedRepresentation(values)
    ? curvedTimingPulleyEnvelopeVolume(grooveDimensions(row, values)) : null,
};
