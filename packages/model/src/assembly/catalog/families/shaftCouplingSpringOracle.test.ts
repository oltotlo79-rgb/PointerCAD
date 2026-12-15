import { evaluateExpression, type ExpressionValue } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import type { PartDocument } from '../../../part/types.js';
import type { CoordinateInput } from '../../../sketch/types.js';
import { FLEXIBLE_FLANGED_COUPLING_MEASURED_FAMILY, FIXED_FLANGED_COUPLING_MEASURED_FAMILY } from './measuredFlangedCoupling.js';
import { OPEN_EXTENSION_SPRING_FAMILY, TORSION_SPRING_ARMS_FAMILY } from './measuredSpring.js';
import { RETAINING_GROOVE_SHAFT_FAMILY } from './retainingGrooveShaft.js';

const SHAFT_INPUT = { shoulderDiameter: '25', seatLength: '20+10', shoulderLength: '25', endDistance: '3' };
const PATTERN = { circleDiameter: 72, count: 4, phaseDegrees: 15 };
const HUB = { flangeDiameter: 104, flangeThickness: 8, hubDiameter: 44, overallLength: 24 };
const BORE = { kind: 'finished', diameter: '10+10', lowerDeviation: -0.05, upperDeviation: 0.05,
  keyway: { width: 4, depth: 2, phaseDegrees: 45 } };
const BOLT_HUB = { ...HUB, bore: BORE, throughHoleDiameter: 8 };
const FIXED_INPUT = { dimensions: JSON.stringify({ pattern: PATTERN, first: BOLT_HUB,
  second: { ...HUB, bore: { kind: 'unmachined' }, throughHoleDiameter: 9 } }) };
const FLEXIBLE_INPUT = { dimensions: JSON.stringify({ pattern: PATTERN, bolt: BOLT_HUB,
  bush: { ...HUB, bore: { kind: 'unmachined' }, insertHoleDiameter: 12, insertSeatDepth: 3 }, bushSeatEntry: 'outer' }) };
const COIL = { wireDiameter: '1.5', meanDiameter: '8+8', pitch: '4', totalCoils: '4.25' };

function numeric(value: ExpressionValue): number {
  const result = evaluateExpression(value.source);
  if (!result.ok || !Number.isFinite(result.value.value)) throw new Error('Expected a finite fixed model dimension.');
  return result.value.value;
}

function absolute(point: CoordinateInput): readonly [number, number, number] {
  if (point.mode !== 'absolute') throw new Error('Expected a generated absolute coordinate.');
  return [numeric(point.x), numeric(point.y), numeric(point.z)];
}

function physicalPart(part: PartDocument | null): PartDocument {
  if (part === null) throw new Error('The recorded dimensions must produce a part.');
  return part;
}

describe('C20 retaining groove and its adjacent shoulder', () => {
  it('places the existing C20 groove independently of the user-specified shoulder', () => {
    const family = RETAINING_GROOVE_SHAFT_FAMILY;
    expect(family.rows).toHaveLength(1);
    const [row] = family.rows;
    expect(row).toMatchObject({ key: 'shaft-ring-groove-001', dims: {
      grooveSeatExact: 20, grooveDiameter: 19, grooveWidth: 1.35, grooveEndMinimum: 1.5,
    } });
    const part = physicalPart(family.build(row, SHAFT_INPUT));
    expect(part.solids).toMatchObject([{ kind: 'revolve', axis: { kind: 'world', axis: 'z' } }]);
    const vertices = part.sketches[0].features.flatMap((feature) => feature.kind === 'line' ? [absolute(feature.from)] : []);
    const axialAt = (radius: number) => vertices.filter(([value]) => value === radius).map(([, , axial]) => axial);
    expect(axialAt(9.5)).toEqual([3, 4.35]);
    expect(axialAt(12.5)).toEqual([30, 55]);
    expect(family.build(row, { ...SHAFT_INPUT, endDistance: '1.49' })).toBeNull();
  });
});

function assertHolePattern(part: PartDocument, radius: number, start: number, depth: number, keyway: boolean): void {
  const centers = part.solids.flatMap((feature) => {
    if (feature.kind !== 'primitive' || feature.shape.kind !== 'cylinder' || feature.origin.kind !== 'coordinate') return [];
    expect(numeric(feature.shape.radius)).toBe(radius);
    expect(numeric(feature.shape.height)).toBe(depth);
    const center = absolute(feature.origin.value);
    expect(center[2]).toBe(start);
    expect(Math.hypot(center[0], center[1])).toBeCloseTo(36, 8);
    return [center];
  });
  expect(centers).toHaveLength(4);
  expect(Math.atan2(centers[0][1], centers[0][0]) * 180 / Math.PI).toBeCloseTo(15, 8);
  for (const [index, [x, y]] of centers.entries()) {
    const [nextX, nextY] = centers[(index + 1) % centers.length];
    expect(x * nextX + y * nextY).toBeCloseTo(0, 8);
    expect(x * nextY - y * nextX).toBeGreaterThan(0);
  }
  const removals = part.solids.filter((feature) => feature.kind === 'boolean' && feature.operation === 'subtract');
  expect(removals).toHaveLength(keyway ? 5 : 4);
  const toolProfiles = part.sketches.slice(1);
  expect(toolProfiles).toHaveLength(keyway ? 1 : 0);
  if (keyway) {
    const edges = toolProfiles[0].features.flatMap((feature) => {
      if (feature.kind !== 'line') return [];
      const [x, y] = absolute(feature.from), [nextX, nextY] = absolute(feature.to);
      return [Math.hypot(nextX - x, nextY - y)];
    }).sort((left, right) => left - right);
    expect(edges).toHaveLength(4);
    for (const [index, expected] of [4, 4, 12, 12].entries()) expect(edges[index]).toBeCloseTo(expected, 8);
  }
}

describe('Specified fixed and flexible coupling hubs', () => {
  it('retains two fixed hub rows and separates their four through holes from the optional keyway', () => {
    const family = FIXED_FLANGED_COUPLING_MEASURED_FAMILY;
    expect(family.rows.map(({ key, verified }) => [key, verified])).toEqual([['first', false], ['second', false]]);
    const [first, second] = family.rows;
    assertHolePattern(physicalPart(family.build(first, FIXED_INPUT)), 4, 0, 8, true);
    assertHolePattern(physicalPart(family.build(second, FIXED_INPUT)), 4.5, 0, 8, false);
  });

  it('retains two flexible hub rows, with distinct through-hole and outer bush-seat depths', () => {
    const family = FLEXIBLE_FLANGED_COUPLING_MEASURED_FAMILY;
    expect(family.rows.map(({ key, verified }) => [key, verified])).toEqual([['first', false], ['second', false]]);
    const [bolt, bush] = family.rows;
    assertHolePattern(physicalPart(family.build(bolt, FLEXIBLE_INPUT)), 4, 0, 8, true);
    assertHolePattern(physicalPart(family.build(bush, FLEXIBLE_INPUT)), 6, 5, 3, false);
  });
});

describe('Specified extension and torsion springs', () => {
  it('builds the 17 mm right-handed coil with the two separately specified hooks', () => {
    const family = OPEN_EXTENSION_SPRING_FAMILY;
    expect(family.rows).toMatchObject([{ key: 'specified', verified: false }]);
    const part = physicalPart(family.build(family.rows[0], { ...COIL, handedness: 'right',
      firstBendRadius: '2.5', firstBendAngle: '140', firstBendDirection: '180',
      secondBendRadius: '3', secondBendAngle: '130', secondBendDirection: '0' }));
    const [feature] = part.solids;
    if (feature.kind !== 'spring') throw new Error('Expected a spring body.');
    expect(numeric(feature.length)).toBe(17);
    expect(numeric(feature.turns)).toBe(4.25);
    expect(numeric(feature.pitch)).toBe(4);
    expect(feature).toMatchObject({ handedness: 'right', catalogEnds: {
      first: { kind: 'bend', radius: 2.5, sweepDegrees: 140, clockingDegrees: 180 },
      second: { kind: 'bend', radius: 3, sweepDegrees: 130, clockingDegrees: 0 },
    } });
  });

  it('builds the 17 mm left-handed coil with unequal straight arms', () => {
    const family = TORSION_SPRING_ARMS_FAMILY;
    expect(family.rows).toMatchObject([{ key: 'specified', verified: false }]);
    const part = physicalPart(family.build(family.rows[0], { ...COIL, handedness: 'left',
      firstArmLength: '8', secondArmLength: '9' }));
    const [feature] = part.solids;
    if (feature.kind !== 'spring') throw new Error('Expected a spring body.');
    expect(numeric(feature.length)).toBe(17);
    expect(feature).toMatchObject({ handedness: 'left', catalogEnds: {
      first: { kind: 'straight', length: 8 }, second: { kind: 'straight', length: 9 },
    } });
  });
});
