import { evaluateExpression } from '@pointercad/expression';

import { MAX_PATTERN_COUNT } from '../../../part/createPartDocument.js';
import { CATALOG_FAMILY_ID } from '../familyIds.js';
import { buildPulleySectionPart } from '../profiles/annularPulleyPart.js';
import { measuredRibbedDimensions, measuredRibbedSection, type MeasuredRibbedPulley } from '../profiles/ribbedPulleyRim.js';
import type { CatalogFamily, CatalogItemRow, CatalogOptionSpec } from '../types.js';

const FAMILY_ID = CATALOG_FAMILY_ID.measuredRibbedPulley;
const inputs = ['outsideDiameter', 'boreDiameter', 'grooveCount', 'groovePitch', 'includedAngleDegrees',
  'crestRadius', 'rootRadius', 'endOffset'] as const satisfies readonly (keyof MeasuredRibbedPulley)[];
const options: readonly CatalogOptionSpec[] = [
  { key: 'outsideDiameter', kind: 'lengthExpression', labelKey: 'catalog.dimension.outerDiameter', defaultValue: '' },
  { key: 'boreDiameter', kind: 'lengthExpression', labelKey: 'catalog.mechanical.measuredRibbedPulley.boreDiameter', defaultValue: '' },
  { key: 'grooveCount', kind: 'numberExpression', labelKey: 'catalog.mechanical.measuredRibbedPulley.grooveCount', min: 1, max: MAX_PATTERN_COUNT, defaultValue: '' },
  { key: 'groovePitch', kind: 'lengthExpression', labelKey: 'catalog.mechanical.measuredRibbedPulley.groovePitch', defaultValue: '' },
  { key: 'includedAngleDegrees', kind: 'numberExpression', labelKey: 'catalog.mechanical.measuredRibbedPulley.includedAngle', defaultValue: '' },
  { key: 'crestRadius', kind: 'lengthExpression', labelKey: 'catalog.mechanical.measuredRibbedPulley.crestRadius', defaultValue: '' },
  { key: 'rootRadius', kind: 'lengthExpression', labelKey: 'catalog.mechanical.measuredRibbedPulley.rootRadius', defaultValue: '' },
  { key: 'endOffset', kind: 'lengthExpression', labelKey: 'catalog.mechanical.measuredRibbedPulley.endOffset', defaultValue: '', guideKey: 'catalog.mechanical.measuredRibbedPulley.endOffsetGuide' },
];

const row: CatalogItemRow = {
  key: 'measured-rim', size: '寸法指定', dims: {}, standardLabel: '寸法指定', verification: 'unverified', verified: false,
  evidence: { title: '利用者が指定した寸法', edition: null, locator: '', reference: '' },
  note: '測った断面の寸法を指定するリムです。材料と規格への適合は確認していません。',
  simplified: ['リム以外のハブと取付形状'], omitDefaultDensity: true,
};

type Values = Readonly<Record<string, string>>;

function number(text: string | undefined): number {
  const result = evaluateExpression(text ?? '');
  return result.ok && Number.isFinite(result.value.value) ? result.value.value : NaN;
}

function measured(values: Values): MeasuredRibbedPulley {
  return {
    outsideDiameter: number(values.outsideDiameter), boreDiameter: number(values.boreDiameter),
    grooveCount: number(values.grooveCount), groovePitch: number(values.groovePitch),
    includedAngleDegrees: number(values.includedAngleDegrees), crestRadius: number(values.crestRadius),
    rootRadius: number(values.rootRadius), endOffset: number(values.endOffset),
  };
}

function invalidFields(rim: MeasuredRibbedPulley): readonly string[] {
  const invalid = inputs.filter((key) => !(rim[key] > 0));
  if (invalid.length > 0) return invalid;
  if (!Number.isInteger(rim.grooveCount) || rim.grooveCount > MAX_PATTERN_COUNT) return ['grooveCount'];
  if (rim.includedAngleDegrees >= 180) return ['includedAngleDegrees'];
  if (rim.endOffset <= rim.groovePitch / 2) return ['endOffset'];
  if (rim.boreDiameter >= rim.outsideDiameter) return ['boreDiameter'];
  return measuredRibbedDimensions(rim) === null ? inputs : [];
}

function partName(rim: MeasuredRibbedPulley): string {
  const { grooveCount, groovePitch, outsideDiameter, boreDiameter } = rim;
  return `Vリブドプーリー ${grooveCount}溝 ピッチ${groovePitch} 外径${outsideDiameter} 穴径${boreDiameter}`;
}

export const MEASURED_RIBBED_PULLEY_FAMILY: CatalogFamily = {
  id: FAMILY_ID, group: 'mechanical', kindKey: 'catalog.mechanical.measuredRibbedPulley.kind',
  catalogRevision: 'v-ribbed-rim-measured-r1', generatorRevision: 'ribbed-rim-tangent-1',
  stock: 'count', diagram: null, options, rows: [row],
  invalidOptionFields: (_row, values) => invalidFields(measured(values)),
  dimensionsFor: (_row, values): CatalogItemRow['dims'] => {
    const rim = measured(values);
    const dims = measuredRibbedDimensions(rim);
    return dims === null ? {} : { outerDiameter: rim.outsideDiameter, innerDiameter: rim.boreDiameter, faceWidth: 2 * dims.axialEdge };
  },
  build: (_row, values) => {
    const rim = measured(values);
    return buildPulleySectionPart(measuredRibbedSection(rim), partName(rim));
  },
  partName: (_row, values) => partName(measured(values)),
  nominalVolume: () => null,
};
