import type { Vec3Tuple } from '../types.js';
import { exceedsMagnitude, withinMagnitude } from './tolerances.js';
import type { ExpandedIndexedBoundary } from './makeExpandedMetalBoundary.js';

type Face = readonly Vec3Tuple[];
type Section = readonly [Vec3Tuple, Vec3Tuple, Vec3Tuple, Vec3Tuple];
interface Bound {
  readonly axis: 0 | 1;
  readonly limit: number;
  readonly sign: 1 | -1;
}

export interface RaisedExpandedMetalSpec {
  readonly revision: 'raised-expanded-metal-r1';
  readonly longMm: number;
  readonly shortMm: number;
  readonly longPitch: number;
  readonly shortPitch: number;
  readonly bondLength: number;
  readonly strandWidth: number;
  readonly strandThickness: number;
  readonly tiltDegrees: number;
  readonly phaseLongMm: number;
  readonly phaseShortMm: number;
}

const EPS = 1e-8;
const MAX_CELLS = 140_000;
export const EXPANDED_METAL_MAX_FACES = 260_000;
const MAX_SHEET_SIDE_MM = 3048;
const MAX_STRAND_DIMENSION_MM = 10;
const MAX_TILT_DEGREES = 45;

function badRecipe(): Error {
  return new Error('エキスパンドメタルの公称寸法または生成範囲を確認してください。');
}

function pointBucket(coordinate: number): number {
  return Math.round(coordinate / EPS);
}

function pointKey(point: Vec3Tuple): string {
  return point.map(pointBucket).join(',');
}

function normalize(value: number, period: number): number {
  return ((value % period) + period) % period;
}

function areaVector(face: Face): Vec3Tuple {
  let x = 0, y = 0, z = 0;
  const [ox, oy, oz] = face[0];
  for (let i = 1; i + 1 < face.length; i++) {
    const [ax, ay, az] = face[i], [bx, by, bz] = face[i + 1];
    x += (ay - oy) * (bz - oz) - (az - oz) * (by - oy);
    y += (az - oz) * (bx - ox) - (ax - ox) * (bz - oz);
    z += (ax - ox) * (by - oy) - (ay - oy) * (bx - ox);
  }
  return [x, y, z];
}

function capFace(points: ReadonlyMap<string, Vec3Tuple>, bound: Bound): Face {
  const axes = bound.axis === 0 ? [1, 2] as const : [2, 0] as const;
  const [a, b] = axes;
  const coords = [...points.values()];
  const centerA = coords.reduce((sum, p) => sum + p[a], 0) / coords.length;
  const centerB = coords.reduce((sum, p) => sum + p[b], 0) / coords.length;
  const ordered = coords.sort((p, q) => Math.atan2(p[b] - centerB, p[a] - centerA)
    - Math.atan2(q[b] - centerB, q[a] - centerA));
  return bound.sign === 1 ? ordered.reverse() : ordered;
}

function clip(faces: readonly Face[], bound: Bound): readonly Face[] {
  const { axis, limit, sign } = bound;
  const cap = new Map<string, Vec3Tuple>();
  const clipped: Face[] = [];
  let outside = false, strictInside = false;
  for (const face of faces) {
    const points = new Map<string, Vec3Tuple>();
    face.forEach((from, index) => {
      const to = face[(index + 1) % face.length];
      const d1 = sign * (from[axis] - limit), d2 = sign * (to[axis] - limit);
      if (d1 < -EPS) outside = true;
      if (d1 > EPS) strictInside = true;
      if (d1 >= -EPS) {
        const onBoundary = withinMagnitude(d1, EPS);
        const kept: Vec3Tuple = onBoundary
          ? axis === 0 ? [limit, from[1], from[2]] : [from[0], limit, from[2]]
          : from;
        const key = pointKey(kept);
        points.set(key, kept);
        if (onBoundary) cap.set(key, kept);
      }
      if ((d1 < -EPS && d2 > EPS) || (d1 > EPS && d2 < -EPS)) {
        const ratio = d1 / (d1 - d2);
        const cross: Vec3Tuple = [
          axis === 0 ? limit : from[0] + ratio * (to[0] - from[0]),
          axis === 1 ? limit : from[1] + ratio * (to[1] - from[1]),
          from[2] + ratio * (to[2] - from[2]),
        ];
        const key = pointKey(cross);
        points.set(key, cross);
        cap.set(key, cross);
      }
    });
    const polygon = [...points.values()];
    if (polygon.length >= 3 && Math.hypot(...areaVector(polygon)) > EPS * EPS) clipped.push(polygon);
  }
  if (!strictInside) return [];
  if (outside && cap.size >= 3) clipped.push(capFace(cap, bound));
  return clipped;
}

function prism(first: Section, last: Section): readonly Face[] {
  // The sections run clockwise in the yz plane, with outward normals at the low-x end.
  return [first, [...last].reverse(), ...first.map((point, i) => {
    const next = (i + 1) % first.length;
    return [point, last[i], last[next], first[next]];
  })];
}

function clippedCell(first: Section, last: Section, trim: readonly Bound[]): readonly Face[] {
  const faces = prism(first, last);
  const points = [...first, ...last];
  const strictlyInside = trim.every(({ axis, limit, sign }) =>
    points.every(point => sign * (point[axis] - limit) > EPS));
  // Past the clipping margin, all four planes leave the points in the same
  // order. Only distinct buckets can use that fact without the clip's Map.
  if (strictlyInside && new Set(points.map(pointKey)).size === points.length) {
    return faces.filter(face => Math.hypot(...areaVector(face)) > EPS * EPS);
  }
  return trim.reduce(clip, faces);
}

/** Check the material recipe and bound the external CAD topology before allocating it. */
export function expandedMetalBounds(spec: RaisedExpandedMetalSpec) {
  const { longMm, shortMm, longPitch, shortPitch, bondLength, strandThickness, strandWidth, tiltDegrees,
    phaseLongMm, phaseShortMm } = spec;
  if (spec.revision !== 'raised-expanded-metal-r1'
    || ![longMm, shortMm, longPitch, shortPitch, bondLength, strandThickness, strandWidth, tiltDegrees,
      phaseLongMm, phaseShortMm].every(Number.isFinite)
    || longMm < 1 || shortMm < 1 || longMm > MAX_SHEET_SIDE_MM || shortMm > MAX_SHEET_SIDE_MM
    || longPitch < 30 || shortPitch < 12 || bondLength <= 0 || 2 * bondLength >= longPitch
    || strandThickness <= 0 || strandWidth <= 0 || strandThickness > MAX_STRAND_DIMENSION_MM || strandWidth > MAX_STRAND_DIMENSION_MM
    || tiltDegrees <= 0 || tiltDegrees >= MAX_TILT_DEGREES
    || exceedsMagnitude(phaseLongMm, MAX_SHEET_SIDE_MM) || exceedsMagnitude(phaseShortMm, MAX_SHEET_SIDE_MM)) return null;
  const projectedWidth = strandProjectedWidth(spec);
  if (projectedWidth >= shortPitch / 2 || !expandedMetalBondIsResolvable(spec)) return null;
  const columns = Math.ceil(longMm / (longPitch / 2)) + 3;
  const rows = Math.ceil(shortMm / shortPitch) + 4;
  const nodes = columns * rows;
  const boundaryNodes = Math.min(nodes, 6 * (columns + rows));
  const cells = nodes * 4;
  const faces = 14 * nodes + 10 * boundaryNodes;
  return cells > MAX_CELLS || faces > EXPANDED_METAL_MAX_FACES ? null : { projectedWidth, cells, faces };
}

function strandProjectedWidth({ tiltDegrees, strandThickness, strandWidth }: RaisedExpandedMetalSpec): number {
  const angle = tiltDegrees * Math.PI / 180;
  return 2 * strandWidth * Math.sin(angle) + strandThickness * Math.cos(angle);
}

type ExpandedGrid = ReturnType<typeof expandedGrid>;
type CellVisitor = (x0: number, y0: number, slot0: 0 | 1, x1: number, y1: number, slot1: 0 | 1) => void;

function expandedGrid(spec: RaisedExpandedMetalSpec, projectedWidth: number) {
  const { longPitch, shortPitch, bondLength } = spec;
  return { halfSpan: longPitch / 2, halfShort: shortPitch / 2, bondHalf: bondLength / 2, shortPitch, projectedWidth,
    phaseX: normalize(spec.phaseLongMm, longPitch), phaseY: normalize(spec.phaseShortMm, shortPitch) };
}

function sectionAt(spec: RaisedExpandedMetalSpec) {
  const { strandThickness, strandWidth, tiltDegrees } = spec;
  const angle = tiltDegrees * Math.PI / 180;
  const tanShort = Math.sin(angle), tanDepth = Math.cos(angle);
  return (x: number, y: number, slot: 0 | 1): Section => {
    const u0 = (slot - 1) * strandWidth, u1 = slot * strandWidth, halfT = strandThickness / 2;
    const p = (u: number, t: number): Vec3Tuple => [x, y + u * tanShort + t * tanDepth, u * tanDepth - t * tanShort];
    return [p(u0, -halfT), p(u1, -halfT), p(u1, halfT), p(u0, halfT)];
  };
}

function firstExpandedColumn({ phaseX, halfSpan }: ExpandedGrid): number {
  return Math.floor(-phaseX / halfSpan) - 1;
}

function expandedColumnX({ phaseX, halfSpan, bondHalf }: ExpandedGrid, index: number) {
  const x = phaseX + index * halfSpan;
  return { xFrom: x - bondHalf, xTo: x + bondHalf, nextX: phaseX + (index + 1) * halfSpan - bondHalf };
}

function visitExpandedColumn(grid: ExpandedGrid, index: number, shortLimit: number, visit: CellVisitor): void {
  const { halfShort, shortPitch, projectedWidth, phaseY } = grid;
  const { xFrom, xTo, nextX } = expandedColumnX(grid, index);
  const even = index % 2 === 0;
  const shiftY = phaseY + (even ? 0 : halfShort);
  const nextShiftY = even ? phaseY + halfShort : phaseY;
  for (let j = Math.floor(-shiftY / shortPitch) - 1; ; j++) {
    const y = shiftY + j * shortPitch;
    if (y - halfShort - projectedWidth > shortLimit) break;
    const lower = nextShiftY + (j - (even ? 1 : 0)) * shortPitch;
    const upper = nextShiftY + (j + (even ? 0 : 1)) * shortPitch;
    visit(xFrom, y, 0, xTo, y, 0);
    visit(xFrom, y, 1, xTo, y, 1);
    visit(xTo, y, 0, nextX, lower, 1);
    visit(xTo, y, 1, nextX, upper, 0);
  }
}

export interface ExpandedMetalOpeningSample {
  readonly longMm: number;
  readonly shortMm: number;
  readonly polygons: readonly (readonly (readonly [number, number])[])[];
}

function projectedRange(section: Section): readonly [number, number] {
  const values = section.map((point) => point[1]);
  return [Math.min(...values), Math.max(...values)];
}

function collapsedBondPlanes(from: number, to: number, longMm: number): boolean {
  if (to <= EPS || longMm - from <= EPS) return false;
  const near = from <= EPS ? 0 : from;
  const far = longMm - to <= EPS ? longMm : to;
  return pointBucket(near) === pointBucket(far);
}

function collapsedColumnHasMaterial(grid: ExpandedGrid, index: number, spec: RaisedExpandedMetalSpec,
  collapsedBond: boolean, collapsedStrand: boolean): boolean {
  // The registered sheets contain a full transverse period for either stagger.
  if (spec.shortMm >= 2 * spec.shortPitch) return true;
  const section = sectionAt(spec);
  const { xFrom, xTo, nextX } = expandedColumnX(grid, index);
  let hasMaterial = false;
  const inspect: CellVisitor = (from, y0, slot0, to, y1, slot1) => {
    const bond = collapsedBond && from === xFrom && to === xTo;
    const strand = collapsedStrand && from === xTo && to === nextX;
    if (hasMaterial || (!bond && !strand)) return;
    const [nearMin, nearMax] = projectedRange(section(from, y0, slot0));
    const [farMin, farMax] = projectedRange(section(to, y1, slot1));
    hasMaterial = Math.max(nearMax, farMax) > EPS && spec.shortMm - Math.min(nearMin, farMin) > EPS;
  };
  visitExpandedColumn(grid, index, spec.shortMm, inspect);
  return hasMaterial;
}

/** Check lengthwise cell separation with the same point rounding and cut planes as the real boundary. */
export function expandedMetalBondIsResolvable(spec: RaisedExpandedMetalSpec): boolean {
  const { longMm, shortMm, longPitch, shortPitch, bondLength, phaseLongMm, phaseShortMm } = spec;
  if (![longMm, shortMm, longPitch, shortPitch, bondLength, phaseLongMm, phaseShortMm].every(Number.isFinite)
    || longMm < 1 || longMm > MAX_SHEET_SIDE_MM || shortMm < 1 || shortMm > MAX_SHEET_SIDE_MM
    || longPitch < 30 || shortPitch < 12 || bondLength <= 0 || 2 * bondLength >= longPitch) return false;
  const span = longPitch / 2 - bondLength;
  // This is a fast-path margin, not a minimum measurement. Closer planes use actual coordinates.
  if (bondLength > 2 * EPS && span > 2 * EPS) return true;
  const projectedWidth = strandProjectedWidth(spec);
  if (!Number.isFinite(projectedWidth) || projectedWidth >= shortPitch / 2) return false;
  const grid = expandedGrid(spec, projectedWidth);
  for (let index = firstExpandedColumn(grid); ; index++) {
    const { xFrom, xTo, nextX } = expandedColumnX(grid, index);
    if (xFrom > longMm) return true;
    const collapsedBond = collapsedBondPlanes(xFrom, xTo, longMm);
    // Diagonal end sections have different Y. An X bucket match is not a point collision there.
    const collapsedStrand = nextX <= xTo && xTo > EPS && longMm - xTo > EPS;
    if ((collapsedBond || collapsedStrand) && collapsedColumnHasMaterial(grid, index, spec, collapsedBond, collapsedStrand)) return false;
  }
}

/** Plan view at the sheet origin, bounded to a few pitches regardless of the stock size. */
export function expandedMetalOpeningSample(spec: RaisedExpandedMetalSpec): ExpandedMetalOpeningSample | null {
  const bounds = expandedMetalBounds(spec);
  if (bounds === null) return null;
  const longMm = Math.min(spec.longMm, 1.25 * spec.longPitch);
  const shortMm = Math.min(spec.shortMm, 1.5 * spec.shortPitch);
  const grid = expandedGrid(spec, bounds.projectedWidth);
  const section = sectionAt(spec);
  const polygons: [number, number][][] = [];
  const add: CellVisitor = (x0, y0, slot0, x1, y1, slot1) => {
    if (x0 >= longMm || x1 <= 0) return;
    const [nearMin, nearMax] = projectedRange(section(x0, y0, slot0));
    const [farMin, farMax] = projectedRange(section(x1, y1, slot1));
    if (Math.max(nearMax, farMax) <= 0 || Math.min(nearMin, farMin) >= shortMm) return;
    polygons.push([[x0, nearMin], [x1, farMin], [x1, farMax], [x0, nearMax]]);
  };
  for (let i = firstExpandedColumn(grid); grid.phaseX + i * grid.halfSpan - grid.bondHalf <= longMm; i++) {
    visitExpandedColumn(grid, i, shortMm, add);
  }
  return { longMm, shortMm, polygons };
}

/** Clip convex strand and bond cells, retaining only the external shared boundary. */
export async function expandedMetalBoundary(spec: RaisedExpandedMetalSpec, isCancelled: () => boolean | Promise<boolean>): Promise<ExpandedIndexedBoundary | null> {
  const bounds = expandedMetalBounds(spec);
  if (bounds === null) throw badRecipe();
  const { longMm, shortMm } = spec;
  const grid = expandedGrid(spec, bounds.projectedWidth);
  const section = sectionAt(spec);
  const trim: readonly Bound[] = [
    { axis: 0, limit: 0, sign: 1 }, { axis: 0, limit: longMm, sign: -1 },
    { axis: 1, limit: 0, sign: 1 }, { axis: 1, limit: shortMm, sign: -1 },
  ];

  const faces = new Map<string, readonly number[]>();
  const vertices: Vec3Tuple[] = [];
  const byPoint = new Map<string, number>();
  function vertex(point: Vec3Tuple): number {
    const key = pointKey(point);
    const old = byPoint.get(key);
    if (old !== undefined) return old;
    const index = vertices.length;
    byPoint.set(key, index);
    vertices.push(point);
    return index;
  }
  let cells = 0;
  function addCell(first: Section, last: Section): void {
    if (++cells > MAX_CELLS) throw badRecipe();
    for (const polygon of clippedCell(first, last, trim)) {
      const ids = polygon.map(vertex);
      const key = [...ids].sort((a, b) => a - b).join(',');
      const previous = faces.get(key);
      if (previous === undefined) {
        faces.set(key, ids);
      } else {
        const oldNormal = areaVector(previous.map((id) => vertices[id]));
        const nextNormal = areaVector(polygon);
        const sameOrientation = oldNormal.reduce((dot, value, axis) => dot + value * nextNormal[axis], 0) >= 0;
        if (sameOrientation) throw badRecipe();
        faces.delete(key);
      }
    }
  }

  const add: CellVisitor = (x0, y0, slot0, x1, y1, slot1) => addCell(section(x0, y0, slot0), section(x1, y1, slot1));
  for (let i = firstExpandedColumn(grid); ; i++) {
    if (await isCancelled()) return null;
    if (grid.phaseX + i * grid.halfSpan - grid.bondHalf > longMm) break;
    visitExpandedColumn(grid, i, shortMm, add);
  }

  const used = new Map<number, number>();
  const compact: Vec3Tuple[] = [];
  function usedVertex(index: number): number {
    const old = used.get(index);
    if (old !== undefined) return old;
    const next = compact.length;
    compact.push(vertices[index]);
    used.set(index, next);
    return next;
  }
  const polygons: number[][] = [];
  for (const face of faces.values()) {
    if (polygons.length % 512 === 0 && await isCancelled()) return null;
    polygons.push(face.map(usedVertex));
  }
  return { vertices: compact, faces: polygons };
}
