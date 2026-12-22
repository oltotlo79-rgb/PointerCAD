import { catalogStandardFields } from '../catalogStandardCitation.js';
import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import type { CatalogFamily, CatalogItemRow, CatalogOptionSpec, DriveBomDetails } from '../types.js';
import type { DriveProfile } from '../../drive/driveCatalog.js';
import { createDriveBeltFamily } from '../../drive/driveFamilies.js';
import { TRAPEZOIDAL_TIMING_LENGTH_CALLOUTS } from './timingBeltLengthCallouts.js';
import { TIMING_PULLEY_FIRST_TEETH } from './timingPulleyWheel.js';

const KIND = 'catalog.mechanical.kind.driveTimingBelt';
export const DRIVE_TIMING_FAMILY_ID = 'drive-timing-belt-trapezoidal';

const BASE = [
  ["XL", 5.08, 50, 2.57, 1.27, 2.3, 0.254, 0.38, 0.38, [["025", 6.4], ["031", 7.9], ["037", 9.5]], [30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100, 105, 110, 115, 120, 125, 130]],
  ["L", 9.525, 40, 4.65, 1.91, 3.6, 0.381, 0.51, 0.51, [["050", 12.7], ["075", 19.1], ["100", 25.4]], [33, 40, 50, 56, 60, 64, 68, 72, 76, 80, 86, 92, 98, 104, 112, 120, 128, 136, 144, 160]],
  ["H", 12.7, 40, 6.12, 2.29, 4.3, 0.686, 1.02, 1.02, [["075", 19.1], ["100", 25.4], ["150", 38.1], ["200", 50.8], ["300", 76.2]], [48, 54, 60, 66, 72, 78, 84, 90, 96, 102, 108, 114, 120, 126, 132, 140, 150, 160, 170, 180, 200, 220, 250, 280, 340]],
] as const;

function beltRow([designation, pitch, toothAngle, toothBaseWidth, toothHeight, totalHeight, landOffset, toothRootRadius, toothTipRadius]:
  typeof BASE[number]): CatalogItemRow {
  const standard = catalogStandardFields({ numbers: ['JIS B 1856:2018', 'ISO 5296:2012'] });
  return {
    key: designation, size: designation, ...standard,
    dims: { pitch, toothAngle, toothBaseWidth, toothHeight, toothRootRadius, toothTipRadius, backOffset: totalHeight - toothHeight - landOffset, landOffset },
    evidence: { title: CATALOG_EVIDENCE_TITLES.timingBeltProfiles, edition: '2018 / 2012', locator: 'JIS Table 2 and Table 8; ISO pitch length tables',
      reference: 'JIS B 1856:2018' },
    verification: 'final-standard', verified: true, note: '', omitDefaultDensity: true,
  };
}

const groups = BASE.map((row) => ({ values: row, row: beltRow(row) }));
const BELT_FAMILY = createDriveBeltFamily('timingBelt', {
  id: DRIVE_TIMING_FAMILY_ID, kindKey: KIND, catalogRevision: 'timing-belt-jis-2018-1',
  generatorRevision: 'drive-tooth-trapezoid-1', diagram: null,
}, groups.map(({ row }) => row));

const valuesOf = (row: CatalogItemRow): typeof BASE[number] | undefined => groups.find((group) => group.row.key === row.key)?.values;
/** 同じ歯形の選べる歯付きプーリーの最初の行の歯数(族の表と同じ 1 か所から読む。族の表そのものは起動の時に読まない)。 */
const FIRST_PULLEY_TEETH: Readonly<Record<string, number>> = TIMING_PULLEY_FIRST_TEETH;
const firstPulleyTeeth = (row: CatalogItemRow): string => String(FIRST_PULLEY_TEETH[row.key] ?? Number.NaN);
/**
 * 行ごとの欄の初めの値。命令は全部の欄を書くので使わない。登録の全部の行が既定の値で形になる事の検査のために、値を作らず引く:
 * 輪の歯数は同じ歯形の選べるプーリーの最初の行、ベルトの歯数と幅は同じ行の並び(BASE の歯数の並びと幅の並び)の最初の値。
 */
const ROW_DEFAULTS: Readonly<Record<string, (row: CatalogItemRow) => string>> = {
  pulleyTeeth0: firstPulleyTeeth,
  pulleyTeeth1: firstPulleyTeeth,
  teeth: (row) => String(valuesOf(row)?.[10][0] ?? Number.NaN),
  width: (row) => String(valuesOf(row)?.[9][0][1] ?? Number.NaN),
};
function beltDetails(row: CatalogItemRow, values: Readonly<Record<string, string>>): DriveBomDetails | null {
  const details = BELT_FAMILY.mechanicalBomDetails(row, values);
  const rowValues = valuesOf(row);
  if (details?.kind !== 'timingBelt') return null;
  if (rowValues === undefined) return details;
  const callout = TRAPEZOIDAL_TIMING_LENGTH_CALLOUTS[rowValues[0]][details.teeth];
  if (callout === undefined) return details;
  const widthCallout = rowValues[9].find(([, width]) => width === details.widthMm)?.[0];
  return { ...details, lengthCallout: callout.callout, pitchLengthMm: callout.pitchLengthMm,
    ...(widthCallout === undefined ? {} : { widthCallout }) };
}

export const DRIVE_TIMING_FAMILY: CatalogFamily = {
  ...BELT_FAMILY,
  options: BELT_FAMILY.options.map((spec): CatalogOptionSpec => {
    const rowDefault = ROW_DEFAULTS[spec.key];
    return rowDefault === undefined ? spec : { ...spec, rowDefault };
  }),
  mechanicalBomDetails: beltDetails,
};

export const DRIVE_TIMING_PROFILES: readonly DriveProfile[] = [...groups.map(({ values, row }): DriveProfile => ({
  kind: 'timingBelt',
  family: DRIVE_TIMING_FAMILY,
  row,
  series: [...new Set([...values[10], ...Object.keys(TRAPEZOIDAL_TIMING_LENGTH_CALLOUTS[values[0]]).map(Number)])]
    .sort((first, second) => first - second),
  timingLengthCallouts: TRAPEZOIDAL_TIMING_LENGTH_CALLOUTS[values[0]],
  widths: values[9].map(([key, width]) => ({ key, width })),
}))];
