import { evaluateExpression, type ExpressionValue } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import type { PartDocument } from '../../../part/types.js';
import type { CoordinateInput, SketchArcFeature } from '../../../sketch/types.js';
import { CLASSICAL_V_PULLEY_FAMILY } from './classicalVPulley.js';
import { MEASURED_RIBBED_PULLEY_FAMILY } from './measuredRibbedPulley.js';
import { MEASURED_SPROCKET_FAMILY } from './measuredSprocket.js';

// JIS B 1854:1987 body table 1 and 4.2 table 2, from the separate page readings.
// These are permitted groove-count forms and body dimensions, not commercial size series.
const CLASSICAL_FORMS = ['M-1', 'A-1', 'A-2', 'A-3', 'B-1', 'B-2', 'B-3', 'B-4', 'B-5',
  'C-3', 'C-4', 'C-5', 'C-6'];
const A_FORM = { boreDiameter: '20', mouthRadius: '0.3', grooveRootRadius: '1', edgeRadius: '2' };
const RIBBED_INPUT = { outsideDiameter: '80', boreDiameter: '20', grooveCount: '6', groovePitch: '4',
  includedAngleDegrees: '42', crestRadius: '0.4', rootRadius: '0.55', endOffset: '3' };
const SPROCKET_INPUT = { teeth: '15', pitch: '6.35*2', tipDiameter: '66', rootDiameter: '50',
  seatRadius: '4', seatAngle: '110', tipChord: '2', faceWidth: '8', boreDiameter: '16' };

function numeric(value: ExpressionValue): number {
  const result = evaluateExpression(value.source);
  if (!result.ok || !Number.isFinite(result.value.value)) throw new Error('Expected a finite fixed sketch coordinate.');
  return result.value.value;
}

function absolute(point: CoordinateInput): readonly [number, number, number] {
  if (point.mode !== 'absolute') throw new Error('Expected the generated absolute sketch coordinate.');
  return [numeric(point.x), numeric(point.y), numeric(point.z)];
}

function features(part: PartDocument | null) {
  if (part === null || part.sketches.length !== 1) throw new Error('Expected a single editable sketch.');
  return part.sketches[0].features;
}

function arcs(part: PartDocument | null): SketchArcFeature[] {
  return features(part).filter((feature): feature is SketchArcFeature => feature.kind === 'arc');
}

function grooveFlankAngles(part: PartDocument | null): number[] {
  return features(part).flatMap((feature) => {
    if (feature.kind !== 'line') return [];
    const [firstRadius, , firstAxis] = absolute(feature.from);
    const [lastRadius, , lastAxis] = absolute(feature.to);
    const radial = Math.abs(lastRadius - firstRadius), axial = Math.abs(lastAxis - firstAxis);
    return radial < 1e-8 || axial < 1e-8 ? [] : [2 * Math.atan2(axial, radial) * 180 / Math.PI];
  });
}

describe('Classical V pulley body table and constructed profile', () => {
  const family = CLASSICAL_V_PULLEY_FAMILY;

  it('lists the table 1 groove forms, including the single M body form', () => {
    expect(family.rows.map(({ key }) => key)).toEqual(CLASSICAL_FORMS);
    const threeGrooves = family.rows.find(({ key }) => key === 'A-3');
    expect(threeGrooves).toMatchObject({ verified: true, evidence: { reference: 'JIS B 1854:1987' },
      dims: { datumWidth: 9.2, minimumDatumDiameter: 71, faceWidth: 50 } });
  });

  it.each([[100, 34], [101, 36], [125, 36], [126, 38]])(
    'constructs six flanks at the independently read included angle for datum diameter %i',
    (datumDiameter, expectedAngle) => {
      const row = family.rows.find(({ key }) => key === 'A-3');
      if (row === undefined) throw new Error('The A three-groove form must exist.');
      const input = { ...A_FORM, datumDiameter: String(datumDiameter) };
      const part = family.build(row, input);
      expect(part?.solids).toMatchObject([{ kind: 'revolve', axis: { kind: 'world', axis: 'z' } }]);
      const angles = grooveFlankAngles(part);
      expect(angles).toHaveLength(6);
      for (const angle of angles) expect(angle).toBeCloseTo(expectedAngle, 8);
    },
  );

  it('offsets the outside from the datum and retains the user-selected bore and the two axial margins', () => {
    const row = family.rows.find(({ key }) => key === 'A-3');
    if (row === undefined) throw new Error('The A three-groove form must exist.');
    expect(family.dimensionsFor?.(row, { ...A_FORM, datumDiameter: '100' })).toEqual({
      outerDiameter: 109, innerDiameter: 20, faceWidth: 50,
    });
    expect(family.build(row, { ...A_FORM, datumDiameter: '70.99' })).toBeNull();
  });
});

describe('V-ribbed pulley from specified dimensions', () => {
  const family = MEASURED_RIBBED_PULLEY_FAMILY;

  it('offers the one unverified user-input row and builds exactly six equally spaced root arcs', () => {
    expect(family.rows).toHaveLength(1);
    const [row] = family.rows;
    expect(row).toMatchObject({ key: 'measured-rim', verification: 'unverified', verified: false });
    expect(family.dimensionsFor?.(row, RIBBED_INPUT)).toEqual({ outerDiameter: 80, innerDiameter: 20, faceWidth: 26 });
    const part = family.build(row, RIBBED_INPUT);
    expect(part?.solids).toMatchObject([{ kind: 'revolve', axis: { kind: 'world', axis: 'z' } }]);
    const curves = arcs(part);
    const roots = curves.filter(({ radius }) => numeric(radius) === 0.55);
    const crowns = curves.filter(({ radius }) => numeric(radius) === 0.4);
    expect(roots.map(({ center }) => absolute(center)[2])).toEqual([-10, -6, -2, 2, 6, 10]);
    expect(crowns).toHaveLength(7);
    expect(family.build(row, { ...RIBBED_INPUT, endOffset: '1.5' })).toBeNull();
  });
});

describe('Single-row sprocket from specified dimensions', () => {
  const family = MEASURED_SPROCKET_FAMILY;

  it('retains the unverified input row, the specified tooth count and the chord between adjacent pitch points', () => {
    expect(family.rows).toHaveLength(1);
    const [row] = family.rows;
    expect(row).toMatchObject({ key: 'specified-single-row', verification: 'unverified', verified: false });
    const part = family.build(row, SPROCKET_INPUT);
    const curves = arcs(part);
    const pitchRings = curves.filter(({ construction }) => construction);
    const tips = curves.filter(({ center, radius, construction }) => !construction && numeric(radius) === 33
      && absolute(center).every((axis) => axis === 0));
    expect(tips).toHaveLength(15);
    expect(pitchRings).toHaveLength(1);
    const [{ radius }] = pitchRings;
    const distance = numeric(radius);
    const nextPosition = 2 * Math.PI / tips.length;
    const toothPitch = Math.hypot(distance - distance * Math.cos(nextPosition), distance * Math.sin(nextPosition));
    expect(toothPitch).toBeCloseTo(12.7, 8);
    expect(family.dimensionsFor?.(row, SPROCKET_INPUT)).toMatchObject({
      teeth: 15, outerDiameter: 66, rootDiameter: 50, innerDiameter: 16, faceWidth: 8,
    });
    expect(family.build(row, { ...SPROCKET_INPUT, boreDiameter: '50' })).toBeNull();
  });
});
