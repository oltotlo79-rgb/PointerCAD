import { evaluateExpression } from '@pointercad/expression';

import type { MeasuredFlangedCoupling, ShaftBore } from './measureFlangedCoupling.js';
import { planMeasuredFlangedCoupling, type MeasuredFlangedCouplingRequest } from './planMeasuredFlangedCoupling.js';

type RecordValue = Readonly<Record<string, unknown>>;
type Kind = MeasuredFlangedCoupling['kind'];
const HUB_FIELDS = ['flangeDiameter', 'flangeThickness', 'hubDiameter', 'overallLength', 'bore'] as const;

function object(value: unknown): RecordValue | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as RecordValue : null;
}

function hasKeys(record: RecordValue, expected: readonly string[]): boolean {
  return Object.keys(record).length === expected.length && expected.every((key) => Object.hasOwn(record, key));
}

function value(record: RecordValue, key: string): number {
  const field = record[key];
  if (typeof field === 'number') return field;
  if (typeof field !== 'string') return NaN;
  const parsed = evaluateExpression(field);
  return parsed.ok ? parsed.value.value : NaN;
}

function keyway(valueObject: unknown): Extract<ShaftBore, { kind: 'finished' }>['keyway'] {
  const fields = object(valueObject);
  if (fields === null || !hasKeys(fields, ['width', 'depth', 'phaseDegrees'])) return undefined;
  return { width: value(fields, 'width'), depth: value(fields, 'depth'), phaseDegrees: value(fields, 'phaseDegrees') };
}

function bore(valueObject: unknown): ShaftBore | null {
  const fields = object(valueObject);
  if (fields === null) return null;
  if (fields.kind === 'unmachined') return hasKeys(fields, ['kind']) ? { kind: 'unmachined' } : null;
  const specified = Object.hasOwn(fields, 'keyway');
  const basic = ['kind', 'diameter', 'lowerDeviation', 'upperDeviation'];
  if (fields.kind !== 'finished' || !hasKeys(fields, specified ? [...basic, 'keyway'] : basic)) return null;
  const groove = specified ? keyway(fields.keyway) : undefined;
  if (specified && groove === undefined) return null;
  return { kind: 'finished', diameter: value(fields, 'diameter'), lowerDeviation: value(fields, 'lowerDeviation'),
    upperDeviation: value(fields, 'upperDeviation'), ...(groove === undefined ? {} : { keyway: groove }) };
}

function hub(valueObject: unknown, mode: 'bolt' | 'bush') {
  const fields = object(valueObject);
  const drilling = mode === 'bolt' ? ['throughHoleDiameter'] : ['insertHoleDiameter', 'insertSeatDepth'];
  if (fields === null || !hasKeys(fields, [...HUB_FIELDS, ...drilling])) return null;
  const shaftBore = bore(fields.bore);
  if (shaftBore === null) return null;
  const envelope = { flangeDiameter: value(fields, 'flangeDiameter'), flangeThickness: value(fields, 'flangeThickness'),
    hubDiameter: value(fields, 'hubDiameter'), overallLength: value(fields, 'overallLength'), bore: shaftBore };
  return { fields, envelope };
}

function boltHub(valueObject: unknown) {
  const found = hub(valueObject, 'bolt');
  return found === null ? null : { ...found.envelope, throughHoleDiameter: value(found.fields, 'throughHoleDiameter') };
}

function bushHub(valueObject: unknown) {
  const found = hub(valueObject, 'bush');
  return found === null ? null : { ...found.envelope, insertHoleDiameter: value(found.fields, 'insertHoleDiameter'),
    insertSeatDepth: value(found.fields, 'insertSeatDepth') };
}

function readRequest(fields: RecordValue, kind: Kind): MeasuredFlangedCouplingRequest | null {
  const bolts = object(fields.pattern);
  if (bolts === null || !hasKeys(bolts, ['circleDiameter', 'count', 'phaseDegrees'])) return null;
  const pattern = { circleDiameter: value(bolts, 'circleDiameter'), count: value(bolts, 'count'),
    phaseDegrees: value(bolts, 'phaseDegrees') };
  if (kind === 'fixed') {
    if (!hasKeys(fields, ['pattern', 'first', 'second'])) return null;
    const first = boltHub(fields.first), second = boltHub(fields.second);
    return first === null || second === null ? null : { dimensions: { kind, pattern, first, second } };
  }
  if (!hasKeys(fields, ['pattern', 'bolt', 'bush', 'bushSeatEntry'])
    || (fields.bushSeatEntry !== 'mating' && fields.bushSeatEntry !== 'outer')) return null;
  const bolt = boltHub(fields.bolt), bush = bushHub(fields.bush);
  return bolt === null || bush === null ? null : { dimensions: { kind, pattern, bolt, bush }, bushSeatEntry: fields.bushSeatEntry };
}

/** The same parsed dimensions feed placement, regeneration and the displayed part name. */
export function readMeasuredFlangedCoupling(raw: string, kind: Kind): MeasuredFlangedCouplingRequest | null {
  if (raw.trim() === '') return null;
  try {
    const fields = object(JSON.parse(raw) as unknown);
    const found = fields === null ? null : readRequest(fields, kind);
    return found !== null && planMeasuredFlangedCoupling(found) !== null ? found : null;
  } catch {
    return null;
  }
}
