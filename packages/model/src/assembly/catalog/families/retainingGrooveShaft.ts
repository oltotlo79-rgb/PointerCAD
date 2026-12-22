import { evaluateExpression } from '@pointercad/expression';

import type { PartDocument } from '../../../part/types.js';
import { buildSteppedShaftSection, exactSectionCoordinate, increasingAxialEnd } from '../profiles/steppedShaft.js';
import { RETAINING_SHAFT_ENTRY } from '../registry/retainingShaftIdentity.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

interface GrooveRow extends CatalogItemRow {
  readonly dims: Readonly<{
    grooveSeatExact: number;
    grooveDiameter: number;
    grooveWidth: number;
    grooveEndMinimum: number;
  }>;
}

const C20_DIMENSIONS = {
  grooveSeatExact: 20,
  grooveDiameter: 19,
  grooveWidth: 1.35,
  grooveEndMinimum: 1.5,
} satisfies GrooveRow['dims'];

const C20_ROW: GrooveRow = {
  key: 'shaft-ring-groove-001',
  searchCallout: `C${C20_DIMENSIONS.grooveSeatExact}`,
  size: `C形 d1=${C20_DIMENSIONS.grooveSeatExact}・d2=${C20_DIMENSIONS.grooveDiameter}`
    + `・m=${C20_DIMENSIONS.grooveWidth}・n≥${C20_DIMENSIONS.grooveEndMinimum} mm`,
  standardLabel: '軸用止め輪溝（公称寸法）',
  omitDefaultDensity: true,
  dims: C20_DIMENSIONS,
  evidence: { title: '軸用止め輪溝の寸法表', edition: null, locator: 'C形、呼び20、d1・d2・m・n', reference: '' },
  verification: 'manufacturer-catalog',
  verified: true,
  note: '',
  simplified: ['溝底の角R・面取りは省略。指定した軸の形状だけを作ります。'],
};

type Options = Readonly<Record<string, string>>;
const value = (options: Options, key: string): number => {
  const evaluated = evaluateExpression(options[key] ?? '');
  return evaluated.ok ? evaluated.value.value : NaN;
};

function assessShaft(row: GrooveRow, options: Options) {
  const { grooveSeatExact: seat, grooveWidth, grooveEndMinimum } = row.dims;
  const shoulder = value(options, 'shoulderDiameter'), seatLength = value(options, 'seatLength');
  const shoulderLength = value(options, 'shoulderLength'), start = value(options, 'endDistance');
  if (!Number.isFinite(shoulder) || shoulder <= seat) return { shaft: null, fields: ['shoulderDiameter'] };
  if (!Number.isFinite(seatLength) || seatLength <= 0) return { shaft: null, fields: ['seatLength'] };
  if (!Number.isFinite(start) || start < grooveEndMinimum) return { shaft: null, fields: ['endDistance'] };
  const total = increasingAxialEnd(seatLength, shoulderLength);
  if (total === null) return { shaft: null, fields: ['shoulderLength'] };
  const grooveEnd = increasingAxialEnd(start, grooveWidth);
  if (grooveEnd === null || grooveEnd >= seatLength) return { shaft: null, fields: ['endDistance', 'seatLength'] };
  return { shaft: { seat, shoulder, seatLength, shoulderLength, start, grooveEnd, total }, fields: [] };
}

function shaftLabel(row: GrooveRow, shaft: ReturnType<typeof assessShaft>['shaft']): string {
  return shaft === null ? `段付き軸 ${row.size}`
    : `段付き軸 ${row.size}・細段 φ${shaft.seat}×${shaft.seatLength}・太段 φ${shaft.shoulder}×${shaft.shoulderLength}・溝開始${shaft.start} mm`;
}

function buildShaft(row: GrooveRow, options: Options): PartDocument | null {
  const { shaft } = assessShaft(row, options);
  if (shaft === null) return null;
  const { seat, shoulder, seatLength, start, grooveEnd, total } = shaft;
  const radius = seat / 2, neck = row.dims.grooveDiameter / 2, larger = shoulder / 2;
  const outline = [[0, 0], [radius, 0], [radius, start], [neck, start], [neck, grooveEnd], [radius, grooveEnd],
    [radius, seatLength], [larger, seatLength], [larger, total], [0, total]];
  return buildSteppedShaftSection(outline, shaftLabel(row, shaft), exactSectionCoordinate);
}

export const RETAINING_GROOVE_SHAFT_FAMILY: CatalogFamily<GrooveRow> = {
  ...RETAINING_SHAFT_ENTRY,
  catalogRevision: 'retaining-shaft-groove-r1',
  generatorRevision: 'plain-axial-groove-r1',
  stock: 'count',
  diagram: null,
  rows: [C20_ROW],
  options: [
    { key: 'shoulderDiameter', kind: 'lengthExpression', labelKey: 'catalog.mechanical.grooveShaft.shoulderDiameter', defaultValue: '' },
    { key: 'seatLength', kind: 'lengthExpression', labelKey: 'catalog.mechanical.grooveShaft.seatLength', defaultValue: '' },
    { key: 'shoulderLength', kind: 'lengthExpression', labelKey: 'catalog.mechanical.grooveShaft.shoulderLength', defaultValue: '' },
    { key: 'endDistance', kind: 'lengthExpression', labelKey: 'catalog.mechanical.grooveShaft.endDistance', defaultValue: '' },
  ],
  invalidOptionFields: (row, options) => assessShaft(row, options).fields,
  dimensionsFor: (row, options): Readonly<Record<string, number>> => {
    const { shaft } = assessShaft(row, options);
    return shaft === null ? {} : { appliedDiameter: shaft.seat, outerDiameter: shaft.shoulder,
      length: shaft.total, grooveEndDistance: shaft.start };
  },
  build: buildShaft,
  partName: (row, options) => shaftLabel(row, assessShaft(row, options).shaft),
  nominalVolume: () => null,
};
