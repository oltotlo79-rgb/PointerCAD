import { evaluateExpression } from '@pointercad/expression';

import { CATALOG_FAMILY_ID } from '../familyIds.js';
import { buildAnnularPulleyPart } from '../profiles/annularPulleyPart.js';
import { classicalPulleyReferenceGroove, singleBeltGrooveCenter, type AnnularPulleyRim } from '../profiles/annularPulleyRim.js';
import type { CatalogFamily, CatalogItemRow, CatalogOptionSpec } from '../types.js';

type GrooveProfile = 'M' | 'A' | 'B' | 'C';
type Range = readonly [minimum: number, maximum: number];

interface ProfileData {
  readonly minimumDatum: number;
  readonly through34: number;
  readonly through36: number;
  readonly datumWidth: number;
  readonly landAboveDatum: number;
  /** 組み合わせるベルトの長さを数える線の、呼び径の位置からの高さ(JIS K 6323 の長さの測り方。M だけが外周の線で数える)。 */
  readonly beltLineAboveDatum: number;
  readonly depthBelowDatum: number;
  readonly groovePitch: number | null;
  readonly endOffset: number;
  readonly mouthRadius: Range;
  readonly grooveRootRadius: Range;
  readonly edgeRadius: Range;
  readonly allowedGrooves: readonly number[];
}

interface ClassicalRow extends CatalogItemRow {
  readonly profile: GrooveProfile;
  readonly grooveCount: number;
}

interface RimDesign {
  readonly rim: AnnularPulleyRim | null;
  readonly invalid: readonly string[];
}

/** JIS B 1854 body tables 1–2; the ISO datum-width annex is a different family. */
const PROFILES: Readonly<Record<GrooveProfile, ProfileData>> = {
  M: {
    minimumDatum: 50, through34: 71, through36: 90, datumWidth: 8, landAboveDatum: 2.7, beltLineAboveDatum: 2.7, depthBelowDatum: 6.3,
    groovePitch: null, endOffset: 9.5, mouthRadius: [0.2, 0.5], grooveRootRadius: [0.5, 1], edgeRadius: [1, 2],
    allowedGrooves: [1],
  },
  A: {
    minimumDatum: 71, through34: 100, through36: 125, datumWidth: 9.2, landAboveDatum: 4.5, beltLineAboveDatum: 0, depthBelowDatum: 8,
    groovePitch: 15, endOffset: 10, mouthRadius: [0.2, 0.5], grooveRootRadius: [0.5, 1], edgeRadius: [1, 2],
    allowedGrooves: [1, 2, 3],
  },
  B: {
    minimumDatum: 125, through34: 160, through36: 200, datumWidth: 12.5, landAboveDatum: 5.5, beltLineAboveDatum: 0, depthBelowDatum: 9.5,
    groovePitch: 19, endOffset: 12.5, mouthRadius: [0.2, 0.5], grooveRootRadius: [0.5, 1], edgeRadius: [1, 2],
    allowedGrooves: [1, 2, 3, 4, 5],
  },
  C: {
    minimumDatum: 200, through34: 250, through36: 315, datumWidth: 16.9, landAboveDatum: 7, beltLineAboveDatum: 0, depthBelowDatum: 12,
    groovePitch: 25.5, endOffset: 17, mouthRadius: [0.2, 0.5], grooveRootRadius: [1, 1.6], edgeRadius: [2, 3],
    allowedGrooves: [3, 4, 5, 6],
  },
};

const FAMILY_ID = CATALOG_FAMILY_ID.classicalVPulley;
const EVIDENCE = { title: '一般用Vプーリの溝部', edition: '1987', locator: '本文 表1・表2', reference: 'JIS B 1854:1987' } as const;
const options: readonly CatalogOptionSpec[] = [
  { key: 'datumDiameter', kind: 'lengthExpression', labelKey: 'catalog.mechanical.classicalVPulley.datumDiameter', defaultValue: '',
    guideKey: 'catalog.mechanical.classicalVPulley.datumGuide' },
  { key: 'boreDiameter', kind: 'lengthExpression', labelKey: 'catalog.mechanical.classicalVPulley.boreDiameter', defaultValue: '',
    guideKey: 'catalog.mechanical.classicalVPulley.boreGuide' },
  { key: 'mouthRadius', kind: 'lengthExpression', labelKey: 'catalog.mechanical.classicalVPulley.mouthRadius', defaultValue: '' },
  { key: 'grooveRootRadius', kind: 'lengthExpression', labelKey: 'catalog.mechanical.classicalVPulley.rootRadius', defaultValue: '' },
  { key: 'edgeRadius', kind: 'lengthExpression', labelKey: 'catalog.mechanical.classicalVPulley.edgeRadius', defaultValue: '' },
];

const PROFILE_IDS: readonly GrooveProfile[] = ['M', 'A', 'B', 'C'];
const rows: readonly ClassicalRow[] = PROFILE_IDS.flatMap((profile) => PROFILES[profile].allowedGrooves.map((grooveCount) => ({
  key: `${profile}-${grooveCount}`,
  size: `${profile} ${grooveCount}溝`,
  standardLabel: 'JIS B 1854',
  profile,
  grooveCount,
  dims: {
    datumWidth: PROFILES[profile].datumWidth,
    minimumDatumDiameter: PROFILES[profile].minimumDatum,
    faceWidth: rimWidth(PROFILES[profile], grooveCount),
    grooveMouthRadiusMin: PROFILES[profile].mouthRadius[0], grooveMouthRadiusMax: PROFILES[profile].mouthRadius[1],
    grooveRootRadiusMin: PROFILES[profile].grooveRootRadius[0], grooveRootRadiusMax: PROFILES[profile].grooveRootRadius[1],
    rimEdgeRadiusMin: PROFILES[profile].edgeRadius[0], rimEdgeRadiusMax: PROFILES[profile].edgeRadius[1],
  },
  evidence: EVIDENCE,
  verification: 'final-standard',
  verified: true,
  note: '',
  simplified: ['リム以外のハブと取付形状'],
  omitDefaultDensity: true,
})));

function rimWidth(source: ProfileData, grooveCount: number): number {
  return 2 * source.endOffset + (grooveCount - 1) * (source.groovePitch ?? 0);
}

function positiveExpression(source: string | undefined): number {
  const parsed = evaluateExpression(source ?? '');
  return parsed.ok && parsed.value.value > 0 && Number.isFinite(parsed.value.value) ? parsed.value.value : NaN;
}

function angleFor(source: ProfileData, diameter: number): number {
  if (!(diameter >= source.minimumDatum)) return NaN;
  if (diameter <= source.through34) return 34;
  if (diameter <= source.through36) return 36;
  return 38;
}

function inRange(value: number, [minimum, maximum]: Range): boolean {
  return value >= minimum && value <= maximum;
}

function design(row: ClassicalRow, values: Readonly<Record<string, string>>): RimDesign {
  const source = PROFILES[row.profile];
  const datum = positiveExpression(values.datumDiameter);
  const boreDiameter = positiveExpression(values.boreDiameter);
  const mouthRadius = positiveExpression(values.mouthRadius);
  const rootRadius = positiveExpression(values.grooveRootRadius);
  const edgeRadius = positiveExpression(values.edgeRadius);
  const includedAngleDegrees = angleFor(source, datum);
  const fields: readonly (readonly [string, boolean])[] = [
    ['datumDiameter', Number.isFinite(includedAngleDegrees)],
    ['boreDiameter', Number.isFinite(boreDiameter) &&
      (!Number.isFinite(includedAngleDegrees) || boreDiameter < datum - 2 * source.depthBelowDatum)],
    ['mouthRadius', inRange(mouthRadius, source.mouthRadius)],
    ['grooveRootRadius', inRange(rootRadius, source.grooveRootRadius)],
    ['edgeRadius', inRange(edgeRadius, source.edgeRadius)],
  ];
  const invalid = fields.filter(([, valid]) => !valid).map(([key]) => key);
  if (invalid.length > 0) return { rim: null, invalid };
  const groove = classicalPulleyReferenceGroove(source.datumWidth, source.landAboveDatum,
    source.depthBelowDatum, { includedAngleDegrees, mouthRadius, rootRadius });
  if (groove === null) return { rim: null, invalid: ['datumDiameter'] };
  return {
    invalid,
    rim: {
      outsideDiameter: datum + 2 * source.landAboveDatum,
      boreDiameter, faceWidth: rimWidth(source, row.grooveCount), grooveCount: row.grooveCount,
      groovePitch: row.grooveCount === 1 ? null : source.groovePitch, edgeRadius, groove,
    },
  };
}

function partName(row: ClassicalRow, values: Readonly<Record<string, string>>): string {
  const diameter = positiveExpression(values.datumDiameter);
  const bore = positiveExpression(values.boreDiameter);
  return Number.isFinite(diameter) && Number.isFinite(bore)
    ? `Vプーリー ${row.size} 呼び径${diameter} 穴径${bore}`
    : `Vプーリー ${row.size}`;
}

export const CLASSICAL_V_PULLEY_FAMILY: CatalogFamily<ClassicalRow> = {
  id: FAMILY_ID,
  group: 'mechanical',
  kindKey: 'catalog.mechanical.classicalVPulley.kind',
  catalogRevision: 'v-pulley-jis-b1854-rim-r1',
  generatorRevision: 'classical-v-pulley-rim-1',
  options,
  stock: 'count',
  diagram: null,
  rows,
  filterFields: [{ key: 'faceWidth', labelKey: 'catalog.dimension.faceWidth', unit: 'mm', kind: 'range' }],
  invalidOptionFields: (row, values) => design(row, values).invalid,
  dimensionsFor: (row, values): CatalogItemRow['dims'] => {
    const { rim } = design(row, values);
    if (rim === null) return {};
    return { outerDiameter: rim.outsideDiameter, innerDiameter: rim.boreDiameter, faceWidth: rim.faceWidth };
  },
  beltSheave: (row, values) => {
    const { rim } = design(row, values);
    const { beltLineAboveDatum } = PROFILES[row.profile];
    return rim === null ? null : {
      section: row.profile, diameter: positiveExpression(values.datumDiameter), grooveCenterZ: singleBeltGrooveCenter(rim),
      ...(beltLineAboveDatum === 0 ? {} : { lineOffset: beltLineAboveDatum }),
    };
  },
  build: (row, values) => {
    const { rim } = design(row, values);
    return rim === null ? null : buildAnnularPulleyPart(rim, partName(row, values));
  },
  nominalVolume: () => null,
  partName,
  mechanicalBomDetails: (row, values) => {
    const { rim } = design(row, values);
    return rim === null ? null : {
      kind: 'catalogVPulley', designation: row.size, datumDiameterMm: positiveExpression(values.datumDiameter), boreMm: rim.boreDiameter,
    };
  },
};
