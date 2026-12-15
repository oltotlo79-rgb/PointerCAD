import { crossVec2 as cross } from '../../../../sketch/vec2.js';
import { StandardPartGeometryError } from '../../../standard/partPrimitives.js';
import type { SteelCatalogProfile } from '../../../standard/steelProfiles/steelCatalogProfile.js';
import type { SteelProfilePoint, SteelProfileSegment, SteelSectionProfile } from '../../../standard/steelSectionProfiles.js';

const distance = (a: SteelProfilePoint, b: SteelProfilePoint): number => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** 多角形の頂点ごとの半径で角を丸めた閉じた輪。半径 0 の角はそのまま。円弧の向きで凹凸を保つ。 */
function roundedLoop(vertices: readonly SteelProfilePoint[], radii: readonly number[]): readonly SteelProfileSegment[] {
  const corners = vertices.map((point, index) => {
    const previous = vertices[(index + vertices.length - 1) % vertices.length];
    const next = vertices[(index + 1) % vertices.length];
    const incoming = distance(previous, point), outgoing = distance(point, next);
    const u: SteelProfilePoint = [(point[0] - previous[0]) / incoming, (point[1] - previous[1]) / incoming];
    const v: SteelProfilePoint = [(next[0] - point[0]) / outgoing, (next[1] - point[1]) / outgoing];
    const turn = Math.atan2(cross(u, v), u[0] * v[0] + u[1] * v[1]);
    const radius = radii[index];
    const tangent = radius * Math.tan(Math.abs(turn) / 2);
    if (!Number.isFinite(tangent) || radius < 0 || incoming <= 0 || outgoing <= 0) {
      throw new StandardPartGeometryError('Invalid sourced steel profile corner.');
    }
    const from: SteelProfilePoint = [point[0] - u[0] * tangent, point[1] - u[1] * tangent];
    const to: SteelProfilePoint = [point[0] + v[0] * tangent, point[1] + v[1] * tangent];
    const center: SteelProfilePoint = [from[0] - u[1] * Math.sign(turn) * radius, from[1] + u[0] * Math.sign(turn) * radius];
    const startAngle = Math.atan2(from[1] - center[1], from[0] - center[0]);
    return { from, to, center, radius, tangent, incoming, startAngle, endAngle: startAngle + turn };
  });
  const segments: SteelProfileSegment[] = [];
  corners.forEach((corner, index) => {
    const previous = corners[(index + corners.length - 1) % corners.length];
    if (previous.tangent + corner.tangent > corner.incoming + 1e-10) throw new StandardPartGeometryError('Overlapping sourced steel profile radii.');
    if (distance(previous.to, corner.from) > 1e-10) segments.push({ kind: 'line', from: previous.to, to: corner.from });
    if (corner.radius > 0) {
      segments.push({ kind: 'arc', from: corner.from, to: corner.to, center: corner.center, radius: corner.radius,
        startAngle: corner.startAngle, endAngle: corner.endAngle });
    }
  });
  return segments;
}

/** 輪の符号つき面積(反時計回りが正)。円弧は中心からの扇形と三角形の和で数える。 */
function loopArea(segments: readonly SteelProfileSegment[]): number {
  return segments.reduce((area, segment) => area + (segment.kind === 'line'
    ? cross(segment.from, segment.to) / 2
    : (segment.center[0] * (segment.to[1] - segment.from[1]) - segment.center[1] * (segment.to[0] - segment.from[0])
      + segment.radius ** 2 * (segment.endAngle - segment.startAngle)) / 2), 0);
}

function catalogProfile(base: Omit<SteelCatalogProfile, 'areaMm2'>): SteelCatalogProfile {
  const areaMm2 = loopArea(base.segments) - base.holes.reduce((sum, hole) => sum + loopArea(hole), 0);
  return { ...base, areaMm2 };
}

export function nominalUnequalAngleProfile(height: number, width: number, thickness: number,
  rootRadius: number, tipRadius: number): SteelCatalogProfile {
  return catalogProfile({ width, height, rootRadius, tipRadius, taperDegrees: 0,
    segments: roundedLoop([[0, 0], [width, 0], [width, thickness], [thickness, thickness],
      [thickness, height], [0, height]], [0, 0, tipRadius, rootRadius, tipRadius, 0]), holes: [] });
}

type BentOutline = readonly (readonly [number, number, 'outer' | 'inner' | 'sharp'])[];

/**
 * JIS G 3350 8.1: 角部の曲率半径は厚さ（t）の中心線で 1.5t。外側の面は 2t・内側の面は t の同じ中心の円弧になる
 * （表12 の断面積の式の係数 1.644・3.287・6.574 は、曲げ 1 つごとに寸法の和から (4 − 0.75π)t を引いた値。
 * ハットの 4.575 は、つばの寸法 C をウェブの外の面から測るので 2t 少ない）。
 */
function bentProfile(t: number, width: number, height: number, outline: BentOutline): SteelCatalogProfile {
  const radius = { outer: 2 * t, inner: t, sharp: 0 } as const;
  return catalogProfile({ width, height, rootRadius: t, tipRadius: 2 * t, taperDegrees: 0,
    segments: roundedLoop(outline.map(([x, y]): SteelProfilePoint => [x, y]), outline.map(([, , kind]) => radius[kind])),
    holes: [] });
}

export function nominalLightChannelProfile(height: number, upper: number, lower: number, thickness: number): SteelCatalogProfile {
  return bentProfile(thickness, Math.max(upper, lower), height,
    [[0, 0, 'outer'], [lower, 0, 'sharp'], [lower, thickness, 'sharp'], [thickness, thickness, 'inner'],
      [thickness, height - thickness, 'inner'], [upper, height - thickness, 'sharp'], [upper, height, 'sharp'], [0, height, 'outer']]);
}

export function measuredParallelChannelProfile(height: number, width: number, web: number, flange: number,
  rootRadius: number, tipRadius: number): SteelCatalogProfile {
  const outline: readonly SteelProfilePoint[] = [[0, 0], [width, 0], [width, flange], [web, flange],
    [web, height - flange], [width, height - flange], [width, height], [0, height]];
  return catalogProfile({ width, height, rootRadius, tipRadius, taperDegrees: 0,
    segments: roundedLoop(outline, [0, 0, tipRadius, rootRadius, rootRadius, tipRadius, 0, 0]), holes: [] });
}

function sourcedProfile(dimensions: Omit<SteelSectionProfile, 'segments' | 'areaMm2'>,
  vertices: readonly SteelProfilePoint[], radii: readonly number[]): SteelSectionProfile {
  const segments = roundedLoop(vertices, radii);
  return { ...dimensions, segments, areaMm2: loopArea(segments) };
}

export function sourcedEqualAngleProfile(a: number, t: number, root: number, tip: number): SteelSectionProfile {
  return sourcedProfile({ width: a, height: a, rootRadius: root, tipRadius: tip, taperDegrees: 0 },
    [[0, 0], [a, 0], [a, t], [t, t], [t, a], [0, a]],
    [0, 0, tip, root, tip, 0]);
}

export function sourcedRolledChannelProfile(h: number, b: number, tw: number, tf: number, root: number, tip: number): SteelSectionProfile {
  // The drawing gives 95° at the web, i.e. 5° flange taper, not a 5% gradient.
  // t2 is measured at the midpoint of the outstand (B-t1)/2.
  const offset = Math.tan(5 * Math.PI / 180) * (b - tw) / 2;
  return sourcedProfile({ width: b, height: h, rootRadius: root, tipRadius: tip, taperDegrees: 5 },
    [[0, 0], [b, 0], [b, tf - offset], [tw, tf + offset],
      [tw, h - tf - offset], [b, h - tf + offset], [b, h], [0, h]],
    [0, 0, tip, root, root, tip, 0, 0]);
}
