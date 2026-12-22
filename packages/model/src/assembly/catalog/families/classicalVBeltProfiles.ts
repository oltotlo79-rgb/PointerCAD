import { evaluateExpression } from '@pointercad/expression';

import type { DriveProfile } from '../../drive/driveCatalog.js';
import { createDriveBeltFamily } from '../../drive/driveFamilies.js';
import { publicCatalogEvidence } from '../catalogStandardCitation.js';
import type { CatalogFamily, CatalogItemRow, CatalogOptionSpec, DriveBomDetails } from '../types.js';
import { CLASSICAL_BELT_LENGTHS, CLASSICAL_BELT_SECTIONS, type ClassicalBeltSection } from './classicalVBeltRows.js';

const STANDARD = 'JIS K 6323:2008';

const groups = CLASSICAL_BELT_SECTIONS.map(({ section, firstSheave, ...dims }) => ({
  row: {
    key: section, size: section, standardLabel: STANDARD, dims, evidence: publicCatalogEvidence({ standardLabel: STANDARD }),
    verification: 'final-standard', verified: true, note: '', omitDefaultDensity: true,
  } satisfies CatalogItemRow,
  firstSheave,
  lengths: lengthsOf(section),
}));

/** 種類の長さの表(呼び番号の小さい順)。 */
function lengthsOf(section: ClassicalBeltSection): readonly { readonly callout: number; readonly lengthMm: number }[] {
  return CLASSICAL_BELT_LENGTHS.filter(([, , sections]) => sections.includes(section))
    .map(([callout, lengthMm]) => ({ callout, lengthMm }));
}

const groupOf = (row: CatalogItemRow) => groups.find((group) => group.row.key === row.key);
const firstSheave = (row: CatalogItemRow): string => String(groupOf(row)?.firstSheave ?? Number.NaN);

/** 行ごとの欄の初めの値(命令は全部の欄を書くので使わない)。輪は組み合わせるプーリーの最小の呼び径、長さは表の最初の長さ。 */
const ROW_DEFAULTS: Readonly<Record<string, (row: CatalogItemRow) => string>> = {
  sheave0: firstSheave,
  sheave1: firstSheave,
  length: (row) => String(groupOf(row)?.lengths[0].lengthMm ?? Number.NaN),
};

const BELT_FAMILY = createDriveBeltFamily('vBelt', {
  id: 'drive-v-belt-jis-k6323', kindKey: 'catalog.mechanical.kind.driveVBelt',
  catalogRevision: 'v-belt-jis-k6323-2008-1', generatorRevision: 'drive-v-section-1', diagram: null,
}, groups.map(({ row }) => row));

/** 表に在る長さだけを規格のベルトとして、種類と呼び番号で部品表に出す。 */
function beltDetails(row: CatalogItemRow, values: Readonly<Record<string, string>>): DriveBomDetails | null {
  const length = evaluateExpression(values.length ?? '');
  const listed = length.ok ? groupOf(row)?.lengths.find(({ lengthMm }) => lengthMm === length.value.value) : undefined;
  return listed === undefined ? null
    : { kind: 'vBelt', designation: `${row.size} ${String(listed.callout)}`, lengthMm: listed.lengthMm };
}

/** 一般用 V ベルトの族。掛ける命令だけが作る(行は選ぶ窓に出さない)。 */
export const DRIVE_CLASSICAL_V_FAMILY: CatalogFamily = {
  ...BELT_FAMILY,
  options: BELT_FAMILY.options.map((spec): CatalogOptionSpec => {
    const rowDefault = ROW_DEFAULTS[spec.key];
    return rowDefault === undefined ? spec : { ...spec, rowDefault };
  }),
  standardRequiresMechanicalBomDetails: true,
  mechanicalBomDetails: beltDetails,
};

export const DRIVE_CLASSICAL_V_PROFILES: readonly DriveProfile[] = groups.map(({ row, lengths }) => ({
  kind: 'vBelt', family: DRIVE_CLASSICAL_V_FAMILY, row, series: lengths.map(({ lengthMm }) => lengthMm),
}));
