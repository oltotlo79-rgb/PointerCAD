import { MAX_PATTERN_COUNT } from '../../../part/createPartDocument.js';
import { FULL_TURN_EPSILON } from '../../../sketch/intersectionMath.js';
import { SKETCH_TOLERANCE_MM } from '../../../sketch/vec3.js';
import type { SteelProfilePoint, SteelProfileSegment } from '../../standard/steelSectionProfiles.js';

export interface MeasuredRibbedPulley {
  readonly outsideDiameter: number;
  readonly boreDiameter: number;
  readonly grooveCount: number;
  readonly groovePitch: number;
  readonly includedAngleDegrees: number;
  readonly crestRadius: number;
  readonly rootRadius: number;
  readonly endOffset: number;
}

interface SectionDimensions {
  readonly outer: number;
  readonly bore: number;
  readonly trough: number;
  readonly axialEdge: number;
  readonly halfAngle: number;
}

type Arc = Extract<SteelProfileSegment, { kind: 'arc' }>;

/** A measured rim with tangent crowns and roots, and flat end lands. */
export function measuredRibbedDimensions(rim: MeasuredRibbedPulley): SectionDimensions | null {
  const { outsideDiameter, boreDiameter, grooveCount, groovePitch, includedAngleDegrees, crestRadius, rootRadius, endOffset } = rim;
  if (![outsideDiameter, boreDiameter, groovePitch, includedAngleDegrees, crestRadius, rootRadius, endOffset]
    .every((value) => Number.isFinite(value) && value > 0) || includedAngleDegrees >= 180) return null;
  if (!Number.isInteger(grooveCount) || grooveCount < 1 || grooveCount > MAX_PATTERN_COUNT) return null;
  const halfAngle = includedAngleDegrees * Math.PI / 360;
  const sharpPeakToValley = groovePitch / (2 * Math.tan(halfAngle));
  const radiusSum = crestRadius + rootRadius;
  const trimmedFlank = groovePitch / 2 - radiusSum * Math.cos(halfAngle);
  const depth = sharpPeakToValley - radiusSum * (1 / Math.sin(halfAngle) - 1);
  const outer = outsideDiameter / 2;
  const bore = boreDiameter / 2;
  const axialEdge = endOffset + (grooveCount - 1) * groovePitch / 2;
  const trough = outer - depth;
  const tolerance = Math.max(SKETCH_TOLERANCE_MM, Math.max(outer, axialEdge) * Number.EPSILON * 64);
  const crownArc = Math.PI / 2 - halfAngle;
  const arcChord = 2 * Math.min(crestRadius, rootRadius) * Math.sin(crownArc / 2);
  if (!Number.isFinite(2 * axialEdge) || !Number.isFinite(depth) || crownArc <= FULL_TURN_EPSILON
    || Math.min(trimmedFlank, depth, trough - bore, bore, endOffset - groovePitch / 2, arcChord,
      crestRadius, rootRadius) <= tolerance) return null;
  return { outer, bore, trough, axialEdge, halfAngle };
}

function line(segments: SteelProfileSegment[], from: SteelProfilePoint, to: SteelProfilePoint): void {
  if (from[0] !== to[0] || from[1] !== to[1]) segments.push({ kind: 'line', from, to });
}

function pointOn([radius, axial]: SteelProfilePoint, turnRadius: number, angle: number): SteelProfilePoint {
  return [radius + turnRadius * Math.cos(angle), axial + turnRadius * Math.sin(angle)];
}

function arc(center: SteelProfilePoint, radius: number, startAngle: number, endAngle: number): Arc {
  return { kind: 'arc', center, radius, startAngle, endAngle,
    from: pointOn(center, radius, startAngle), to: pointOn(center, radius, endAngle) };
}

function appendGroovedFace(segments: SteelProfileSegment[], rim: MeasuredRibbedPulley,
  dims: SectionDimensions): SteelProfilePoint {
  const start = -rim.grooveCount * rim.groovePitch / 2;
  const crownAngle = Math.PI / 2 - dims.halfAngle;
  let cursor: SteelProfilePoint = [dims.outer, -dims.axialEdge];
  for (let index = 0; index <= rim.grooveCount; index += 1) {
    const axial = start + index * rim.groovePitch;
    const crown = arc([dims.outer - rim.crestRadius, axial], rim.crestRadius,
      index === 0 ? 0 : -crownAngle, index === rim.grooveCount ? 0 : crownAngle);
    line(segments, cursor, crown.from);
    segments.push(crown);
    cursor = crown.to;
    if (index === rim.grooveCount) continue;
    const root = arc([dims.trough + rim.rootRadius, axial + rim.groovePitch / 2], rim.rootRadius,
      -Math.PI + crownAngle, -Math.PI - crownAngle);
    line(segments, cursor, root.from);
    segments.push(root);
    cursor = root.to;
  }
  return cursor;
}

export function measuredRibbedSection(rim: MeasuredRibbedPulley): readonly SteelProfileSegment[] | null {
  const dims = measuredRibbedDimensions(rim);
  if (dims === null) return null;
  const nearBore: SteelProfilePoint = [dims.bore, -dims.axialEdge];
  const farBore: SteelProfilePoint = [dims.bore, dims.axialEdge];
  const farCrown: SteelProfilePoint = [dims.outer, dims.axialEdge];
  const segments: SteelProfileSegment[] = [];
  line(segments, nearBore, [dims.outer, -dims.axialEdge]);
  const endCrown = appendGroovedFace(segments, rim, dims);
  line(segments, endCrown, farCrown);
  line(segments, farCrown, farBore);
  line(segments, farBore, nearBore);
  return segments;
}
