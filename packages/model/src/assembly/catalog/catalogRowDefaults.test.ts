/**
 * 規格部品の選ぶ画面で行を選んだまま置く時の形の検査。登録の表の全部の族の全部の行について、選ぶ画面が作るのと同じ保存の形
 * (createCatalogItemSource)で形を作る。既定が空欄の P-14 の 2 族では空欄の拒否と、別途指定した寸法での成立を確かめる。
 */
import { beforeAll, describe, expect, it } from 'vitest';

import { CATALOG_FAMILY_ID } from './familyIds.js';
import { PRODUCT_CATALOG_REGISTRY } from './registry.js';
import { buildCatalogItemPart, catalogItemRejection, createCatalogItemSource } from './source.js';

const SPECIFIED_DIMENSIONS: Readonly<Partial<Record<string, Readonly<Record<string, string>>>>> = {
  'shaft-holder-specified': {
    width: '64', depth: '24', height: '36', shaftDiameter: '10+6', mountDiameter: '6', mountSpacing: '44',
  },
  'ball-screw-specified': {
    shaftDiameter: '20', shaftLength: '60*2', lead: '5', grooveDepth: '1', endMargin: '10',
    nutDiameter: '34', nutBore: '20.5', nutLength: '24', nutStart: '37',
  },
};

const PULLEY_DIMENSIONS: Readonly<Partial<Record<string, Readonly<Record<string, string>>>>> = {
  [CATALOG_FAMILY_ID.classicalVPulley]: { datumDiameter: '200+60', boreDiameter: '20', mouthRadius: '0.3', grooveRootRadius: '1', edgeRadius: '2' },
  [CATALOG_FAMILY_ID.measuredRibbedPulley]: { outsideDiameter: '80', boreDiameter: '20', grooveCount: '6', groovePitch: '4',
  includedAngleDegrees: '42', crestRadius: '0.4', rootRadius: '0.55', endOffset: '3' },
};

const COUPLING_PATTERN = { circleDiameter: 72, count: 4, phaseDegrees: 15 };
const COUPLING_HUB = { flangeDiameter: 104, flangeThickness: 8, hubDiameter: 44, overallLength: 24 };
const COUPLING_BLANK = { kind: 'unmachined' };
const COUPLING_BORE = { kind: 'finished', diameter: '10+10', lowerDeviation: -0.05, upperDeviation: 0.05,
  keyway: { width: 4, depth: 2, phaseDegrees: 45 } };
const COUPLING_FIXED = { pattern: COUPLING_PATTERN, first: { ...COUPLING_HUB, bore: COUPLING_BORE, throughHoleDiameter: 8 },
  second: { ...COUPLING_HUB, bore: COUPLING_BLANK, throughHoleDiameter: 9 } };
const COUPLING_FLEXIBLE = { pattern: COUPLING_PATTERN, bolt: COUPLING_FIXED.first,
  bush: { ...COUPLING_HUB, bore: COUPLING_BLANK, insertHoleDiameter: 12, insertSeatDepth: 3 }, bushSeatEntry: 'outer' };
const COUPLING_DIMENSIONS: Readonly<Partial<Record<string, Readonly<Record<string, string>>>>> = {
  [CATALOG_FAMILY_ID.fixedFlangedCouplingMeasured]: { dimensions: JSON.stringify(COUPLING_FIXED) },
  [CATALOG_FAMILY_ID.flexibleFlangedCouplingMeasured]: { dimensions: JSON.stringify(COUPLING_FLEXIBLE) },
};

const MEASURED_COIL = { wireDiameter: '1.5', meanDiameter: '8+8', pitch: '4', totalCoils: '4.25', handedness: 'right' };
const MEASURED_SPRINGS: Readonly<Partial<Record<string, Readonly<Record<string, string>>>>> = {
  [CATALOG_FAMILY_ID.openExtensionSpringMeasured]: { ...MEASURED_COIL,
    firstBendRadius: '2.5', firstBendAngle: '140', firstBendDirection: '180',
    secondBendRadius: '3', secondBendAngle: '130', secondBendDirection: '0' },
  [CATALOG_FAMILY_ID.torsionSpringArmsMeasured]: { ...MEASURED_COIL, handedness: 'left', firstArmLength: '8', secondArmLength: '9' },
};

const RETAINING_SHAFT_VALUES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'shaft-ring-groove-001': { shoulderDiameter: '25', seatLength: '20+10', shoulderLength: '25', endDistance: '3' },
};

const REQUIRES_STEEL_INPUT: Readonly<Partial<Record<string, {
  count: number; keys: readonly string[]; geometry: 'measured' | 'referenceDesign';
}>>> = {
  "steel-checker-plate-measured": { count: 26, keys: ["treads"], geometry: "measured" },
  "steel-road-plate-measured": { count: 5, keys: ["holes"], geometry: "measured" },
  "steel-stock-column-backing-sets": { count: 10, keys: ["profileSelection","opening","contactRadius","beadSide","beadReliefLength","beadReliefDepth","jointGap"], geometry: "measured" },
  "steel-stock-expanded-sheets": { count: 43, keys: ["longAxis","phaseLong","phaseShort","bondLength","tiltDegrees"], geometry: "measured" },
  "steel-stock-rebars": { count: 15, keys: ["length","coreDiameter","ribPitch","ribRise","ribWidth","ribGap","sideRibRise"], geometry: "measured" },
  "steel-stock-single-bevel-bars": { count: 2, keys: ["length","bevelRun","bevelLand"], geometry: "measured" },
  "steel-stock-small-rect-tubes": { count: 28, keys: ["length","outsideRadius"], geometry: "measured" },
  "x14-anti-slip-plates": { count: 5, keys: ["measurements"], geometry: "measured" },
  "x14-parallel-channel": { count: 1, keys: ["rootRadius","tipRadius"], geometry: "measured" },
  "x14-rail-50-measured": { count: 1, keys: ["profileSelection","measurements"], geometry: "measured" },
  "x14-rail-joints-measured": { count: 5, keys: ["profileSelection","measurements"], geometry: "measured" },
  "x14-channel-designs": { count: 1, keys: ["profileSelection"], geometry: "referenceDesign" },
  "x14-deck-sections": { count: 7, keys: ["profileSelection"], geometry: "referenceDesign" },
};

beforeAll(async () => {
  await PRODUCT_CATALOG_REGISTRY.ensure(PRODUCT_CATALOG_REGISTRY.entries.map((entry) => entry.id));
});

describe('行を選んだまま置く時の既定の値', () => {
  it('登録の表の全部の族の全部の行は、既定の値の保存の形で断られず、形を作る', () => {
    const refused: string[] = [];
    const retainedSteelInputs = new Set<string>();
    let rows = 0;
    for (const entry of PRODUCT_CATALOG_REGISTRY.entries) {
      const family = PRODUCT_CATALOG_REGISTRY.loaded(entry.id);
      if (family === undefined) throw new Error(`${entry.id} を読み込めない`);
      const steel = REQUIRES_STEEL_INPUT[entry.id];
      if (steel !== undefined) {
        retainedSteelInputs.add(entry.id);
        expect(family.rows, entry.id).toHaveLength(steel.count);
      }
      const specified = SPECIFIED_DIMENSIONS[entry.id];
      const pulley = PULLEY_DIMENSIONS[entry.id];
      const coupling = COUPLING_DIMENSIONS[entry.id];
      const sprocket = entry.id === CATALOG_FAMILY_ID.measuredSprocket ? { teeth: '15', pitch: '6.35*2', tipDiameter: '66', rootDiameter: '50',
  seatRadius: '4', seatAngle: '110', tipChord: '2', faceWidth: '8', boreDiameter: '16' } : undefined;
      const spring = MEASURED_SPRINGS[entry.id];
      const dimensions = specified ?? pulley ?? coupling ?? sprocket ?? spring;
      if (specified !== undefined) expect(family.rows.map((row) => row.key)).toEqual(['specified']);
      if (pulley !== undefined) expect(family.rows).toHaveLength(entry.id === CATALOG_FAMILY_ID.classicalVPulley ? 13 : 1);
      for (const row of family.rows) {
        rows += 1;
        if (steel !== undefined) {
          const blank = createCatalogItemSource(family, row);
          expect(row.steelStock?.geometry, row.key).toBe(steel.geometry);
          expect(Object.fromEntries(steel.keys.map((key) => [key, blank.options[key]])), row.key)
            .toEqual(Object.fromEntries(steel.keys.map((key) => [key, ''])));
          expect(buildCatalogItemPart(blank), row.key).toBeNull();
          if (steel.geometry === 'measured') expect(catalogItemRejection(blank)?.code, row.key).toBe('invalid-option-value');
          continue;
        }
        if (dimensions !== undefined) {
          const blank = createCatalogItemSource(family, row);
          expect(catalogItemRejection(blank)).toMatchObject({
            code: 'invalid-option-value', fields: Object.keys(dimensions).sort(),
          });
          expect(buildCatalogItemPart(blank)).toBeNull();
        }
        const shaft = entry.id === CATALOG_FAMILY_ID.retainingGrooveShaft ? RETAINING_SHAFT_VALUES[row.key] : undefined;
        if (entry.id === CATALOG_FAMILY_ID.retainingGrooveShaft) {
          expect(shaft).toBeDefined();
          expect(buildCatalogItemPart(createCatalogItemSource(family, row))).toBeNull();
          expect(buildCatalogItemPart(createCatalogItemSource(family, row, { ...shaft, seatLength: '2' }))).toBeNull();
          expect(buildCatalogItemPart(createCatalogItemSource(family, row,
            { ...shaft, seatLength: '10000000000000000000', shoulderLength: '1' }))).toBeNull();
        }
        const source = createCatalogItemSource(family, row, dimensions ?? shaft);
        if (spring !== undefined) {
          expect(buildCatalogItemPart(source)?.solids[0]).toMatchObject({ kind: 'spring', handedness: spring.handedness,
            catalogEnds: { first: { kind: spring.firstArmLength === undefined ? 'bend' : 'straight' },
              second: { kind: spring.secondArmLength === undefined ? 'bend' : 'straight' } } });
          const touching = createCatalogItemSource(family, row, { ...spring, pitch: MEASURED_COIL.wireDiameter });
          expect(catalogItemRejection(touching)?.fields).toEqual(['pitch']);
          expect(buildCatalogItemPart(touching)).toBeNull();
        }
        if (coupling !== undefined) {
          const part = buildCatalogItemPart(source);
          expect(part?.solids[0]).toMatchObject({ kind: 'revolve', axis: { kind: 'world', axis: 'z' } });
          const fixed = entry.id === CATALOG_FAMILY_ID.fixedFlangedCouplingMeasured;
          const explicit = fixed ? COUPLING_FIXED : COUPLING_FLEXIBLE;
          const broken = { ...explicit, pattern: { ...COUPLING_PATTERN, circleDiameter: 30 } };
          expect(buildCatalogItemPart(createCatalogItemSource(family, row, { dimensions: JSON.stringify(broken) }))).toBeNull();
          if (fixed) {
            const nominalOutsideHub = { ...COUPLING_FIXED,
              first: { ...COUPLING_FIXED.first, bore: { ...COUPLING_BORE, diameter: 46, lowerDeviation: -8, upperDeviation: -7 } } };
            expect(buildCatalogItemPart(createCatalogItemSource(family, row,
              { dimensions: JSON.stringify(nominalOutsideHub) }))).toBeNull();
          }
        }
        if (sprocket !== undefined) {
          expect(family.rows.map((item) => item.key)).toEqual(['specified-single-row']);
          const part = buildCatalogItemPart(source);
          expect(part?.solids).toMatchObject([{ kind: 'extrude', symmetric: true }, { kind: 'extrude', symmetric: true },
            { kind: 'boolean', operation: 'subtract', requireRemoval: true }]);
          expect(family.dimensionsFor?.(row, sprocket)).toMatchObject({ teeth: 15, pitch: 12.7,
            pitchDiameter: 61.08362617825046, innerDiameter: 16, faceWidth: 8 });
          const colliding = createCatalogItemSource(family, row, { ...sprocket, tipChord: '40' });
          expect(buildCatalogItemPart(colliding)).toBeNull();
          expect(catalogItemRejection(colliding)?.fields).toContain('tipChord');
        }
        const rejection = catalogItemRejection(source);
        if (pulley !== undefined) {
          expect(buildCatalogItemPart(source)?.solids).toMatchObject([{ kind: 'revolve', axis: { kind: 'world', axis: 'z' } }]);
          const invalidDimensions: Readonly<Record<string, string>> = entry.id === CATALOG_FAMILY_ID.classicalVPulley
            ? { datumDiameter: '49', boreDiameter: '260', mouthRadius: '0.1', grooveRootRadius: '2', edgeRadius: '0.9' }
            : { grooveCount: '1.5', includedAngleDegrees: '180', endOffset: '1.5', boreDiameter: '80' };
          for (const [key, value] of Object.entries(invalidDimensions)) {
            const invalid = createCatalogItemSource(family, row, { ...pulley, [key]: value });
            expect(catalogItemRejection(invalid)?.fields).toEqual([key]);
            expect(buildCatalogItemPart(invalid)).toBeNull();
          }
          if (entry.id === CATALOG_FAMILY_ID.measuredRibbedPulley) {
            const overlapping = createCatalogItemSource(family, row, { ...pulley, rootRadius: '10' });
            expect(catalogItemRejection(overlapping)?.fields).toContain('rootRadius');
            expect(buildCatalogItemPart(overlapping)).toBeNull();
          }
        }
        if (rejection !== null || buildCatalogItemPart(source) === null) refused.push(`${entry.id} ${row.key} ${JSON.stringify(source.options)}`);
      }
    }
    expect(rows).toBeGreaterThan(0);
    expect(refused).toEqual([]);
    expect([...retainedSteelInputs].sort()).toEqual(Object.keys(REQUIRES_STEEL_INPUT).sort());
  });
});
