import { expressionValueFromNumber as numberValue } from '@pointercad/expression';
import { exceedsMagnitude } from '../../../../numericTolerance.js';
import { appendSolid, createEmptyPartDocument, createPrimitiveFeature, nextSolidId, nextSolidName } from '../../../../part/createPartDocument.js';
import type { PartDocument, PrimitiveFeature } from '../../../../part/types.js';
import { appendBoolean, appendExtrude, origin, regularPolygonProfile } from '../../../standard/partPrimitives.js';
import { appendProfileSection } from '../../../standard/profileExtrusion.js';
import { MEASURED_JOINT_HOLE_COUNT, MEASURED_JOINT_PLATE_SIDES } from './measuredJointLayout.js';
import { measuredNumber, measuredOutline, readMeasuredJson, type MeasuredOutline } from './measuredRailOutline.js';

type Hole = readonly [along: number, height: number, short: number, long: number];
type Bolt = readonly [seatLeft: number, seatRight: number, shaft: number, underHead: number,
  headSize: number, headHeight: number, nutFlats: number, nutHeight: number];

export interface MeasuredJoint {
  readonly length: number;
  readonly left: MeasuredOutline;
  readonly right: MeasuredOutline;
  readonly holes: readonly Hole[];
  readonly bolt: Bolt;
  readonly head: 'round' | 'hex';
}

export interface JointPublishedDimensions {
  readonly length: number;
  readonly pitches: readonly [number, number, number];
  readonly slot?: readonly [short: number, long: number];
  readonly boltShankDiameter?: number;
  readonly boltLengths?: readonly number[];
}

function tuple(value: unknown, length: number): value is readonly number[] {
  return Array.isArray(value) && value.length === length && value.every(measuredNumber);
}

function usePublished(input: unknown, value: number): unknown {
  return input === undefined || input === null ? value : input;
}

function shapeInput(input: Record<string, unknown>, source: JointPublishedDimensions | undefined) {
  if (source === undefined) return { length: input.length, holes: input.holes, bolt: input.bolt };
  // Both reference drawings place the four holes symmetrically about the joint.
  const [first, middle, last] = source.pitches;
  const edge = (source.length - first - middle - last) / 2;
  const diameter = input.slot ?? source.slot;
  const derivedHoles = tuple(diameter, 2) ? [edge, edge + first, edge + first + middle, source.length - edge]
    .map((along) => [along, input.holeHeight, diameter[0], diameter[1]]) : null;
  const bolt = Array.isArray(input.bolt) ? input.bolt.slice() : null;
  if (bolt !== null && source.boltShankDiameter !== undefined) bolt[2] = usePublished(bolt[2], source.boltShankDiameter);
  if (bolt !== null && source.boltLengths?.length === 1) bolt[3] = usePublished(bolt[3], source.boltLengths[0]);
  return { length: usePublished(input.length, source.length), holes: input.holes ?? derivedHoles, bolt };
}

export function readMeasuredJoint(raw: string | undefined, published?: JointPublishedDimensions): MeasuredJoint | null {
  const data = readMeasuredJson(raw);
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return null;
  const input = data as Record<string, unknown>;
  if ((input.holes !== undefined || published === undefined)
      && (input.holeHeight !== undefined || input.slot !== undefined)) return null;
  const left = measuredOutline(input.left), right = measuredOutline(input.right);
  const { head } = input;
  const { length, holes, bolt } = shapeInput(input, published);
  if (left === null || right === null || left.bounds.maxX >= right.bounds.minX
      || !measuredNumber(length) || length < 50 || length > 1200
      || (head !== 'round' && head !== 'hex') || !tuple(bolt, 8)) return null;
  if (!Array.isArray(holes) || holes.length !== MEASURED_JOINT_HOLE_COUNT || !holes.every((entry) => tuple(entry, 4))) return null;
  const [seatLeft, seatRight, shaft, underHead, headSize, headHeight, nutFlats, nutHeight] = bolt;
  const width = right.bounds.maxX - left.bounds.minX;
  if (exceedsMagnitude(seatLeft - left.bounds.minX, 0.01) || exceedsMagnitude(seatRight - right.bounds.maxX, 0.01)
      || shaft <= 0 || headHeight <= 0 || nutHeight <= 0 || headSize <= shaft || nutFlats <= shaft
      || underHead < width + nutHeight) return null;
  const lower = Math.max(left.bounds.minY, right.bounds.minY);
  const upper = Math.min(left.bounds.maxY, right.bounds.maxY);
  const radius = Math.max(headSize / (head === 'hex' ? Math.sqrt(3) : 2), nutFlats / Math.sqrt(3));
  const locations = holes as unknown as readonly Hole[];
  if (locations.some(([along, height, short, long], index) =>
    short < shaft || long < short || height - short / 2 <= lower || height + short / 2 >= upper
    || along - Math.max(long / 2, radius) <= 0 || along + Math.max(long / 2, radius) >= length
    || (index > 0 && along - locations[index - 1][0] <= Math.max(radius * 2, (long + locations[index - 1][3]) / 2))
    || headSize <= short || nutFlats <= short)) return null;
  return { length, left, right, holes: locations, bolt: bolt as unknown as Bolt, head };
}

function primitive(document: PartDocument, shape: PrimitiveFeature['shape'], horizontal: number, height: number, along: number,
  axis: 'x' | 'z') {
  const feature = { ...createPrimitiveFeature(document, shape.kind, origin(horizontal, height, along), { kind: 'world', axis }), shape };
  return { document: appendSolid(document, feature), feature };
}

function cylinder(document: PartDocument, x: number, y: number, z: number, radius: number, length: number) {
  return primitive(document, { kind: 'cylinder', radius: numberValue(radius), height: numberValue(length) }, x, y, z, 'x');
}

function cutSlot(document: PartDocument, targetId: string, plate: MeasuredOutline, hole: Hole) {
  const [along, height, short, long] = hole;
  const halfGap = (long - short) / 2;
  const start = plate.bounds.minX - 1, depth = plate.bounds.maxX - start + 1;
  const first = cylinder(document, start, height, along - halfGap, short / 2, depth);
  const firstCut = appendBoolean(first.document, 'subtract', targetId, first.feature.id);
  if (halfGap === 0) return firstCut;
  const second = cylinder(firstCut.document, start, height, along + halfGap, short / 2, depth);
  const secondCut = appendBoolean(second.document, 'subtract', firstCut.feature.id, second.feature.id);
  const bridge = primitive(secondCut.document, { kind: 'box', sizeX: numberValue(depth), sizeY: numberValue(short),
    sizeZ: numberValue(2 * halfGap) }, start + depth / 2, height, along, 'z');
  return appendBoolean(bridge.document, 'subtract', secondCut.feature.id, bridge.feature.id);
}

function plateWithHoles(document: PartDocument, outline: MeasuredOutline, joint: MeasuredJoint): PartDocument {
  const plate = appendProfileSection(document, { segments: outline.segments, holes: [] }, numberValue(joint.length));
  let result = plate;
  for (const hole of joint.holes) result = cutSlot(result.document, result.feature.id, outline, hole);
  return result.document;
}

function hexagon(document: PartDocument, x: number, y: number, z: number, flats: number, length: number) {
  const sketch = regularPolygonProfile(document, 6, flats / 2);
  const solid = appendExtrude(sketch.document, sketch.profile, numberValue(length));
  const draft = solid.document;
  const feature = { id: nextSolidId(draft, 'transform'), name: nextSolidName(draft, 'transform'), kind: 'transform' as const,
    suppressed: false, targetFeatureId: solid.feature.id, rotationAxis: { kind: 'world' as const, axis: 'y' as const },
    rotationAngle: numberValue(90), translation: [numberValue(x), numberValue(y), numberValue(z)] as const };
  return { document: appendSolid(draft, feature), feature };
}

function appendFastener(document: PartDocument, joint: MeasuredJoint, hole: Hole): PartDocument {
  const [along, height] = hole;
  const [left, right, diameter, length, headSize, headHeight, flats, nutHeight] = joint.bolt;
  const shaft = cylinder(document, left, height, along, diameter / 2, length);
  const head = joint.head === 'round' ? cylinder(shaft.document, left - headHeight, height, along, headSize / 2, headHeight)
    : hexagon(shaft.document, left - headHeight, height, along, headSize, headHeight);
  const nut = hexagon(head.document, right, height, along, flats, nutHeight);
  // The thread is simplified as the measured major-diameter shaft and a matching bore.
  const bore = cylinder(nut.document, right - 1, height, along, diameter / 2, nutHeight + 2);
  return appendBoolean(bore.document, 'subtract', nut.feature.id, bore.feature.id).document;
}

export function buildMeasuredJoint(joint: MeasuredJoint): PartDocument {
  const both = MEASURED_JOINT_PLATE_SIDES.reduce((document, side) => plateWithHoles(document, joint[side], joint),
    createEmptyPartDocument());
  return joint.holes.reduce((document, hole) => appendFastener(document, joint, hole), both);
}
