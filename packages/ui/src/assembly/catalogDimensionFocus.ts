import { evaluateExpression } from '@pointercad/expression';
import { withinMagnitude } from '@pointercad/model';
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
  ['aluminum-channel', WIDTH_HEIGHT], ['aluminum-square-pipe', WIDTH_HEIGHT], ['aluminum-angle', WIDTH_HEIGHT],
  ['aluminum-round-bar', { width: 'diameter' }], ['aluminum-flat-bar', { width: 'thickness', height: 'height' }],
  ['t-slot-frame-series', WIDTH_HEIGHT], ['t-slot-frame-s6', WIDTH_HEIGHT], ['t-slot-frame-s8', WIDTH_HEIGHT],
  ['t-slot-frame-s10', WIDTH_HEIGHT], ['t-slot-frame-small', WIDTH_HEIGHT], ['bracket-stock', WIDTH_HEIGHT],
  ['pipe-frame', WIDTH_HEIGHT], ['pipe-frame-slotted', WIDTH_HEIGHT], ['pipe-frame-twin', WIDTH_HEIGHT],
  ['pipe-long-part', WIDTH_HEIGHT], ['slot-long-part', WIDTH_HEIGHT], ['resin-pipe', { width: 'outerDiameter' }],
  ['t-slot-frame-cap', WIDTH_HEIGHT], ['t-slot-frame-cap-small', WIDTH_HEIGHT],
  ['t-slot-foot-base', WIDTH_DEPTH], ['t-slot-flat-plate', { width: 'length', height: 'width' }],
  ['t-slot-nut-bar', { width: 'headWidth', height: 'totalHeight' }],
  ['panel-board-fixed', WIDTH_HEIGHT], ['panel-cover-frame', WIDTH_HEIGHT],
  ['panel-part-box', WIDTH_DEPTH], ['connector-box', WIDTH_DEPTH], ['cap-foot-box', WIDTH_DEPTH],
  ['movable-part-box', WIDTH_DEPTH], ['accessory-box', WIDTH_DEPTH],
  ['slider-box', WIDTH_DEPTH], ['cap-accessory-box', WIDTH_DEPTH], ['foot-part-box', WIDTH_DEPTH],
  ['door-part-box', WIDTH_DEPTH], ['drawer-part-box', WIDTH_DEPTH], ['bracket-part-box', WIDTH_DEPTH],
  ['hex-nut-style1-extended', FLATS], ['hex-nut-style2', FLATS], ['hex-nut-thin', FLATS],
  ['flange-nut', FLATS], ['hex-bolt-main', FLATS],
  ['t-slot-angle-bracket', { width: 'legA', height: 'legB' }],
  ['t-slot-adjuster', { width: 'padWidth', height: 'padDepth' }],
  ['sheet-fixing-plate', { width: 'length', height: 'width' }],
  ['timing-pulley-trapezoidal', { width: 'outsideDiameter' }],
  ['keyway-stepped-shaft', STEPPED_SHAFT],
  ['cold-countersunk-rivet-90', { width: 'headDiameter' }],
  ['cold-countersunk-rivet-75', { width: 'headDiameter' }],
]);

const OPTION_AXES: ReadonlyMap<string, Axes> = new Map([
  ['panel-board-order', WIDTH_HEIGHT], ['t-slot-frame-specified', { width: 'width' }],
  ['join-plate-specified', { width: 'plateLength', height: 'plateWidth' }],
  ['angle-bracket-specified', { width: 'legA', height: 'legB' }],
  ['cold-countersunk-rivet-90', { height: 'length' }],
  ['cold-countersunk-rivet-75', { height: 'length' }],
]);

export function familyOutlineDimensions(family: Family, row: Row, options: Readonly<Record<string, string>>):
  NonNullable<DimensionFigurePart['outlineDimensions']> {
  const links: NonNullable<DimensionFigurePart['outlineDimensions']>[number][] = [];
  // Only the 6-sided prism has these flats normal to Y. The 8-sided one has corner extrema on both axes.
  const fittingFlats = (family.id === 'pipe-fitting-nipple' || family.id === 'pipe-fitting-bushing') && row.dims.sides === 6;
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
