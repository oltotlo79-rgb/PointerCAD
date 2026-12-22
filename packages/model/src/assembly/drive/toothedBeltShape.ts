/**
 * 歯付きベルトの形(Q-03): 背の輪(ピッチ線を外へずらした線)を外の輪、歯の付いた歯底の輪(内へずらした線と歯)を
 * 内の輪にした断面を、幅だけ押し出す(profileExtrusion.ts の押し出しをそのまま使う)。
 *
 * - 歯の中心は、ピッチ線の上に等しい間隔(経路の長さ ÷ 歯数)で並べる(pitchStations.ts)。
 * - 歯は形を変えずに置く。付け根の両端が歯底の線の上に乗るように、付け根の幅と同じ長さの弦の両端を歯底の線の上で解く。
 *   弧の上では歯が弦の分だけ深く入る(付け根の幅 w・歯底の半径 ρ で ρ − √(ρ² − w²/4))。歯先が輪の中心へ届く
 *   (√(ρ² − w²/4) ≤ 歯の深さ)時は形を作らない(sectionTooLarge)。
 * - 隣の歯と、付け根か内へ入った所で重なる時は形を作らない(toothTooWide)。弧の上では歯が内へ寄るので、付け根が離れていても
 *   深い歯は重なりうる(teethApart)。
 * - 歯と歯の間は歯底の線そのもの(弧の上は輪と同じ中心の弧、線の上は線)。
 * 部品の座標: 原点は輪 0 の中心から軸の向きへ −幅/2、x は輪 1 の中心へ、z は軸の向き(押し出しの向き)。
 */

import { expressionValueFromNumber } from '@pointercad/expression';

import { withinMagnitude } from '../../numericTolerance.js';
import type { ThreadRepresentation } from '../../part/types.js';
import { addScaled } from '../../sketch/vec3.js';
import { buildProfileSection } from '../standard/profileExtrusion.js';
import type { SteelProfilePoint, SteelProfileSegment } from '../standard/steelSectionProfiles.js';
import {
  allPositive, rejectShape, type DriveShapeResult, type DriveToothShape, type ToothedBeltShapeSpec,
} from './driveShapeTypes.js';
import { DRIVE_LENGTH_TOLERANCE_MM, type DrivePath, type DrivePlan, type DrivePoint, type PitchStation } from './driveTypes.js';
import { pitchLineStations } from './pitchStations.js';
import {
  offsetDrivePath, pathLoop, pathPiece, pathPoint, segmentStarts, smallestArcRadius, snapEnds,
} from './shapePath.js';

/** 弦の両端を解く二分法の回数(区間は 2^-60 倍まで狭まる)。 */
const SPAN_STEPS = 60;

interface ToothOutline {
  readonly segments: readonly SteelProfileSegment[];
  readonly halfWidth: number;
  /** 歯底の面から最も内側までの深さ。 */
  readonly depth: number;
}

/** 置いた歯 1 つ: 付け根の両端の点と、歯底の線の上の長さ(歯底の線の始まりから)。 */
interface PlacedTooth {
  readonly start: DrivePoint;
  readonly end: DrivePoint;
  readonly startDistance: number;
  readonly endDistance: number;
}

function samePoint(a: SteelProfilePoint, b: SteelProfilePoint): boolean {
  return withinMagnitude(a[0] - b[0], DRIVE_LENGTH_TOLERANCE_MM) && withinMagnitude(a[1] - b[1], DRIVE_LENGTH_TOLERANCE_MM);
}

function trapezoidOutline(tooth: Extract<DriveToothShape, { readonly type: 'trapezoid' }>): ToothOutline | null {
  const { baseWidth, height, includedAngleDegrees } = tooth;
  if (!allPositive([baseWidth, height]) || !(includedAngleDegrees >= 0 && includedAngleDegrees < 180)) return null;
  const halfWidth = baseWidth / 2;
  const tipHalf = halfWidth - height * Math.tan(includedAngleDegrees * Math.PI / 360);
  if (!(tipHalf > 0)) return null;
  const corners: readonly SteelProfilePoint[] = [[-halfWidth, 0], [-tipHalf, height], [tipHalf, height], [halfWidth, 0]];
  return {
    segments: corners.slice(1).map((to, index): SteelProfileSegment => ({ kind: 'line', from: corners[index], to })),
    halfWidth, depth: height,
  };
}

function segmentDepth(segment: SteelProfileSegment): number {
  return segment.kind === 'arc' && sweeps(segment, Math.PI / 2)
    ? segment.center[1] + segment.radius : Math.max(segment.from[1], segment.to[1]);
}

function generalOutline(segments: readonly SteelProfileSegment[]): ToothOutline | null {
  const first = segments.at(0);
  const last = segments.at(-1);
  if (first === undefined || last === undefined) return null;
  const halfWidth = last.to[0];
  const connected = segments.every((segment, index) => index === 0 || samePoint(segments[index - 1].to, segment.from));
  if (!connected || !(halfWidth > 0) || !samePoint(first.from, [-halfWidth, 0]) || !samePoint(last.to, [halfWidth, 0])) return null;
  const depth = segments.reduce((deepest, segment) => Math.max(deepest, segmentDepth(segment)), 0);
  return depth > 0 && Number.isFinite(depth) ? { segments, halfWidth, depth } : null;
}

function toothOutline(tooth: DriveToothShape): ToothOutline | null {
  return tooth.type === 'trapezoid' ? trapezoidOutline(tooth) : generalOutline(tooth.segments);
}

/** ピッチ線の上の位置を、歯底の線の上の長さへ移す(弧は半径の比、線はそのまま)。 */
function landDistance(pitch: DrivePath, land: DrivePath, station: PitchStation): number {
  const index = station.segmentIndex;
  const along = station.distance - segmentStarts(pitch)[index];
  const pitchSegment = pitch.segments[index];
  const landSegment = land.segments[index];
  const scale = pitchSegment.type === 'arc' && landSegment.type === 'arc' ? landSegment.radius / pitchSegment.radius : 1;
  return segmentStarts(land)[index] + along * scale;
}

/** 歯底の線の上の長さ `center` を中心に、弦の長さが `2 × halfWidth` になる両端。 */
function placeOnLand(land: DrivePath, center: number, halfWidth: number): PlacedTooth | null {
  let low = 2 * halfWidth;
  let high = Math.PI * halfWidth;
  for (let step = 0; step < SPAN_STEPS; step += 1) {
    const span = (low + high) / 2;
    const start = pathPoint(land, center - span / 2);
    const end = pathPoint(land, center + span / 2);
    if (start === null || end === null) return null;
    if (Math.hypot(end.point[0] - start.point[0], end.point[1] - start.point[1]) < 2 * halfWidth) low = span;
    else high = span;
  }
  const span = (low + high) / 2;
  const start = pathPoint(land, center - span / 2);
  const end = pathPoint(land, center + span / 2);
  if (start === null || end === null) return null;
  return { start: start.point, end: end.point, startDistance: center - span / 2, endDistance: center + span / 2 };
}

/** 歯の形を、付け根の両端が `start`・`end` に来るように置く(回しと移しだけ。形は変えない)。 */
function placeTooth(outline: ToothOutline, tooth: PlacedTooth): SteelProfileSegment[] {
  const angle = Math.atan2(tooth.end[1] - tooth.start[1], tooth.end[0] - tooth.start[0]);
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const middle: DrivePoint = [(tooth.start[0] + tooth.end[0]) / 2, (tooth.start[1] + tooth.end[1]) / 2];
  const map = (point: SteelProfilePoint): DrivePoint =>
    [middle[0] + point[0] * cosine - point[1] * sine, middle[1] + point[0] * sine + point[1] * cosine];
  const placed = outline.segments.map((segment): SteelProfileSegment => (segment.kind === 'line'
    ? { kind: 'line', from: map(segment.from), to: map(segment.to) }
    : { ...segment, from: map(segment.from), to: map(segment.to), center: map(segment.center),
      startAngle: segment.startAngle + angle, endAngle: segment.endAngle + angle }));
  return snapEnds(placed, tooth.start, tooth.end);
}

/** 弧(`startAngle` から `endAngle` へ符号つきで掃く)が、中心から角 `angle` の向きの点を通るか。 */
function sweeps(arc: Extract<SteelProfileSegment, { readonly kind: 'arc' }>, angle: number): boolean {
  const sweep = arc.endAngle - arc.startAngle;
  const turn = 2 * Math.PI;
  const offset = sweep >= 0 ? angle - arc.startAngle : arc.startAngle - angle;
  return ((offset % turn) + turn) % turn <= (sweep >= 0 ? sweep : -sweep);
}

/** 線の並びを、点 `origin` から向き `axis`(長さ 1)へ写した値の最小と最大(弧は両端と、掃く角の中にある極を数える)。 */
function projectedRange(segments: readonly SteelProfileSegment[], axis: DrivePoint, origin: DrivePoint): readonly [number, number] {
  const along = (point: SteelProfilePoint): number => (point[0] - origin[0]) * axis[0] + (point[1] - origin[1]) * axis[1];
  const forward = Math.atan2(axis[1], axis[0]);
  const values = segments.flatMap((segment): number[] => {
    const ends = [along(segment.from), along(segment.to)];
    if (segment.kind === 'line') return ends;
    const center = along(segment.center);
    return [...ends, ...(sweeps(segment, forward) ? [center + segment.radius] : []),
      ...(sweeps(segment, forward + Math.PI) ? [center - segment.radius] : [])];
  });
  return [Math.min(...values), Math.max(...values)];
}

/**
 * 隣の歯どうしが内へ入った所で重ならないか。2 つの歯の間の歯底の線の中ほどで、進む向きへ写した 2 つの歯の広がりの隙間が
 * 長さの許容より広い時だけ通す。同じ弧の上の左右対称の歯では、この隙間は歯から 2 つの歯の間の半径の線(二等分線)までの距離の
 * 2 倍で、歯がその線へ届く(重なる)時に限り 0 以下になる。直線の上では、歯が付け根の幅の中に収まる時は付け根の隙間と同じ。
 * 左右対称でない歯は、重ならなくても断る事がある。
 */
function teethApart(land: DrivePath, outline: ToothOutline, teeth: readonly PlacedTooth[]): boolean {
  if (teeth.length < 2) return true;
  const placed = teeth.map((tooth) => placeTooth(outline, tooth));
  return teeth.every((tooth, index) => {
    const nextIndex = (index + 1) % teeth.length;
    const nextStart = teeth[nextIndex].startDistance + (nextIndex === 0 ? land.length : 0);
    const middle = pathPoint(land, (tooth.endDistance + nextStart) / 2);
    if (middle === null) return false;
    const reach = projectedRange(placed[index], middle.tangent, middle.point)[1];
    const begin = projectedRange(placed[nextIndex], middle.tangent, middle.point)[0];
    return begin - reach > DRIVE_LENGTH_TOLERANCE_MM;
  });
}

/** 歯を全部置く。隣の歯と付け根が重なる時、または内へ入った所で重なる時は null。 */
function placeTeeth(pitch: DrivePath, land: DrivePath, outline: ToothOutline, stations: readonly PitchStation[]): PlacedTooth[] | null {
  const teeth: PlacedTooth[] = [];
  for (const station of stations) {
    const tooth = placeOnLand(land, landDistance(pitch, land, station), outline.halfWidth);
    if (tooth === null) return null;
    teeth.push(tooth);
  }
  const overlapping = teeth.some((tooth, index) => {
    const next = index + 1 < teeth.length ? teeth[index + 1].startDistance : teeth[0].startDistance + land.length;
    return !(next - tooth.endDistance > DRIVE_LENGTH_TOLERANCE_MM);
  });
  return overlapping || !teethApart(land, outline, teeth) ? null : teeth;
}

/** 歯の付いた歯底の輪: 歯 → 次の歯までの歯底の線 → 歯 …(最後の歯の後は最初の歯まで)。 */
function toothedLoop(land: DrivePath, outline: ToothOutline, teeth: readonly PlacedTooth[]): SteelProfileSegment[] {
  return teeth.flatMap((tooth, index) => {
    const next = teeth[(index + 1) % teeth.length];
    const nextStart = index + 1 < teeth.length ? next.startDistance : next.startDistance + land.length;
    const between = pathPiece(land, tooth.endDistance, nextStart);
    // 歯底の線が区間の境で長さの許容より短く切れて 1 つも残らない時だけ、2 点を線でつなぐ。
    const joint: SteelProfileSegment[] = between.length > 0
      ? snapEnds(between, tooth.end, next.start) : [{ kind: 'line', from: tooth.end, to: next.start }];
    return [...placeTooth(outline, tooth), ...joint];
  });
}

function validSpec(spec: ToothedBeltShapeSpec): boolean {
  return allPositive([spec.width, spec.backOffset]) && Number.isFinite(spec.landOffset) && spec.landOffset >= 0;
}

/**
 * 歯底の最も小さい弧(半径 ρ)の上に置いた歯が、輪の中心へ届かないか。付け根の弦の中点は中心から √(ρ² − 半幅²) にあり、
 * 歯はそこから深さだけ内へ入るので、√(ρ² − 半幅²) > 深さ の時だけ通す(弦の分だけ深く入る事を数える)。
 */
function toothClearsCenter(landRadius: number, outline: ToothOutline): boolean {
  if (!(landRadius > outline.halfWidth)) return false;
  return Math.sqrt(landRadius * landRadius - outline.halfWidth * outline.halfWidth) > outline.depth;
}

/**
 * 歯付きベルトの部品。`toothCount` は選んだ歯数(計画の経路の長さ ÷ 歯数がピッチ)。`representation` が省いた形(X-15g)の時は、
 * 歯を描かない帯(背の輪と歯底の輪の間)にする。形が成り立つか(歯の置き方を含む)は、どちらの形でも同じに確かめる。
 */
export function toothedBeltShape(plan: DrivePlan, spec: ToothedBeltShapeSpec, toothCount: number,
  representation: ThreadRepresentation = 'modeled'): DriveShapeResult {
  const outline = toothOutline(spec.tooth);
  if (outline === null || !validSpec(spec)) return rejectShape('invalidSpec');
  const back = offsetDrivePath(plan.path, spec.backOffset);
  const land = offsetDrivePath(plan.path, -spec.landOffset);
  const landRadius = land === null ? 0 : smallestArcRadius(land);
  if (back === null || land === null || !toothClearsCenter(landRadius, outline)) {
    return rejectShape('sectionTooLarge', { radius: landRadius, depth: outline.depth, halfWidth: outline.halfWidth });
  }
  const stations = pitchLineStations(plan.path, toothCount, 0);
  if (stations === null) return rejectShape('invalidSpec');
  const teeth = placeTeeth(plan.path, land, outline, stations.stations);
  if (teeth === null) return rejectShape('toothTooWide', { baseWidth: 2 * outline.halfWidth, spacing: stations.spacing });
  const inner = representation === 'simplified' ? pathLoop(land) : toothedLoop(land, outline, teeth);
  const part = buildProfileSection({ segments: pathLoop(back), holes: [inner] }, expressionValueFromNumber(spec.width));
  const { frame } = plan;
  return { ok: true, shape: { kind: 'belt', part, frame: { ...frame, origin: addScaled(frame.origin, frame.normal, -spec.width / 2) } } };
}
