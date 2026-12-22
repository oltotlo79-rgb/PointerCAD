import { expressionValueFromNumber } from '@pointercad/expression';

import { replaceSketch } from '../../../part/createPartDocument.js';
import { activeSketch, appendBoolean, appendExtrude, withName } from '../../standard/partPrimitives.js';
import { appendProfileLoop } from '../../standard/profileExtrusion.js';
import type { SteelProfilePoint } from '../../standard/steelSectionProfiles.js';
import { publicCatalogEvidence } from '../catalogStandardCitation.js';
import { CATALOG_FAMILY_ID } from '../familyIds.js';
import { bushDimensionsValid } from '../profiles/bush.js';
import { buildSteppedShaftSection, exactSectionCoordinate } from '../profiles/steppedShaft.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

type Envelope = readonly [innerDiameter: number, outerDiameter: number, length: number,
  openingWidth: number, openingAngle: number, grooveWidth: number, grooveBottomDiameter: number,
  grooveOuterEdgeSpan: number];

const ENVELOPES: readonly Envelope[] = [
  [13, 23, 32, 9, 80, 1.3, 22, 23],
  [20, 32, 42, 11, 60, 1.6, 30.5, 30.5],
  [25, 40, 59, 12, 50, 1.85, 38, 41],
  [30, 45, 64, 15, 50, 1.85, 43, 44.5],
  [35, 52, 70, 17, 50, 2.1, 49, 49.5],
  [40, 60, 80, 20, 50, 2.1, 57, 60.5],
  [50, 80, 100, 25, 50, 2.6, 76.5, 74],
  [60, 90, 110, 30, 50, 3.15, 86.5, 85],
];

const rows = ENVELOPES.map(([innerDiameter, outerDiameter, length, openingWidth, openingAngle,
  grooveWidth, grooveBottomDiameter, grooveOuterEdgeSpan]) => ({
  key: 'd' + innerDiameter + '-D' + outerDiameter + '-L' + length,
  size: [innerDiameter, outerDiameter, length].join('\u00d7'),
  note: '', omitDefaultDensity: true, standardLabel: '',
  dims: { innerDiameter, outerDiameter, length, openingWidth, openingAngle, grooveWidth,
    grooveBottomDiameter, grooveOuterEdgeSpan },
  verified: true, verification: 'manufacturer-catalog',
  evidence: publicCatalogEvidence({ standardLabel: '' }),
  simplified: ['\u5185\u5f84\u30fb\u5916\u5f84\u30fb\u5168\u9577\u30fb\u958b\u53e3\u30fb\u5916\u5468\u6e9d\u306e\u7c21\u7565\u5916\u5f62\u3067\u3059\u3002\u30b7\u30fc\u30eb\u3001\u5185\u90e8\u90e8\u54c1\u3001\u3059\u304d\u307e\u3001\u8cea\u91cf\u306f\u8868\u3057\u307e\u305b\u3093\u3002'],
} satisfies CatalogItemRow));

const partName = (row: CatalogItemRow): string =>
  '\u30ea\u30cb\u30a2\u30d6\u30b7\u30e5\uff08\u958b\u653e\u5f62\u30e1\u30fc\u30c8\u30eb\uff09 ' + row.size;

export const OPEN_METRIC_LINEAR_BUSH: CatalogFamily = {
  id: CATALOG_FAMILY_ID.linearBushOpenMetric,
  group: 'mechanical',
  kindKey: 'catalog.mechanical.kind.linearBushOpenMetric',
  catalogRevision: 'linear-bush-open-metric-r1',
  generatorRevision: 'open-bushing-envelope-r2',
  stock: 'count',
  options: [],
  diagram: 'bush',
  filterFields: [
    { key: 'innerDiameter', labelKey: 'catalog.dimension.innerDiameter', kind: 'range', unit: 'mm' },
    { key: 'outerDiameter', labelKey: 'catalog.dimension.outerDiameter', kind: 'range', unit: 'mm' },
    { key: 'length', labelKey: 'catalog.dimension.length', kind: 'range', unit: 'mm' },
  ],
  rows,
  partName,
  build(row) {
    const innerDiameter = row.dims.innerDiameter ?? NaN;
    const outerDiameter = row.dims.outerDiameter ?? NaN;
    const length = row.dims.length ?? NaN;
    const width = row.dims.openingWidth ?? NaN;
    const angle = row.dims.openingAngle ?? NaN;
    const grooveWidth = row.dims.grooveWidth ?? NaN;
    const grooveBottomDiameter = row.dims.grooveBottomDiameter ?? NaN;
    const grooveOuterEdgeSpan = row.dims.grooveOuterEdgeSpan ?? NaN;
    const leftStart = (length - grooveOuterEdgeSpan) / 2;
    const leftEnd = leftStart + grooveWidth;
    const rightStart = length - leftEnd;
    const rightEnd = length - leftStart;
    if (!bushDimensionsValid({ innerDiameter, outerDiameter, length })
      || !(width > 0 && width < innerDiameter && angle > 0 && angle < 180)
      || !(innerDiameter < grooveBottomDiameter && grooveBottomDiameter < outerDiameter)
      || !(0 < leftStart && leftStart < leftEnd && leftEnd < rightStart
        && rightStart < rightEnd && rightEnd < length)) return null;

    const innerRadius = innerDiameter / 2;
    const outerRadius = outerDiameter / 2;
    const halfWidth = width / 2;
    // Use the reported inner lip and side-face angle independently.
    const lipY = -Math.sqrt(innerRadius ** 2 - halfWidth ** 2);
    const slope = Math.tan(angle * Math.PI / 360);
    const apexY = lipY + halfWidth / slope;
    const baseY = -outerDiameter;
    const baseHalfWidth = (apexY - baseY) * slope;
    const left: SteelProfilePoint = [-baseHalfWidth, baseY];
    const apex: SteelProfilePoint = [0, apexY];
    const right: SteelProfilePoint = [baseHalfWidth, baseY];

    // The published span is between the two outside groove edges.
    const grooveRadius = grooveBottomDiameter / 2;
    const ring = buildSteppedShaftSection([
      [innerRadius, 0], [outerRadius, 0],
      [outerRadius, leftStart], [grooveRadius, leftStart],
      [grooveRadius, leftEnd], [outerRadius, leftEnd],
      [outerRadius, rightStart], [grooveRadius, rightStart],
      [grooveRadius, rightEnd], [outerRadius, rightEnd],
      [outerRadius, length], [innerRadius, length],
    ], partName(row), exactSectionCoordinate);
    const ringFeature = ring.solids.at(-1);
    if (ringFeature?.kind !== 'revolve') return null;
    const { sketch, faceId } = appendProfileLoop(activeSketch(ring), [
      { kind: 'line', from: left, to: apex },
      { kind: 'line', from: apex, to: right },
      { kind: 'line', from: right, to: left },
    ]);
    const cutter = appendExtrude(replaceSketch(ring, sketch),
      { sketchId: sketch.id, faceFeatureId: faceId }, expressionValueFromNumber(length));
    const body = appendBoolean(cutter.document, 'subtract', ringFeature.id, cutter.feature.id);
    return withName(body.document, partName(row));
  },
  nominalVolume: () => null,
};
