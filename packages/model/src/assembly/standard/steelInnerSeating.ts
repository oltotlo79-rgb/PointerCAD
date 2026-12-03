import { exceedsMagnitude, withinMagnitude } from '../../numericTolerance.js';
import type { FrameSectionBounds } from '../frame/frameMembers.js';
import type { SteelProduct } from './steelCatalog.js';
import type { SteelProfilePoint, SteelProfileSegment } from './steelSectionProfiles.js';

type Axis = 0 | 1;
type Span = readonly [low: number, high: number];
type Outline = readonly SteelProfileSegment[];

export interface SteelInnerFace {
  readonly axis: Axis;
  readonly outward: -1 | 1;
  readonly coordinate: number;
  readonly band: Span;
}

export interface SteelInnerSection {
  readonly outline: Outline;
  readonly faces: readonly SteelInnerFace[];
}

const GEOMETRY_EPSILON = 1e-9;
export const STEEL_SEAT_TOLERANCE_MM = 0.01;
const TAU = 2 * Math.PI;

function ordered(a: number, b: number): Span {
  return [Math.min(a, b), Math.max(a, b)];
}

// Profile generators emit a counterclockwise outer loop. The material is to the left of each directed edge.
function innerFace(segment: SteelProfileSegment, bounds: FrameSectionBounds, allowLeg: boolean): SteelInnerFace | null {
  if (segment.kind !== 'line') return null;
  const dx = segment.to[0] - segment.from[0], dy = segment.to[1] - segment.from[1];
  const axis = withinMagnitude(dx, GEOMETRY_EPSILON) ? 0 : 1;
  if (axis === 1 && (!allowLeg || exceedsMagnitude(dy, GEOMETRY_EPSILON))) return null;
  const coordinate = segment.from[axis];
  const outer = axis === 0 ? [bounds.minX, bounds.maxX] : [bounds.minY, bounds.maxY];
  if (outer.some(edge => withinMagnitude(edge - coordinate, GEOMETRY_EPSILON))) return null;
  const transverse = axis === 0 ? 1 : 0;
  const band = ordered(segment.from[transverse], segment.to[transverse]);
  const outward = (axis === 0 ? dy : -dx) > 0 ? 1 : -1;
  return exceedsMagnitude(band[1] - band[0], STEEL_SEAT_TOLERANCE_MM) ? { axis, outward, coordinate, band } : null;
}

/** Uses the same outside loop as the current extrusion. A channel's +X web is before its tips and lips. */
export function steelInnerSection(catalog: SteelProduct['catalog'], bounds: FrameSectionBounds,
  outline: Outline): SteelInnerSection | undefined {
  const angle = catalog === 'equalAngle' || catalog === 'unequalAngle' || catalog === 'lightAngle';
  const channel = catalog === 'channel' || catalog === 'lightChannel' || catalog === 'lipChannel';
  if (!angle && !channel && catalog !== 'hBeam' && catalog !== 'iBeam') return undefined;
  const faces = outline.map(segment => innerFace(segment, bounds, angle)).filter(face => face !== null);
  if (!channel) return { outline, faces };
  const forward = faces.filter(face => face.outward === 1);
  const web = Math.min(...forward.map(face => face.coordinate));
  return { outline, faces: forward.filter(face => withinMagnitude(face.coordinate - web, GEOMETRY_EPSILON)) };
}

function lineReach(from: SteelProfilePoint, to: SteelProfilePoint, face: SteelInnerFace, band: Span): number {
  const transverse = 1 - face.axis;
  const origin = from[transverse], slope = to[transverse] - origin;
  if (withinMagnitude(slope, GEOMETRY_EPSILON)) {
    return origin < band[0] || origin > band[1] ? -Infinity
      : Math.max(from[face.axis] * face.outward, to[face.axis] * face.outward);
  }
  const [lo, hi] = ordered((band[0] - origin) / slope, (band[1] - origin) / slope);
  const first = Math.max(0, lo), last = Math.min(1, hi);
  if (first > last) return -Infinity;
  const delta = to[face.axis] - from[face.axis];
  return Math.max((from[face.axis] + first * delta) * face.outward, (from[face.axis] + last * delta) * face.outward);
}

type Arc = Extract<SteelProfileSegment, { readonly kind: 'arc' }>;

function angleOnArc(angle: number, arc: Arc): boolean {
  const [lo, hi] = ordered(arc.startAngle, arc.endAngle);
  const offset = Math.ceil((lo - angle - GEOMETRY_EPSILON) / TAU);
  return angle + offset * TAU <= hi + GEOMETRY_EPSILON;
}

function stripAngles(arc: Arc, axis: Axis, band: Span): readonly number[] {
  // In this frame the transverse coordinate is center + r sin(angle - phase).
  const phase = axis === 0 ? 0 : -Math.PI / 2;
  const center = arc.center[1 - axis];
  const crossings = band.flatMap(value => {
    const ratio = (value - center) / arc.radius;
    if (exceedsMagnitude(ratio, 1)) return [];
    const angle = Math.asin(ratio);
    return [angle + phase, Math.PI - angle + phase];
  });
  return [arc.startAngle, arc.endAngle, phase, phase + Math.PI, ...crossings];
}

function arcReach(arc: Arc, face: SteelInnerFace, band: Span): number {
  const points = stripAngles(arc, face.axis, band).filter(angle => angleOnArc(angle, arc)).map((angle): SteelProfilePoint => [
    arc.center[0] + arc.radius * Math.cos(angle), arc.center[1] + arc.radius * Math.sin(angle),
  ]);
  return Math.max(...points.filter(point => point[1 - face.axis] >= band[0] - GEOMETRY_EPSILON
    && point[1 - face.axis] <= band[1] + GEOMETRY_EPSILON).map(point => point[face.axis] * face.outward));
}

function spanOverlap(a: Span, b: Span): number {
  return Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0]));
}

export function steelInnerFaceClear(section: SteelInnerSection, face: SteelInnerFace, footprint: readonly Span[]): boolean {
  const overlap = footprint.reduce((length, span) => length + spanOverlap(span, face.band), 0);
  if (!exceedsMagnitude(overlap, STEEL_SEAT_TOLERANCE_MM)) return false;
  const limit = face.coordinate * face.outward + GEOMETRY_EPSILON;
  return footprint.every(span => {
    // Inset the transverse strip so grazing a side does not count as penetration.
    if (span[1] - span[0] <= 8 * GEOMETRY_EPSILON) return true;
    const band: Span = [span[0] + 4 * GEOMETRY_EPSILON, span[1] - 4 * GEOMETRY_EPSILON];
    return !section.outline.some(segment => (segment.kind === 'line'
      ? lineReach(segment.from, segment.to, face, band) : arcReach(segment, face, band)) > limit);
  });
}

interface EndProjection {
  readonly across: SteelProfilePoint;
  readonly axial: SteelProfilePoint;
  /** Host axial limits expressed relative to the incoming section origin. */
  readonly axialRange: Span;
}

function project(point: SteelProfilePoint, direction: SteelProfilePoint): number {
  return point[0] * direction[0] + point[1] * direction[1];
}

function arcPoint(arc: Arc, angle: number): SteelProfilePoint {
  return [arc.center[0] + arc.radius * Math.cos(angle), arc.center[1] + arc.radius * Math.sin(angle)];
}

/** Intersections of a profile edge with the line dot(point, direction) = value. */
function crossings(segment: SteelProfileSegment, direction: SteelProfilePoint, value: number): readonly SteelProfilePoint[] {
  if (segment.kind === 'line') {
    const base = project(segment.from, direction);
    const span = project(segment.to, direction) - base;
    if (withinMagnitude(span, GEOMETRY_EPSILON)) return [];
    const fraction = (value - base) / span;
    if (fraction < 0 || fraction > 1) return [];
    const [x, y] = segment.from;
    return [[x + fraction * (segment.to[0] - x), y + fraction * (segment.to[1] - y)]];
  }
  const radius = segment.radius * Math.hypot(...direction);
  const ratio = (value - project(segment.center, direction)) / radius;
  if (!Number.isFinite(ratio) || exceedsMagnitude(ratio, 1)) return [];
  const phase = Math.atan2(direction[1], direction[0]);
  const angle = Math.acos(ratio);
  const angles = ratio === 1 || ratio === -1 ? [phase + angle] : [phase + angle, phase - angle];
  return angles.filter(candidate => angleOnArc(candidate, segment)).map(candidate => arcPoint(segment, candidate));
}

function criticalPositions(segment: SteelProfileSegment, projection: EndProjection): readonly number[] {
  const { across, axial, axialRange } = projection;
  const points = [segment.from, segment.to, ...axialRange.flatMap(value => crossings(segment, axial, value))];
  if (segment.kind === 'arc') {
    const angle = Math.atan2(across[1], across[0]);
    for (const extremum of [angle, angle + Math.PI]) {
      if (angleOnArc(extremum, segment)) points.push(arcPoint(segment, extremum));
    }
  }
  return points.map(point => project(point, across));
}

function hasMaterial(segments: Outline, projection: EndProjection, across: number): boolean {
  const axialCuts = segments.flatMap(segment => crossings(segment, projection.across, across))
    .map(point => project(point, projection.axial)).sort((a, b) => a - b);
  // Parity also subtracts holes, independent of the direction in which a loop is drawn.
  for (let index = 0; index + 1 < axialCuts.length; index += 2) {
    const material: Span = [axialCuts[index], axialCuts[index + 1]];
    if (spanOverlap(material, projection.axialRange) > GEOMETRY_EPSILON) return true;
  }
  return false;
}

/**
 * Transverse spans of the new end's material within the host length. Between edge extrema, vertices
 * and the crossings of the axial limits, material intersects the axial strip for the entire span or none of it.
 */
export function steelEndFootprint(loops: readonly Outline[], projection: EndProjection): readonly Span[] {
  const segments = loops.flat();
  const edges = segments.flatMap(segment => criticalPositions(segment, projection)).sort((a, b) => a - b);
  const footprint: Span[] = [];
  for (let index = 1; index < edges.length; index += 1) {
    const low = edges[index - 1], high = edges[index];
    if (high - low <= GEOMETRY_EPSILON || !hasMaterial(segments, projection, (low + high) / 2)) continue;
    const last = footprint.at(-1);
    if (last !== undefined && low - last[1] <= GEOMETRY_EPSILON) footprint[footprint.length - 1] = [last[0], high];
    else footprint.push([low, high]);
  }
  return footprint;
}
