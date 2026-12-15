/**
 * 線分と円弧の閉じた輪で書いた断面を、作図面の面にして押し出す(鋼材の r2 の断面と、長さを持つ族〔T スロットフレーム〕が共に使う)。
 * buildStandardPart.ts から移した物で、作る部品文書は前と同じ(フィーチャーの順・名前・値)。
 */
import { exactExpressionValueFromNumber, expressionValueFromNumber, type ExpressionValue } from '@pointercad/expression';

import { createEmptyPartDocument, replaceSketch } from '../../part/createPartDocument.js';
import type { PartDocument } from '../../part/types.js';
import {
  absoluteCoordinate, appendFeature, DEFAULT_FACE_COLOR, nextFeatureId, nextFeatureName,
} from '../../sketch/createSketchDocument.js';
import { DEFAULT_WORK_PLANE_ID } from '../../sketch/planeMath.js';
import type { SketchArcFeature, SketchDocument, SketchFaceFeature, SketchLineFeature } from '../../sketch/types.js';
import { activeSketch, appendBoolean, appendExtrude } from './partPrimitives.js';
import type { SteelProfilePoint, SteelProfileSegment } from './steelSectionProfiles.js';

/** 押し出す断面: 外の輪 1 本と、中空の内の輪(無ければ空)。どの輪も線分と円弧を順につないだ閉じた輪。 */
export interface ProfileLoops {
  readonly segments: readonly SteelProfileSegment[];
  readonly holes: readonly (readonly SteelProfileSegment[])[];
}

type SectionPlane = 'xy' | 'xz';

function sectionCoordinate(point: SteelProfilePoint, plane: SectionPlane): ReturnType<typeof absoluteCoordinate> {
  if (plane === 'xy') return absoluteCoordinate(point[0], point[1], 0);
  return { mode: 'absolute', x: exactExpressionValueFromNumber(point[0]),
    y: exactExpressionValueFromNumber(0), z: exactExpressionValueFromNumber(point[1]) };
}

/** One closed profile loop and its face. The r1 sections use exactly one loop, with the original feature order. */
export function appendProfileLoop(start: SketchDocument, segments: readonly SteelProfileSegment[],
  plane: SectionPlane = DEFAULT_WORK_PLANE_ID):
{ readonly sketch: SketchDocument; readonly faceId: string } {
  const expression = plane === 'xy' ? expressionValueFromNumber : exactExpressionValueFromNumber;
  let sketch = start;
  const boundary: { featureId: string }[] = [];
  for (const segment of segments) {
    const feature: SketchLineFeature | SketchArcFeature = segment.kind === 'line' ? {
      id: nextFeatureId(sketch, 'line'), name: nextFeatureName(sketch, 'line'),
      planeId: plane, kind: 'line', construction: false,
      from: sectionCoordinate(segment.from, plane),
      to: sectionCoordinate(segment.to, plane),
    } : {
      id: nextFeatureId(sketch, 'arc'), name: nextFeatureName(sketch, 'arc'),
      planeId: plane, kind: 'arc', construction: false,
      center: sectionCoordinate(segment.center, plane),
      radius: expression(segment.radius),
      startAngle: expression(segment.startAngle * 180 / Math.PI),
      endAngle: expression(segment.endAngle * 180 / Math.PI),
    };
    sketch = appendFeature(sketch, feature);
    boundary.push({ featureId: feature.id });
  }
  const face: SketchFaceFeature = {
    id: nextFeatureId(sketch, 'face'), name: nextFeatureName(sketch, 'face'),
    planeId: plane, kind: 'face', boundary, color: DEFAULT_FACE_COLOR,
  };
  return { sketch: appendFeature(sketch, face), faceId: face.id };
}

/**
 * Extrude the outer loop; a hollow section (rectangular tube) also extrudes each inner loop and subtracts it,
 * like the round pipe's two cylinders. The first solid stays the outer stock extrude (steelFinishedLength).
 */
export function appendProfileSection(document: PartDocument, section: ProfileLoops, length: ExpressionValue):
ReturnType<typeof appendExtrude> | ReturnType<typeof appendBoolean> {
  const outer = appendProfileLoop(activeSketch(document), section.segments);
  let sketch = outer.sketch;
  const holeFaceIds: string[] = [];
  for (const hole of section.holes) {
    const added = appendProfileLoop(sketch, hole);
    sketch = added.sketch;
    holeFaceIds.push(added.faceId);
  }
  document = replaceSketch(document, sketch);
  const body = appendExtrude(document, { sketchId: sketch.id, faceFeatureId: outer.faceId }, length);
  let result: ReturnType<typeof appendExtrude> | ReturnType<typeof appendBoolean> = body;
  for (const faceId of holeFaceIds) {
    const hole = appendExtrude(result.document, { sketchId: sketch.id, faceFeatureId: faceId }, length);
    result = appendBoolean(hole.document, 'subtract', result.feature.id, hole.feature.id);
  }
  return result;
}

export function buildProfileSection(section: ProfileLoops, length: ExpressionValue): PartDocument {
  return appendProfileSection(createEmptyPartDocument(), section, length).document;
}
