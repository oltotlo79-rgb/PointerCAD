import { evaluateExpression, expressionValueFromNumber } from '@pointercad/expression';
import type { SpringStepSpec } from '@pointercad/kernel';

import { appendSolid, createEmptyPartDocument, MAX_SPRING_TURNS, nextSolidId, nextSolidName } from '../../../part/createPartDocument.js';
import type { PartDocument, SpringFeature } from '../../../part/types.js';
import { centerPoint, withName } from '../../standard/partPrimitives.js';
import { OPEN_EXTENSION_SPRING, TORSION_SPRING_ARMS } from '../registry/measuredSpringIdentity.js';
import type { CatalogFamily, CatalogItemRow, CatalogOptionSpec } from '../types.js';

type ValueMap = Readonly<Record<string, string>>;
type SpringEnds = NonNullable<SpringStepSpec['catalogEnds']>;
type SpringEnd = SpringEnds['first'];

interface MeasuredSpring {
  readonly wireDiameter: number;
  readonly coilDiameter: number;
  readonly pitch: number;
  readonly turns: number;
  readonly handedness: SpringStepSpec['handedness'];
  readonly ends: SpringEnds;
}

type Measurement<Value> = { readonly value: Value; readonly fields: readonly [] }
  | { readonly value: null; readonly fields: readonly string[] };

const WIRE = 'wireDiameter';
const COIL = 'meanDiameter';
const PITCH = 'pitch';
const TURNS = 'totalCoils';
const HAND = 'handedness';

const DIMENSION_LABELS = {
  wireDiameter: 'catalog.mechanical.measuredSpring.wireDiameter',
  meanDiameter: 'catalog.mechanical.measuredSpring.meanDiameter',
  pitch: 'catalog.mechanical.measuredSpring.pitch',
  totalCoils: 'catalog.mechanical.measuredSpring.totalCoils',
  firstBendRadius: 'catalog.mechanical.measuredSpring.firstBendRadius',
  firstBendAngle: 'catalog.mechanical.measuredSpring.firstBendAngle',
  firstBendDirection: 'catalog.mechanical.measuredSpring.firstBendDirection',
  secondBendRadius: 'catalog.mechanical.measuredSpring.secondBendRadius',
  secondBendAngle: 'catalog.mechanical.measuredSpring.secondBendAngle',
  secondBendDirection: 'catalog.mechanical.measuredSpring.secondBendDirection',
  firstArmLength: 'catalog.mechanical.measuredSpring.firstArmLength',
  secondArmLength: 'catalog.mechanical.measuredSpring.secondArmLength',
} as const;

function dimension(key: keyof typeof DIMENSION_LABELS, kind: 'lengthExpression' | 'numberExpression', max?: number): CatalogOptionSpec {
  return { key, kind, labelKey: DIMENSION_LABELS[key], defaultValue: '', ...(max === undefined ? {} : { max }) };
}

const COIL_OPTIONS: readonly CatalogOptionSpec[] = [
  dimension(WIRE, 'lengthExpression'), dimension(COIL, 'lengthExpression'), dimension(PITCH, 'lengthExpression'),
  dimension(TURNS, 'numberExpression', MAX_SPRING_TURNS),
  { key: HAND, kind: 'choice', labelKey: 'catalog.mechanical.measuredSpring.handedness', defaultValue: '', choices: ['right', 'left'],
    choiceLabelKeys: { right: 'catalog.mechanical.measuredSpring.right', left: 'catalog.mechanical.measuredSpring.left' },
    choicePlaceholderKey: 'catalog.mechanical.measuredSpring.selectHand' },
];

function numberOf(values: ValueMap, key: string): number {
  const raw = values[key];
  if (raw === undefined || raw.trim() === '') return NaN;
  const result = evaluateExpression(raw);
  return result.ok ? result.value.value : NaN;
}

function straightEnd(values: ValueMap, side: 'first' | 'second'): Measurement<SpringEnd> {
  const key = `${side}ArmLength`;
  const length = numberOf(values, key);
  return Number.isFinite(length) && length > 0 ? { value: { kind: 'straight', length }, fields: [] } : { value: null, fields: [key] };
}

function curvedEnd(values: ValueMap, side: 'first' | 'second', wireDiameter: number): Measurement<SpringEnd> {
  const radiusKey = `${side}BendRadius`, angleKey = `${side}BendAngle`, directionKey = `${side}BendDirection`;
  const radius = numberOf(values, radiusKey), sweepDegrees = numberOf(values, angleKey), clockingDegrees = numberOf(values, directionKey);
  if (!Number.isFinite(radius) || radius <= wireDiameter / 2) return { value: null, fields: [radiusKey] };
  if (!Number.isFinite(sweepDegrees) || sweepDegrees <= 0 || sweepDegrees >= 360) return { value: null, fields: [angleKey] };
  if (!Number.isFinite(clockingDegrees)) return { value: null, fields: [directionKey] };
  // This picker draws a tangent circular hook at each end. Its two terminal straight lengths are zero by construction.
  return { value: { kind: 'bend', radius, sweepDegrees, clockingDegrees, leadLength: 0, tailLength: 0 }, fields: [] };
}

function dimensionsOf(values: ValueMap, mode: 'hooks' | 'arms'): Measurement<MeasuredSpring> {
  const wireDiameter = numberOf(values, WIRE), coilDiameter = numberOf(values, COIL);
  const pitch = numberOf(values, PITCH), turns = numberOf(values, TURNS);
  const handedness = values[HAND];
  if (!Number.isFinite(wireDiameter) || wireDiameter <= 0) return { value: null, fields: [WIRE] };
  if (!Number.isFinite(coilDiameter) || wireDiameter >= coilDiameter) return { value: null, fields: [COIL] };
  if (!Number.isFinite(pitch) || pitch <= wireDiameter) return { value: null, fields: [PITCH] };
  if (!Number.isFinite(turns) || turns <= 0 || turns > MAX_SPRING_TURNS || !Number.isFinite(pitch * turns)) return { value: null, fields: [TURNS] };
  if (handedness !== 'right' && handedness !== 'left') return { value: null, fields: [HAND] };
  const first = mode === 'arms' ? straightEnd(values, 'first') : curvedEnd(values, 'first', wireDiameter);
  const second = mode === 'arms' ? straightEnd(values, 'second') : curvedEnd(values, 'second', wireDiameter);
  if (first.value === null || second.value === null) return { value: null, fields: [...first.fields, ...second.fields] };
  return { value: { wireDiameter, coilDiameter, pitch, turns, handedness, ends: { first: first.value, second: second.value } }, fields: [] };
}

function nameOf(input: MeasuredSpring, title: string): string {
  const hand = input.handedness === 'right' ? '右巻き' : '左巻き';
  const endText = (end: SpringEnd): string => end.kind === 'straight' ? `${end.length}mm`
    : `R${end.radius} ${end.sweepDegrees}° (${end.clockingDegrees}°)`;
  return `${title} 線径${input.wireDiameter} × 平均径${input.coilDiameter} × ピッチ${input.pitch} × ${input.turns}巻 ${hand} / ${endText(input.ends.first)}・${endText(input.ends.second)}`;
}

function buildMeasuredSpring(input: MeasuredSpring, title: string): PartDocument {
  const { document, point } = centerPoint(createEmptyPartDocument());
  const feature: SpringFeature = {
    kind: 'spring', id: nextSolidId(document, 'spring'), name: nextSolidName(document, 'spring'), suppressed: false,
    origin: { sketchId: document.activeSketchId, pointFeatureId: point.id }, axis: { kind: 'world', axis: 'z' },
    tiltAngle: expressionValueFromNumber(0), tiltAzimuth: expressionValueFromNumber(0),
    length: expressionValueFromNumber(input.pitch * input.turns), pitch: expressionValueFromNumber(input.pitch),
    turns: expressionValueFromNumber(input.turns), derived: 'length', coilDiameter: expressionValueFromNumber(input.coilDiameter),
    wireDiameter: expressionValueFromNumber(input.wireDiameter), handedness: input.handedness, catalogEnds: input.ends,
  };
  return withName(appendSolid(document, feature), nameOf(input, title));
}

const SPECIFIED: CatalogItemRow = {
  key: 'specified', size: '寸法指定', standardLabel: '', dims: {},
  evidence: { title: '利用者の指定寸法', edition: null, locator: '', reference: '' },
  verification: 'unverified', verified: false, note: '',
};

function family(identity: typeof OPEN_EXTENSION_SPRING | typeof TORSION_SPRING_ARMS, title: string,
  mode: 'hooks' | 'arms', endOptions: readonly CatalogOptionSpec[]): CatalogFamily {
  return {
    id: identity.id, group: identity.group, kindKey: identity.kindKey,
    catalogRevision: 'measured-spring-options-1', generatorRevision: 'spring-ends-1',
    stock: 'count', diagram: null, rows: [SPECIFIED], options: [...COIL_OPTIONS, ...endOptions],
    invalidOptionFields: (_row, values) => dimensionsOf(values, mode).fields,
    build: (_row, values) => {
      const measured = dimensionsOf(values, mode).value;
      return measured === null ? null : buildMeasuredSpring(measured, title);
    },
    // No material, density, catalog mass or force is inferred for a user-measured spring.
    nominalVolume: () => null,
    partName: (_row, values) => {
      const measured = dimensionsOf(values, mode).value;
      return measured === null ? title : nameOf(measured, title);
    },
  };
}

function hookFields(side: 'first' | 'second'): CatalogOptionSpec[] {
  return [dimension(`${side}BendRadius`, 'lengthExpression'), dimension(`${side}BendAngle`, 'numberExpression'),
    dimension(`${side}BendDirection`, 'numberExpression')];
}

export const OPEN_EXTENSION_SPRING_FAMILY = family(OPEN_EXTENSION_SPRING, '引張コイルばね（開巻・寸法指定）',
  'hooks', [...hookFields('first'), ...hookFields('second')]);

export const TORSION_SPRING_ARMS_FAMILY = family(TORSION_SPRING_ARMS, 'ねじりコイルばね（直線腕・寸法指定）',
  'arms', [dimension('firstArmLength', 'lengthExpression'), dimension('secondArmLength', 'lengthExpression')]);
