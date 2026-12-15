import type { ProfileLoops } from '../../../standard/profileExtrusion.js';
import type { SteelProfilePoint, SteelProfileSegment } from '../../../standard/steelSectionProfiles.js';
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

export function singleBevelSection(width: number, thickness: number, run: number, land: number): Section | null {
  if (![width, thickness, run, land].every(Number.isFinite) || run <= 0 || run >= width || land <= 0 || land >= thickness) return null;
  return { segments: polygon([[0, 0], [width, 0], [width, land], [width - run, thickness], [0, thickness]]), holes: [],
    areaMm2: width * thickness - run * (thickness - land) / 2 };
}
