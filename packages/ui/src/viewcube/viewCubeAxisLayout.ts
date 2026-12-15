import { VIEW_CUBE_CAMERA_DISTANCE, VIEW_CUBE_FIELD_OF_VIEW } from './viewCubeCamera.js';

export type AxisPoint = readonly [x: number, y: number];
interface AxisLabelBounds {
  readonly left: number;
  readonly right: number;
  readonly bottom: number;
  readonly top: number;
}

export const VIEW_CUBE_AXIS_EXTENT = VIEW_CUBE_CAMERA_DISTANCE * Math.tan(VIEW_CUBE_FIELD_OF_VIEW * Math.PI / 360);
export const AXIS_LABEL_SCALE = 0.56;
const AXIS_LABEL_HALF = AXIS_LABEL_SCALE / (2 * VIEW_CUBE_AXIS_EXTENT);
const HALF_STROKE = 0.036 / VIEW_CUBE_AXIS_EXTENT;
const ARROW_HALF_WIDTH = HALF_STROKE * 1.45;
const PICK_CUBE_RADIUS = Math.sqrt(3); // The unchanged 2 × 2 × 2 pick box.
const PICK_RADIUS = PICK_CUBE_RADIUS * VIEW_CUBE_CAMERA_DISTANCE
  / (Math.sqrt(VIEW_CUBE_CAMERA_DISTANCE ** 2 - PICK_CUBE_RADIUS ** 2) * VIEW_CUBE_AXIS_EXTENT) + 0.008;
const EDGE = 0.984;
const EDGE_RADIUS = 1.025;
const GAP = 0.016;
// Covers the proportional Home button and its CSS focus outline, including a narrow pane.
const HOME: AxisLabelBounds = { left: -1, right: -0.35, bottom: 0.24, top: 1 };
const FALLBACK = [0, -Math.PI / 2, Math.PI / 2] as const;
const RING_SEGMENTS = 12;
const RING_VERTICES = RING_SEGMENTS * 6;
export const AXIS_VERTICES = RING_VERTICES + RING_SEGMENTS * 3;

type AxisMarker =
  | { readonly kind: 'arrow'; readonly direction: AxisPoint }
  | { readonly kind: 'toward' | 'away' };

export interface AxisProjection {
  readonly anchorAngle: number;
  readonly marker: AxisMarker;
}

/** View coordinates: the camera looks down -Z; +Z is toward the viewer. */
export function projectViewCubeAxis([x, y, z]: readonly [number, number, number], index: number,
  sizeCssPixels: number): AxisProjection {
  const planar = Math.hypot(x, y);
  const extent = VIEW_CUBE_AXIS_EXTENT * (1 - z / VIEW_CUBE_CAMERA_DISTANCE);
  // Resolve projective ambiguity below one CSS pixel. A tiny pane cannot turn a visible oblique axis into a depth mark.
  const threshold = Math.min(2 / Math.max(1, sizeCssPixels), 0.035);
  if (planar <= extent * threshold) {
    return { anchorAngle: Math.PI / 2 + index * Math.PI * 2 / 3, marker: { kind: z > 0 ? 'toward' : 'away' } };
  }
  return { anchorAngle: Math.atan2(y, x), marker: { kind: 'arrow', direction: [x / planar, y / planar] } };
}

interface AxisPlacement {
  readonly center: AxisPoint;
  readonly vertices: readonly AxisPoint[];
  readonly bounds: AxisLabelBounds;
}

function square([x, y]: AxisPoint, half: number): AxisLabelBounds {
  return { left: x - half, right: x + half, bottom: y - half, top: y + half };
}

function overlaps(a: AxisLabelBounds, b: AxisLabelBounds): boolean {
  return a.left < b.right && a.right > b.left && a.bottom < b.top && a.top > b.bottom;
}

function cornerFits(x: number, y: number): boolean {
  // The canvas border radius is 18% of its edge, or 0.36 in normalized coordinates.
  return Math.hypot(Math.max(0, Math.abs(x) - 0.64), Math.max(0, Math.abs(y) - 0.64)) < 0.36;
}

function safeFrame(bounds: AxisLabelBounds): boolean {
  return bounds.left >= -EDGE && bounds.right <= EDGE && bounds.bottom >= -EDGE && bounds.top <= EDGE
    && cornerFits(bounds.left, bounds.bottom) && cornerFits(bounds.left, bounds.top)
    && cornerFits(bounds.right, bounds.bottom) && cornerFits(bounds.right, bounds.top);
}

function directionalArrow(center: AxisPoint, [x, y]: AxisPoint, halfLength: number): readonly AxisPoint[] {
  const capLength = Math.min(halfLength, ARROW_HALF_WIDTH * 1.5);
  const head = halfLength - capLength;
  const at = (along: number, across: number): AxisPoint =>
    [center[0] + x * along - y * across, center[1] + y * along + x * across];
  const tailLeft = at(-halfLength, HALF_STROKE), tailRight = at(-halfLength, -HALF_STROKE);
  const headLeft = at(head, HALF_STROKE), headRight = at(head, -HALF_STROKE);
  return [tailLeft, tailRight, headRight, tailLeft, headRight, headLeft,
    at(head, ARROW_HALF_WIDTH), at(head, -ARROW_HALF_WIDTH), at(halfLength, 0)];
}

function crossStroke(center: AxisPoint, reach: number, halfWidth: number, ySign: number): readonly AxisPoint[] {
  const at = (along: number, across: number): AxisPoint => [
    center[0] + (along - across) * Math.SQRT1_2, center[1] + ySign * (along + across) * Math.SQRT1_2,
  ];
  const a = at(-reach, halfWidth), b = at(-reach, -halfWidth);
  const c = at(reach, -halfWidth), d = at(reach, halfWidth);
  return [a, b, c, a, c, d];
}

function depthSymbol(center: AxisPoint, toward: boolean, outer: number): readonly AxisPoint[] {
  const inner = outer - HALF_STROKE;
  const at = (segment: number, radius: number): AxisPoint => {
    const angle = segment * 2 * Math.PI / RING_SEGMENTS;
    return [center[0] + Math.cos(angle) * radius, center[1] + Math.sin(angle) * radius];
  };
  const ring: AxisPoint[] = [], mark: AxisPoint[] = [];
  for (let segment = 0; segment < RING_SEGMENTS; segment += 1) {
    const a = at(segment, outer), b = at(segment, inner);
    const c = at(segment + 1, inner), d = at(segment + 1, outer);
    ring.push(a, b, c, a, c, d);
    if (toward) mark.push(center, at(segment, inner * 0.46), at(segment + 1, inner * 0.46));
  }
  if (!toward) {
    mark.push(...crossStroke(center, inner * 0.75, inner * 0.22, 1),
      ...crossStroke(center, inner * 0.75, inner * 0.22, -1));
  }
  return [...ring, ...mark];
}

function placement(marker: AxisMarker, angle: number): AxisPlacement {
  const x = Math.cos(angle), y = Math.sin(angle);
  const greatest = Math.max(Math.abs(x), Math.abs(y));
  const radius = Math.min(EDGE_RADIUS, (EDGE - AXIS_LABEL_HALF - GAP / 2) / greatest);
  // Stop the leader inside the clear band before the label's entire square, not just before its text.
  const inner = radius - (AXIS_LABEL_HALF + GAP) / greatest;
  const leaderRadius = (inner + PICK_RADIUS) / 2;
  const room = (inner - PICK_RADIUS) * greatest / 2;
  const center: AxisPoint = [x * radius, y * radius];
  const leaderCenter: AxisPoint = [x * leaderRadius, y * leaderRadius];
  const vertices = marker.kind === 'arrow'
    ? directionalArrow(leaderCenter, marker.direction, Math.min(0.061, Math.sqrt(room ** 2 - ARROW_HALF_WIDTH ** 2)))
    : depthSymbol(leaderCenter, marker.kind === 'toward', Math.min(room, 0.056));
  const label = square(center, AXIS_LABEL_HALF);
  const bounds = { left: Math.min(label.left, ...vertices.map(point => point[0])) - GAP / 2,
    right: Math.max(label.right, ...vertices.map(point => point[0])) + GAP / 2,
    bottom: Math.min(label.bottom, ...vertices.map(point => point[1])) - GAP / 2,
    top: Math.max(label.top, ...vertices.map(point => point[1])) + GAP / 2 };
  return { center, vertices, bounds };
}

function candidates({ anchorAngle, marker }: AxisProjection): readonly AxisPlacement[] {
  const angles = [anchorAngle];
  for (let step = 1; step <= 12; step += 1) {
    const offset = step * Math.PI / 12;
    angles.push(anchorAngle - offset, anchorAngle + offset);
  }
  return angles.map(angle => placement(marker, angle))
    .filter(slot => safeFrame(slot.bounds) && !overlaps(slot.bounds, HOME));
}

/** Translate a crowded marker without rotating its positive-axis arrow. */
export function layoutViewCubeAxes(projections: readonly AxisProjection[]): readonly AxisPlacement[] {
  const choices = projections.map(candidates);
  const placed: AxisPlacement[] = [];
  for (const options of choices) {
    const free = options.find(next => placed.every(previous => !overlaps(next.bounds, previous.bounds)));
    if (free === undefined) return FALLBACK.map((angle, index) => placement(projections[index].marker, angle));
    placed.push(free);
  }
  return placed;
}
