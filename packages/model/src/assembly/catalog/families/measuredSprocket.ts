import { evaluateExpression } from '@pointercad/expression';

import { CATALOG_FAMILY_ID } from '../familyIds.js';
import { isSimplifiedRepresentation, representationOf, representationOptionSpec } from '../lengthOption.js';
import {
  buildMeasuredSprocket, MAX_SPROCKET_TEETH, measuredSprocketEnvelopeVolume, measuredSprocketProfile, MIN_SPROCKET_TEETH,
  type MeasuredSprocketDimensions,
} from '../profiles/measuredSprocket.js';
import type { CatalogFamily, CatalogItemRow, CatalogOptionSpec } from '../types.js';

const FAMILY_ID = CATALOG_FAMILY_ID.measuredSprocket;
const keys = [
  'teeth', 'pitch', 'tipDiameter', 'rootDiameter', 'seatRadius', 'seatAngle', 'tipChord', 'faceWidth', 'boreDiameter',
] as const satisfies readonly (keyof MeasuredSprocketDimensions)[];
type Dimension = typeof keys[number];
type Values = Readonly<Record<string, string>>;

const LABELS = {
  teeth: 'catalog.mechanical.measuredSprocket.teeth',
  pitch: 'catalog.mechanical.measuredSprocket.pitch',
  tipDiameter: 'catalog.mechanical.measuredSprocket.tipDiameter',
  rootDiameter: 'catalog.mechanical.measuredSprocket.rootDiameter',
  seatRadius: 'catalog.mechanical.measuredSprocket.seatRadius',
  seatAngle: 'catalog.mechanical.measuredSprocket.seatAngle',
  tipChord: 'catalog.mechanical.measuredSprocket.tipChord',
  faceWidth: 'catalog.mechanical.measuredSprocket.faceWidth',
  boreDiameter: 'catalog.mechanical.measuredSprocket.boreDiameter',
} as const satisfies Readonly<Record<Dimension, string>>;

// 形の表し方の欄は寸法の欄の後(欄が無い時は実際の形。X-15g)。
const options: readonly CatalogOptionSpec[] = [...keys.map((key): CatalogOptionSpec => ({
  key, kind: key === 'teeth' || key === 'seatAngle' ? 'numberExpression' : 'lengthExpression',
  labelKey: LABELS[key], defaultValue: '',
  ...(key === 'teeth' ? { min: MIN_SPROCKET_TEETH, max: MAX_SPROCKET_TEETH } : {}),
})), representationOptionSpec('catalog.mechanical.measuredSprocket.representationGuide')];

const row = {
  key: 'specified-single-row', size: '寸法指定', dims: {}, standardLabel: '寸法指定',
  evidence: { title: '利用者が指定した寸法', edition: null, locator: '', reference: '' },
  verification: 'unverified', verified: false, omitDefaultDensity: true,
  note: '歯底座と、それに接する円弧の歯面を持つ単列の板形です。規格への適合と組合せによるかみ合いは確認していません。',
  simplified: ['軸穴以外のハブ、キー溝、歯先の軸方向の面取り'],
} as const satisfies CatalogItemRow;

function number(text: string | undefined): number {
  const rule = evaluateExpression(text ?? '');
  return rule.ok && Number.isFinite(rule.value.value) ? rule.value.value : Number.NaN;
}

function readDimensions(values: Values): MeasuredSprocketDimensions {
  return {
    teeth: number(values.teeth), pitch: number(values.pitch), tipDiameter: number(values.tipDiameter),
    rootDiameter: number(values.rootDiameter), seatRadius: number(values.seatRadius), seatAngle: number(values.seatAngle),
    tipChord: number(values.tipChord), faceWidth: number(values.faceWidth), boreDiameter: number(values.boreDiameter),
  };
}

function invalidFields(dims: MeasuredSprocketDimensions): readonly Dimension[] {
  const empty = keys.filter((key) => !(dims[key] > 0));
  if (empty.length > 0) return empty;
  if (!Number.isInteger(dims.teeth) || dims.teeth < MIN_SPROCKET_TEETH || dims.teeth > MAX_SPROCKET_TEETH) return ['teeth'];
  if (dims.boreDiameter >= dims.rootDiameter) return ['boreDiameter', 'rootDiameter'];
  if (dims.tipDiameter <= dims.rootDiameter) return ['tipDiameter', 'rootDiameter'];
  if (dims.seatAngle >= 180) return ['seatAngle'];
  if (dims.tipChord >= dims.tipDiameter) return ['tipChord'];
  return measuredSprocketProfile(dims) === null ? ['pitch', 'tipDiameter', 'rootDiameter', 'seatRadius', 'seatAngle', 'tipChord'] : [];
}

function partName(dims: MeasuredSprocketDimensions): string {
  return `単列スプロケット ${dims.teeth}歯 ピッチ${dims.pitch} 歯幅${dims.faceWidth} 穴径${dims.boreDiameter}`;
}

export const MEASURED_SPROCKET_FAMILY: CatalogFamily = {
  id: FAMILY_ID, group: 'mechanical', kindKey: 'catalog.mechanical.measuredSprocket.kind',
  catalogRevision: 'single-row-sprocket-measured-r1', generatorRevision: 'single-row-tangent-profile-r1',
  stock: 'count', diagram: null, rows: [row], options,
  invalidOptionFields: (_row, values) => invalidFields(readDimensions(values)),
  dimensionsFor: (_row, values): CatalogItemRow['dims'] => {
    const dims = readDimensions(values);
    const shape = measuredSprocketProfile(dims);
    return shape === null ? {} : { teeth: dims.teeth, pitch: dims.pitch, pitchDiameter: 2 * shape.pitchRadius,
      outerDiameter: dims.tipDiameter, rootDiameter: dims.rootDiameter, innerDiameter: dims.boreDiameter, faceWidth: dims.faceWidth };
  },
  partName: (_row, values) => partName(readDimensions(values)),
  build: (_row, values) => {
    const dims = readDimensions(values);
    return buildMeasuredSprocket(dims, partName(dims), representationOf(values));
  },
  // 実際の形の体積の式は持たない。省いた形(歯先円の円柱 − 軸穴)だけ式で出す。
  nominalVolume: (_row, values) => isSimplifiedRepresentation(values) ? measuredSprocketEnvelopeVolume(readDimensions(values)) : null,
};
