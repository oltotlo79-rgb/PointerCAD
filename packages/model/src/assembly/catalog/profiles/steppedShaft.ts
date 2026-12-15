/**
 * 段付き軸の形(軸の中心の線のまわりに、半径と高さの折れ線を 1 周回して作る)。
 * キー溝付きの段付き軸の族(families/keywaySteppedShaft.ts)が読む。族の行の値は持たない。
 */
import { exactExpressionValueFromNumber } from '@pointercad/expression';

import { appendSolid, createEmptyPartDocument, nextSolidId, nextSolidName, replaceSketch } from '../../../part/createPartDocument.js';
import type { PartDocument } from '../../../part/types.js';
import { absoluteCoordinate, appendFeature, DEFAULT_FACE_COLOR, nextFeatureId, nextFeatureName } from '../../../sketch/createSketchDocument.js';
import { withName } from '../../standard/partPrimitives.js';

export function increasingAxialEnd(start: number, length: number): number | null {
  const end = start + length;
  return Number.isFinite(end) && start >= 0 && length > 0 && end > start ? end : null;
}

/** Preserve supplied dimensions in catalog families that use a published nominal section. */
export function exactSectionCoordinate(x: number, y: number, z: number): ReturnType<typeof absoluteCoordinate> {
  return {
    mode: 'absolute',
    x: exactExpressionValueFromNumber(x),
    y: exactExpressionValueFromNumber(y),
    z: exactExpressionValueFromNumber(z),
  };
}

export function buildSteppedShaftSection(outline: readonly (readonly number[])[], name: string,
  coordinate = absoluteCoordinate): PartDocument {
  const part = createEmptyPartDocument();
  let sketch = part.sketches[0];
  const boundary: { featureId: string }[] = [];
  for (const [index, [radius, height]] of outline.entries()) {
    const [nextRadius, nextHeight] = outline[(index + 1) % outline.length];
    const id = nextFeatureId(sketch, 'line');
    sketch = appendFeature(sketch, { id, name: nextFeatureName(sketch, 'line'), kind: 'line', planeId: 'xz',
      construction: false, from: coordinate(radius, 0, height), to: coordinate(nextRadius, 0, nextHeight) });
    boundary.push({ featureId: id });
  }
  const faceId = nextFeatureId(sketch, 'face');
  const document = replaceSketch(part, appendFeature(sketch, { id: faceId, name: nextFeatureName(sketch, 'face'),
    kind: 'face', planeId: 'xz', color: DEFAULT_FACE_COLOR, boundary }));
  return withName(appendSolid(document, { id: nextSolidId(document, 'revolve'), name: nextSolidName(document, 'revolve'),
    kind: 'revolve', suppressed: false, profile: { sketchId: sketch.id, faceFeatureId: faceId },
    axis: { kind: 'world', axis: 'z' }, angle: exactExpressionValueFromNumber(360), reversed: false }), name);
}
