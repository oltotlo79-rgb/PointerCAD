import { MIN_SOLID_VOLUME_MM3 } from '@pointercad/kernel/math/solid-volume';

import { validateFlangedCouplingInput } from './measureFlangedCoupling.js';
import type { MeasuredFlangedCoupling, ShaftBore } from './measureFlangedCoupling.js';

type FixedCoupling = Extract<MeasuredFlangedCoupling, { kind: 'fixed' }>;
type FlexibleCoupling = Extract<MeasuredFlangedCoupling, { kind: 'flexible' }>;
type HubEnvelope = FixedCoupling['first'] | FlexibleCoupling['bush'];
type Pattern = MeasuredFlangedCoupling['pattern'];
type RadialSection = readonly (readonly [radius: number, axial: number])[];

type HubMachining =
  | { readonly kind: 'bolt-through'; readonly diameter: number }
  | { readonly kind: 'bush-seat'; readonly diameter: number; readonly depth: number;
    readonly entry: 'mating' | 'outer' };

export type MeasuredFlangedCouplingRequest =
  | { readonly dimensions: FixedCoupling }
  | { readonly dimensions: FlexibleCoupling; readonly bushSeatEntry: 'mating' | 'outer' };

interface HubPlan {
  readonly section: RadialSection;
  readonly length: number;
  readonly bore: ShaftBore;
  readonly drilling: { readonly pattern: Pattern; readonly diameter: number; readonly start: number; readonly end: number };
}

function section(hub: HubEnvelope): RadialSection {
  const { flangeDiameter, flangeThickness, hubDiameter, overallLength, bore } = hub;
  const inner = bore.kind === 'finished' ? bore.diameter / 2 : 0;
  return [[inner, 0], [flangeDiameter / 2, 0], [flangeDiameter / 2, flangeThickness],
    [hubDiameter / 2, flangeThickness], [hubDiameter / 2, overallLength], [inner, overallLength]];
}

function drillingSpan(flangeThickness: number, machining: HubMachining): readonly [start: number, end: number] {
  if (machining.kind === 'bolt-through') return [0, flangeThickness];
  return machining.entry === 'mating' ? [0, machining.depth] : [flangeThickness - machining.depth, flangeThickness];
}

function usableVolume(volume: number): boolean {
  return Number.isFinite(volume) && volume >= MIN_SOLID_VOLUME_MM3;
}

function keywayRemovedVolume(bore: Extract<ShaftBore, { kind: 'finished' }>, radius: number, length: number): number {
  const groove = bore.keyway;
  if (groove === undefined) return 0;
  const half = groove.width / 2;
  const ratio = half / radius;
  const alreadyOpen = half * radius * Math.sqrt(1 - ratio * ratio) + radius * radius * Math.asin(ratio);
  return (groove.width * (radius + groove.depth) - alreadyOpen) * length;
}

function volumeFits(hub: HubEnvelope, drilling: HubPlan['drilling']): boolean {
  const { bore, flangeDiameter, flangeThickness, hubDiameter, overallLength } = hub;
  const holeRadius = drilling.diameter / 2;
  const removedEach = Math.PI * holeRadius * holeRadius * (drilling.end - drilling.start);
  if (!usableVolume(removedEach)) return false;
  const nominalRadius = bore.kind === 'finished' ? bore.diameter / 2 : 0;
  const maximumBore = bore.kind === 'finished' ? Math.max(nominalRadius, (bore.diameter + bore.upperDeviation) / 2) : 0;
  const flangeRadius = flangeDiameter / 2, hubRadius = hubDiameter / 2;
  const outerVolume = Math.PI * ((flangeRadius - maximumBore) * (flangeRadius + maximumBore) * flangeThickness
    + (hubRadius - maximumBore) * (hubRadius + maximumBore) * (overallLength - flangeThickness));
  if (!usableVolume(outerVolume)) return false;
  let keywayRemoved = 0;
  if (bore.kind === 'finished' && bore.keyway !== undefined) {
    const tool = bore.keyway.width * (nominalRadius + bore.keyway.depth) * overallLength;
    keywayRemoved = keywayRemovedVolume(bore, maximumBore, overallLength);
    if (!usableVolume(tool) || !Number.isFinite(keywayRemoved) || keywayRemoved <= 0) return false;
  }
  return usableVolume(outerVolume - drilling.pattern.count * removedEach - keywayRemoved);
}

function planHub(hub: HubEnvelope, machining: HubMachining, pattern: Pattern): HubPlan | null {
  const [start, end] = drillingSpan(hub.flangeThickness, machining);
  if (start < 0 || end <= start) return null;
  const drilling = { pattern, diameter: machining.diameter, start, end };
  if (!volumeFits(hub, drilling)) return null;
  return { section: section(hub), length: hub.overallLength, bore: hub.bore, drilling };
}

/** Local Z starts at each hub's mating face. The two hub plans can be placed independently. */
export function planMeasuredFlangedCoupling(input: MeasuredFlangedCouplingRequest): readonly [HubPlan, HubPlan] | null {
  const coupling = input.dimensions;
  if (!validateFlangedCouplingInput(coupling).ok) return null;
  const { pattern } = coupling;
  if (coupling.kind === 'fixed') {
    const first = planHub(coupling.first, { kind: 'bolt-through', diameter: coupling.first.throughHoleDiameter }, pattern);
    const second = planHub(coupling.second, { kind: 'bolt-through', diameter: coupling.second.throughHoleDiameter }, pattern);
    return first === null || second === null ? null : [first, second];
  }
  if (!('bushSeatEntry' in input)) return null;
  const { bolt, bush } = coupling;
  const first = planHub(bolt, { kind: 'bolt-through', diameter: bolt.throughHoleDiameter }, pattern);
  const second = planHub(bush, {
    kind: 'bush-seat', diameter: bush.insertHoleDiameter, depth: bush.insertSeatDepth, entry: input.bushSeatEntry,
  }, pattern);
  return first === null || second === null ? null : [first, second];
}
