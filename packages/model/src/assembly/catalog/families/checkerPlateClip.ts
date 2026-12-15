/** A circular-arc tread section clipped to the rectangular plate boundary. */
interface ClipRectangle {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

interface LensSection {
  readonly radius: number;
  readonly width: number;
  readonly angle: number;
}

interface Circle {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

interface SectionBoundary {
  readonly y: number;
  readonly circle?: Circle;
  readonly sign?: -1 | 1;
}

interface SectionArea {
  readonly areaMm2: number;
  readonly roundingAllowanceMm2: number;
  readonly maximumGapMm: number;
}

function circleReach(radius: number, distance: number): number {
  const absolute = Math.abs(distance);
  return Math.sqrt(Math.max(0, (radius - absolute) * (radius + absolute)));
}

function circleBoundary(circle: Circle, x: number, sign: -1 | 1): SectionBoundary {
  return { y: circle.y + sign * circleReach(circle.radius, x - circle.x), circle, sign };
}

/** The circular segment primitive, centered on the circle, and clamped against endpoints. */
function circlePrimitive(circle: Circle, x: number): number {
  const { radius } = circle;
  const local = Math.min(radius, Math.max(-radius, x - circle.x));
  return (local * circleReach(radius, local) + radius ** 2 * Math.asin(local / radius)) / 2;
}

function integral(boundary: SectionBoundary, from: number, to: number): number {
  if (boundary.circle === undefined || boundary.sign === undefined) return boundary.y * (to - from);
  const { circle, sign } = boundary;
  return circle.y * (to - from) + sign * (circlePrimitive(circle, to) - circlePrimitive(circle, from));
}

function spanLimits(x: number, box: ClipRectangle, circles: readonly [Circle, Circle]) {
  const upper = [circleBoundary(circles[0], x, 1), circleBoundary(circles[1], x, 1), { y: box.maxY }]
    .reduce((left, right) => left.y < right.y ? left : right);
  const lower = [circleBoundary(circles[0], x, -1), circleBoundary(circles[1], x, -1), { y: box.minY }]
    .reduce((left, right) => left.y > right.y ? left : right);
  return { upper, lower };
}

function arcCrossings(box: ClipRectangle, circle: Circle): readonly number[] {
  return [box.minY, box.maxY].flatMap((y) => {
    const distance = Math.abs(y - circle.y);
    if (distance > circle.radius) return [];
    const reach = circleReach(circle.radius, distance);
    return [circle.x - reach, circle.x + reach];
  });
}

/** Support of the equal-radius lens along an axis; coordinates here are relative to the tread center. */
export function lensSupport(section: LensSection, parallel: number, normal: number): number {
  const { radius, width } = section;
  const halfWidth = width / 2;
  const centerOffset = radius - halfWidth;
  const normalDot = Math.abs(normal);
  if (radius * normalDot >= centerOffset) return radius - centerOffset * normalDot;
  return Math.sqrt(halfWidth * (2 * radius - halfWidth)) * Math.abs(parallel);
}

export function clippedTreadArea(box: ClipRectangle, section: LensSection): SectionArea {
  const { radius, width, angle } = section;
  const halfWidth = width / 2;
  const centerOffset = radius - halfWidth;
  const sine = Math.sin(angle);
  const cosine = Math.cos(angle);
  const x = -sine * centerOffset;
  const y = cosine * centerOffset;
  const circles: readonly [Circle, Circle] = [{ x, y, radius }, { x: -x, y: -y, radius }];
  const extent = lensSupport(section, cosine, sine);
  const from = Math.max(box.minX, -extent);
  const to = Math.min(box.maxX, extent);
  if (from >= to) return { areaMm2: 0, roundingAllowanceMm2: 0, maximumGapMm: to - from };

  // At the two intersections of the circles, the upper or lower active boundary can change arcs.
  const cusp = Math.sqrt(halfWidth * (2 * radius - halfWidth)) * cosine;
  // Between those switches the gap is constant, one centered square root, or two equally curved square roots.
  // The stationary points are the two circle centers and their midpoint in this symmetric lens.
  const critical = [-cusp, cusp, x, -x, 0, ...arcCrossings(box, circles[0]), ...arcCrossings(box, circles[1])];
  const breaks = [...new Set([from, to, ...critical.filter(t => t > from && t < to)])].sort((a, b) => a - b);
  let areaMm2 = 0;
  let maximumGapMm = Number.NEGATIVE_INFINITY;
  for (let i = 1; i < breaks.length; i += 1) {
    const a = breaks[i - 1];
    const b = breaks[i];
    const { upper, lower } = spanLimits(a + (b - a) / 2, box, circles);
    maximumGapMm = Math.max(maximumGapMm, upper.y - lower.y);
    if (upper.y > lower.y) areaMm2 += integral(upper, a, b) - integral(lower, a, b);
  }
  for (const at of breaks) {
    const { upper, lower } = spanLimits(at, box, circles);
    maximumGapMm = Math.max(maximumGapMm, upper.y - lower.y);
  }
  const roundingAllowanceMm2 = Number.EPSILON * radius ** 2 * (breaks.length - 1) * 32;
  return { areaMm2, roundingAllowanceMm2, maximumGapMm };
}
