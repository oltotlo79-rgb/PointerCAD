import {
  addVec3, distanceVec3, dotVec3, normalizeVec3, placedFrameMembers, scaleVec3, subVec3, withinMagnitude,
  type AssemblyDocument, type FrameLine, type Vec3,
} from '@pointercad/model';

type Host = ReturnType<typeof placedFrameMembers>[number];
type Placements = Parameters<typeof placedFrameMembers>[1];
const ANGLE_TOLERANCE = 1e-6;
const POSITION_TOLERANCE_MM = 0.01;
const FAMILY = 't-slot-frame-series';

export function slottedPlacementHosts(document: AssemblyDocument, placements: Placements): readonly Host[] {
  const allowed = new Set(document.components.filter(({ source }) => source.kind === 'standardPart'
    && source.catalog === 'catalogItem' && source.options.family === FAMILY
    && (source.options.startMiter ?? 'none') === 'none' && (source.options.endMiter ?? 'none') === 'none')
    .map(({ id }) => id));
  return placedFrameMembers(document, placements).filter(({ componentId, slotSpec }) =>
    allowed.has(componentId) && slotSpec !== null);
}

function hostSetback(host: Host, contact: Vec3, away: Vec3): number | null {
  const spine = subVec3(host.end, host.start);
  const axis = normalizeVec3(spine);
  if (!withinMagnitude(dotVec3(axis, away), ANGLE_TOLERANCE)) return null;
  const faceX = dotVec3(host.xAxis, away);
  const faceY = dotVec3(host.yAxis, away);
  const alignedX = withinMagnitude(Math.abs(faceX) - 1, ANGLE_TOLERANCE);
  if (!alignedX && !withinMagnitude(Math.abs(faceY) - 1, ANGLE_TOLERANCE)) return null;
  const { minX, minY, maxX, maxY } = host.bounds;
  const center = addVec3(host.start,
    addVec3(scaleVec3(host.xAxis, (minX + maxX) / 2), scaleVec3(host.yAxis, (minY + maxY) / 2)));
  const along = dotVec3(subVec3(contact, center), axis);
  if (along < -POSITION_TOLERANCE_MM || along > dotVec3(spine, axis) + POSITION_TOLERANCE_MM
    || !withinMagnitude(distanceVec3(addVec3(center, scaleVec3(axis, along)), contact), POSITION_TOLERANCE_MM)) return null;
  return (alignedX ? maxX - minX : maxY - minY) / 2;
}

export function seatOnPlacedSlottedMembers(line: FrameLine, hosts: readonly Host[], startExtension: number, endExtension: number) {
  const axis = normalizeVec3(subVec3(line.end, line.start));
  const firstSeat = (point: Vec3, away: Vec3): number | null => {
    for (const host of hosts) {
      const setback = hostSetback(host, point, away);
      if (setback !== null) return setback;
    }
    return null;
  };
  const start = firstSeat(line.start, axis);
  const end = firstSeat(line.end, scaleVec3(axis, -1));
  return { startSeated: start !== null, endSeated: end !== null,
    startExtension: start === null ? startExtension : -start,
    endExtension: end === null ? endExtension : -end };
}
