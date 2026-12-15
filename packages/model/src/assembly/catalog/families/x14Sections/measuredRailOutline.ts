import { belowMagnitude, exceedsMagnitude, withinMagnitude } from '../../../../numericTolerance.js';
import type { SteelProfilePoint, SteelProfileSegment } from '../../../standard/steelSectionProfiles.js';

type Point = SteelProfilePoint;
type Segment = SteelProfileSegment;

export interface MeasuredOutline {
  readonly segments: readonly Segment[];
  readonly bounds: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number };
  readonly area: number;
}

function cross(first: Point, second: Point): number {
  return first[0] * second[1] - first[1] * second[0];
}

function delta(first: Point, second: Point): Point {
  return [first[0] - second[0], first[1] - second[1]];
}

export function measuredNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && withinMagnitude(value, 12000);
}

/** Each vertex is [X,Y], or [X,Y,centerX,centerY] for the minor arc arriving from the previous vertex. */
function segmentBetween(from: Point, vertex: readonly number[]): Segment | null {
  const to: Point = [vertex[0], vertex[1]];
  if (Math.hypot(...delta(to, from)) < 0.001) return null;
  if (vertex.length === 2) return { kind: 'line', from, to };
  const chord = delta(to, from);
  const midpoint: Point = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
  const chordLength = Math.hypot(...chord);
  const offset = ((vertex[2] - midpoint[0]) * chord[0] + (vertex[3] - midpoint[1]) * chord[1]) / chordLength;
  // Project a rounded measurement onto the perpendicular bisector only within the declared input resolution.
  if (exceedsMagnitude(offset, 0.005)) return null;
  const center: Point = [vertex[2] - offset * chord[0] / chordLength, vertex[3] - offset * chord[1] / chordLength];
  const first = delta(from, center), last = delta(to, center);
  const radius = Math.hypot(...first);
  if (radius < 0.001 || exceedsMagnitude(radius - Math.hypot(...last), 1e-7)) return null;
  const sweep = Math.atan2(cross(first, last), first[0] * last[0] + first[1] * last[1]);
  if (belowMagnitude(sweep, 1e-7) || exceedsMagnitude(sweep, Math.PI - 1e-7)) return null;
  const startAngle = Math.atan2(first[1], first[0]);
  return { kind: 'arc', from, to, center, radius, startAngle, endAngle: startAngle + sweep };
}

function arcPoint(segment: Extract<Segment, { kind: 'arc' }>, angle: number): Point {
  return [segment.center[0] + segment.radius * Math.cos(angle), segment.center[1] + segment.radius * Math.sin(angle)];
}

function extrema(segment: Segment): readonly Point[] {
  if (segment.kind === 'line') return [segment.from, segment.to];
  const low = Math.min(segment.startAngle, segment.endAngle), high = Math.max(segment.startAngle, segment.endAngle);
  const cardinal = Array.from({ length: 9 }, (_, index) => (index - 4) * Math.PI / 2)
    .filter((angle) => low < angle && angle < high);
  return [segment.from, segment.to, ...cardinal.map((angle) => arcPoint(segment, angle))];
}

function twiceArea(segment: Segment): number {
  return segment.kind === 'line' ? cross(segment.from, segment.to)
    : cross(segment.center, delta(segment.to, segment.from)) + segment.radius ** 2 * (segment.endAngle - segment.startAngle);
}

function sampledOutline(segments: readonly Segment[]): Point[] {
  return segments.flatMap((segment) => {
    if (segment.kind === 'line') return [segment.from];
    const sweep = segment.endAngle - segment.startAngle;
    const steps = Math.ceil(Math.abs(sweep) * 36 / Math.PI);
    return Array.from({ length: steps }, (_, index) => arcPoint(segment, segment.startAngle + sweep * index / steps));
  });
}

function intersects(first: Point, second: Point, third: Point, fourth: Point): boolean {
  const orient = (from: Point, to: Point, other: Point): number => cross(delta(to, from), delta(other, from));
  const spans = (axis: 0 | 1): boolean =>
    Math.max(first[axis], second[axis]) >= Math.min(third[axis], fourth[axis])
    && Math.max(third[axis], fourth[axis]) >= Math.min(first[axis], second[axis]);
  return spans(0) && spans(1)
    && orient(first, second, third) * orient(first, second, fourth) <= 0
    && orient(third, fourth, first) * orient(third, fourth, second) <= 0;
}

function isSimple(points: readonly Point[]): boolean {
  for (let index = 0; index < points.length - 2; index++) {
    for (let next = index + 2; next < points.length; next++) {
      if (index === 0 && next === points.length - 1) continue;
      if (intersects(points[index], points[index + 1], points[next], points[(next + 1) % points.length])) return false;
    }
  }
  return true;
}

export function measuredOutline(input: unknown): MeasuredOutline | null {
  if (!Array.isArray(input) || input.length < 3 || input.length > 48) return null;
  const vertices: readonly unknown[] = input;
  if (!vertices.every((entry): entry is readonly number[] =>
    Array.isArray(entry) && (entry.length === 2 || entry.length === 4) && entry.every(measuredNumber))) return null;
  const segments: Segment[] = [];
  for (let index = 0; index < vertices.length; index++) {
    const from = vertices[(index + vertices.length - 1) % vertices.length];
    const next = segmentBetween([from[0], from[1]], vertices[index]);
    if (next === null) return null;
    segments.push(next);
  }
  const area = Math.abs(segments.reduce((sum, segment) => sum + twiceArea(segment), 0)) / 2;
  if (area < 0.01 || !isSimple(sampledOutline(segments))) return null;
  const points = segments.flatMap(extrema);
  const horizontal = points.map((point) => point[0]), vertical = points.map((point) => point[1]);
  return { segments, area, bounds: { minX: Math.min(...horizontal), minY: Math.min(...vertical),
    maxX: Math.max(...horizontal), maxY: Math.max(...vertical) } };
}

export function readMeasuredJson(raw: string | undefined): unknown {
  if (raw === undefined || raw.length > 12000) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function slicePoints(segment: Segment, height: number): readonly Point[] {
  if (segment.kind === 'line') {
    const [x, y] = segment.from, [endX, endY] = segment.to;
    if (y === endY) return height === y ? [segment.from, segment.to] : [];
    const ratio = (height - y) / (endY - y);
    return ratio < 0 || ratio > 1 ? [] : [[x + (endX - x) * ratio, height]];
  }
  const relativeHeight = (height - segment.center[1]) / segment.radius;
  if (exceedsMagnitude(relativeHeight, 1)) return [];
  const angle = Math.asin(relativeHeight);
  const low = Math.min(segment.startAngle, segment.endAngle) - 1e-9;
  const high = Math.max(segment.startAngle, segment.endAngle) + 1e-9;
  return [angle, Math.PI - angle].flatMap((candidate) => [-2 * Math.PI, 0, 2 * Math.PI]
    .flatMap((turn) => candidate + turn >= low && candidate + turn <= high ? [arcPoint(segment, candidate + turn)] : []));
}

/** Width either at the web datum, or across the entire section above the fishing line. */
export function measuredWidthAt(outline: MeasuredOutline, height: number, above = false): number | null {
  const points = outline.segments.flatMap((segment) => [
    ...slicePoints(segment, height), ...(above ? extrema(segment).filter((point) => point[1] > height) : []),
  ]);
  if (points.length < 2) return null;
  const horizontal = points.map((point) => point[0]);
  return Math.max(...horizontal) - Math.min(...horizontal);
}
