import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { evaluateExpression, expressionValueFromNumber as mm } from '@pointercad/expression';

import { appendSolid, createEmptyPartDocument, nextSolidId, nextSolidName } from '../../../part/createPartDocument.js';
import type { PartDocument, SpringFeature } from '../../../part/types.js';
import { appendBoolean, appendCylinder, centerPoint, withName } from '../../standard/partPrimitives.js';
import { isSimplifiedRepresentation, representationOptionSpec } from '../lengthOption.js';
import type { CatalogFamily, CatalogItemRow, CatalogOptionSpec } from '../types.js';
import { canBuildMechanicalVolume, hasMechanicalClearance } from './specifiedMechanicalGeometry.js';

// Preserve the existing spring kernel budget for the swept cutter (makeSpring.ts).
const MAX_GROOVE_TURNS = 200;

const row: CatalogItemRow = {
  key: 'specified', size: '寸法指定', standardLabel: '寸法指定', omitDefaultDensity: true,
  dims: {}, evidence: { title: CATALOG_EVIDENCE_TITLES.userDimensions, edition: null, locator: '', reference: '' },
  verification: 'unverified', verified: false, note: '',
  simplified: ['軸のらせん溝は、形の表し方が実際の形の時だけ単条で表す。ナットはすき間のある円筒で表す。玉・循環路・軸端の加工は省略。'],
};

const dimensionOptions = [
  { key: 'shaftDiameter', kind: 'lengthExpression', labelKey: 'catalog.mechanical.ballScrew.shaftDiameter', defaultValue: '' },
  { key: 'shaftLength', kind: 'lengthExpression', labelKey: 'catalog.mechanical.ballScrew.shaftLength', defaultValue: '' },
  { key: 'lead', kind: 'lengthExpression', labelKey: 'catalog.mechanical.ballScrew.lead', defaultValue: '' },
  { key: 'grooveDepth', kind: 'lengthExpression', labelKey: 'catalog.mechanical.ballScrew.grooveDepth', defaultValue: '' },
  { key: 'endMargin', kind: 'lengthExpression', labelKey: 'catalog.mechanical.ballScrew.endMargin', defaultValue: '' },
  { key: 'nutDiameter', kind: 'lengthExpression', labelKey: 'catalog.mechanical.ballScrew.nutDiameter', defaultValue: '' },
  { key: 'nutBore', kind: 'lengthExpression', labelKey: 'catalog.mechanical.ballScrew.nutBore', defaultValue: '' },
  { key: 'nutLength', kind: 'lengthExpression', labelKey: 'catalog.mechanical.ballScrew.nutLength', defaultValue: '' },
  { key: 'nutStart', kind: 'lengthExpression', labelKey: 'catalog.mechanical.ballScrew.nutStart', defaultValue: '' },
] as const satisfies readonly CatalogOptionSpec[];

// The groove representation is the last, optional field: missing in a save means the actual (cut) groove.
const options: readonly CatalogOptionSpec[] = [
  ...dimensionOptions, representationOptionSpec('catalog.mechanical.ballScrew.representationGuide'),
];

type Options = Readonly<Record<string, string>>;
type Field = (typeof dimensionOptions)[number]['key'];

interface Dimensions {
  readonly shaftDiameter: number;
  readonly shaftLength: number;
  readonly lead: number;
  readonly grooveDepth: number;
  readonly endMargin: number;
  readonly nutDiameter: number;
  readonly nutBore: number;
  readonly nutLength: number;
  readonly nutStart: number;
}

interface Design extends Dimensions {
  readonly grooveLength: number;
  readonly turns: number;
}

type Result = { readonly geometry: Design; readonly fields: readonly [] }
  | { readonly geometry: null; readonly fields: readonly Field[] };

function positiveLength(values: Options, key: Field): number {
  const result = evaluateExpression(values[key] ?? '');
  return result.ok && result.value.value > 0 && Number.isFinite(result.value.value) ? result.value.value : NaN;
}

function dimensions(values: Options): Dimensions {
  return {
    shaftDiameter: positiveLength(values, 'shaftDiameter'), shaftLength: positiveLength(values, 'shaftLength'),
    lead: positiveLength(values, 'lead'), grooveDepth: positiveLength(values, 'grooveDepth'), endMargin: positiveLength(values, 'endMargin'),
    nutDiameter: positiveLength(values, 'nutDiameter'), nutBore: positiveLength(values, 'nutBore'),
    nutLength: positiveLength(values, 'nutLength'), nutStart: positiveLength(values, 'nutStart'),
  };
}

function invalidGroove(dims: Dimensions): readonly Field[] {
  const { shaftDiameter, shaftLength, lead, grooveDepth, endMargin } = dims;
  const shaftRadius = shaftDiameter / 2;
  // For angular separation pi..2pi, the chord is at least D*(2pi-angle)/pi.
  // Minimizing that bound and the axial separation rules out adjacent-turn contact.
  const lowerSeparation = lead / Math.hypot(1, lead / 2 / shaftDiameter);
  if (!hasMechanicalClearance(shaftRadius - grooveDepth)
    || !hasMechanicalClearance(lowerSeparation - 2 * grooveDepth)) return ['grooveDepth', 'shaftDiameter', 'lead'];
  if (!hasMechanicalClearance(endMargin - grooveDepth) || !hasMechanicalClearance(shaftLength / 2 - endMargin)) {
    return ['endMargin', 'grooveDepth', 'shaftLength'];
  }
  const turns = (shaftLength - 2 * endMargin) / lead;
  if (!Number.isFinite(turns) || turns <= 0 || turns > MAX_GROOVE_TURNS) return ['shaftLength', 'endMargin', 'lead'];
  const cutterVolume = Math.PI * grooveDepth ** 2 * Math.hypot(Math.PI * shaftDiameter, lead) * turns;
  if (!canBuildMechanicalVolume(cutterVolume)) return ['shaftDiameter', 'grooveDepth', 'lead'];
  return [];
}

function invalidNut(dims: Dimensions): readonly Field[] {
  const { shaftDiameter, shaftLength, endMargin, nutDiameter, nutBore, nutLength, nutStart } = dims;
  // The ungrooved shaft diameter also bounds the grooved shaft. The nut stays disjoint from both.
  if (!hasMechanicalClearance((nutBore - shaftDiameter) / 2) || !hasMechanicalClearance((nutDiameter - nutBore) / 2)) {
    return ['shaftDiameter', 'nutBore', 'nutDiameter'];
  }
  if (nutStart < endMargin || nutLength > shaftLength - endMargin - nutStart) return ['nutStart', 'nutLength', 'shaftLength', 'endMargin'];
  const grooveCoreVolume = Math.PI * (shaftDiameter / 2 - dims.grooveDepth) ** 2 * shaftLength;
  const outer = nutDiameter / 2, inner = nutBore / 2;
  const outerVolume = Math.PI * outer ** 2 * nutLength;
  const boreVolume = Math.PI * inner ** 2 * nutLength;
  const nutVolume = Math.PI * (outer - inner) * (outer + inner) * nutLength;
  if (![grooveCoreVolume, Math.PI * (shaftDiameter / 2) ** 2 * shaftLength, outerVolume, boreVolume, nutVolume]
    .every(canBuildMechanicalVolume)) {
    return ['shaftDiameter', 'shaftLength', 'nutBore', 'nutDiameter', 'nutLength'];
  }
  return [];
}

function design(values: Options): Result {
  const dims = dimensions(values);
  const scalarFields = dimensionOptions.filter(({ key }) => !Number.isFinite(dims[key])).map(({ key }) => key);
  if (scalarFields.length > 0) return { geometry: null, fields: scalarFields };
  const fields = [...new Set([...invalidGroove(dims), ...invalidNut(dims)])];
  if (fields.length > 0) return { geometry: null, fields };
  const grooveLength = dims.shaftLength - 2 * dims.endMargin;
  return { geometry: { ...dims, grooveLength, turns: grooveLength / dims.lead }, fields: [] };
}

function name(_row: CatalogItemRow, values: Options): string {
  return `ボールねじ（寸法指定）軸径${values.shaftDiameter?.trim() ?? ''}×全長${values.shaftLength?.trim() ?? ''} リード${values.lead?.trim() ?? ''}`;
}

function addGrooveTool(document: PartDocument, geometry: Design): { readonly document: PartDocument; readonly toolId: string } {
  const { document: sketched, point } = centerPoint(document);
  const helix: SpringFeature = {
    id: nextSolidId(sketched, 'spring'), name: nextSolidName(sketched, 'spring'), suppressed: false, kind: 'spring',
    origin: { sketchId: sketched.activeSketchId, pointFeatureId: point.id }, axis: { kind: 'world', axis: 'z' },
    tiltAngle: mm(0), tiltAzimuth: mm(0), length: mm(geometry.grooveLength), pitch: mm(geometry.lead),
    turns: mm(geometry.turns), derived: 'turns', coilDiameter: mm(geometry.shaftDiameter),
    wireDiameter: mm(2 * geometry.grooveDepth), handedness: 'right',
  };
  const tool = appendSolid(sketched, helix);
  const toolId = nextSolidId(tool, 'transform');
  const moved = appendSolid(tool, {
    id: toolId, name: nextSolidName(tool, 'transform'), kind: 'transform', suppressed: false,
    targetFeatureId: helix.id, translation: [mm(0), mm(0), mm(geometry.endMargin)], rotationAxis: null, rotationAngle: mm(0),
  });
  return { document: moved, toolId };
}

function addNut(document: PartDocument, geometry: Design): PartDocument {
  const outer = appendCylinder(document, geometry.nutDiameter / 2, mm(geometry.nutLength), geometry.nutStart);
  const bore = appendCylinder(outer.document, geometry.nutBore / 2, mm(geometry.nutLength), geometry.nutStart);
  return appendBoolean(bore.document, 'subtract', outer.feature.id, bore.feature.id).document;
}

function cutGroove(document: PartDocument, shaftId: string, geometry: Design): PartDocument {
  const cutter = addGrooveTool(document, geometry);
  return appendBoolean(cutter.document, 'subtract', shaftId, cutter.toolId).document;
}

function build(item: CatalogItemRow, values: Options): PartDocument | null {
  const { geometry } = design(values);
  if (geometry === null) return null;
  // Place by the center of the first shaft end, with the axis along +Z.
  const blank = appendCylinder(createEmptyPartDocument(), geometry.shaftDiameter / 2, mm(geometry.shaftLength));
  // The simplified representation keeps the ungrooved shaft. The dimensions are checked the same way for both.
  const shaft = isSimplifiedRepresentation(values) ? blank.document : cutGroove(blank.document, blank.feature.id, geometry);
  return withName(addNut(shaft, geometry), name(item, values));
}

export const BALL_SCREW_FAMILY: CatalogFamily = {
  id: 'ball-screw-specified', group: 'mechanical', kindKey: 'catalog.mechanical.kind.ballScrew',
  catalogRevision: 'ball-screw-specified-r1', generatorRevision: 'groove-and-nut-1',
  stock: 'count', diagram: null, rows: [row], options,
  invalidOptionFields: (_row, values) => design(values).fields,
  dimensionsFor: (_row, values): Readonly<Record<string, number>> => {
    const { geometry } = design(values);
    return geometry === null ? {} : { outerDiameter: geometry.nutDiameter, length: geometry.shaftLength };
  },
  build,
  partName: name,
  nominalVolume: () => null,
};
