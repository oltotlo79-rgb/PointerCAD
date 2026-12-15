import { exactExpressionValueFromNumber } from '@pointercad/expression';

import { addSketch, appendSolid, createPrimitiveFeature, createSketchFor } from '../../../part/createPartDocument.js';
import type { PartDocument } from '../../../part/types.js';
import { appendFeature, DEFAULT_FACE_COLOR, nextFeatureId, nextFeatureName } from '../../../sketch/createSketchDocument.js';
import { DEFAULT_WORK_PLANE_ID } from '../../../sketch/planeMath.js';
import { appendBoolean, appendExtrude } from '../../standard/partPrimitives.js';
import { planMeasuredFlangedCoupling } from './planMeasuredFlangedCoupling.js';
import { buildSteppedShaftSection, exactSectionCoordinate } from './steppedShaft.js';

type CouplingInput = Parameters<typeof planMeasuredFlangedCoupling>[0];
type HubPlan = NonNullable<ReturnType<typeof planMeasuredFlangedCoupling>>[number];
interface PartStage {
  readonly document: PartDocument;
  readonly id: string;
}
type Point = readonly [x: number, y: number];
const exact = exactExpressionValueFromNumber;

function cutCircularHole(document: PartDocument, targetId: string, center: Point, drilling: HubPlan['drilling']): PartStage {
  const outline = createPrimitiveFeature(document, 'cylinder', {
    kind: 'coordinate',
    value: exactSectionCoordinate(center[0], center[1], drilling.start),
  });
  const tool = {
    ...outline,
    shape: { kind: 'cylinder' as const, radius: exact(drilling.diameter / 2), height: exact(drilling.end - drilling.start) },
  };
  const cut = appendBoolean(appendSolid(document, tool), 'subtract', targetId, tool.id);
  return { document: cut.document, id: cut.feature.id };
}

function keywayOutline(bore: Extract<HubPlan['bore'], { kind: 'finished' }>): readonly Point[] {
  const keyway = bore.keyway;
  if (keyway === undefined) return [];
  const halfWidth = keyway.width / 2;
  const stop = bore.diameter / 2 + keyway.depth;
  const angle = (keyway.phaseDegrees % 360) * (Math.PI / 180);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const aligned: readonly Point[] = [[0, -halfWidth], [stop, -halfWidth], [stop, halfWidth], [0, halfWidth]];
  return aligned.map(([x, y]): Point => [x * cos - y * sin, x * sin + y * cos]);
}

function cutKeyway(part: PartStage, outline: readonly Point[], length: number): PartStage {
  let sketch = createSketchFor(part.document);
  const boundary: { featureId: string }[] = [];
  for (const [index, start] of outline.entries()) {
    const end = outline[(index + 1) % outline.length];
    const id = nextFeatureId(sketch, 'line');
    sketch = appendFeature(sketch, { id, name: nextFeatureName(sketch, 'line'), kind: 'line',
      planeId: DEFAULT_WORK_PLANE_ID, construction: false,
      from: exactSectionCoordinate(start[0], start[1], 0), to: exactSectionCoordinate(end[0], end[1], 0) });
    boundary.push({ featureId: id });
  }
  const faceId = nextFeatureId(sketch, 'face');
  sketch = appendFeature(sketch, { id: faceId, name: nextFeatureName(sketch, 'face'), kind: 'face',
    planeId: DEFAULT_WORK_PLANE_ID, color: DEFAULT_FACE_COLOR, boundary });
  const tool = appendExtrude(addSketch(part.document, sketch), { sketchId: sketch.id, faceFeatureId: faceId }, exact(length));
  const cut = appendBoolean(tool.document, 'subtract', part.id, tool.feature.id);
  return { document: cut.document, id: cut.feature.id };
}

/** Each hub uses normal part construction. Only the requested side becomes the catalog part. */
export function buildMeasuredCouplingHub(input: CouplingInput, side: 'first' | 'second', name: string): PartDocument | null {
  const plans = planMeasuredFlangedCoupling(input);
  if (plans === null) return null;
  const target = plans[side === 'first' ? 0 : 1];
  const { bore, drilling } = target;
  const base = buildSteppedShaftSection(target.section, name, exactSectionCoordinate);
  const hub = base.solids.at(-1);
  if (hub === undefined) return null;
  const { circleDiameter, count, phaseDegrees } = drilling.pattern;
  const radius = circleDiameter / 2, phase = (phaseDegrees % 360) * (Math.PI / 180);
  let part = { document: base, id: hub.id };
  if (bore.kind === 'finished' && bore.keyway !== undefined) {
    part = cutKeyway(part, keywayOutline(bore), target.length);
  }
  for (let hole = 0; hole < count; hole += 1) {
    const angle = phase + (2 * Math.PI * hole) / count;
    part = cutCircularHole(part.document, part.id, [radius * Math.cos(angle), radius * Math.sin(angle)], drilling);
  }
  return part.document;
}
