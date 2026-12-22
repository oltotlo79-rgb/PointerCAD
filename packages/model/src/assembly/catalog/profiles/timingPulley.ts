/**
 * 歯付きプーリー(台形歯形・直線の溝)の形(P-07)。外形の輪(外径の円弧と、溝ごとの直線 3 本)と穴の円を、面の幅だけ両側へ押し出す。
 *
 * - 外径は族の行の値(規格の表の歯数ごとの値そのまま)。溝の底の線は、溝の中心の線に直角で、中心から「外径の半径 − 溝の深さ hg」の所にあり、幅は bw。
 *   側面は底の角から外へ、溝の中心の線と φ をなす直線で、外径の円と交わる所まで。
 * - 溝の底と縁の丸みは描かない(族の行の簡略の印)。フランジは作らない。
 * - 部品の座標: 軸は +Z、溝の中央の面は z = 0(面の幅の半分ずつ両側)、1 つ目の溝の中心の線は +X。輪の中心・軸の約束
 *   (`families/timingPulleyWheel.ts`)と同じ。
 * - 底の角が外径の円の外に出る・溝が隣の溝と重なる・穴が溝の底に届く時は作らない(null)。
 */
import { exactExpressionValueFromNumber, expressionValueFromNumber } from '@pointercad/expression';

import { replaceSketch } from '../../../part/createPartDocument.js';
import type { PartDocument, ThreadRepresentation } from '../../../part/types.js';
import type { CoordinateInput, SketchFeature } from '../../../sketch/types.js';
import { activeSketch, withName } from '../../standard/partPrimitives.js';
import { buildProfileSection, type ProfileLoops } from '../../standard/profileExtrusion.js';
import type { SteelProfilePoint, SteelProfileSegment } from '../../standard/steelSectionProfiles.js';

/** 形を作る寸法(mm・度)。 */
export interface TimingPulleyDimensions {
  readonly toothCount: number;
  /** 外径(規格の表の値)。 */
  readonly outsideDiameter: number;
  /** 溝の片側の側面と、溝の中心を通る半径の線のなす角 φ(度)。 */
  readonly flankAngleDegrees: number;
  readonly bottomWidth: number;
  /** 外径の円から溝の底までの深さ hg。 */
  readonly depth: number;
  readonly faceWidth: number;
  readonly boreDiameter: number;
}

/** 1 つ目の溝(中心の線が +X)の形の数。 */
interface GrooveShape {
  readonly outerRadius: number;
  readonly bottomRadius: number;
  /** 底の角の +Y の側の点。 */
  readonly bottomCorner: SteelProfilePoint;
  /** 側面が外径の円と交わる点の、溝の中心の線からの角(ラジアン)。 */
  readonly topAngle: number;
  /** 隣の溝の中心の線との角 2π/z(ラジアン)。 */
  readonly spacing: number;
}

const positive = (values: readonly number[]): boolean => values.every((value) => Number.isFinite(value) && value > 0);

/** 1 つ目の溝の形の数。形が成り立たない時は null。 */
function grooveShape(dims: TimingPulleyDimensions): GrooveShape | null {
  const { toothCount, outsideDiameter, flankAngleDegrees, bottomWidth, depth, faceWidth, boreDiameter } = dims;
  if (!Number.isInteger(toothCount) || toothCount < 1 || flankAngleDegrees >= 90
    || !positive([outsideDiameter, flankAngleDegrees, bottomWidth, depth, faceWidth, boreDiameter])) return null;
  const outerRadius = outsideDiameter / 2;
  const bottomRadius = outerRadius - depth;
  const halfWidth = bottomWidth / 2;
  // 底の角が外径の円の内にあり、穴が溝の底の線(中心からの最も近い所は bottomRadius)より内にある。
  const inside = bottomRadius ** 2 + halfWidth ** 2 - outerRadius ** 2;
  if (bottomRadius <= 0 || inside >= 0 || boreDiameter / 2 >= bottomRadius) return null;
  // 側面 (bottomRadius, halfWidth) + t·(cos φ, sin φ) が外径の円と交わる t(正の根)。
  const angle = flankAngleDegrees * Math.PI / 180;
  const along = bottomRadius * Math.cos(angle) + halfWidth * Math.sin(angle);
  const reach = -along + Math.sqrt(along ** 2 - inside);
  const topAngle = Math.atan2(halfWidth + reach * Math.sin(angle), bottomRadius + reach * Math.cos(angle));
  const spacing = 2 * Math.PI / toothCount;
  // 溝の間に外径の円弧が残る(隣の溝と重ならない)。
  if (2 * topAngle >= spacing) return null;
  return { outerRadius, bottomRadius, bottomCorner: [bottomRadius, halfWidth], topAngle, spacing };
}

function onOuterCircle(radius: number, angle: number): SteelProfilePoint {
  return [radius * Math.cos(angle), radius * Math.sin(angle)];
}

/** 点 (x, y) を原点のまわりに angle だけ回す。 */
function rotated(point: SteelProfilePoint, angle: number): SteelProfilePoint {
  const [x, y] = point;
  return [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)];
}

/** 外形の輪(反時計回り)。溝ごとに、外径の円の上の点 → 底の角 2 つ → 外径の円の上の点、次の溝までの外径の円弧。 */
function outline(shape: GrooveShape, toothCount: number): readonly SteelProfileSegment[] {
  const { outerRadius, bottomCorner, topAngle, spacing } = shape;
  const [x, y] = bottomCorner;
  const segments: SteelProfileSegment[] = [];
  for (let index = 0; index < toothCount; index += 1) {
    const middle = index * spacing;
    const topRight = onOuterCircle(outerRadius, middle - topAngle);
    const bottomRight = rotated([x, -y], middle);
    const bottomLeft = rotated([x, y], middle);
    const topLeft = onOuterCircle(outerRadius, middle + topAngle);
    const startAngle = middle + topAngle;
    const endAngle = middle + spacing - topAngle;
    segments.push(
      { kind: 'line', from: topRight, to: bottomRight },
      { kind: 'line', from: bottomRight, to: bottomLeft },
      { kind: 'line', from: bottomLeft, to: topLeft },
      { kind: 'arc', from: topLeft, to: onOuterCircle(outerRadius, endAngle), center: [0, 0], radius: outerRadius, startAngle, endAngle },
    );
  }
  return segments;
}

function circleLoop(diameter: number): readonly SteelProfileSegment[] {
  const r = diameter / 2;
  return [
    { kind: 'arc', from: [r, 0], to: [-r, 0], center: [0, 0], radius: r, startAngle: 0, endAngle: Math.PI },
    { kind: 'arc', from: [-r, 0], to: [r, 0], center: [0, 0], radius: r, startAngle: Math.PI, endAngle: 2 * Math.PI },
  ];
}

const exactPoint = ([x, y]: SteelProfilePoint): CoordinateInput => ({
  mode: 'absolute', x: exactExpressionValueFromNumber(x), y: exactExpressionValueFromNumber(y), z: exactExpressionValueFromNumber(0),
});

/** 輪の線分 1 本・円弧 1 つの地物を、値を丸めない物にする。地物と線分の種類が違う時は null。 */
function exactFeature(feature: SketchFeature, segment: SteelProfileSegment): SketchFeature | null {
  if (segment.kind === 'line' && feature.kind === 'line') return { ...feature, from: exactPoint(segment.from), to: exactPoint(segment.to) };
  if (segment.kind !== 'arc' || feature.kind !== 'arc') return null;
  const degrees = (radians: number) => exactExpressionValueFromNumber(radians * 180 / Math.PI);
  return { ...feature, radius: exactExpressionValueFromNumber(segment.radius),
    startAngle: degrees(segment.startAngle), endAngle: degrees(segment.endAngle) };
}

/**
 * 外形の輪の点と円弧の角を、倍精度のまま(有効 12 桁に丸めずに)持たせる。点は外径の円の上と溝の底の角を cos・sin で出した
 * 計算の値で、共通の断面の作り(buildProfileSection)が座標を有効 12 桁に丸めると、短い側面(MXL で約 0.7 mm)の向きが
 * φ から最大 1e-9 度ずれる。輪は空の作図に最初に足した地物で、線分と同じ順に並ぶ。並びが合わない時は null。
 */
function withExactOutline(document: PartDocument, segments: readonly SteelProfileSegment[]): PartDocument | null {
  const sketch = activeSketch(document);
  const outlineFeatures = segments.map((segment, index) => {
    const feature = sketch.features[index];
    return feature === undefined ? null : exactFeature(feature, segment);
  });
  if (outlineFeatures.some((feature) => feature === null)) return null;
  const features = sketch.features.map((feature, index) => outlineFeatures[index] ?? feature);
  return replaceSketch(document, { ...sketch, features });
}

/**
 * 形を作る。形が成り立たない時は null。`representation` が省いた形(X-15g)の時は、外形の輪を外径の円にする(溝を描かない。
 * 穴・面の幅・置き方は同じ)。形が成り立つかは、どちらの形でも溝の寸法で確かめる。
 */
export function buildTimingPulleyPart(dims: TimingPulleyDimensions, name: string,
  representation: ThreadRepresentation = 'modeled'): PartDocument | null {
  const shape = grooveShape(dims);
  if (shape === null) return null;
  const segments = representation === 'simplified' ? circleLoop(dims.outsideDiameter) : outline(shape, dims.toothCount);
  const section: ProfileLoops = { segments, holes: [circleLoop(dims.boreDiameter)] };
  const document = withExactOutline(buildProfileSection(section, expressionValueFromNumber(dims.faceWidth)), section.segments);
  if (document === null) return null;
  // 本体は面の幅を両側へ半分ずつ。穴の工具は 2 倍の長さを両側へ伸ばし、工具の端面が本体の面と重ならないようにする
  // (前例 framePartShapes.ts の平板の穴)。穴を取り除けなかった時は失敗として扱う。
  const toolLength = expressionValueFromNumber(2 * dims.faceWidth);
  return withName({ ...document, solids: document.solids.map((feature, index) => {
    if (feature.kind === 'extrude') return index === 0 ? { ...feature, symmetric: true } : { ...feature, distance: toolLength, symmetric: true };
    if (feature.kind === 'boolean' && feature.operation === 'subtract') return { ...feature, requireRemoval: true as const };
    return feature;
  }) }, name);
}

/**
 * 形の体積(mm³)。(外径の円 − 溝 × z − 穴) × 面の幅。溝 1 つは、底の角 2 つと外径の円の上の点 2 つの台形と、
 * その上の弦と外径の円弧の間の弓形。形が成り立たない時は null。
 */
export function timingPulleyVolume(dims: TimingPulleyDimensions): number | null {
  const shape = grooveShape(dims);
  if (shape === null) return null;
  const { outerRadius, bottomRadius, topAngle } = shape;
  const chordHalf = outerRadius * Math.sin(topAngle);
  const trapezoid = (dims.bottomWidth / 2 + chordHalf) * (outerRadius * Math.cos(topAngle) - bottomRadius);
  const segment = outerRadius ** 2 / 2 * (2 * topAngle - Math.sin(2 * topAngle));
  const area = Math.PI * outerRadius ** 2 - dims.toothCount * (trapezoid + segment) - Math.PI * (dims.boreDiameter / 2) ** 2;
  return area * dims.faceWidth;
}

/** 省いた形(X-15g)の体積(mm³): (外径の円 − 穴) × 面の幅。溝の形が成り立たない時は null(省いた形も作らない)。 */
export function timingPulleyEnvelopeVolume(dims: TimingPulleyDimensions): number | null {
  if (grooveShape(dims) === null) return null;
  return Math.PI * ((dims.outsideDiameter / 2) ** 2 - (dims.boreDiameter / 2) ** 2) * dims.faceWidth;
}
