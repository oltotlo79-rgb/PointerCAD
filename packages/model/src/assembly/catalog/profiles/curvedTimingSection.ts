import { expressionValueFromNumber } from '@pointercad/expression';

import type { PartDocument, ThreadRepresentation } from '../../../part/types.js';
import { withName } from '../../standard/partPrimitives.js';
import { buildProfileSection } from '../../standard/profileExtrusion.js';
import type { SteelProfilePoint, SteelProfileSegment } from '../../standard/steelSectionProfiles.js';

interface CurvedGrooveDimensions {
  readonly toothCount: number;
  readonly outsideDiameter: number;
  readonly faceWidth: number;
  readonly boreDiameter: number;
  readonly grooveRadius: number;
  readonly entranceRadius: number;
  readonly centerDepth: number;
  readonly centerOffset: number;
  readonly flankDegrees: number;
}

const dot = (a: SteelProfilePoint, b: SteelProfilePoint): number => a[0] * b[0] + a[1] * b[1];

function shortestArc(from: SteelProfilePoint, to: SteelProfilePoint, center: SteelProfilePoint, radius: number): SteelProfileSegment {
  const startAngle = Math.atan2(from[1] - center[1], from[0] - center[0]);
  const end = Math.atan2(to[1] - center[1], to[0] - center[0]);
  const change = Math.atan2(Math.sin(end - startAngle), Math.cos(end - startAngle));
  return { kind: 'arc', from, to, center, radius, startAngle, endAngle: startAngle + change };
}

/** JIS B 1857-2 Table 3. Local coordinates run laterally and inward from the OD tangent. */
function halfGroove(dims: CurvedGrooveDimensions, outerRadius: number) {
  const { grooveRadius, entranceRadius, centerDepth, centerOffset, flankDegrees, boreDiameter } = dims;
  if (!(outerRadius > entranceRadius && grooveRadius > centerOffset && centerOffset >= 0
    && entranceRadius > 0 && boreDiameter > 0 && flankDegrees > 0 && flankDegrees < 90)) return null;
  const angle = flankDegrees * Math.PI / 180;
  const normal: SteelProfilePoint = [Math.cos(angle), Math.sin(angle)];
  const along: SteelProfilePoint = [normal[1], -normal[0]];
  const center: SteelProfilePoint = [centerOffset, centerDepth];
  const flank: SteelProfilePoint = [centerOffset + normal[0] * grooveRadius, centerDepth + normal[1] * grooveRadius];
  const signedOffset = dot(normal, center) + grooveRadius + entranceRadius - normal[1] * outerRadius;
  const centerRadius = outerRadius - entranceRadius;
  const runSquared = centerRadius ** 2 - signedOffset ** 2;
  if (!(runSquared > 0)) return null;
  const run = Math.sqrt(runSquared);
  const entranceCenter: SteelProfilePoint = [normal[0] * signedOffset + along[0] * run,
    outerRadius + normal[1] * signedOffset + along[1] * run];
  const entrance: SteelProfilePoint = [entranceCenter[0] - normal[0] * entranceRadius,
    entranceCenter[1] - normal[1] * entranceRadius];
  const scale = outerRadius / centerRadius;
  const outer: SteelProfilePoint = [entranceCenter[0] * scale, outerRadius + (entranceCenter[1] - outerRadius) * scale];
  const bottomDepth = centerDepth + Math.sqrt(grooveRadius ** 2 - centerOffset ** 2);
  const reach = dot(along, [entrance[0] - flank[0], entrance[1] - flank[1]]);
  if (!(bottomDepth > 0 && reach >= 0 && outer[0] > 0 && centerDepth + grooveRadius < outerRadius - boreDiameter / 2)) return null;
  return { center, flank, entranceCenter, entrance, outer, bottomDepth };
}

function grooveOutline(dims: CurvedGrooveDimensions): readonly SteelProfileSegment[] | null {
  const { toothCount, grooveRadius, entranceRadius } = dims;
  const radius = dims.outsideDiameter / 2;
  const half = halfGroove(dims, radius);
  if (half === null || !Number.isInteger(toothCount) || toothCount < 1) return null;
  const spacing = 2 * Math.PI / toothCount;
  const opening = Math.atan2(half.outer[0], radius - half.outer[1]);
  if (!(opening * 2 < spacing)) return null;
  const outer: SteelProfileSegment[] = [];
  for (let tooth = 0; tooth < toothCount; tooth += 1) {
    const rotation = spacing * tooth;
    const sine = Math.sin(rotation), cosine = Math.cos(rotation);
    const point = ([side, depth]: SteelProfilePoint, sign: number): SteelProfilePoint =>
      [(radius - depth) * cosine - sign * side * sine, (radius - depth) * sine + sign * side * cosine];
    const bottom = point([0, half.bottomDepth], 1);
    const before = point(half.outer, -1), after = point(half.outer, 1);
    const leftFlank = point(half.flank, -1), leftEntrance = point(half.entrance, -1);
    const rightFlank = point(half.flank, 1), rightEntrance = point(half.entrance, 1);
    const startAngle = rotation + opening, endAngle = rotation + spacing - opening;
    outer.push(
      shortestArc(before, leftEntrance, point(half.entranceCenter, -1), entranceRadius),
      { kind: 'line', from: leftEntrance, to: leftFlank },
      shortestArc(leftFlank, bottom, point(half.center, -1), grooveRadius),
      shortestArc(bottom, rightFlank, point(half.center, 1), grooveRadius),
      { kind: 'line', from: rightFlank, to: rightEntrance },
      shortestArc(rightEntrance, after, point(half.entranceCenter, 1), entranceRadius),
      { kind: 'arc', from: after, to: [radius * Math.cos(endAngle), radius * Math.sin(endAngle)],
        center: [0, 0], radius, startAngle, endAngle },
    );
  }
  return outer;
}

/** 原点を中心とする円の輪(半円の弧 2 つ)。 */
function circleLoop(radius: number): readonly SteelProfileSegment[] {
  const first: SteelProfilePoint = [radius, 0], second: SteelProfilePoint = [-radius, 0];
  return [{ kind: 'arc', from: first, to: second, center: [0, 0], radius, startAngle: 0, endAngle: Math.PI },
    { kind: 'arc', from: second, to: first, center: [0, 0], radius, startAngle: Math.PI, endAngle: 2 * Math.PI }];
}

/**
 * 形を作る。`representation` が省いた形(X-15g)の時は、外形の輪を外径の円にする(溝を描かない。穴・面の幅・置き方は同じ)。
 * 形が成り立つかは、どちらの形でも溝の寸法で確かめる。
 */
export function buildCurvedTimingPulley(dims: CurvedGrooveDimensions, name: string,
  representation: ThreadRepresentation = 'modeled'): PartDocument | null {
  const outline = grooveOutline(dims);
  if (outline === null || !Number.isFinite(dims.faceWidth) || dims.faceWidth <= 0) return null;
  const segments = representation === 'simplified' ? circleLoop(dims.outsideDiameter / 2) : outline;
  const document = buildProfileSection({ segments, holes: [circleLoop(dims.boreDiameter / 2)] },
    expressionValueFromNumber(dims.faceWidth));
  return withName({ ...document, solids: document.solids.map((feature, index) => {
    if (feature.kind === 'extrude') return index === 0 ? { ...feature, symmetric: true }
      : { ...feature, symmetric: true, distance: expressionValueFromNumber(dims.faceWidth * 2) };
    return feature.kind === 'boolean' && feature.operation === 'subtract' ? { ...feature, requireRemoval: true } : feature;
  }) }, name);
}

/** 省いた形(X-15g)の体積(mm³): (外径の円 − 穴) × 面の幅。溝の形が成り立たない時は null(省いた形も作らない)。 */
export function curvedTimingPulleyEnvelopeVolume(dims: CurvedGrooveDimensions): number | null {
  if (grooveOutline(dims) === null || !Number.isFinite(dims.faceWidth) || dims.faceWidth <= 0) return null;
  return Math.PI * ((dims.outsideDiameter / 2) ** 2 - (dims.boreDiameter / 2) ** 2) * dims.faceWidth;
}
