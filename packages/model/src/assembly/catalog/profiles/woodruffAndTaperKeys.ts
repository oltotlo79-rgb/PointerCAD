import { exactExpressionValueFromNumber } from '@pointercad/expression';

import { createEmptyPartDocument, replaceSketch, replaceSolid } from '../../../part/createPartDocument.js';
import type { PartDocument } from '../../../part/types.js';
import { activeSketch, appendExtrude, withName } from '../../standard/partPrimitives.js';
import { appendProfileLoop } from '../../standard/profileExtrusion.js';
import type { SteelProfilePoint, SteelProfileSegment } from '../../standard/steelSectionProfiles.js';

export interface WoodruffDimensions {
  readonly width: number;
  readonly parentDiameter: number;
  readonly height: number;
  readonly flatHeight?: number;
}

interface WoodruffCircle {
  readonly centre: SteelProfilePoint;
  readonly radius: number;
}

function line(from: SteelProfilePoint, to: SteelProfilePoint): SteelProfileSegment {
  return { kind: 'line', from, to };
}

function arc(circle: WoodruffCircle, from: SteelProfilePoint, to: SteelProfilePoint): SteelProfileSegment {
  const centre = circle.centre;
  const angle = (point: SteelProfilePoint): number => Math.atan2(point[1] - centre[1], point[0] - centre[0]);
  return { kind: 'arc', from, to, center: centre, radius: circle.radius, startAngle: angle(from), endAngle: angle(to) };
}

function halfChord(radius: number, ordinate: number): number {
  return Math.sqrt((radius - ordinate) * (radius + ordinate));
}

export function woodruffKeyOutline(dims: WoodruffDimensions): readonly SteelProfileSegment[] | null {
  const { width, parentDiameter, height, flatHeight } = dims;
  const radius = parentDiameter / 2;
  if (![width, radius, height].every((value) => Number.isFinite(value) && value > 0) || height >= radius
    || (flatHeight !== undefined && !(flatHeight > 0 && flatHeight < height))) return null;
  const centre: SteelProfilePoint = [0, radius - height];
  const top = halfChord(radius, -centre[1]);
  const left: SteelProfilePoint = [-top, 0], right: SteelProfilePoint = [top, 0];
  const circle = { centre, radius };
  if (flatHeight === undefined) return [arc(circle, left, right), line(right, left)];
  const bottom = halfChord(radius, -flatHeight - centre[1]);
  const bottomLeft: SteelProfilePoint = [-bottom, -flatHeight], bottomRight: SteelProfilePoint = [bottom, -flatHeight];
  return [arc(circle, left, bottomLeft), line(bottomLeft, bottomRight), arc(circle, bottomRight, right), line(right, left)];
}

function buildKeyOutline(segments: readonly SteelProfileSegment[], width: number, name: string): PartDocument {
  const document = createEmptyPartDocument();
  const { sketch, faceId } = appendProfileLoop(activeSketch(document), segments, 'xz');
  const extrusion = appendExtrude(replaceSketch(document, sketch),
    { sketchId: sketch.id, faceFeatureId: faceId }, exactExpressionValueFromNumber(width));
  const centred = replaceSolid(extrusion.document, extrusion.feature.id, { ...extrusion.feature, symmetric: true });
  return withName(centred, name);
}

export function buildWoodruffKey(dims: WoodruffDimensions, name: string): PartDocument | null {
  const segments = woodruffKeyOutline(dims);
  return segments === null ? null : buildKeyOutline(segments, dims.width, name);
}

export interface HeadlessTaperKeyDimensions {
  readonly width: number;
  readonly heightAtThickEnd: number;
  readonly length: number;
  readonly minimumLength: number;
  readonly maximumLength: number;
}

export function headlessTaperKeyOutline(dims: HeadlessTaperKeyDimensions): readonly SteelProfileSegment[] | null {
  const { width, heightAtThickEnd: height, length, minimumLength, maximumLength } = dims;
  if (![width, height, length, minimumLength, maximumLength].every((value) => Number.isFinite(value) && value > 0)
    || length < minimumLength || length > maximumLength || height <= length / 100) return null;
  const thickBottom: SteelProfilePoint = [0, 0], thinBottom: SteelProfilePoint = [length, 0];
  const thinTop: SteelProfilePoint = [length, height - length / 100], thickTop: SteelProfilePoint = [0, height];
  return [line(thickBottom, thinBottom), line(thinBottom, thinTop), line(thinTop, thickTop), line(thickTop, thickBottom)];
}

export function buildHeadlessTaperKey(dims: HeadlessTaperKeyDimensions, name: string): PartDocument | null {
  const segments = headlessTaperKeyOutline(dims);
  return segments === null ? null : buildKeyOutline(segments, dims.width, name);
}
