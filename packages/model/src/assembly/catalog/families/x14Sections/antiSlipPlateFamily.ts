import { CATALOG_EVIDENCE_TITLES } from '../../evidenceTitles.js';
import { expressionValueFromNumber as expression } from '@pointercad/expression';

import { appendSolid, nextSolidId, nextSolidName, replaceSketch } from '../../../../part/createPartDocument.js';
import type { PatternFeature, PartDocument, RevolveFeature } from '../../../../part/types.js';
import {
  absoluteCoordinate, appendFeature, createPointFeature, DEFAULT_FACE_COLOR, nextFeatureId, nextFeatureName,
} from '../../../../sketch/createSketchDocument.js';
import { FREE_WORK_PLANE_ID } from '../../../../sketch/planeMath.js';
import type { PointReference, SketchFaceFeature, SketchLineFeature } from '../../../../sketch/types.js';
import { activeSketch, appendBoolean, withName } from '../../../standard/partPrimitives.js';
import { buildProfileSection } from '../../../standard/profileExtrusion.js';
import type { SteelProfilePoint } from '../../../standard/steelSectionProfiles.js';
import type { CatalogFamily, CatalogItemRow } from '../../types.js';
import { antiSlipGeometry, type AntiSlipGeometry, type AntiSlipPlateSize } from './antiSlipMeasurements.js';

const BATCH_SIZE = 100;
const FINISH = '黒 片面';
const SECTION = 'すべり止め鋼板';
const SHEETS = {
  '3×6': [914, 1829],
  '4×8': [1219, 2438],
} as const;

type Stock = readonly [key: string, thickness: number, sheet: keyof typeof SHEETS, row: number, column: number];
const STOCK: readonly Stock[] = [
  ['x14-e-7701ba385c5dd799', 2, '3×6', 2, 2],
  ['x14-e-218432f5c42c2485', 3.2, '3×6', 3, 2],
  ['x14-e-b3b8883276db653a', 3.2, '4×8', 3, 3],
  ['x14-e-54f1eed846087abc', 4.5, '3×6', 4, 2],
  ['x14-e-c30302368bc0853a', 4.5, '4×8', 4, 3],
];

const rows = new Map(STOCK.map(([key, thickness, sheet, r, c]) => {
  const [width, length] = SHEETS[sheet];
  const dimensions = { width, length, thickness };
  const row: CatalogItemRow = {
    key, size: `${SECTION} / ${thickness.toFixed(1)} × ${sheet} / ${FINISH}`,
    standardLabel: '公表寸法表', materialLabel: '鋼種未公表', omitDefaultDensity: true,
    dims: dimensions, verified: false, verification: 'unverified',
    evidence: { title: CATALOG_EVIDENCE_TITLES.publishedStock, edition: null, locator: `鋼板一覧 表16 行${r} 列${c}`, reference: '' },
    note: '板の寸法と黒片面の表記を資料で確認。穴の断面、配置、外周との位置関係は実測値を入力します。',
    steelStock: { section: SECTION, finish: FINISH, availability: 'marked', geometry: 'measured', stockLengthsMm: [length] },
  };
  return [key, { row, dimensions }] as const;
}));

function appendRadialTool(document: PartDocument, center: SteelProfilePoint, section: readonly SteelProfilePoint[]) {
  let sketch = activeSketch(document);
  const [x, y] = center;
  const constructionAxis: SketchLineFeature = {
    kind: 'line', id: nextFeatureId(sketch, 'line'), name: nextFeatureName(sketch, 'line'), planeId: FREE_WORK_PLANE_ID,
    construction: true, from: absoluteCoordinate(x, y, 0), to: absoluteCoordinate(x, y, 1),
  };
  sketch = appendFeature(sketch, constructionAxis);
  const boundary = section.map(([r, z], index) => {
    const [nextRadius, nextZ] = section[(index + 1) % section.length];
    const line: SketchLineFeature = {
      kind: 'line', id: nextFeatureId(sketch, 'line'), name: nextFeatureName(sketch, 'line'), planeId: FREE_WORK_PLANE_ID,
      construction: false, from: absoluteCoordinate(x + r, y, z), to: absoluteCoordinate(x + nextRadius, y, nextZ),
    };
    sketch = appendFeature(sketch, line);
    return { featureId: line.id };
  });
  const face: SketchFaceFeature = {
    kind: 'face', id: nextFeatureId(sketch, 'face'), name: nextFeatureName(sketch, 'face'), planeId: FREE_WORK_PLANE_ID,
    boundary, color: DEFAULT_FACE_COLOR,
  };
  const feature: RevolveFeature = {
    kind: 'revolve', id: nextSolidId(document, 'revolve'), name: nextSolidName(document, 'revolve'), suppressed: false,
    profile: { sketchId: sketch.id, faceFeatureId: face.id },
    axis: { kind: 'line', line: { sketchId: sketch.id, lineFeatureId: constructionAxis.id } },
    angle: expression(360), reversed: false,
  };
  return { document: appendSolid(replaceSketch(document, sketch), feature), feature };
}

function applyRadialBatch(document: PartDocument, body: string, operation: 'union' | 'subtract',
  section: readonly SteelProfilePoint[], centers: readonly SteelProfilePoint[], references: readonly PointReference[]) {
  const tool = appendRadialTool(document, centers[0], section);
  const machined = appendBoolean(tool.document, operation, body, tool.feature.id);
  if (references.length === 1) return machined;
  const feature: PatternFeature = {
    kind: 'pattern', id: nextSolidId(machined.document, 'pointPattern'), name: nextSolidName(machined.document, 'pointPattern'),
    suppressed: false, sourceFeatureId: machined.feature.id,
    placement: { kind: 'points', nextSlotSerial: references.length + 1,
      points: references.map((reference, index) => ({ slotId: 'slot-' + String(index + 1), reference })) },
  };
  return { document: appendSolid(machined.document, feature), feature };
}

function makePlate(source: CatalogItemRow, geometry: AntiSlipGeometry, dimensions: AntiSlipPlateSize): PartDocument {
  const { width, length, thickness } = dimensions;
  const corners: readonly SteelProfilePoint[] = [[0, 0], [width, 0], [width, length], [0, length]];
  let document = buildProfileSection({ holes: [], segments: corners.map((from, index) =>
    ({ kind: 'line', from, to: corners[(index + 1) % corners.length] })) }, expression(thickness));
  let body = document.solids[0].id;
  let sketch = activeSketch(document);
  const references: PointReference[] = [];
  for (const [x, y] of geometry.centers) {
    const point = createPointFeature(sketch, absoluteCoordinate(x, y, 0));
    sketch = appendFeature(sketch, point);
    references.push({ kind: 'point', pointId: point.id });
  }
  document = replaceSketch(document, sketch);
  for (let start = 0; start < references.length; start += BATCH_SIZE) {
    const centers = geometry.centers.slice(start, start + BATCH_SIZE);
    const refs = references.slice(start, start + BATCH_SIZE);
    const raised = applyRadialBatch(document, body, 'union', geometry.addition, centers, refs);
    const opened = applyRadialBatch(raised.document, raised.feature.id, 'subtract', geometry.removal, centers, refs);
    document = opened.document;
    body = opened.feature.id;
  }
  return withName(document, source.size);
}

export const X14_ANTI_SLIP_PLATE_FAMILY: CatalogFamily = {
  id: 'x14-anti-slip-plates', group: 'steel', kindKey: 'catalog.x14.antiSlipPlates',
  catalogRevision: 'x14-anti-slip-2026-12-r1', generatorRevision: 'x14-anti-slip-measured-1',
  rows: [...rows.values()].map(({ row }) => row), stock: 'count', diagram: 'flatPlate',
  options: [{
    key: 'measurements', kind: 'structuredText', defaultValue: '',
    labelKey: 'catalog.x14.antiSlipMeasurements', guideKey: 'catalog.x14.antiSlipMeasurementGuide',
  }],
  partName: row => row.size,
  build(row, values) {
    const stock = rows.get(row.key);
    if (stock === undefined) return null;
    const geometry = antiSlipGeometry(values.measurements, stock.dimensions);
    return geometry === null ? null : makePlate(stock.row, geometry, stock.dimensions);
  },
  nominalVolume(row, values) {
    const stock = rows.get(row.key);
    return stock === undefined ? null : antiSlipGeometry(values.measurements, stock.dimensions)?.volumeMm3 ?? null;
  },
};
