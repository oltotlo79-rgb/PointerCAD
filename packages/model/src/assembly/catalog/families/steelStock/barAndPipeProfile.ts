import type { ProfileLoops } from '../../../standard/profileExtrusion.js';
import type { SteelProfilePoint, SteelProfileSegment } from '../../../standard/steelSectionProfiles.js';
import { SKETCH_TOLERANCE_MM } from '../../../../sketch/vec3.js';
import { aluminumSectionProfile } from '../../profiles/aluminumSection.js';

type Section = ProfileLoops & { readonly areaMm2: number };

function polygon(points: readonly SteelProfilePoint[]): readonly SteelProfileSegment[] {
  return points.map((from, index) => ({ kind: 'line', from, to: points[(index + 1) % points.length] }));
}

function roundedBox(width: number, height: number, radius: number): readonly SteelProfileSegment[] {
  const x = width / 2;
  const y = height / 2;
  if (radius === 0) return polygon([[-x, -y], [x, -y], [x, y], [-x, y]]);
  const vertices: readonly SteelProfilePoint[] = [[x, y], [-x, y], [-x, -y], [x, -y]];
  const corners = vertices.map(([vx, vy], index) => {
    const center: SteelProfilePoint = [vx - Math.sign(vx) * radius, vy - Math.sign(vy) * radius];
    const startAngle = index * Math.PI / 2;
    const endAngle = (index + 1) * Math.PI / 2;
    const onArc = (angle: number): SteelProfilePoint => [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)];
    return { kind: 'arc' as const, from: onArc(startAngle), to: onArc(endAngle), center, radius, startAngle, endAngle };
  });
  return corners.flatMap((corner, index): readonly SteelProfileSegment[] => {
    const next = corners[(index + 1) % corners.length];
    return Math.hypot(next.from[0] - corner.to[0], next.from[1] - corner.to[1]) < 1e-10
      ? [corner] : [corner, { kind: 'line', from: corner.to, to: next.from }];
  });
}

export function roundSection(diameter: number, wall?: number): Section | null {
  const holeDiameter = wall === undefined ? 0 : diameter - 2 * wall;
  if (wall !== undefined && (!Number.isFinite(wall) || wall <= 0 || holeDiameter <= 0)) return null;
  return aluminumSectionProfile({ kind: 'roundBar', diameter, holeDiameter });
}

export function rectSection(width: number, height: number): Section | null {
  return aluminumSectionProfile({ kind: 'flatBar', thickness: width, height });
}

export function rectTubeSection(width: number, height: number, wall: number, outsideRadius: number): Section | null {
  const shortest = Math.min(width, height);
  if (![width, height, wall, outsideRadius].every(Number.isFinite) || wall <= 0 || 2 * wall >= shortest
    || outsideRadius < 0 || 2 * outsideRadius > shortest) return null;
  const insideRadius = Math.max(0, outsideRadius - wall);
  const insideWidth = width - 2 * wall;
  const insideHeight = height - 2 * wall;
  return { segments: roundedBox(width, height, outsideRadius), holes: [roundedBox(insideWidth, insideHeight, insideRadius)],
    areaMm2: width * height - insideWidth * insideHeight - (4 - Math.PI) * (outsideRadius ** 2 - insideRadius ** 2) };
}

function shiftLoop(segments: readonly SteelProfileSegment[], [dx, dy]: SteelProfilePoint): readonly SteelProfileSegment[] {
  const shift = ([x, y]: SteelProfilePoint): SteelProfilePoint => [x + dx, y + dy];
  return segments.map((segment) => segment.kind === 'line'
    ? { ...segment, from: shift(segment.from), to: shift(segment.to) }
    : { ...segment, from: shift(segment.from), to: shift(segment.to), center: shift(segment.center) });
}

/** 輪に入る角の半径。点と区別できない丸みと、辺の半分を超える丸みは null。辺の半分との差が点と区別できなければ、辺の半分にする。 */
function fittedRadius(radius: number, maximum: number): number | null {
  if (radius === 0) return 0;
  if (!Number.isFinite(radius) || radius < SKETCH_TOLERANCE_MM || radius > maximum + SKETCH_TOLERANCE_MM) return null;
  return maximum - radius < SKETCH_TOLERANCE_MM ? maximum : radius;
}

/** 実測した外側・内側の角の半径の角管。内の輪が外の輪の内側に収まり、角にも肉が残る時だけ作る。center は断面の中央の位置。 */
export function measuredRectTubeSection(width: number, height: number, wall: number,
  [outside, inside]: readonly [number, number], center: SteelProfilePoint): Section | null {
  const half = Math.min(width, height) / 2;
  if (![width, height, wall].every(Number.isFinite) || wall <= 0 || wall >= half) return null;
  const outer = fittedRadius(outside, half);
  const inner = fittedRadius(inside, half - wall);
  if (outer === null || inner === null) return null;
  // 辺の肉は wall。外の半径が内より大きいほど角は薄くなり、45 度の向きが最も薄い。
  const cornerWall = wall * Math.SQRT2 - (outer - inner) * (Math.SQRT2 - 1);
  if (cornerWall < SKETCH_TOLERANCE_MM) return null;
  const insideWidth = width - 2 * wall;
  const insideHeight = height - 2 * wall;
  return {
    segments: shiftLoop(roundedBox(width, height, outer), center),
    holes: [shiftLoop(roundedBox(insideWidth, insideHeight, inner), center)],
    areaMm2: width * height - insideWidth * insideHeight - (4 - Math.PI) * (outer ** 2 - inner ** 2),
  };
}

export function singleBevelSection(width: number, thickness: number, run: number, land: number): Section | null {
  if (![width, thickness, run, land].every(Number.isFinite) || run <= 0 || run >= width || land <= 0 || land >= thickness) return null;
  return { segments: polygon([[0, 0], [width, 0], [width, land], [width - run, thickness], [0, thickness]]), holes: [],
    areaMm2: width * thickness - run * (thickness - land) / 2 };
}
