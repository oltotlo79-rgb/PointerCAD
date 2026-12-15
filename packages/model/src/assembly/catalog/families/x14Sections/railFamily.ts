import { exceedsMagnitude } from '../../../../numericTolerance.js';
import { buildProfileSection } from '../../../standard/profileExtrusion.js';
import { withName } from '../../../standard/partPrimitives.js';
import { steelLength } from '../../../standard/steelCatalog.js';
import type { SteelProfilePoint, SteelProfileSegment } from '../../../standard/steelSectionProfiles.js';
import { lengthOptionSpec, lengthText } from '../../lengthOption.js';
import type { CatalogFamily } from '../../types.js';
import { sectionCatalogRow } from './stockFamilies.js';

type Point = SteelProfilePoint;
type Segment = SteelProfileSegment;
type SourcedRail = readonly [
  kg: number, height: number, baseWidth: number, headWidth: number, web: number,
  headDatum: number, footDatum: number, webCenter: number, gaugeRadius: number, neckRadius: number,
  areaCm2: number, row: number, column: number,
];

const RAILS: readonly SourcedRail[] = [
  [9, 63.50, 63.50, 32.10, 5.90, 17.48, 10.30, 28.16, 6.35, 4.76, 11.39, 1, 1],
  [10, 66.67, 66.67, 34.13, 6.35, 18.26, 11.11, 29.76, 6.35, 4.76, 12.84, 2, 1],
  [12, 69.85, 69.85, 38.10, 7.54, 19.85, 12.30, 31.15, 6.35, 6.35, 15.50, 3, 1],
  [15, 79.37, 79.37, 42.86, 8.33, 22.22, 13.50, 35.325, 7.94, 6.35, 19.33, 1, 3],
  [22, 93.66, 93.66, 50.80, 10.72, 26.99, 16.67, 41.67, 7.94, 6.35, 28.39, 2, 3],
  [30, 107.95, 107.95, 60.33, 12.30, 30.95, 19.45, 48.22, 7.94, 6.35, 38.32, 3, 3],
  [37, 122.24, 122.24, 62.71, 13.49, 36.12, 21.43, 53.78, 7.94, 6.35, 47.30, 1, 5],
];

const CROWN_RADIUS = 304.80;
const WEB_RADIUS = 304.80;
const EDGE_RADIUS = 1.59;
const FACE_SLOPE = Math.tan(13 * Math.PI / 180);
const NORMAL_LENGTH = Math.hypot(1, FACE_SLOPE);

function atCircle(center: Point, toward: Point, radius: number): Point {
  const dx = toward[0] - center[0], dy = toward[1] - center[1];
  const factor = radius / Math.hypot(dx, dy);
  return [center[0] + factor * dx, center[1] + factor * dy];
}

function arc(from: Point, to: Point, center: Point, radius: number): Segment {
  const startAngle = Math.atan2(from[1] - center[1], from[0] - center[0]);
  const stopAngle = Math.atan2(to[1] - center[1], to[0] - center[0]);
  const delta = stopAngle - startAngle;
  return { kind: 'arc', from, to, center, radius, startAngle,
    endAngle: startAngle + Math.atan2(Math.sin(delta), Math.cos(delta)) };
}

function line(from: Point, to: Point): Segment {
  return { kind: 'line', from, to };
}

function reflected(segment: Segment): Segment {
  const mirror = ([horizontal, vertical]: Point): Point => [-horizontal, vertical];
  const from = mirror(segment.to), to = mirror(segment.from);
  return segment.kind === 'line' ? line(from, to) : arc(from, to, mirror(segment.center), segment.radius);
}

/** Center of the small neck fillet, tangent to both the fishing face and concave web circle. */
function neckCenter(web: Point, intercept: number, slope: number, side: number, radius: number): Point {
  const offset = intercept + side * radius * NORMAL_LENGTH;
  const signedDistance = (web[1] - slope * web[0] - offset) / NORMAL_LENGTH;
  const projection: Point = [web[0] + signedDistance * slope / NORMAL_LENGTH, web[1] - signedDistance / NORMAL_LENGTH];
  const along = Math.sqrt((WEB_RADIUS - radius) ** 2 - signedDistance ** 2) / NORMAL_LENGTH;
  return [projection[0] - along, projection[1] - slope * along];
}

/** Project the center onto the face that the circle touches. */
function faceTangent(center: Point, slope: number, side: number, radius: number): Point {
  const offset = side * radius / NORMAL_LENGTH;
  return [center[0] + slope * offset, center[1] - offset];
}

function railOutline(spec: SourcedRail): readonly Segment[] {
  const [, height, baseWidth, headWidth, thickness, headDatum, footDatum, webCenter, gaugeRadius, neckRadius] = spec;
  const headHalf = headWidth / 2, footHalf = baseWidth / 2;
  const crown: Point = [0, height - CROWN_RADIUS];
  const web: Point = [thickness / 2 + WEB_RADIUS, webCenter];
  const shoulderX = headHalf - gaugeRadius;
  const shoulder: Point = [shoulderX, crown[1] + Math.sqrt((CROWN_RADIUS - gaugeRadius) ** 2 - shoulderX ** 2)];
  const crownTangent = atCircle(crown, shoulder, CROWN_RADIUS);
  const headSide: Point = [headHalf, shoulder[1]];
  const upperDatum = height - headDatum;
  const headEdgeX = headHalf - EDGE_RADIUS;
  const headEdge: Point = [headEdgeX, upperDatum + FACE_SLOPE * headEdgeX + EDGE_RADIUS * NORMAL_LENGTH];
  const headEdgeSide: Point = [headHalf, headEdge[1]];
  const headEdgeFace = faceTangent(headEdge, FACE_SLOPE, 1, EDGE_RADIUS);
  const upperNeck = neckCenter(web, upperDatum, FACE_SLOPE, -1, neckRadius);
  const upperFace = faceTangent(upperNeck, FACE_SLOPE, -1, neckRadius);
  const upperWeb = atCircle(web, upperNeck, WEB_RADIUS);
  const lowerNeck = neckCenter(web, footDatum, -FACE_SLOPE, 1, neckRadius);
  const lowerFace = faceTangent(lowerNeck, -FACE_SLOPE, 1, neckRadius);
  const lowerWeb = atCircle(web, lowerNeck, WEB_RADIUS);
  const footEdgeX = footHalf - EDGE_RADIUS;
  const footEdge: Point = [footEdgeX, footDatum - FACE_SLOPE * footEdgeX - EDGE_RADIUS * NORMAL_LENGTH];
  const footFace = faceTangent(footEdge, -FACE_SLOPE, -1, EDGE_RADIUS);
  const footSide: Point = [footHalf, footEdge[1]];
  const toe: Point = [footEdgeX, EDGE_RADIUS];
  const toeSide: Point = [footHalf, EDGE_RADIUS];
  const bottom: Point = [footEdgeX, 0];
  const right = [
    arc([0, height], crownTangent, crown, CROWN_RADIUS), arc(crownTangent, headSide, shoulder, gaugeRadius),
    line(headSide, headEdgeSide), arc(headEdgeSide, headEdgeFace, headEdge, EDGE_RADIUS),
    line(headEdgeFace, upperFace), arc(upperFace, upperWeb, upperNeck, neckRadius),
    arc(upperWeb, lowerWeb, web, WEB_RADIUS), arc(lowerWeb, lowerFace, lowerNeck, neckRadius),
    line(lowerFace, footFace), arc(footFace, footSide, footEdge, EDGE_RADIUS),
    line(footSide, toeSide), arc(toeSide, bottom, toe, EDGE_RADIUS),
  ];
  return [...right, line(bottom, [-footEdgeX, 0]), ...right.slice().reverse().map(reflected)];
}

function sectionArea(segments: readonly Segment[]): number {
  return Math.abs(segments.reduce((area, segment) => area + (segment.kind === 'line'
    ? segment.from[0] * segment.to[1] - segment.from[1] * segment.to[0]
    : segment.center[0] * (segment.to[1] - segment.from[1])
      - segment.center[1] * (segment.to[0] - segment.from[0])
      + segment.radius ** 2 * (segment.endAngle - segment.startAngle)), 0) / 2);
}

const records = new Map(RAILS.map((spec) => {
  const [kg, height, width, headWidth, webThickness, , , , , , areaCm2, sourceRow, sourceColumn] = spec;
  const segments = railOutline(spec);
  const areaMm2 = sectionArea(segments);
  const row = sectionCatalogRow({
    id: `x14-rail-${kg}kg-plain`, heading: 'レール', page: 'b', locator: `rail table / ${sourceRow} / ${sourceColumn + 1}`,
    callout: `${kg}KG`, finish: null, grade: null,
    dimensions: { width, height, webThickness, headWidth },
  }, 'referenceDesign', '断面資料による端穴のない参照形状です。');
  // 断面積表の丸めを含めても公表値と一致する範囲にあることを確かめる。
  if (!Number.isFinite(areaMm2) || exceedsMagnitude(areaMm2 - areaCm2 * 100, 4)) {
    throw new Error(`Rail outline area differs from the published values: ${row.key}`);
  }
  return [row.key, { row: { ...row, standardLabel: kg >= 30 ? 'JIS E 1101' : 'JIS E 1103' }, segments, areaMm2 }] as const;
}));

const partName: CatalogFamily['partName'] = (row, values) => `${row.size} 公称断面・端穴なし 長さ${lengthText(values)}`;

export const X14_RAIL_FAMILY: CatalogFamily = {
  id: 'x14-rails', group: 'steel', kindKey: 'catalog.x14.rails',
  catalogRevision: 'x14-rails-2026-12-r1', generatorRevision: 'x14-rails-plain-1',
  rows: [...records.values()].map(({ row }) => row),
  options: [lengthOptionSpec('1000')], stock: 'linear', diagram: null, partName,
  invalidOptionFields: (_row, values) => steelLength(values.length ?? '') === null ? ['length'] : [],
  build(row, values) {
    const record = records.get(row.key), length = steelLength(values.length ?? '');
    return record === undefined || length === null ? null
      : withName(buildProfileSection({ segments: record.segments, holes: [] }, length), partName(row, values));
  },
  nominalVolume(row, values) {
    const record = records.get(row.key), length = steelLength(values.length ?? '');
    return record === undefined || length === null ? null : record.areaMm2 * length.value;
  },
};
