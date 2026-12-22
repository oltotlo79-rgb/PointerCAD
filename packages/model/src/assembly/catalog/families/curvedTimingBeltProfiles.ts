import { evaluateExpression } from '@pointercad/expression';

import { createDriveBeltFamily } from '../../drive/driveFamilies.js';
import type { DriveProfile } from '../../drive/driveCatalog.js';
import type { CatalogFamily, CatalogItemRow, CatalogOptionSpec, DriveBomDetails } from '../types.js';
import { publicCatalogEvidence } from '../catalogStandardCitation.js';
import { H_BELT_DATA } from './curvedTimingBeltRows.js';
import type { TimingBeltLengthCallouts } from './timingBeltLengthCallouts.js';

const DRIVE_CURVED_TIMING_FAMILY_ID = 'drive-timing-belt-jis-h';

function rowOf(data: typeof H_BELT_DATA[number]): CatalogItemRow {
  const { profile, pitch, totalHeight, toothHeight, centerOffset, centerDepth, crownRadius, rootRadius, landOffset } = data;
  return {
    key: profile, size: profile, standardLabel: 'JIS B 1857-1:2015',
    dims: { pitch, toothHeight, toothCenterOffset: centerOffset, toothCenterDepth: centerDepth, toothCrownRadius: crownRadius,
      toothRootRadius: rootRadius, backOffset: totalHeight - toothHeight - landOffset, landOffset },
    evidence: publicCatalogEvidence({ standardLabel: 'JIS B 1857-1:2015' }),
    verification: 'final-standard', verified: true, note: '', omitDefaultDensity: true,
  };
}

const groups = H_BELT_DATA.map((data) => {
  const timingLengthCallouts: TimingBeltLengthCallouts = Object.fromEntries(data.series.map((teeth) => {
    const pitchLengthMm = teeth * data.pitch;
    return [teeth, { callout: String(pitchLengthMm) + ' ' + data.profile, pitchLengthMm }];
  }));
  return { data, row: rowOf(data), timingLengthCallouts };
});
const groupOf = (row: CatalogItemRow) => groups.find(({ data }) => data.profile === row.key);
const dataOf = (row: CatalogItemRow) => groupOf(row)?.data;
const BELT_FAMILY = createDriveBeltFamily('timingBelt', {
  id: DRIVE_CURVED_TIMING_FAMILY_ID, kindKey: 'catalog.mechanical.kind.driveTimingBelt',
  catalogRevision: 'timing-belt-jis-h-2015-1', generatorRevision: 'drive-tooth-jis-h-1', diagram: null,
}, groups.map(({ row }) => row));

function numberOf(values: Readonly<Record<string, string>>, key: string): number {
  const result = evaluateExpression(values[key] ?? '');
  return result.ok ? result.value.value : Number.NaN;
}

function invalidOptionFields(row: CatalogItemRow, values: Readonly<Record<string, string>>): readonly string[] {
  const data = dataOf(row);
  const teeth = numberOf(values, 'teeth');
  const width = numberOf(values, 'width');
  return [
    ...(data?.series.some((count) => count === teeth) ? [] : ['teeth']),
    ...(data?.nominalWidths.some((allowed) => allowed === width) ? [] : ['width']),
  ];
}

const ROW_DEFAULTS: Readonly<Record<string, (row: CatalogItemRow) => string>> = {
  pulleyTeeth0: (row) => String(dataOf(row)?.firstPulleyTeeth ?? Number.NaN),
  pulleyTeeth1: (row) => String(dataOf(row)?.firstPulleyTeeth ?? Number.NaN),
  teeth: (row) => String(dataOf(row)?.series[0] ?? Number.NaN),
  width: (row) => String(dataOf(row)?.nominalWidths[0] ?? Number.NaN),
};

function beltDetails(row: CatalogItemRow, values: Readonly<Record<string, string>>): DriveBomDetails | null {
  const group = groupOf(row);
  const teeth = numberOf(values, 'teeth');
  const nominal = group?.timingLengthCallouts[teeth];
  if (nominal === undefined || invalidOptionFields(row, values).length !== 0) return null;
  const widthMm = numberOf(values, 'width');
  return { kind: 'timingBelt', designation: nominal.callout + ' ' + String(widthMm), teeth, widthMm, pitchLengthMm: nominal.pitchLengthMm };
}
export const DRIVE_CURVED_TIMING_FAMILY: CatalogFamily = {
  ...BELT_FAMILY,
  options: BELT_FAMILY.options.map((spec): CatalogOptionSpec => {
    const rowDefault = ROW_DEFAULTS[spec.key];
    return rowDefault === undefined ? spec : { ...spec, rowDefault };
  }),
  standardRequiresMechanicalBomDetails: true,
  invalidOptionFields,
  mechanicalBomDetails: beltDetails,
  build: (row, values) => invalidOptionFields(row, values).length === 0 ? BELT_FAMILY.build(row, values) : null,
};

export const DRIVE_CURVED_TIMING_PROFILES: readonly DriveProfile[] = groups.map(({ data, row, timingLengthCallouts }) => ({
  kind: 'timingBelt', family: DRIVE_CURVED_TIMING_FAMILY, row, series: data.series, timingLengthCallouts,
  widths: data.nominalWidths.map((width) => ({ key: String(width), width })), requiredTimingWheelProfile: data.profile,
}));
