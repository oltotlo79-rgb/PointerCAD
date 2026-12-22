import { expressionValueFromNumber } from '@pointercad/expression';

import { withinMagnitude } from '../../../numericTolerance.js';
import { appendSolid, createEmptyPartDocument, replaceSketch } from '../../../part/createPartDocument.js';
import type { PartDocument, RuledSection } from '../../../part/types.js';
import { absoluteCoordinate } from '../../../sketch/createSketchDocument.js';
import { DEFAULT_WORK_PLANE_ID } from '../../../sketch/planeMath.js';
import type { SketchLineFeature } from '../../../sketch/types.js';
import { activeSketch, appendCylinder, withName } from '../../standard/partPrimitives.js';
import { buildProfileSection } from '../../standard/profileExtrusion.js';
import type { SteelProfilePoint } from '../../standard/steelSectionProfiles.js';

const radians = Math.PI / 180;
const flankSamples = 8;
const maximumLoftEdges = 4096;
const maximumHelixAngle = 45;
const maximumTwist = Math.PI;

export interface ToothInput {
  readonly module: number;
  readonly teeth: number;
  readonly pressureAngle: number;
  readonly addendum: number;
  readonly dedendum: number;
  readonly width: number;
  readonly phase: number;
}

function valid(input: ToothInput): boolean {
  return Object.values(input).every(Number.isFinite)
    && input.module >= 0.1 && input.module <= 100
    && Number.isInteger(input.teeth) && input.teeth >= 4 && input.teeth <= 120
    && input.pressureAngle > 0 && input.pressureAngle <= 45
    && input.addendum > 0 && input.dedendum > 0
    && input.width > 0 && input.width <= 2000;
}

function polar(radius: number, angle: number): SteelProfilePoint {
  return [radius * Math.cos(angle), radius * Math.sin(angle)];
}

function involute(radius: number, base: number): number {
  const tangent = Math.sqrt(Math.max(0, (radius / base) ** 2 - 1));
  return tangent - Math.atan(tangent);
}

export function wheelOutline(input: ToothInput) {
  if (!valid(input)) return null;
  const pitch = input.module * input.teeth / 2;
  const root = pitch - input.dedendum;
  const tip = pitch + input.addendum;
  const base = pitch * Math.cos(input.pressureAngle * radians);
  const start = Math.max(root, base);
  const halfPitch = Math.PI / input.teeth;
  const half = (radius: number) => halfPitch / 2 + involute(pitch, base) - involute(radius, base);
  if (root <= 0 || tip <= start || half(tip) <= 0 || half(start) >= halfPitch) return null;
  const radii = Array.from({ length: flankSamples + 1 }, (_, i) => start + (tip - start) * i / flankSamples);
  const points: SteelProfilePoint[] = [];
  const phase = (input.phase % 360) * radians;
  for (let i = 0; i < input.teeth; i += 1) {
    const center = phase + 2 * halfPitch * i;
    if (root < start) points.push(polar(root, center - half(start)));
    for (const radius of radii) points.push(polar(radius, center - half(radius)));
    points.push(polar(tip, center));
    for (let j = radii.length - 1; j >= 0; j -= 1) points.push(polar(radii[j], center + half(radii[j])));
    if (root < start) points.push(polar(root, center + half(start)));
    points.push(polar(root, center + halfPitch));
  }
  return { points, pitch, tip };
}

export function rackOutline(input: ToothInput, back: number): readonly SteelProfilePoint[] | null {
  if (!valid(input) || !Number.isFinite(back) || back <= 0 || back > 1000) return null;
  const pitch = Math.PI * input.module;
  const slope = Math.tan(input.pressureAngle * radians);
  const halfRoot = pitch / 4 + input.dedendum * slope;
  const halfTip = pitch / 4 - input.addendum * slope;
  if (halfTip <= 0 || halfRoot >= pitch / 2) return null;
  const length = pitch * input.teeth;
  const bottom = -input.dedendum - back;
  const points: SteelProfilePoint[] = [[0, -input.dedendum]];
  for (let i = 0; i < input.teeth; i += 1) {
    const center = (i + 0.5) * pitch;
    points.push([center - halfRoot, -input.dedendum], [center - halfTip, input.addendum],
      [center + halfTip, input.addendum], [center + halfRoot, -input.dedendum]);
  }
  points.push([length, -input.dedendum], [length, bottom], [0, bottom]);
  return points.reverse();
}

export function outlineArea(points: readonly SteelProfilePoint[]): number {
  return Math.abs(points.reduce((area, [x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length];
    return area + x * nextY - y * nextX;
  }, 0)) / 2;
}

export function straightToothPart(points: readonly SteelProfilePoint[], width: number, name: string): PartDocument {
  return withName(buildProfileSection({
    segments: points.map((from, index) => ({ kind: 'line', from, to: points[(index + 1) % points.length] })), holes: [],
  }, expressionValueFromNumber(width)), name);
}

/**
 * 歯車の省いた形(X-15g): 歯先円の円柱。歯の押し出し(`straightToothPart`)・ねじれ(`helicalToothPart`)と同じく z = 0 から歯幅まで。
 */
export function tipCylinderPart(tipRadius: number, width: number, name: string): PartDocument {
  return withName(appendCylinder(createEmptyPartDocument(), tipRadius, expressionValueFromNumber(width)).document, name);
}

export function helicalTwist(input: ToothInput, pitchRadius: number, helixAngle: number): number | null {
  if (helixAngle === 0 || !withinMagnitude(helixAngle, maximumHelixAngle)) return null;
  const twist = input.width * Math.tan(helixAngle * radians) / pitchRadius;
  return withinMagnitude(twist, maximumTwist) ? twist : null;
}

function helixSections(twist: number): number {
  return Math.max(2, Math.ceil(Math.abs(twist) / (5 * radians)));
}

export function helixFitsBudget(pointCount: number, twist: number): boolean {
  return pointCount * (helixSections(twist) + 1) <= maximumLoftEdges;
}

export function helicalToothPart(points: readonly SteelProfilePoint[], twist: number, width: number,
  name: string): PartDocument | null {
  if (!helixFitsBudget(points.length, twist)) return null;
  const steps = helixSections(twist);
  const document = createEmptyPartDocument();
  const sketch = activeSketch(document);
  const lines: SketchLineFeature[] = [];
  const sections: RuledSection[] = [];
  for (let index = 0; index <= steps; index += 1) {
    const fraction = index / steps;
    const angle = twist * fraction;
    const ct = Math.cos(angle);
    const st = Math.sin(angle);
    const coordinates = points.map(([x, y]) => absoluteCoordinate(ct * x - st * y, st * x + ct * y, width * fraction));
    const curveIds: string[] = [];
    for (const [i, from] of coordinates.entries()) {
      const id = 'line-' + (lines.length + 1);
      lines.push({ id, name: id, kind: 'line', construction: false, planeId: DEFAULT_WORK_PLANE_ID,
        from, to: coordinates[(i + 1) % coordinates.length] });
      curveIds.push(id);
    }
    sections.push({ kind: 'sketchCurves', ref: { sketchId: sketch.id, curveIds } });
  }
  return withName(appendSolid(replaceSketch(document, { ...sketch, features: [...sketch.features, ...lines] }),
    { id: 'loft-1', name, kind: 'loft', suppressed: false, sections, smooth: false, twist: expressionValueFromNumber(0) }), name);
}
