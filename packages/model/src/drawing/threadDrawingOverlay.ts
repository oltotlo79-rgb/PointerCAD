import type { DrawingView, Point2, Vector3 } from '@pointercad/drawing';
import { drawingViewBasis, normalizedDrawingDirection } from '@pointercad/drawing';

import { applyPlacementToDirection, applyPlacementToPoint } from '../assembly/placementMath.js';
import { belowMagnitude, exceedsMagnitude } from '../numericTolerance.js';
import { addVec3, dotVec3, lengthVec3, scaleVec3, subVec3 } from '../sketch/vec3.js';
import type { DrawingDimensionInstance } from './dimensionTarget.js';
import type { DrawingProjectionCurve } from './resolveDrawing.js';

const EPS = 1e-6;
const TURN = 2 * Math.PI;
const THREAD_END_START = Math.PI / 2;

function coversRange(ranges: [number, number][], start: number, end: number): boolean {
  let reach = start;
  for (const [lower, higher] of ranges.sort((first, second) => first[0] - second[0])) {
    if (lower - reach > EPS) break;
    reach = Math.max(reach, higher);
  }
  return reach >= end - EPS;
}

/** 端の円(図の上の中心・ねじの起点と向き・ねじの長さ・半径)。 */
interface ThreadEndRim { readonly center: Point2; readonly origin: Vector3; readonly axis: Vector3; readonly length: number; readonly radius: number }

function visibleEndRim(items: readonly DrawingProjectionCurve[], instance: DrawingDimensionInstance,
  { center, origin, axis, length, radius }: ThreadEndRim): boolean {
  const terminus = addVec3(origin, scaleVec3(axis, length));
  const rimIndices = new Set(instance.body.edges.flatMap((edge) => {
    if (edge.curveKind !== 'circle' || edge.axisOrigin == null || edge.axis === null || edge.radius === null
      || !belowMagnitude(edge.radius - radius, EPS)) return [];
    const edgeAxis = applyPlacementToDirection(instance.placement, edge.axis);
    if (!belowMagnitude(1 - Math.abs(dotVec3(axis, edgeAxis)), EPS)) return [];
    const point = applyPlacementToPoint(instance.placement, edge.axisOrigin);
    return lengthVec3(subVec3(point, origin)) < EPS || lengthVec3(subVec3(point, terminus)) < EPS ? [edge.index] : [];
  }));
  const rangesByEdge = new Map<number, [number, number][]>();
  for (const { curve, provenance } of items) {
    const index = provenance.edgeIndex;
    if (provenance.kind !== 'edge' || provenance.dimensionTarget !== true || typeof index !== 'number' || !rimIndices.has(index)
      || curve.kind !== 'arc' || !belowMagnitude(curve.radius - radius, EPS)
      || Math.hypot(...delta(curve.center, center)) >= EPS) continue;
    const sweep = Math.abs(curve.endAngle - curve.startAngle);
    if (!Number.isFinite(sweep) || sweep <= EPS) continue;
    const angle = Math.min(curve.startAngle, curve.endAngle) % TURN;
    const lower = angle < 0 ? angle + TURN : angle;
    const ranges = rangesByEdge.get(index) ?? [];
    rangesByEdge.set(index, ranges);
    if (sweep >= TURN - EPS) {
      ranges.push([0, TURN]);
      continue;
    }
    ranges.push([lower, Math.min(TURN, lower + sweep)]);
    if (lower + sweep > TURN) ranges.push([0, lower + sweep - TURN]);
  }
  // A ring at the opposite end of the same coaxial feature can have the
  // same projected center and radius. Only a uniquely supported rim is usable.
  return [...rangesByEdge.values()].filter((ranges) => coversRange(ranges, THREAD_END_START, TURN)).length === 1;
}
const delta = (a: Point2, b: Point2): Point2 => [a[0] - b[0], a[1] - b[1]];
const dot = (a: Point2, b: Point2): number => a[0] * b[0] + a[1] * b[1];

export interface DrawingThreadOverlay {
  readonly visible: readonly DrawingProjectionCurve[];
  readonly hidden: readonly DrawingProjectionCurve[];
  readonly omitted: number;
}

/** Marks come from successful thread operations, and visibility from the same HLR body occurrence. */
export function drawingThreadOverlay(view: DrawingView, instances: readonly DrawingDimensionInstance[],
  visible: readonly DrawingProjectionCurve[], hidden: readonly DrawingProjectionCurve[]): DrawingThreadOverlay {
  const output = { visible: [] as DrawingProjectionCurve[], hidden: [] as DrawingProjectionCurve[], omitted: 0 };
  const basis = drawingViewBasis({ normal: view.direction, xDir: view.xDir });
  if (basis === null) return output;
  const project = (point: Vector3): Point2 => [dotVec3(point, basis.x), dotVec3(point, basis.y)];
  for (const instance of instances) {
    if (!instance.body.isValid) continue;
    const supports = (item: DrawingProjectionCurve): boolean => item.provenance.bodyId === instance.bodyId
      && (item.provenance.occurrenceId ?? undefined) === instance.componentId;
    const front = visible.filter(supports), back = hidden.filter(supports);
    for (const mark of instance.body.threadMarks) {
      const style = mark.drawing;
      if (style === undefined) continue;
      if (![mark.length, mark.majorDiameter, style.minorDiameter].every(Number.isFinite) || mark.length <= EPS
        || style.minorDiameter <= EPS || style.minorDiameter >= mark.majorDiameter) { output.omitted++; continue; }
      const origin = applyPlacementToPoint(instance.placement, mark.origin);
      const axis = normalizedDrawingDirection(applyPlacementToDirection(instance.placement, mark.direction));
      if (axis === null) { output.omitted++; continue; }
      const alongView = Math.abs(dotVec3(axis, basis.normal));
      const at = project(origin);
      const inner = style.kind === 'internal';
      const physical = (inner ? style.minorDiameter : mark.majorDiameter) / 2;
      const fine = (inner ? mark.majorDiameter : style.minorDiameter) / 2;
      if (alongView >= 1 - EPS) {
        if (!visibleEndRim(front, instance, { center: at, origin, axis, length: mark.length, radius: physical })) { output.omitted++; continue; }
        output.visible.push({ provenance: {}, curve: { kind: 'arc', center: at, radius: fine,
          startAngle: THREAD_END_START, endAngle: TURN } });
        continue;
      }
      if (alongView > EPS) { output.omitted++; continue; }
      const [x, y] = project(axis);
      const direction: Point2 = [x, y], normal: Point2 = [-y, x];
      let drawn = false;
      for (const side of [-1, 1]) {
        const from = (length: number): Point2 => [at[0] + x * length + normal[0] * fine * side,
          at[1] + y * length + normal[1] * fine * side];
        const support = (item: DrawingProjectionCurve): readonly [number, number] | null => {
          if (item.curve.kind !== 'segment') return null;
          const a = delta(item.curve.from, at), b = delta(item.curve.to, at);
          if (exceedsMagnitude(dot(a, normal) - physical * side, EPS) || exceedsMagnitude(dot(b, normal) - physical * side, EPS)) return null;
          const first = dot(a, direction), last = dot(b, direction);
          const lower = Math.max(0, Math.min(first, last)), higher = Math.min(mark.length, Math.max(first, last));
          return higher - lower > EPS ? [lower, higher] : null;
        };
        const covered = (items: readonly DrawingProjectionCurve[]): boolean => {
          const ranges = items.flatMap((item) => {
            const range = support(item);
            return range === null ? [] : [range];
          }).sort((a, b) => a[0] - b[0]);
          let reach = 0;
          for (const [lower, higher] of ranges) {
            if (lower - reach > EPS) break;
            reach = Math.max(reach, higher);
          }
          return reach >= mark.length - EPS;
        };
        const layer = covered(front) ? output.visible : covered(back) ? output.hidden : null;
        if (layer === null) continue;
        layer.push({ provenance: {}, curve: { kind: 'segment', from: from(0), to: from(mark.length) } });
        drawn = true;
      }
      if (!drawn) output.omitted++;
    }
  }
  return output;
}
