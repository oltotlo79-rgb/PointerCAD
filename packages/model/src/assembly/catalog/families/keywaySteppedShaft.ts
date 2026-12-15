import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { evaluateExpression, exactExpressionValueFromNumber } from '@pointercad/expression';

import { addSketch, appendSolid, createSketchFor, nextSolidId, nextSolidName } from '../../../part/createPartDocument.js';
import { appendBoolean, appendExtrude, withName } from '../../standard/partPrimitives.js';
import { appendProfileLoop } from '../../standard/profileExtrusion.js';
import type { SteelProfileSegment } from '../../standard/steelSectionProfiles.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';
import { buildSteppedShaftSection, increasingAxialEnd } from '../profiles/steppedShaft.js';

const keyway = { width: 8, depth: 4, radiusMin: 0.16, radiusMax: 0.25, shaftMin: 22, shaftMax: 30 };

const row: CatalogItemRow = {
  key: '8x7', size: '8x7', standardLabel: 'JIS B 1301:1996', materialLabel: '鋼', densityMaterialId: 'steel',
  dims: { width: keyway.width, depth: keyway.depth },
  evidence: { title: CATALOG_EVIDENCE_TITLES.keyway, edition: '1996', locator: 'PDF 1: 8 x 7 / b1, t1, r',
    reference: '' },
  verification: 'manufacturer-catalog', verified: true, note: '', simplified: ['軸方向の溶端は角形'],
};

type Options = Readonly<Record<string, string>>;
const scalar = (options: Options, key: string): number => {
  const value = evaluateExpression(options[key] ?? '');
  return value.ok ? value.value.value : NaN;
};
const mm = exactExpressionValueFromNumber;

function geometry(options: Options) {
  const seat = scalar(options, 'seatDiameter'), shoulder = scalar(options, 'shoulderDiameter');
  const seatLength = scalar(options, 'seatLength'), shoulderLength = scalar(options, 'shoulderLength');
  const start = scalar(options, 'grooveStart'), length = scalar(options, 'grooveLength');
  const radius = scalar(options, 'grooveRadius');
  if (![seat, shoulder, seatLength, shoulderLength, start, length, radius].every(Number.isFinite)
    || seat < keyway.shaftMin || seat > keyway.shaftMax || shoulder <= seat || start <= 0
    || radius < keyway.radiusMin || radius > keyway.radiusMax) return null;
  const top = increasingAxialEnd(seatLength, shoulderLength), end = increasingAxialEnd(start, length);
  if (top === null || end === null || end >= seatLength) return null;
  return { seat, shoulder, seatLength, start, length, radius, top };
}

function cutter(seat: number, radius: number): readonly SteelProfileSegment[] {
  const halfWidth = keyway.width / 2, floor = seat / 2 - keyway.depth;
  const innerTangent = floor + radius, outerReach = seat / 2 + radius;
  const upper = halfWidth - radius, lower = -upper;
  return [
    { kind: 'line', from: [innerTangent, -halfWidth], to: [outerReach, -halfWidth] },
    { kind: 'line', from: [outerReach, -halfWidth], to: [outerReach, halfWidth] },
    { kind: 'line', from: [outerReach, halfWidth], to: [innerTangent, halfWidth] },
    { kind: 'arc', from: [innerTangent, halfWidth], to: [floor, upper], center: [innerTangent, upper], radius, startAngle: Math.PI / 2, endAngle: Math.PI },
    { kind: 'line', from: [floor, upper], to: [floor, lower] },
    { kind: 'arc', from: [floor, lower], to: [innerTangent, -halfWidth], center: [innerTangent, lower], radius, startAngle: Math.PI, endAngle: 3 * Math.PI / 2 },
  ];
}

function partName(_row: CatalogItemRow, options: Options): string {
  const found = geometry(options);
  return found === null ? '8 x 7' : `段付き軸 8×7 キー溝 直径${found.seat}/${found.shoulder} ${found.top} mm`;
}

export const KEYWAY_STEPPED_SHAFT_FAMILY: CatalogFamily = {
  id: 'keyway-stepped-shaft', group: 'mechanical', kindKey: 'catalog.mechanical.kind.keywaySteppedShaft',
  catalogRevision: 'keyway-stepped-shaft-2026-12-r1', generatorRevision: 'step-and-rounded-keyway-1', diagram: null, stock: 'count', rows: [row],
  options: [
    { key: 'seatDiameter', kind: 'lengthExpression', labelKey: 'catalog.mechanical.grooveShaft.seatDiameter', defaultValue: '25' },
    { key: 'shoulderDiameter', kind: 'lengthExpression', labelKey: 'catalog.mechanical.grooveShaft.shoulderDiameter', defaultValue: '30' },
    { key: 'seatLength', kind: 'lengthExpression', labelKey: 'catalog.mechanical.grooveShaft.seatLength', defaultValue: '40' },
    { key: 'shoulderLength', kind: 'lengthExpression', labelKey: 'catalog.mechanical.grooveShaft.shoulderLength', defaultValue: '25' },
    { key: 'grooveStart', kind: 'lengthExpression', labelKey: 'catalog.mechanical.keywayShaft.start', defaultValue: '5' },
    { key: 'grooveLength', kind: 'lengthExpression', labelKey: 'catalog.mechanical.keywayShaft.length', defaultValue: '25' },
    { key: 'grooveRadius', kind: 'lengthExpression', labelKey: 'catalog.mechanical.keywayShaft.radius', defaultValue: '0.2' },
  ],
  partName, nominalVolume: () => null,
  dimensionsFor: (_row, options): Readonly<Record<string, number>> => {
    const found = geometry(options);
    return found === null ? {} : { outerDiameter: found.shoulder, appliedDiameter: found.seat,
      length: found.top, grooveLength: found.length };
  },
  build: (_row, options) => {
    const found = geometry(options);
    if (found === null) return null;
    const { seat, shoulder, seatLength, start, length, radius, top } = found;
    const blank = buildSteppedShaftSection([[0, 0], [seat / 2, 0], [seat / 2, seatLength],
      [shoulder / 2, seatLength], [shoulder / 2, top], [0, top]], partName(row, options));
    const blankFeature = blank.solids.at(-1);
    if (blankFeature === undefined) return null;
    const profile = appendProfileLoop(createSketchFor(blank), cutter(seat, radius));
    const drawing = addSketch(blank, profile.sketch);
    const tool = appendExtrude(drawing,
      { sketchId: profile.sketch.id, faceFeatureId: profile.faceId }, mm(length));
    const translatedId = nextSolidId(tool.document, 'transform');
    const moved = appendSolid(tool.document, { id: translatedId, name: nextSolidName(tool.document, 'transform'),
      kind: 'transform', suppressed: false, targetFeatureId: tool.feature.id, translation: [mm(0), mm(0), mm(start)],
      rotationAxis: null, rotationAngle: mm(0) });
    return withName(appendBoolean(moved, 'subtract', blankFeature.id, translatedId).document, partName(row, options));
  },
};
