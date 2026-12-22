import { magnitudeAtLeast } from '../../../numericTolerance.js';
import type { SteelProfilePoint, SteelProfileSegment } from '../../standard/steelSectionProfiles.js';

/** Dimensions of the sharp reference section, before the two specified tangent rounds. */
export interface AnnularPulleyGroove {
  readonly openingWidth: number;
  readonly depth: number;
  readonly includedAngleDegrees: number;
  readonly mouthRadius: number;
  readonly rootRadius: number;
}

export interface AnnularPulleyRim {
  readonly outsideDiameter: number;
  readonly boreDiameter: number;
  readonly faceWidth: number;
  readonly grooveCount: number;
  /** Radius of the outer rim at each axial end. */
  readonly edgeRadius: number;
  /** A single groove has no spacing. */
  readonly groovePitch: number | null;
  readonly groove: AnnularPulleyGroove;
}

interface Vertex {
  readonly point: SteelProfilePoint;
  readonly radius: number;
}

interface Corner {
  readonly incoming: SteelProfilePoint;
  readonly outgoing: SteelProfilePoint;
  readonly trim: number;
  readonly arc: Extract<SteelProfileSegment, { kind: 'arc' }> | null;
}

const FULL_TURN = 2 * Math.PI;
const sharp = (radial: number, axial: number): Vertex => ({ point: [radial, axial], radius: 0 });
const length = ([x, y]: SteelProfilePoint): number => Math.hypot(x, y);
const delta = (from: SteelProfilePoint, to: SteelProfilePoint): SteelProfilePoint => [to[0] - from[0], to[1] - from[1]];
const plusScaled = (p: SteelProfilePoint, v: SteelProfilePoint, scale: number): SteelProfilePoint =>
  [p[0] + v[0] * scale, p[1] + v[1] * scale];

/** Convert a verified classical-V datum section to a reference section at the outside diameter. */
export function classicalPulleyReferenceGroove(datumWidth: number, landAboveDatum: number, depthBelowDatum: number,
  rounding: Pick<AnnularPulleyGroove, 'includedAngleDegrees' | 'mouthRadius' | 'rootRadius'>): AnnularPulleyGroove | null {
  const angle = rounding.includedAngleDegrees;
  if (![datumWidth, landAboveDatum, depthBelowDatum, angle].every((v) => Number.isFinite(v) && v > 0)
      || angle >= 180) return null;
  return {
    ...rounding,
    openingWidth: datumWidth + 2 * landAboveDatum * Math.tan(angle * Math.PI / 360),
    depth: landAboveDatum + depthBelowDatum,
  };
}

/** Compute a tangent fillet in the radial/axial section, respecting the traversal direction. */
function corner(previous: Vertex, vertex: Vertex, next: Vertex): Corner | null {
  const { point, radius } = vertex;
  if (radius === 0) return { incoming: point, outgoing: point, trim: 0, arc: null };
  const a = delta(point, previous.point);
  const b = delta(point, next.point);
  const lenA = length(a);
  const lenB = length(b);
  if (lenA === 0 || lenB === 0) return null;
  const u: SteelProfilePoint = [a[0] / lenA, a[1] / lenA];
  const v: SteelProfilePoint = [b[0] / lenB, b[1] / lenB];
  const half = Math.acos(Math.min(1, Math.max(-1, u[0] * v[0] + u[1] * v[1]))) / 2;
  if (!(half > 0 && half < Math.PI / 2)) return null;
  const trim = radius / Math.tan(half);
  const incoming = plusScaled(point, u, trim);
  const outgoing = plusScaled(point, v, trim);
  const bisector: SteelProfilePoint = [u[0] + v[0], u[1] + v[1]];
  const center = plusScaled(point, bisector, radius / (Math.sin(half) * length(bisector)));
  const from = delta(center, incoming);
  const to = delta(center, outgoing);
  const startAngle = Math.atan2(from[1], from[0]);
  const rawEnd = Math.atan2(to[1], to[0]);
  const turn = u[1] * v[0] - u[0] * v[1];
  const forward = (rawEnd - startAngle + FULL_TURN) % FULL_TURN;
  const endAngle = startAngle + (turn > 0 ? forward : forward - FULL_TURN);
  if (!Number.isFinite(trim) || magnitudeAtLeast(endAngle - startAngle, Math.PI) || endAngle === startAngle) return null;
  return { incoming, outgoing, trim, arc: { kind: 'arc', from: incoming, to: outgoing, center, radius, startAngle, endAngle } };
}

/** Axial position of a groove centre, measured from the middle of the face width. */
function grooveCenter(rim: Pick<AnnularPulleyRim, 'grooveCount' | 'groovePitch'>, index: number): number {
  const pitch = rim.groovePitch ?? 0;
  return index * pitch - (rim.grooveCount - 1) * pitch / 2;
}

/**
 * The groove that carries a single belt: the middle one, or with an even count the one next to the middle on the +Z side.
 * Every single-belt wheel reads the choice from here.
 */
export function singleBeltGrooveCenter(rim: Pick<AnnularPulleyRim, 'grooveCount' | 'groovePitch'>): number {
  return grooveCenter(rim, Math.floor(rim.grooveCount / 2));
}

function outlineVertices(rim: AnnularPulleyRim): readonly Vertex[] | null {
  const { boreDiameter, edgeRadius, faceWidth, grooveCount, groovePitch, groove, outsideDiameter } = rim;
  const { openingWidth, depth, includedAngleDegrees, mouthRadius, rootRadius } = groove;
  if (!Number.isSafeInteger(grooveCount) || grooveCount < 1
    || ![outsideDiameter, boreDiameter, faceWidth, openingWidth, depth, includedAngleDegrees]
      .every((v) => Number.isFinite(v) && v > 0)
    || ![edgeRadius, mouthRadius, rootRadius].every((v) => Number.isFinite(v) && v >= 0)
    || includedAngleDegrees >= 180) return null;
  if (grooveCount === 1 ? groovePitch !== null
    : groovePitch === null || !Number.isFinite(groovePitch) || groovePitch <= openingWidth) return null;

  const outer = outsideDiameter / 2;
  const root = outer - depth;
  const bore = boreDiameter / 2;
  const axialEdge = faceWidth / 2;
  const topHalf = openingWidth / 2;
  const bottomHalf = topHalf - depth * Math.tan(includedAngleDegrees * Math.PI / 360);
  const pitch = groovePitch ?? 0;
  const endCenters = (grooveCount - 1) * pitch / 2;
  if (!(root > bore && bottomHalf > 0 && endCenters + topHalf < axialEdge)) return null;

  const vertices: Vertex[] = [sharp(bore, -axialEdge), { point: [outer, -axialEdge], radius: edgeRadius }];
  for (let index = 0; index < grooveCount; index += 1) {
    const center = grooveCenter(rim, index);
    vertices.push(
      { point: [outer, center - topHalf], radius: mouthRadius },
      { point: [root, center - bottomHalf], radius: rootRadius },
      { point: [root, center + bottomHalf], radius: rootRadius },
      { point: [outer, center + topHalf], radius: mouthRadius },
    );
  }
  return [...vertices, { point: [outer, axialEdge], radius: edgeRadius }, sharp(bore, axialEdge)];
}

/** Closed XZ rim profile. The first coordinate is radius and the second is axial distance. */
export function annularPulleySection(rim: AnnularPulleyRim): readonly SteelProfileSegment[] | null {
  const vertices = outlineVertices(rim);
  if (vertices === null) return null;
  const count = vertices.length;
  const corners: Corner[] = [];
  for (let index = 0; index < count; index += 1) {
    const fillet = corner(vertices[(index + count - 1) % count], vertices[index], vertices[(index + 1) % count]);
    if (fillet === null) return null;
    corners.push(fillet);
  }

  const segments: SteelProfileSegment[] = [];
  for (let index = 0; index < count; index += 1) {
    const next = (index + 1) % count;
    const current = corners[index];
    const following = corners[next];
    const edge = length(delta(vertices[index].point, vertices[next].point));
    if (edge - current.trim - following.trim <= edge * Number.EPSILON * 64) return null;
    if (current.arc !== null) segments.push(current.arc);
    segments.push({ kind: 'line', from: current.outgoing, to: following.incoming });
  }
  return segments;
}
