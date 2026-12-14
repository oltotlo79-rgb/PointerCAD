import type { SteelProfilePoint, SteelProfileSegment } from '../standard/steelSectionProfiles.js';
import type { DriveToothShape } from './driveShapeTypes.js';

function mirrored(point: SteelProfilePoint): SteelProfilePoint {
  return [-point[0], point[1]];
}

function arc(from: SteelProfilePoint, to: SteelProfilePoint, center: SteelProfilePoint, radius: number): SteelProfileSegment {
  const startAngle = Math.atan2(from[1] - center[1], from[0] - center[0]);
  const finish = Math.atan2(to[1] - center[1], to[0] - center[0]);
  const endAngle = startAngle + Math.atan2(Math.sin(finish - startAngle), Math.cos(finish - startAngle));
  return { kind: 'arc', from, to, center, radius, startAngle, endAngle };
}

/** Tangent root and tip fillets of the JIS B 1856 trapezoid. The tabulated S is the flank span at the land. */
export function roundedTimingTooth(baseWidth: number, height: number, includedAngle: number, rootRadius: number,
  tipRadius: number): DriveToothShape | null {
  const halfWidth = baseWidth / 2;
  const slope = Math.tan(includedAngle * Math.PI / 360);
  const normalLength = Math.hypot(1, slope);
  const rootCenter: SteelProfilePoint = [halfWidth - slope * rootRadius + rootRadius * normalLength, rootRadius];
  const tipCenter: SteelProfilePoint = [halfWidth - slope * (height - tipRadius) - tipRadius * normalLength, height - tipRadius];
  const land: SteelProfilePoint = [rootCenter[0], 0];
  const rootTangent: SteelProfilePoint = [rootCenter[0] - rootRadius / normalLength, rootCenter[1] - rootRadius * slope / normalLength];
  const tipTangent: SteelProfilePoint = [tipCenter[0] + tipRadius / normalLength, tipCenter[1] + tipRadius * slope / normalLength];
  const tip: SteelProfilePoint = [tipCenter[0], height];
  if (!(rootRadius > 0 && tipRadius > 0 && tip[0] > 0 && rootTangent[1] < tipTangent[1])) return null;
  return { type: 'outline', segments: [
    arc(mirrored(land), mirrored(rootTangent), mirrored(rootCenter), rootRadius),
    { kind: 'line', from: mirrored(rootTangent), to: mirrored(tipTangent) },
    arc(mirrored(tipTangent), mirrored(tip), mirrored(tipCenter), tipRadius),
    { kind: 'line', from: mirrored(tip), to: tip },
    arc(tip, tipTangent, tipCenter, tipRadius),
    { kind: 'line', from: tipTangent, to: rootTangent },
    arc(rootTangent, land, rootCenter, rootRadius),
  ] };
}

/** Symmetric H belt, JIS B 1857-1 Table 2. The two tooth arcs share their crown point. */
export function curvedTimingTooth(offset: number, depth: number, crownRadius: number, rootRadius: number): DriveToothShape | null {
  const vertical = rootRadius - depth;
  const distance = crownRadius + rootRadius;
  if (!(offset >= 0 && offset < crownRadius && crownRadius > 0 && rootRadius > 0 && vertical > -distance && vertical < distance)) return null;
  const horizontal = Math.sqrt(distance ** 2 - vertical ** 2);
  const crownCenter: SteelProfilePoint = [-offset, depth];
  const rootCenter: SteelProfilePoint = [horizontal - offset, rootRadius];
  const land: SteelProfilePoint = [rootCenter[0], 0];
  const tangent: SteelProfilePoint = [crownCenter[0] + crownRadius * horizontal / distance,
    depth + crownRadius * vertical / distance];
  const crest: SteelProfilePoint = [0, depth + Math.sqrt(crownRadius ** 2 - offset ** 2)];
  if (!(tangent[0] > 0 && tangent[1] > 0)) return null;
  return { type: 'outline', segments: [
    arc(mirrored(land), mirrored(tangent), mirrored(rootCenter), rootRadius),
    arc(mirrored(tangent), crest, mirrored(crownCenter), crownRadius),
    arc(crest, tangent, crownCenter, crownRadius),
    arc(tangent, land, rootCenter, rootRadius),
  ] };
}
