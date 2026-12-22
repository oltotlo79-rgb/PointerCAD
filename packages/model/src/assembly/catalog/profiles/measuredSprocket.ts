import { exactExpressionValueFromNumber } from '@pointercad/expression';

import { withinMagnitude } from '../../../numericTolerance.js';
import { replaceSketch } from '../../../part/createPartDocument.js';
import type { PartDocument, ThreadRepresentation } from '../../../part/types.js';
import { absoluteCoordinate, appendFeature, nextFeatureId, nextFeatureName } from '../../../sketch/createSketchDocument.js';
import { DEFAULT_WORK_PLANE_ID } from '../../../sketch/planeMath.js';
import { SKETCH_TOLERANCE_MM } from '../../../sketch/vec3.js';
import { wheelReferenceRadius } from '../../drive/wheelGeometry.js';
import { activeSketch, withName } from '../../standard/partPrimitives.js';
import { buildProfileSection } from '../../standard/profileExtrusion.js';
import type { SteelProfilePoint, SteelProfileSegment } from '../../standard/steelSectionProfiles.js';

export const MIN_SPROCKET_TEETH = 9;
export const MAX_SPROCKET_TEETH = 150;

/** 対称な単列スプロケットの測定寸法。座の円弧・接する歯面円弧・歯先円弧を指定する。 */
export interface MeasuredSprocketDimensions {
  readonly teeth: number;
  readonly pitch: number;
  readonly tipDiameter: number;
  readonly rootDiameter: number;
  readonly seatRadius: number;
  readonly seatAngle: number;
  readonly tipChord: number;
  readonly faceWidth: number;
  readonly boreDiameter: number;
}

type Arc = Extract<SteelProfileSegment, { kind: 'arc' }>;
const ORIGIN: SteelProfilePoint = [0, 0];
const TURN = 2 * Math.PI;
const DEG = Math.PI / 180;

function unit(angle: number): SteelProfilePoint {
  return [Math.cos(angle), Math.sin(angle)];
}

function circlePoint(center: SteelProfilePoint, radius: number, angle: number): SteelProfilePoint {
  return [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)];
}

function arc(center: SteelProfilePoint, radius: number, startAngle: number, endAngle: number): Arc {
  return { kind: 'arc', center, radius, startAngle, endAngle,
    from: circlePoint(center, radius, startAngle), to: circlePoint(center, radius, endAngle) };
}

const dot = ([x, y]: SteelProfilePoint, [u, v]: SteelProfilePoint): number => x * u + y * v;
const positiveTurn = (angle: number): number => ((angle % TURN) + TURN) % TURN;

function angleOnArc(arc: Arc, angle: number): boolean {
  const travel = arc.endAngle - arc.startAngle;
  return withinMagnitude(positiveTurn(Math.sign(travel) * (angle - arc.startAngle)), Math.abs(travel));
}

/** 弧上の極角の進行方向と原点からの距離は、端点と中心方向の極値だけで決まる。 */
function hasIncreasingPolarAngle(arc: Arc, root: number, tip: number): boolean {
  const direction = Math.atan2(arc.center[1], arc.center[0]);
  const angles = [arc.startAngle, arc.endAngle, ...[direction, direction + Math.PI].filter((angle) => angleOnArc(arc, angle))];
  const sign = Math.sign(arc.endAngle - arc.startAngle);
  return angles.every((angle) => {
    const radial = Math.hypot(...circlePoint(arc.center, arc.radius, angle));
    return sign * (arc.radius + dot(arc.center, unit(angle))) > SKETCH_TOLERANCE_MM
      && radial >= root - SKETCH_TOLERANCE_MM && radial <= tip + SKETCH_TOLERANCE_MM;
  });
}

/** 座の終点 A で座に接し、指定した歯先端 B を通る円。中心は座の法線上の一点に決まる。 */
function tangentFlank(seat: Arc, target: SteelProfilePoint): Arc | null {
  const from = seat.to;
  const normal = unit(seat.endAngle);
  const delta: SteelProfilePoint = [target[0] - from[0], target[1] - from[1]];
  const along = 2 * dot(normal, delta);
  if (withinMagnitude(along, SKETCH_TOLERANCE_MM)) return null;
  const offset = dot(delta, delta) / along;
  if (!Number.isFinite(offset) || withinMagnitude(offset, SKETCH_TOLERANCE_MM)) return null;
  const center: SteelProfilePoint = [from[0] + offset * normal[0], from[1] + offset * normal[1]];
  const start = Math.atan2(from[1] - center[1], from[0] - center[0]);
  const end = Math.atan2(target[1] - center[1], target[0] - center[0]);
  const sign = Math.sign(offset);
  const travel = positiveTurn(sign * (end - start));
  if (!(travel > 0 && travel < Math.PI)) return null;
  return arc(center, Math.abs(offset), start, start + sign * travel);
}

function rotateArc(segment: Arc, angle: number): Arc {
  const [x, y] = segment.center;
  const [c, s] = unit(angle);
  return arc([x * c - y * s, x * s + y * c], segment.radius, segment.startAngle + angle, segment.endAngle + angle);
}

/** 軸穴が歯底に達する、歯面が隣の歯と交差する、または指定寸法から形が定まらない場合は null。 */
export function measuredSprocketProfile(dimensions: MeasuredSprocketDimensions): {
  readonly pitchRadius: number;
  readonly tooth: readonly Arc[];
  readonly step: number;
} | null {
  const { teeth, pitch, rootDiameter, tipDiameter, seatRadius, seatAngle, tipChord, faceWidth, boreDiameter } = dimensions;
  if (!Object.values(dimensions).every((value) => Number.isFinite(value) && value > 0)
    || !Number.isInteger(teeth) || teeth < MIN_SPROCKET_TEETH || teeth > MAX_SPROCKET_TEETH
    || seatAngle >= 180 || tipChord >= tipDiameter || !Number.isFinite(2 * faceWidth)) return null;
  const pitchRadius = wheelReferenceRadius({ type: 'sprocket', toothCount: teeth, pitch });
  const root = rootDiameter / 2, tip = tipDiameter / 2, bore = boreDiameter / 2;
  if (pitchRadius === null || !Number.isFinite(pitchRadius) || !(bore + SKETCH_TOLERANCE_MM < root && root < pitchRadius && pitchRadius < tip)) return null;
  const step = TURN / teeth;
  const opening = step / 2 - Math.asin(tipChord / tipDiameter);
  const seatHalf = seatAngle * DEG / 2;
  const seat = arc([root + seatRadius, 0], seatRadius, Math.PI + seatHalf, Math.PI - seatHalf);
  if (!(opening > Math.atan2(seat.to[1], seat.to[0]))) return null;
  const flank = tangentFlank(seat, circlePoint(ORIGIN, tip, opening));
  if (flank === null || !hasIncreasingPolarAngle(seat, root, tip) || !hasIncreasingPolarAngle(flank, root, tip)) return null;
  const mirrored = arc([flank.center[0], -flank.center[1]], flank.radius, -flank.endAngle, -flank.startAngle);
  return { pitchRadius, step, tooth: [mirrored, seat, flank, arc(ORIGIN, tip, opening, step - opening)] };
}

/**
 * 歯幅の中央が z=0。軸穴は同じ +Z 軸に沿って両端の面を貫く。`representation` が省いた形(X-15g)の時は、外形を歯先円にする
 * (歯を描かない。軸穴・歯幅・ピッチ円の補助線は同じ)。形が成り立つかは、どちらの形でも歯の寸法で確かめる。
 */
export function buildMeasuredSprocket(dimensions: MeasuredSprocketDimensions, name: string,
  representation: ThreadRepresentation = 'modeled'): PartDocument | null {
  const profile = measuredSprocketProfile(dimensions);
  if (profile === null) return null;
  const tip = dimensions.tipDiameter / 2;
  const segments = representation === 'simplified' ? [arc(ORIGIN, tip, 0, Math.PI), arc(ORIGIN, tip, Math.PI, TURN)]
    : Array.from({ length: dimensions.teeth }, (_, index) =>
      profile.tooth.map((segment) => rotateArc(segment, index * profile.step))).flat();
  const bore = dimensions.boreDiameter / 2;
  const document = buildProfileSection({ segments, holes: [[arc(ORIGIN, bore, 0, Math.PI), arc(ORIGIN, bore, Math.PI, TURN)]] },
    exactExpressionValueFromNumber(dimensions.faceWidth));
  const sketch = activeSketch(document);
  const pitchedSketch = appendFeature(sketch, { id: nextFeatureId(sketch, 'arc'), name: nextFeatureName(sketch, 'arc'),
    kind: 'arc', planeId: DEFAULT_WORK_PLANE_ID, construction: true, center: absoluteCoordinate(0, 0, 0),
    radius: exactExpressionValueFromNumber(profile.pitchRadius), startAngle: exactExpressionValueFromNumber(0),
    endAngle: exactExpressionValueFromNumber(360) });
  const pitched = replaceSketch(document, pitchedSketch);
  return withName({ ...pitched, solids: pitched.solids.map((feature, index) => {
    if (feature.kind === 'extrude') return index === 0 ? { ...feature, symmetric: true }
      : { ...feature, symmetric: true, distance: exactExpressionValueFromNumber(2 * dimensions.faceWidth) };
    return feature.kind === 'boolean' && feature.operation === 'subtract'
      ? { ...feature, requireRemoval: true as const } : feature;
  }) }, name);
}

/** 省いた形(X-15g)の体積(mm³): (歯先円 − 軸穴) × 歯幅。歯の形が成り立たない時は null(省いた形も作らない)。 */
export function measuredSprocketEnvelopeVolume(dimensions: MeasuredSprocketDimensions): number | null {
  if (measuredSprocketProfile(dimensions) === null) return null;
  return Math.PI * ((dimensions.tipDiameter / 2) ** 2 - (dimensions.boreDiameter / 2) ** 2) * dimensions.faceWidth;
}
