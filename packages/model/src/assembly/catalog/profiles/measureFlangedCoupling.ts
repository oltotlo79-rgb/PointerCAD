import { MAX_PATTERN_COUNT } from '../../../part/createPartDocument.js';

export type ShaftBore =
  | { readonly kind: 'unmachined' }
  | {
    readonly kind: 'finished';
    readonly diameter: number;
    readonly lowerDeviation: number;
    readonly upperDeviation: number;
    readonly keyway?: { readonly width: number; readonly depth: number; readonly phaseDegrees: number };
  };

interface HubEnvelope {
  readonly flangeDiameter: number;
  readonly flangeThickness: number;
  readonly hubDiameter: number;
  readonly overallLength: number;
  readonly bore: ShaftBore;
}

interface BoltPattern {
  readonly circleDiameter: number;
  readonly count: number;
  readonly phaseDegrees: number;
}

interface BoltSide extends HubEnvelope {
  readonly throughHoleDiameter: number;
}

interface BushSide extends HubEnvelope {
  readonly insertHoleDiameter: number;
  readonly insertSeatDepth: number;
}

export type MeasuredFlangedCoupling =
  | { readonly kind: 'fixed'; readonly pattern: BoltPattern; readonly first: BoltSide; readonly second: BoltSide }
  | { readonly kind: 'flexible'; readonly pattern: BoltPattern; readonly bolt: BoltSide; readonly bush: BushSide };

type CouplingInputIssue = 'pattern' | 'envelope' | 'shaftBore' | 'keyway' | 'throughHole' | 'bushSeat';

type CouplingInputResult =
  | { readonly ok: true; readonly input: MeasuredFlangedCoupling }
  | { readonly ok: false; readonly field: CouplingInputIssue };

const positive = (value: number): boolean => Number.isFinite(value) && value > 0;
const positiveRadius = (diameter: number): boolean => positive(diameter) && diameter / 2 > 0;

function boreIssue(bore: ShaftBore, hubRadius: number): CouplingInputIssue | null {
  if (bore.kind === 'unmachined') return null;
  const { diameter, lowerDeviation, upperDeviation, keyway } = bore;
  if (!positiveRadius(diameter) || !Number.isFinite(lowerDeviation) || !Number.isFinite(upperDeviation)
    || lowerDeviation > upperDeviation) return 'shaftBore';
  const low = diameter + lowerDeviation;
  const high = diameter + upperDeviation;
  if (!positiveRadius(low) || !positiveRadius(high)) return 'shaftBore';
  // Draw the nominal diameter while keeping both conditions of the user's permitted dimensional interval.
  const minDiameter = Math.min(diameter, low), maxRadius = Math.max(diameter, high) / 2;
  if (maxRadius >= hubRadius) return 'shaftBore';
  if (keyway === undefined) return null;
  const { depth, width, phaseDegrees } = keyway;
  if (!positive(depth) || !positiveRadius(width) || diameter / 2 + depth <= diameter / 2
    || !Number.isFinite(phaseDegrees) || width >= minDiameter
    || Math.hypot(maxRadius + depth, width / 2) >= hubRadius) return 'keyway';
  return null;
}

function hubIssue(hub: HubEnvelope): CouplingInputIssue | null {
  const { flangeDiameter, flangeThickness, hubDiameter, overallLength, bore } = hub;
  if (![flangeDiameter, hubDiameter].every(positiveRadius) || ![flangeThickness, overallLength].every(positive)
    || hubDiameter >= flangeDiameter || overallLength <= flangeThickness) return 'envelope';
  return boreIssue(bore, hubDiameter / 2);
}

function holeFits(hub: HubEnvelope, diameter: number, pattern: BoltPattern): boolean {
  if (!positiveRadius(diameter)) return false;
  const { circleDiameter, count } = pattern;
  const radius = diameter / 2, circleRadius = circleDiameter / 2;
  const spacing = circleDiameter * Math.sin(Math.PI / count);
  return diameter < spacing && circleRadius - radius > hub.hubDiameter / 2
    && circleRadius + radius < hub.flangeDiameter / 2;
}

/** Validate only explicitly specified envelopes and machined holes, without synthesizing a shaft bore. */
export function validateFlangedCouplingInput(input: MeasuredFlangedCoupling): CouplingInputResult {
  const { pattern } = input;
  if (!positiveRadius(pattern.circleDiameter) || !Number.isSafeInteger(pattern.count)
    || pattern.count < 2 || pattern.count > MAX_PATTERN_COUNT
    || !Number.isFinite(pattern.phaseDegrees)) return { ok: false, field: 'pattern' };
  const first = input.kind === 'fixed' ? input.first : input.bolt;
  const second = input.kind === 'fixed' ? input.second : input.bush;
  const envelope = hubIssue(first) ?? hubIssue(second);
  if (envelope !== null) return { ok: false, field: envelope };
  if (!holeFits(first, first.throughHoleDiameter, pattern)) return { ok: false, field: 'throughHole' };
  if (input.kind === 'fixed') {
    return holeFits(input.second, input.second.throughHoleDiameter, pattern)
      ? { ok: true, input } : { ok: false, field: 'throughHole' };
  }
  const { insertHoleDiameter, insertSeatDepth, flangeThickness } = input.bush;
  return holeFits(input.bush, insertHoleDiameter, pattern)
    && positive(insertSeatDepth) && insertSeatDepth <= flangeThickness
    ? { ok: true, input } : { ok: false, field: 'bushSeat' };
}
