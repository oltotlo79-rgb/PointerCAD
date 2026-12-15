import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { expressionValueFromNumber } from '@pointercad/expression';

import { faceHolesError } from '../../../sketch/faceHoles.js';
import type { ResolvedCurve } from '../../../sketch/types.js';
import { SKETCH_TOLERANCE_MM, type Vec3 } from '../../../sketch/vec3.js';
import { withName } from '../../standard/partPrimitives.js';
import { buildProfileSection, type ProfileLoops } from '../../standard/profileExtrusion.js';
import type { SteelProfilePoint, SteelProfileSegment } from '../../standard/steelSectionProfiles.js';
import { aluminumSectionProfile } from '../profiles/aluminumSection.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

interface MeasuredHole {
  readonly beginning: SteelProfilePoint;
  readonly end: SteelProfilePoint;
  readonly radius: number;
}

interface MeasuredRoadPlate {
  readonly profile: ProfileLoops;
  readonly area: number;
  readonly thickness: number;
}

const published: readonly (readonly [thickness: number, width: number, length: number])[] = [
  [19, 1524, 3048], [22, 1524, 3048], [22, 1524, 6096], [25, 1524, 3048], [25, 1524, 6096],
];
const normal: Vec3 = [0, 0, 1];
const xAxis: Vec3 = [1, 0, 0];

const rows: readonly CatalogItemRow[] = published.map(([thickness, width, length]) => ({
  key: `road-plate-${thickness}-${width}-${length}`, size: `敷板 / ${thickness}×${width}×${length} mm`,
  dims: { thickness, width, length }, standardLabel: '公表寸法・穴の実測',
  materialLabel: '鋼種未公表', omitDefaultDensity: true,
  evidence: { title: CATALOG_EVIDENCE_TITLES.roadPlate, edition: null, reference: '', locator: '定型敷板寸法表' },
  verified: false, verification: 'unverified', note: '板の外形は公表された呼びの寸法です。穴は手元の実測値を入力してください。',
  steelStock: { section: '敷板', availability: 'marked', geometry: 'measured' },
}));

function readHole(value: unknown): MeasuredHole | null {
  if (!Array.isArray(value) || (value.length !== 3 && value.length !== 5)) return null;
  const coordinates: readonly unknown[] = value;
  if (!coordinates.every((n): n is number => typeof n === 'number' && Number.isFinite(n))) return null;
  const [x, y, third, y2, diameter = third] = coordinates;
  if (x === undefined || y === undefined || diameter === undefined || diameter <= 2 * SKETCH_TOLERANCE_MM) return null;
  const beginning: SteelProfilePoint = [x, y];
  if (coordinates.length === 3) return { beginning, end: beginning, radius: diameter / 2 };
  if (third === undefined || y2 === undefined || Math.hypot(third - x, y2 - y) <= SKETCH_TOLERANCE_MM) return null;
  return { beginning, end: [third, y2], radius: diameter / 2 };
}

function readHoles(text: string): readonly MeasuredHole[] | null {
  try {
    const entries: unknown = JSON.parse(text);
    if (!Array.isArray(entries)) return null;
    const values = entries.map(readHole);
    return values.every((hole): hole is MeasuredHole => hole !== null) ? values : null;
  } catch {
    return null;
  }
}

function arc(center: SteelProfilePoint, radius: number, startAngle: number, endAngle: number): SteelProfileSegment {
  const at = (angle: number): SteelProfilePoint => [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)];
  return { kind: 'arc', center, radius, from: at(startAngle), to: at(endAngle), startAngle, endAngle };
}

function holeLoop({ beginning, end, radius }: MeasuredHole): readonly SteelProfileSegment[] {
  if (beginning === end) return [arc(beginning, radius, 0, Math.PI), arc(beginning, radius, Math.PI, 2 * Math.PI)];
  const axis = Math.atan2(end[1] - beginning[1], end[0] - beginning[0]);
  const farEnd = arc(end, radius, axis - Math.PI / 2, axis + Math.PI / 2);
  const nearEnd = arc(beginning, radius, axis + Math.PI / 2, axis + 3 * Math.PI / 2);
  return [{ kind: 'line', from: nearEnd.to, to: farEnd.from }, farEnd,
    { kind: 'line', from: farEnd.to, to: nearEnd.from }, nearEnd];
}

function resolvedLoops(segments: readonly SteelProfileSegment[], loop: number): readonly ResolvedCurve[] {
  const at = ([x, y]: SteelProfilePoint): Vec3 => [x, y, 0];
  return segments.map((segment, i) => {
    const featureId = `road-plate-${loop}-${i}`;
    return segment.kind === 'line' ? { kind: 'segment', featureId, from: at(segment.from), to: at(segment.to) }
      : { kind: 'arc', featureId, center: at(segment.center), normal, xAxis, radius: segment.radius,
        startAngle: segment.startAngle, endAngle: segment.endAngle };
  });
}

function measure(row: CatalogItemRow, values: Readonly<Record<string, string>>): MeasuredRoadPlate | null {
  const { thickness = 0, width = 0, length = 0 } = row.dims;
  const measured = readHoles(values.holes ?? '');
  if (measured === null || thickness <= 0) return null;
  const rectangle = aluminumSectionProfile({ kind: 'flatBar', thickness: width, height: length });
  if (rectangle === null) return null;
  const within = (hole: MeasuredHole): boolean => [hole.beginning, hole.end].every(([x, y]) =>
    Math.abs(x) + hole.radius + SKETCH_TOLERANCE_MM < width / 2 && Math.abs(y) + hole.radius + SKETCH_TOLERANCE_MM < length / 2);
  if (!measured.every(within)) return null;
  const holes = measured.map(holeLoop);
  if (faceHolesError(resolvedLoops(rectangle.segments, -1), holes.map(resolvedLoops), normal) !== null) return null;
  const removed = measured.reduce((sum, { beginning, end, radius }) => sum + Math.PI * radius ** 2
    + 2 * radius * Math.hypot(end[0] - beginning[0], end[1] - beginning[1]), 0);
  const area = rectangle.areaMm2 - removed;
  return area > 0 ? { profile: { segments: rectangle.segments, holes }, area, thickness } : null;
}

export const STEEL_ROAD_PLATE_FAMILY: CatalogFamily = {
  id: 'steel-road-plate-measured', group: 'steel', kindKey: 'catalog.steel.roadPlate',
  catalogRevision: 'steel-road-plate-stock-1', generatorRevision: 'steel-road-plate-measured-1', rows,
  diagram: 'flatPlate', stock: 'count',
  options: [{ key: 'holes', kind: 'structuredText', labelKey: 'catalog.steel.roadPlateHoles',
    guideKey: 'catalog.steel.roadPlateGuide', defaultValue: '' }],
  invalidOptionFields: (row, values) => measure(row, values) === null ? ['holes'] : [],
  partName: row => row.size,
  build(row, values) {
    const plate = measure(row, values);
    return plate === null ? null : withName(buildProfileSection(plate.profile, expressionValueFromNumber(plate.thickness)), row.size);
  },
  nominalVolume(row, values) {
    const plate = measure(row, values);
    return plate === null ? null : plate.area * plate.thickness;
  },
};
