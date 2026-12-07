/**
 * V ベルト・V リブドベルトの形(Q-03): 断面(輪の軸を含む面での形)を、閉じた経路に沿って掃く。
 *
 * 掃き出しは断面の面積の重心を経路の始点へ重ねる(カーネルの決まり)ので、経路は「長さを数える線」を重心の所まで
 * 外へずらした線にする(凸の閉じた線をずらすので、長さは 2π × ずらした量だけ増える)。
 * 始点は大きい方の輪の真下(進む向きが +x)にし、断面は yz の面(法線 +x)に描く。始点の接線と断面の法線が同じ向きなので、
 * 断面は回らない。向きの決め方は「ねじれを抑える」(副法線を z に固定。経路は xy の面にある)。
 * 断面の座標: u は外向き(長さを数える線が 0)、v は幅の向き。yz の面の上では y = −u(+y が輪の中心の側)、z = v。
 * 部品の座標: 原点は輪 0 の中心(断面は幅の向きに左右同じなので、重心は z = 0)、x は輪 1 の中心へ、z は軸の向き。
 */

import { expressionValueFromNumber } from '@pointercad/expression';

import { exceedsMagnitude, withinMagnitude } from '../../numericTolerance.js';
import { appendSolid, createEmptyPartDocument } from '../../part/createPartDocument.js';
import type { PartDocument, SweepFeature } from '../../part/types.js';
import { absoluteCoordinate, DEFAULT_FACE_COLOR } from '../../sketch/createSketchDocument.js';
import type { SketchArcFeature, SketchDocument, SketchLineFeature } from '../../sketch/types.js';
import type { SteelProfileSegment } from '../standard/steelSectionProfiles.js';
import {
  allPositive, rejectShape, type DriveShapeResult, type VBeltShapeSpec, type VRibbedBeltShapeSpec,
} from './driveShapeTypes.js';
import { DRIVE_LENGTH_TOLERANCE_MM, type DrivePath, type DrivePlan } from './driveTypes.js';
import { offsetDrivePath, pathPiece, segmentStarts, smallestArcRadius, snapEnds } from './shapePath.js';

/** 断面の角 1 つ: [u, v]。 */
type SectionPoint = readonly [number, number];

function withinLength(value: number): boolean {
  return withinMagnitude(value, DRIVE_LENGTH_TOLERANCE_MM);
}

function halfAngleTangent(includedAngleDegrees: number): number | null {
  return includedAngleDegrees >= 0 && includedAngleDegrees < 180 ? Math.tan(includedAngleDegrees * Math.PI / 360) : null;
}

/** V ベルトの台形。背(u = lineDepth)が広く、内側の面が狭い。 */
function vSection(spec: VBeltShapeSpec): SectionPoint[] | null {
  const slope = halfAngleTangent(spec.includedAngleDegrees);
  if (slope === null || !allPositive([spec.topWidth, spec.height]) || !(spec.lineDepth >= 0 && spec.lineDepth <= spec.height)) return null;
  const bottomHalf = spec.topWidth / 2 - spec.height * slope;
  if (!(bottomHalf > 0)) return null;
  const top = spec.lineDepth;
  const bottom = spec.lineDepth - spec.height;
  return [[top, -spec.topWidth / 2], [top, spec.topWidth / 2], [bottom, bottomHalf], [bottom, -bottomHalf]];
}

/** 前の角と同じ所でなければ足す。 */
function pushPoint(points: SectionPoint[], point: SectionPoint): void {
  const previous = points.at(-1);
  if (previous === undefined || !withinLength(previous[0] - point[0]) || !withinLength(previous[1] - point[1])) points.push(point);
}

/** V リブドベルトの断面。背の下に、幅の向きに並んだリブ(先のとがった V)。 */
function ribbedSection(spec: VRibbedBeltShapeSpec): SectionPoint[] | null {
  const slope = halfAngleTangent(spec.includedAngleDegrees);
  const depth = spec.backThickness + spec.ribHeight;
  if (slope === null || !Number.isInteger(spec.ribCount) || !allPositive([spec.ribCount, spec.ribPitch, spec.ribHeight, spec.backThickness])
    || !(spec.lineDepth >= 0 && spec.lineDepth <= depth)) return null;
  const baseHalf = spec.ribHeight * slope;
  if (!(baseHalf > 0) || baseHalf - spec.ribPitch / 2 > DRIVE_LENGTH_TOLERANCE_MM) return null;
  const halfWidth = spec.ribCount * spec.ribPitch / 2;
  const top = spec.lineDepth;
  const base = top - spec.backThickness;
  const points: SectionPoint[] = [[top, -halfWidth], [top, halfWidth], [base, halfWidth]];
  for (let rib = 0; rib < spec.ribCount; rib += 1) {
    const center = halfWidth - (rib + 0.5) * spec.ribPitch;
    pushPoint(points, [base, center + baseHalf]);
    pushPoint(points, [base - spec.ribHeight, center]);
    pushPoint(points, [base, center - baseHalf]);
  }
  pushPoint(points, [base, -halfWidth]);
  return points;
}

/** 多角形の面積の重心と、重心から最も遠い角までの距離。面積が 0 なら null。 */
function centroidOf(points: readonly SectionPoint[]): { readonly center: SectionPoint; readonly extent: number } | null {
  let doubledArea = 0;
  let sumU = 0;
  let sumV = 0;
  points.forEach((point, index) => {
    const next = points[(index + 1) % points.length];
    const cross = point[0] * next[1] - next[0] * point[1];
    doubledArea += cross;
    sumU += (point[0] + next[0]) * cross;
    sumV += (point[1] + next[1]) * cross;
  });
  if (!Number.isFinite(doubledArea) || !exceedsMagnitude(doubledArea, 0)) return null;
  const center: SectionPoint = [sumU / (3 * doubledArea), sumV / (3 * doubledArea)];
  const extent = points.reduce((farthest, point) => Math.max(farthest, Math.hypot(point[0] - center[0], point[1] - center[1])), 0);
  return { center, extent };
}

function sectionSketch(base: SketchDocument, points: readonly SectionPoint[]): SketchDocument {
  const lines = points.map((point, index): SketchLineFeature => {
    const next = points[(index + 1) % points.length];
    return {
      id: `edge-${String(index)}`, name: `Edge ${String(index)}`, planeId: 'yz', construction: false, kind: 'line',
      from: absoluteCoordinate(0, -point[0], point[1]), to: absoluteCoordinate(0, -next[0], next[1]),
    };
  });
  return { ...base, id: 'drive-belt-section', name: 'Belt section', features: [...lines,
    { id: 'section-face', name: 'Section', kind: 'face', planeId: 'yz',
      boundary: lines.map((line) => ({ featureId: line.id })), color: DEFAULT_FACE_COLOR }] };
}

function pathFeature(segment: SteelProfileSegment, index: number): SketchLineFeature | SketchArcFeature {
  const common = { id: `path-${String(index)}`, name: `Path ${String(index)}`, planeId: 'xy', construction: false };
  return segment.kind === 'line'
    ? { ...common, kind: 'line', from: absoluteCoordinate(...segment.from, 0), to: absoluteCoordinate(...segment.to, 0) }
    : { ...common, kind: 'arc', center: absoluteCoordinate(...segment.center, 0),
      radius: expressionValueFromNumber(segment.radius),
      startAngle: expressionValueFromNumber(segment.startAngle * 180 / Math.PI),
      endAngle: expressionValueFromNumber(segment.endAngle * 180 / Math.PI) };
}

/** 経路の始点: 大きい方の輪の真下(進む向きが +x)。経路の始まりからの長さ。 */
function sweepStart(path: DrivePath, radii: readonly [number, number]): number {
  const index = radii[0] >= radii[1] ? 0 : 2;
  const arc = path.segments[index];
  if (arc.type !== 'arc') return 0;
  const turn = ((-Math.PI / 2 - arc.startAngle) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
  return segmentStarts(path)[index] + arc.radius * turn;
}

/** 掃く経路(始点から 1 周。最後の区間の終わりを最初の区間の始まりに合わせる)。 */
function sweepPath(path: DrivePath, radii: readonly [number, number]): SteelProfileSegment[] {
  const start = sweepStart(path, radii);
  const pieces = pathPiece(path, start, start + path.length);
  const first = pieces[0];
  return pieces.length === 0 ? pieces : snapEnds(pieces, first.from, first.from);
}

function sweptPart(points: readonly SectionPoint[], path: readonly SteelProfileSegment[]): PartDocument {
  const document = createEmptyPartDocument();
  const base = document.sketches[0];
  const section = sectionSketch(base, points);
  const features = path.map(pathFeature);
  const route: SketchDocument = { ...base, id: 'drive-belt-path', name: 'Belt path', features };
  const sweep: SweepFeature = {
    id: 'drive-belt-sweep', name: 'Belt sweep', kind: 'sweep', suppressed: false,
    profile: { sketchId: section.id, faceFeatureId: 'section-face' },
    path: { sketchId: route.id, curveIds: features.map((feature) => feature.id) }, frenet: false,
  };
  return appendSolid({ ...document, sketches: [section, route], activeSketchId: route.id }, sweep);
}

/** V ベルト・V リブドベルトの部品。 */
export function sweptBeltShape(plan: DrivePlan, spec: VBeltShapeSpec | VRibbedBeltShapeSpec): DriveShapeResult {
  const points = spec.kind === 'vBelt' ? vSection(spec) : ribbedSection(spec);
  const centroid = points === null ? null : centroidOf(points);
  if (points === null || centroid === null) return rejectShape('invalidSpec');
  const path = offsetDrivePath(plan.path, centroid.center[0]);
  const radius = path === null ? 0 : smallestArcRadius(path);
  if (path === null || !(radius > centroid.extent)) return rejectShape('sectionTooLarge', { radius, extent: centroid.extent });
  const route = sweepPath(path, plan.radii);
  if (route.length === 0) return rejectShape('invalidSpec');
  return { ok: true, shape: { kind: 'belt', part: sweptPart(points, route), frame: plan.frame } };
}
