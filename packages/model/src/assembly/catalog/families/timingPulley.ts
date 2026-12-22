/**
 * 族: 歯付きプーリー(台形歯形 MXL・XL・L・H、直線の溝、フランジなし)。P-07。
 *
 * 行は「歯形 × 幅の呼び × 歯数」。値は規格の表の印刷の桁のまま(行の表は道具が規格の読みの確かな値から書いた。手で写していない)。
 * - 歯数・ピッチ円の径・外径(表 5): 表に在る歯数だけを行にする(式で間の歯数を作らない)。外径は表の値そのままで形に使う。
 *   ピッチ円の径は行に持つだけで形に使わない。括弧つきの歯数(表の注で情報のための値)と、読みが確かでない歯数は入れない。
 * - 溝(表 2 の直線の溝): 側面の角 φ・底の幅 bw・深さ hg・縁の丸み rt・底の丸みの上限 rb max。形に使うのは φ・bw・hg(hg は外径の円から測る)。
 *   丸み(rt・rb max)は描かない(行の簡略の印)。rb max は上限の値なので丸み 0 はその内。
 * - 面の幅(表 4): フランジなしの最小の幅を、形の面の幅に使う(限度の値を使う。規格に名目の面の幅が無いため)。
 *   寸法の表と絞りの欄では、ベルトの幅と取り違えないよう「面の幅（最小）」(鍵 faceWidthMin)と出す。
 *   フランジつきの最小の幅と、フランジの高さの最小(表 7)は下限の値として行に持つだけで、形に使わない(フランジは作らない)。
 * - 幅の呼びの値(表 4 の公称の幅。ベルトの幅)は「幅の呼び」(鍵 nominalWidth)として寸法の表と絞りの欄に出す(ベルトの幅で探せる)。
 *   XL の 025 は面の幅の読みが確かでないので行に入れない。
 * - 穴の径は利用者が入れる(規格の値ではない)。既定の 4 は、全部の行で形が作れるアプリの値。
 * - 材質は規格に無いので付けない(質量は出さない)。
 * 部品の座標・輪の約束は `timingPulleyWheel.ts`。
 */
import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { evaluateExpression } from '@pointercad/expression';

import { isSimplifiedRepresentation, representationOf, representationOptionSpec } from '../lengthOption.js';
import {
  buildTimingPulleyPart, timingPulleyEnvelopeVolume, timingPulleyVolume, type TimingPulleyDimensions,
} from '../profiles/timingPulley.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';
import { TIMING_PULLEY_FAMILY_ID, TIMING_PULLEY_FIRST_TEETH, timingPulleyToothCount } from './timingPulleyWheel.js';

/** 出どころの欄は規格の番号と表の番号だけを持つ(資料の URL と発行元は製品に書かない。担当の資料の記録に置く)。 */
const TIMING_PULLEY_EVIDENCE = {
  title: CATALOG_EVIDENCE_TITLES.timingPulley,
  edition: null,
  locator: 'ISO 5294 表 2(直線の溝)・表 4(面の幅)・表 5(プーリーの径)・表 7(フランジ)、ISO 5296 表 1(ピッチ)',
  reference: 'ISO 5294:1989・ISO 5296:2012',
} as const;

/** 歯形ごとの値。並び: [ピッチ p, φ(度), bw, hg, rt, rb max, フランジの高さの最小]。 */
type ProfileValues = readonly [number, number, number, number, number, number, number];

/** 歯形の呼び(規格の表の並び)。 */
type ToothProfile = 'MXL' | 'XL' | 'L' | 'H';

const PROFILES: Readonly<Record<ToothProfile, ProfileValues>> = {
  MXL: [2.032, 20, 0.84, 0.69, 0.13, 0.25, 0.5],
  XL: [5.080, 25, 1.32, 1.65, 0.64, 0.41, 1],
  L: [9.525, 20, 3.05, 2.67, 1.17, 1.19, 1.5],
  H: [12.700, 20, 4.19, 3.05, 1.6, 1.6, 2],
};

/** 歯形ごとの、表 5 の歯数の行。並び: [歯数, ピッチ円の径, 外径]。 */
type TeethValues = readonly [number, number, number];

const TEETH: Readonly<Record<ToothProfile, readonly TeethValues[]>> = {
  MXL: [
    [TIMING_PULLEY_FIRST_TEETH.MXL, 7.11, 6.61],
    [12, 7.76, 7.25],
    [13, 8.41, 7.9],
    [15, 9.7, 9.19],
    [16, 10.35, 9.84],
    [17, 11, 10.49],
    [18, 11.64, 11.13],
    [19, 12.29, 11.78],
    [20, 12.94, 12.43],
    [22, 14.23, 13.72],
    [25, 16.17, 15.66],
    [28, 18.11, 17.6],
    [32, 20.7, 20.19],
    [40, 25.87, 25.36],
    [48, 31.05, 30.54],
    [60, 38.81, 38.3],
    [72, 46.57, 46.06],
  ],
  XL: [
    [TIMING_PULLEY_FIRST_TEETH.XL, 16.17, 15.66],
    [11, 17.79, 17.28],
    [12, 19.4, 18.9],
    [13, 21.02, 20.51],
    [14, 22.64, 22.13],
    [15, 24.26, 23.75],
    [16, 25.87, 25.36],
    [17, 27.49, 26.98],
    [18, 29.11, 28.6],
    [19, 30.72, 30.22],
    [20, 32.34, 31.83],
    [22, 35.57, 35.07],
    [25, 40.43, 39.92],
    [28, 45.28, 44.77],
    [32, 51.74, 51.24],
    [40, 64.68, 64.17],
    [48, 77.62, 77.11],
    [60, 97.02, 96.51],
    [72, 116.43, 115.92],
  ],
  L: [
    [TIMING_PULLEY_FIRST_TEETH.L, 30.32, 29.56],
    [11, 33.35, 32.59],
    [12, 36.38, 35.62],
    [13, 39.41, 38.65],
    [14, 42.45, 41.68],
    [15, 45.48, 44.72],
    [16, 48.51, 47.75],
    [17, 51.54, 50.78],
    [18, 54.57, 53.81],
    [19, 57.61, 56.84],
    [20, 60.64, 59.88],
    [22, 66.7, 65.94],
    [25, 75.8, 75.04],
    [28, 84.89, 84.13],
    [32, 97.02, 96.26],
    [72, 218.3, 217.53],
    [84, 254.68, 253.92],
    [120, 363.83, 363.07],
  ],
  H: [
    [TIMING_PULLEY_FIRST_TEETH.H, 56.6, 55.22],
    [15, 60.64, 59.27],
    [16, 64.68, 63.31],
    [17, 68.72, 67.35],
    [18, 72.77, 71.39],
    [19, 76.81, 75.44],
    [20, 80.85, 79.48],
    [22, 88.94, 87.56],
    [25, 101.06, 99.69],
    [28, 113.19, 111.82],
    [32, 129.36, 127.99],
    [40, 161.7, 160.33],
    [48, 194.04, 192.67],
    [60, 242.55, 241.18],
    [72, 291.06, 289.69],
    [84, 339.57, 338.2],
    [120, 485.1, 483.73],
  ],
};

/** 幅の呼びごとの値。並び: [歯形, 幅の呼び, 公称の幅, フランジなしの最小の幅, フランジつきの最小の幅]。 */
type WidthValues = readonly [ToothProfile, string, number, number, number];

const WIDTHS: readonly WidthValues[] = [
  ['MXL', '012', 3.2, 5.6, 3.8],
  ['MXL', '019', 4.8, 7.1, 5.3],
  ['MXL', '025', 6.4, 8.9, 7.1],
  ['XL', '031', 7.9, 10.4, 8.6],
  ['XL', '037', 9.5, 12.2, 10.4],
  ['L', '050', 12.7, 17, 14],
  ['L', '075', 19.1, 23.3, 20.3],
  ['L', '100', 25.4, 29.7, 26.7],
  ['H', '075', 19.1, 24.8, 20.3],
  ['H', '100', 25.4, 31.2, 26.7],
  ['H', '150', 38.1, 43.9, 39.4],
  ['H', '200', 50.8, 57.3, 52.8],
  ['H', '300', 76.2, 83.5, 79],
];

const BORE_KEY = 'bore';
const SIMPLIFIED = ['溝の底と縁の丸み', 'フランジ'] as const;

function rowOf([profile, code, nominalWidth, faceWidthMin, flangedWidthMin]: WidthValues,
  [teeth, pitchDiameter, outsideDiameter]: TeethValues): CatalogItemRow {
  const [pitch, grooveFlankAngle, grooveBottomWidth, grooveDepth, grooveTipRadius, grooveBottomRadiusMax, flangeHeightMin] = PROFILES[profile];
  return {
    key: `${profile}-${code}-${teeth}`,
    size: `${profile} ${code} 歯数${teeth}`,
    standardLabel: 'ISO 5294',
    omitDefaultDensity: true,
    dims: { pitch, teeth, pitchDiameter, outsideDiameter, grooveFlankAngle, grooveBottomWidth, grooveDepth, grooveTipRadius,
      grooveBottomRadiusMax, flangeHeightMin, nominalWidth, faceWidthMin, flangedWidthMin },
    evidence: TIMING_PULLEY_EVIDENCE,
    verification: 'final-standard',
    verified: true,
    note: '',
    simplified: SIMPLIFIED,
  };
}

const TIMING_PULLEY_ROWS: readonly CatalogItemRow[] = WIDTHS.flatMap((width) => TEETH[width[0]].map((teeth) => rowOf(width, teeth)));

function boreOf(values: Readonly<Record<string, string>>): number {
  const result = evaluateExpression(values[BORE_KEY] ?? '');
  return result.ok ? result.value.value : NaN;
}

/** 行と欄の値から形の寸法。行の歯数が読めない時は null。 */
function dimensionsOf(row: CatalogItemRow, values: Readonly<Record<string, string>>): TimingPulleyDimensions | null {
  const toothCount = timingPulleyToothCount(row);
  const dim = (key: string): number => row.dims[key] ?? NaN;
  return toothCount === null ? null : {
    toothCount, outsideDiameter: dim('outsideDiameter'), flankAngleDegrees: dim('grooveFlankAngle'),
    bottomWidth: dim('grooveBottomWidth'), depth: dim('grooveDepth'), faceWidth: dim('faceWidthMin'), boreDiameter: boreOf(values),
  };
}

function pulleyName(row: CatalogItemRow, values: Readonly<Record<string, string>>): string {
  return `歯付きプーリー ${row.size} 穴径${boreOf(values)}`;
}

export const TIMING_PULLEY_FAMILY: CatalogFamily = {
  id: TIMING_PULLEY_FAMILY_ID,
  group: 'mechanical',
  kindKey: 'catalog.mechanical.kind.timingPulley',
  catalogRevision: 'timing-pulley-trapezoidal-2026-12-r1',
  generatorRevision: 'timing-pulley-1',
  options: [
    { key: BORE_KEY, kind: 'lengthExpression', labelKey: 'catalog.mechanical.timingPulley.bore', defaultValue: '4' },
    // 形の表し方の欄(欄が無い時は実際の形。X-15g)。
    representationOptionSpec('catalog.mechanical.timingPulley.representationGuide'),
  ],
  stock: 'count',
  diagram: 'toothedPulley',
  rows: TIMING_PULLEY_ROWS,
  filterFields: [
    { key: 'pitch', labelKey: 'catalog.dimension.pitch', unit: 'mm', kind: 'exact' },
    { key: 'nominalWidth', labelKey: 'catalog.dimension.nominalWidth', unit: 'mm', kind: 'exact' },
    { key: 'faceWidthMin', labelKey: 'catalog.dimension.faceWidthMin', unit: 'mm', kind: 'range' },
    { key: 'outsideDiameter', labelKey: 'catalog.dimension.outerDiameter', unit: 'mm', kind: 'range' },
  ],
  build: (row, values) => {
    const dims = dimensionsOf(row, values);
    return dims === null ? null : buildTimingPulleyPart(dims, pulleyName(row, values), representationOf(values));
  },
  nominalVolume: (row, values) => {
    const dims = dimensionsOf(row, values);
    if (dims === null) return null;
    return isSimplifiedRepresentation(values) ? timingPulleyEnvelopeVolume(dims) : timingPulleyVolume(dims);
  },
  partName: (row, values) => pulleyName(row, values),
  mechanicalBomDetails: (row, values) => {
    const dims = dimensionsOf(row, values);
    return dims === null || timingPulleyEnvelopeVolume(dims) === null ? null : {
      kind: 'catalogTimingPulley', form: 'trapezoidal', designation: row.size, faceWidthMm: dims.faceWidth, boreMm: dims.boreDiameter,
    };
  },
};
