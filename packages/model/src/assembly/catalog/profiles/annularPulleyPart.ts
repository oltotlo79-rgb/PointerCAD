import { exactExpressionValueFromNumber } from '@pointercad/expression';

import { appendSolid, createEmptyPartDocument, nextSolidId, nextSolidName, replaceSketch } from '../../../part/createPartDocument.js';
import type { PartDocument, RevolveFeature } from '../../../part/types.js';
import { appendFeature, DEFAULT_FACE_COLOR, nextFeatureId, nextFeatureName } from '../../../sketch/createSketchDocument.js';
import type { CoordinateInput, SketchArcFeature, SketchDocument, SketchFaceFeature, SketchLineFeature } from '../../../sketch/types.js';
import { activeSketch, withName } from '../../standard/partPrimitives.js';
import type { SteelProfilePoint, SteelProfileSegment } from '../../standard/steelSectionProfiles.js';
import { annularPulleySection, type AnnularPulleyRim } from './annularPulleyRim.js';

const PLANE = 'xz';

function world([radius, axial]: SteelProfilePoint): CoordinateInput {
  return {
    mode: 'absolute',
    x: exactExpressionValueFromNumber(radius),
    y: exactExpressionValueFromNumber(0),
    z: exactExpressionValueFromNumber(axial),
  };
}

function sketchCurve(sketch: SketchDocument, segment: SteelProfileSegment): SketchLineFeature | SketchArcFeature {
  const kind = segment.kind;
  const common = { id: nextFeatureId(sketch, kind), name: nextFeatureName(sketch, kind), planeId: PLANE, construction: false };
  if (kind === 'line') {
    return { ...common, kind, from: world(segment.from), to: world(segment.to) };
  }
  return {
    ...common,
    kind,
    center: world(segment.center),
    radius: exactExpressionValueFromNumber(segment.radius),
    startAngle: exactExpressionValueFromNumber(segment.startAngle * 180 / Math.PI),
    endAngle: exactExpressionValueFromNumber(segment.endAngle * 180 / Math.PI),
  };
}

/** Create an editable native sketch and Z-axis revolve from a validated XZ section. */
export function buildPulleySectionPart(section: readonly SteelProfileSegment[] | null, name: string): PartDocument | null {
  if (section === null) return null;
  const document = createEmptyPartDocument();
  let sketch = activeSketch(document);
  const boundary: SketchFaceFeature['boundary'][number][] = [];
  for (const segment of section) {
    const curve = sketchCurve(sketch, segment);
    sketch = appendFeature(sketch, curve);
    boundary.push({ featureId: curve.id });
  }
  const face: SketchFaceFeature = {
    id: nextFeatureId(sketch, 'face'), name: nextFeatureName(sketch, 'face'), planeId: PLANE,
    kind: 'face', boundary, color: DEFAULT_FACE_COLOR,
  };
  const profile = { sketchId: sketch.id, faceFeatureId: face.id };
  const outlined = replaceSketch(document, appendFeature(sketch, face));
  const solid: RevolveFeature = {
    id: nextSolidId(outlined, 'revolve'), name: nextSolidName(outlined, 'revolve'), kind: 'revolve', suppressed: false,
    profile, axis: { kind: 'world', axis: 'z' }, angle: exactExpressionValueFromNumber(360), reversed: false,
  };
  return withName(appendSolid(outlined, solid), name);
}

export function buildAnnularPulleyPart(rim: AnnularPulleyRim, name: string): PartDocument | null {
  return buildPulleySectionPart(annularPulleySection(rim), name);
}
