import { evaluateExpression, expressionValueFromNumber as num } from '@pointercad/expression';

import { createEmptyPartDocument } from '../../../../part/createPartDocument.js';
import type { SweepFeature } from '../../../../part/types.js';
import { absoluteCoordinate, DEFAULT_FACE_COLOR } from '../../../../sketch/createSketchDocument.js';
import type { SketchArcFeature, SketchDocument, SketchLineFeature } from '../../../../sketch/types.js';
import type { CatalogFamily, CatalogItemRow } from '../../types.js';
import { STEEL_STOCK_CATALOG_REVISION, stockCatalogRow } from './barAndPipeFamily.js';
import { COLUMN_BACKINGS } from './barAndPipeRows.js';
import { appendBoolean, appendExtrude } from '../../../standard/partPrimitives.js';

type Point = readonly [number, number];
const SECTION_NAMES = ['FB 6×25', 'FB 9×25', '5C 9×25'] as const;
// Coordinates are distance from the column-contact face into the opening, and axial height.
const SECTIONS: Readonly<Record<(typeof SECTION_NAMES)[number], readonly Point[]>> = {
  'FB 6×25': [[0, 0], [6, 0], [6, 25], [0, 25]],
  'FB 9×25': [[0, 0], [9, 0], [9, 25], [0, 25]],
  '5C 9×25': [[0, 0], [9, 0], [9, 25], [3, 25], [0, 20]],
};

function sectionOptions(wall: number): readonly (typeof SECTION_NAMES)[number][] {
  return wall === 6 ? ['FB 6×25'] : SECTION_NAMES;
}

function numberValue(values: Readonly<Record<string, string>>, key: string): number {
  const expression = evaluateExpression(values[key] ?? '');
  return expression.ok ? expression.value.value : NaN;
}

// スケッチと立体の id(bf- で始まる 4 種)は、組立の合致・図面などの参照に保存される。替えると選び直しになるので変えない。
function sketchPair(base: SketchDocument, side: 1 | -1, half: number, contactRadius: number,
  gapHalf: number, section: readonly Point[]): readonly [SketchDocument, SketchDocument, SweepFeature] {
  const suffix = side === 1 ? 'right' : 'left';
  const radius = contactRadius - Math.max(...section.map(([u]) => u)) / 2;
  const pathHalf = half - contactRadius + radius;
  const corner = half - contactRadius;
  const common = { planeId: 'xy', construction: false };
  const straight = (id: string, start: Point, end: Point): SketchLineFeature => ({
    ...common, id, name: id, kind: 'line',
    from: absoluteCoordinate(side * start[0], side * start[1], 0),
    to: absoluteCoordinate(side * end[0], side * end[1], 0),
  });
  const arc = (id: string, center: Point, degrees: number): SketchArcFeature => ({
    ...common, id, name: id, kind: 'arc',
    center: absoluteCoordinate(side * center[0], side * center[1], 0), radius: num(radius),
    startAngle: num(degrees + (side === 1 ? 0 : 180)),
    endAngle: num(degrees + (side === 1 ? 90 : 270)),
  });
  const pathFeatures = [
    straight('start', [gapHalf, -pathHalf], [corner, -pathHalf]),
    arc('first-corner', [corner, -corner], -90),
    straight('side', [pathHalf, -corner], [pathHalf, corner]),
    arc('second-corner', [corner, corner], 0),
    straight('end', [corner, pathHalf], [gapHalf, pathHalf]),
  ];
  const path: SketchDocument = { ...base, id: `bf-path-${suffix}`, name: '取付経路', features: pathFeatures };
  const thickness = Math.max(...section.map(([u]) => u));
  const point = ([u, z]: Point) => absoluteCoordinate(side * gapHalf, side * (-half + u), z);
  const sectionEdges = section.map((position, i): SketchLineFeature => ({
    id: `edge-${i}`, name: `Edge ${i}`, kind: 'line', planeId: 'free', construction: false,
    from: point(position), to: point(section[(i + 1) % section.length]),
  }));
  const profile: SketchDocument = {
    ...base, id: `bf-section-${suffix}`, name: '裏当て金断面',
    features: [...sectionEdges, { id: 'section', name: 'Section', kind: 'face', planeId: 'free',
      color: DEFAULT_FACE_COLOR, boundary: sectionEdges.map(({ id }) => ({ featureId: id })) }],
  };
  const sweep: SweepFeature = {
    id: `bf-sweep-${suffix}`, name: `裏当て金 ${thickness} mm`, kind: 'sweep', suppressed: false,
    profile: { sketchId: profile.id, faceFeatureId: 'section' },
    path: { sketchId: path.id, curveIds: pathFeatures.map(({ id }) => id) }, frenet: false,
  };
  return [profile, path, sweep];
}

function reliefSketch(base: SketchDocument, half: number, gapHalf: number,
  length: number, depth: number, handedness: number): SketchDocument {
  const a = gapHalf - length;
  const b = gapHalf + length;
  const outside = -half - depth;
  const bottom = -half + depth;
  const points: readonly Point[] = [[a, outside], [b, outside], [b, bottom], [a, bottom]];
  const edges = points.map((point, index): SketchLineFeature => {
    const end = points[(index + 1) % points.length];
    return { id: `relief-edge-${index}`, name: '端部切削', kind: 'line', construction: false, planeId: 'xy',
      from: absoluteCoordinate(handedness * point[0], handedness * point[1], 0),
      to: absoluteCoordinate(handedness * end[0], handedness * end[1], 0) };
  });
  return { ...base, id: 'bf-relief', name: '端部切削',
    features: [...edges, { id: 'relief-face', name: '端部切削', kind: 'face', planeId: 'xy', color: DEFAULT_FACE_COLOR,
      boundary: edges.map(({ id }) => ({ featureId: id })) }] };
}

function beadSide(value: string | undefined): 1 | -1 | null {
  if (value === '+X / −Y') return 1;
  if (value === '−X / +Y') return -1;
  return null;
}

function fittedDimensions(row: CatalogItemRow, values: Readonly<Record<string, string>>) {
  const name = sectionOptions(row.dims.wallThickness).find((candidate) => candidate === values.profileSelection);
  if (name === undefined) return null;
  const section = SECTIONS[name];
  const opening = numberValue(values, 'opening');
  const radius = numberValue(values, 'contactRadius');
  const gap = numberValue(values, 'jointGap');
  const reliefLength = numberValue(values, 'beadReliefLength');
  const reliefDepth = numberValue(values, 'beadReliefDepth');
  const half = opening / 2;
  const thickness = Math.max(...section.map(([u]) => u));
  if (![opening, radius, gap, reliefLength, reliefDepth].every(Number.isFinite) || opening >= row.dims.width
    || radius <= thickness || gap < 0 || gap > 3 || reliefLength <= 0 || reliefDepth <= 0
    || reliefDepth >= thickness || half - radius <= gap / 2 + reliefLength) return null;
  const side = beadSide(values.beadSide);
  if (side === null) return null;
  return { name, section, half, radius, gapHalf: gap / 2, reliefLength, reliefDepth, side } as const;
}

export const COLUMN_BACKING_STOCK_FAMILY: CatalogFamily = {
  id: 'steel-stock-column-backing-sets', group: 'steel', kindKey: 'catalog.steelStock.columnBackingSets',
  catalogRevision: STEEL_STOCK_CATALOG_REVISION, generatorRevision: 'steel-stock-backing-1',
  stock: 'count', diagram: null, rows: COLUMN_BACKINGS.map((row) => stockCatalogRow(row, 'measured')),
  filterFields: [{ key: 'width', labelKey: 'catalog.dimension.width', kind: 'range', unit: 'mm' }],
  options: [
    { key: 'profileSelection', kind: 'choice', labelKey: 'catalog.steelStock.backingSection', choices: ['', ...SECTION_NAMES], defaultValue: '' },
    { key: 'opening', kind: 'lengthExpression', labelKey: 'catalog.steelStock.columnOpening', defaultValue: '' },
    { key: 'contactRadius', kind: 'lengthExpression', labelKey: 'catalog.steelStock.columnInsideRadius', defaultValue: '' },
    { key: 'beadSide', kind: 'choice', labelKey: 'catalog.steelStock.backingBeadSide',
      choices: ['', '+X / −Y', '−X / +Y'], defaultValue: '' },
    { key: 'beadReliefLength', kind: 'lengthExpression', labelKey: 'catalog.steelStock.backingBeadLength', defaultValue: '' },
    { key: 'beadReliefDepth', kind: 'lengthExpression', labelKey: 'catalog.steelStock.backingBeadDepth', defaultValue: '' },
    { key: 'jointGap', kind: 'numberExpression', labelKey: 'catalog.steelStock.backingJointGap', min: 0, max: 3, defaultValue: '' },
  ],
  partName(row, values) {
    return `${row.size} ${values.profileSelection ?? ''}`;
  },
  invalidOptionFields(row, values) {
    if (!sectionOptions(row.dims.wallThickness).some((name) => name === values.profileSelection)) return ['profileSelection'];
    if (beadSide(values.beadSide) === null) return ['beadSide'];
    return fittedDimensions(row, values) === null ? ['opening', 'contactRadius', 'beadReliefLength', 'beadReliefDepth', 'jointGap'] : [];
  },
  build(row, values) {
    const fitting = fittedDimensions(row, values);
    if (fitting === null) return null;
    const { name, section, half, radius, gapHalf, reliefLength, reliefDepth, side } = fitting;
    const document = createEmptyPartDocument();
    const first = sketchPair(document.sketches[0], 1, half, radius, gapHalf, section);
    const second = sketchPair(document.sketches[0], -1, half, radius, gapHalf, section);
    const relief = reliefSketch(document.sketches[0], half, gapHalf, reliefLength, reliefDepth, side);
    const work = { ...document, name: `${row.size} ${name}`, activeSketchId: first[0].id,
      sketches: [first[0], first[1], second[0], second[1], relief], solids: [first[2], second[2]] };
    const toolHeight = Math.max(...section.map(([, height]) => height)) + reliefDepth;
    const tool = appendExtrude(work, { sketchId: relief.id, faceFeatureId: 'relief-face' }, num(toolHeight));
    const piece = side === 1 ? first[2] : second[2];
    return appendBoolean(tool.document, 'subtract', piece.id, tool.feature.id).document;
  },
  nominalVolume: () => null,
};
