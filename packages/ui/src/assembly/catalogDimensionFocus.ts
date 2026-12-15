import { evaluateExpression } from '@pointercad/expression';
import { CATALOG_FAMILY_ID, withinMagnitude } from '@pointercad/model';
import type { CatalogRegistry } from '@pointercad/model';

import type { DimensionFocus, DimensionFigureAxis, DimensionFigurePart } from './dimensionTable.js';

type Family = NonNullable<ReturnType<CatalogRegistry['loaded']>>;
type Row = Family['rows'][number];
type Axes = Readonly<Partial<Record<DimensionFigureAxis, string>>>;
const WIDTH_HEIGHT: Axes = { width: 'width', height: 'height' };
const WIDTH_DEPTH: Axes = { width: 'width', height: 'depth' };
const FLATS: Axes = { height: 'acrossFlats' };
const STEPPED_SHAFT: Axes = { width: 'outerDiameter', height: 'length' };
const OUTLINE_COMPARISON_TOLERANCE = 1e-7;

// Only generators whose first XY sketch creates these extents are listed. Catalog labels and equal
// magnitudes (such as slot pitch and outside width) do not establish what a line measures.
const ROW_AXES: ReadonlyMap<string, Axes> = new Map([
  [CATALOG_FAMILY_ID.aluminumChannel, WIDTH_HEIGHT], [CATALOG_FAMILY_ID.aluminumSquarePipe, WIDTH_HEIGHT], [CATALOG_FAMILY_ID.aluminumAngle, WIDTH_HEIGHT],
  [CATALOG_FAMILY_ID.aluminumRoundBar, { width: 'diameter' }], [CATALOG_FAMILY_ID.aluminumFlatBar, { width: 'thickness', height: 'height' }],
  [CATALOG_FAMILY_ID.tSlotFrameSeries, WIDTH_HEIGHT], [CATALOG_FAMILY_ID.tSlotFrameS6, WIDTH_HEIGHT], [CATALOG_FAMILY_ID.tSlotFrameS8, WIDTH_HEIGHT],
  [CATALOG_FAMILY_ID.tSlotFrameS10, WIDTH_HEIGHT], [CATALOG_FAMILY_ID.tSlotFrameSmall, WIDTH_HEIGHT], [CATALOG_FAMILY_ID.bracketStock, WIDTH_HEIGHT],
  [CATALOG_FAMILY_ID.pipeFrame, WIDTH_HEIGHT], [CATALOG_FAMILY_ID.pipeFrameSlotted, WIDTH_HEIGHT], [CATALOG_FAMILY_ID.pipeFrameTwin, WIDTH_HEIGHT],
  [CATALOG_FAMILY_ID.pipeLongPart, WIDTH_HEIGHT], [CATALOG_FAMILY_ID.slotLongPart, WIDTH_HEIGHT], [CATALOG_FAMILY_ID.resinPipe, { width: 'outerDiameter' }],
  [CATALOG_FAMILY_ID.tSlotFrameCap, WIDTH_HEIGHT], [CATALOG_FAMILY_ID.tSlotFrameCapSmall, WIDTH_HEIGHT],
  [CATALOG_FAMILY_ID.tSlotFootBase, WIDTH_DEPTH], [CATALOG_FAMILY_ID.tSlotFlatPlate, { width: 'length', height: 'width' }],
  [CATALOG_FAMILY_ID.tSlotNutBar, { width: 'headWidth', height: 'totalHeight' }],
  [CATALOG_FAMILY_ID.panelBoardFixed, WIDTH_HEIGHT], [CATALOG_FAMILY_ID.panelCoverFrame, WIDTH_HEIGHT],
  [CATALOG_FAMILY_ID.panelPartBox, WIDTH_DEPTH], [CATALOG_FAMILY_ID.connectorBox, WIDTH_DEPTH], [CATALOG_FAMILY_ID.capFootBox, WIDTH_DEPTH],
  [CATALOG_FAMILY_ID.movablePartBox, WIDTH_DEPTH], [CATALOG_FAMILY_ID.accessoryBox, WIDTH_DEPTH],
  [CATALOG_FAMILY_ID.sliderBox, WIDTH_DEPTH], [CATALOG_FAMILY_ID.capAccessoryBox, WIDTH_DEPTH], [CATALOG_FAMILY_ID.footPartBox, WIDTH_DEPTH],
  [CATALOG_FAMILY_ID.doorPartBox, WIDTH_DEPTH], [CATALOG_FAMILY_ID.drawerPartBox, WIDTH_DEPTH], [CATALOG_FAMILY_ID.bracketPartBox, WIDTH_DEPTH],
  [CATALOG_FAMILY_ID.hexNutStyle1Extended, FLATS], [CATALOG_FAMILY_ID.hexNutStyle2, FLATS], [CATALOG_FAMILY_ID.hexNutThin, FLATS],
  [CATALOG_FAMILY_ID.flangeNut, FLATS], [CATALOG_FAMILY_ID.hexBoltMain, FLATS],
  [CATALOG_FAMILY_ID.tSlotAngleBracket, { width: 'legA', height: 'legB' }],
  [CATALOG_FAMILY_ID.tSlotAdjuster, { width: 'padWidth', height: 'padDepth' }],
  [CATALOG_FAMILY_ID.sheetFixingPlate, { width: 'length', height: 'width' }],
  [CATALOG_FAMILY_ID.timingPulleyTrapezoidal, { width: 'outsideDiameter' }],
  [CATALOG_FAMILY_ID.keywaySteppedShaft, STEPPED_SHAFT],
  [CATALOG_FAMILY_ID.coldCountersunkRivet90, { width: 'headDiameter' }],
  [CATALOG_FAMILY_ID.coldCountersunkRivet75, { width: 'headDiameter' }],
]);

const OPTION_AXES: ReadonlyMap<string, Axes> = new Map([
  [CATALOG_FAMILY_ID.panelBoardOrder, WIDTH_HEIGHT], [CATALOG_FAMILY_ID.tSlotFrameSpecified, { width: 'width' }],
  [CATALOG_FAMILY_ID.joinPlateSpecified, { width: 'plateLength', height: 'plateWidth' }],
  [CATALOG_FAMILY_ID.angleBracketSpecified, { width: 'legA', height: 'legB' }],
  [CATALOG_FAMILY_ID.coldCountersunkRivet90, { height: 'length' }],
  [CATALOG_FAMILY_ID.coldCountersunkRivet75, { height: 'length' }],
]);

export function familyOutlineDimensions(family: Family, row: Row, options: Readonly<Record<string, string>>):
  NonNullable<DimensionFigurePart['outlineDimensions']> {
  const links: NonNullable<DimensionFigurePart['outlineDimensions']>[number][] = [];
  // Only the 6-sided prism has these flats normal to Y. The 8-sided one has corner extrema on both axes.
  const fittingFlats = (family.id === CATALOG_FAMILY_ID.pipeFittingNipple || family.id === CATALOG_FAMILY_ID.pipeFittingBushing) && row.dims.sides === 6;
  const rowAxes = fittingFlats ? FLATS : ROW_AXES.get(family.id);
  const dims = rowAxes === STEPPED_SHAFT ? family.dimensionsFor?.(row, options) ?? {} : row.dims;
  for (const axis of ['width', 'height'] as const) {
    const rowKey = rowAxes?.[axis];
    const value = rowKey === undefined ? undefined : dims[rowKey];
    if (rowKey !== undefined && value !== undefined && Number.isFinite(value) && value > 0) {
      links.push({ axis, key: rowKey, source: 'row', valueMm: value });
    }
    const optionKey = OPTION_AXES.get(family.id)?.[axis];
    if (optionKey === undefined) continue;
    const evaluated = evaluateExpression(options[optionKey] ?? '');
    if (evaluated.ok && Number.isFinite(evaluated.value.value) && evaluated.value.value > 0) {
      links.push({ axis, key: optionKey, source: 'option', valueMm: evaluated.value.value });
    }
  }
  return links;
}

export function focusedDimensionAxis(part: DimensionFigurePart, focus: DimensionFocus | null,
  outline: Readonly<Record<DimensionFigureAxis, number>>): DimensionFigureAxis | undefined {
  if (focus === null || focus.unit !== 'mm') return undefined;
  return part.outlineDimensions?.find(({ axis, key, source, valueMm }) =>
    key === focus.key && source === focus.source && withinMagnitude(outline[axis] - valueMm, OUTLINE_COMPARISON_TOLERANCE * Math.max(1, valueMm)))?.axis;
}
