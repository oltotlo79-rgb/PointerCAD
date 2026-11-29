import {
  drawingViewBasis, type DimensionTarget, type DrawingDocument, type Vector3,
} from '@pointercad/drawing';
import {
  applyPlacementToDirection, applyPlacementToPoint, createSubShapeReference, dotVec3, drawingModelPointToPaper,
  lengthVec3, placedFrameMembers, resolveDimensionTarget, resolvedDimensionView, rigidGroupsOf, scaleVec3, subVec3,
  withinMagnitude, type AssemblyDocument, type DrawingDimensionInstance, type DrawingSourceResolution, type ResolvedAssembly,
} from '@pointercad/model';
import { supportsFixedSideSeat } from '../assembly/sideSeatMount.js';

const DISTANCE_MM = 1e-6;
const DIRECTION = 1e-7;
type SourceGroups = NonNullable<DrawingSourceResolution['frameDimensionGroups']>;
type FaceTarget = Extract<DimensionTarget, { kind: 'subShape' }>;

export function frameDimensionGroups(document: AssemblyDocument, resolved: ResolvedAssembly): SourceGroups {
  const frames = new Map(placedFrameMembers(document, resolved.placements).map((member) => [member.componentId, member]));
  return [...rigidGroupsOf(document).values()].flatMap((members) => {
    const hosts = members.flatMap((member) => {
      const host = frames.get(member.id);
      return host === undefined ? [] : [host];
    });
    if (hosts.length !== 1) return [];
    const host = hosts[0];
    const attached = members.filter(({ visible, source }) => visible && source.kind === 'standardPart'
      && source.catalog === 'catalogItem' && supportsFixedSideSeat(source.options.family ?? '', source.options.item ?? ''));
    return attached.length === 0 ? [] : [{ frameId: host.componentId, axis: subVec3(host.end, host.start),
      mountedIds: attached.map((member) => member.id) }];
  });
}

interface Datum {
  readonly coordinate: number;
  readonly target: FaceTarget;
}

interface DatumContext {
  readonly axis: Vector3;
  readonly center: Vector3;
  readonly viewId: string;
}

function endDatums(context: DatumContext, instance: DrawingDimensionInstance): readonly [Datum, Datum] | null {
  const { body, placement, componentId, sourceRef } = instance;
  if (!body.isValid || body.vertices.length < 2 || !componentId) return null;
  const coordinate = (point: Vector3) => dotVec3(subVec3(applyPlacementToPoint(placement, point), context.center), context.axis);
  let min = Infinity;
  let max = -Infinity;
  for (const vertex of body.vertices) {
    const value = coordinate(vertex.position);
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  if (!Number.isFinite(min) || !Number.isFinite(max) || max - min <= DISTANCE_MM) return null;
  const datum = (extreme: number, side: 1 | -1): Datum | null => {
    const faces = body.faces.filter((face) => face.surfaceKind === 'plane' && face.axis !== null
      && withinMagnitude(dotVec3(applyPlacementToDirection(placement, face.axis), context.axis) - side, DIRECTION)
      && withinMagnitude(coordinate(face.centroid) - extreme, DISTANCE_MM));
    if (faces.length !== 1) return null;
    const ref = createSubShapeReference(body, 'face', faces[0].index);
    return ref === null ? null : { coordinate: coordinate(faces[0].centroid),
      target: { kind: 'subShape', viewId: context.viewId, sourceRef, componentId, ref } };
  };
  const low = datum(min, -1), high = datum(max, 1);
  return low === null || high === null ? null : [low, high];
}

function frameGaps(spans: readonly (readonly [Datum, Datum])[]): readonly (readonly [FaceTarget, FaceTarget])[] | null {
  const support = spans[0];
  if (support === undefined) return null;
  const mounted = spans.slice(1).sort((a, b) => a[0].coordinate - b[0].coordinate);
  const gaps: [FaceTarget, FaceTarget][] = [];
  let previous = support[0];
  for (const [start, end] of mounted) {
    if (start.coordinate < previous.coordinate - DISTANCE_MM || end.coordinate > support[1].coordinate + DISTANCE_MM) return null;
    if (start.coordinate - previous.coordinate > DISTANCE_MM) gaps.push([previous.target, start.target]);
    previous = end;
  }
  if (support[1].coordinate - previous.coordinate > DISTANCE_MM) gaps.push([previous.target, support[1].target]);
  return gaps.length === 0 ? null : gaps;
}

export interface InsideDimensionPlan {
  readonly targets: readonly (readonly [FaceTarget, FaceTarget])[];
  readonly measurement: 'horizontal' | 'vertical';
  readonly commonNormalCoordinate: number;
}

export function insideDimensionPlan(document: DrawingDocument, source: DrawingSourceResolution,
  target: DimensionTarget, axis: 'x' | 'y', offset: number): InsideDimensionPlan | null {
  if (document.source.sourceKind !== 'assembly' || target.kind !== 'subShape' || target.sourceRef !== document.source.sourceRef
    || !Number.isFinite(offset) || offset < 0) return null;
  const context = { instances: source.dimensionInstances ?? [], modelCenter: source.center, viewFrames: source.viewFrames };
  const view = resolvedDimensionView(target.viewId, document, context);
  if (view === undefined || context.viewFrames?.get(view.id)?.breakSpec !== undefined
    || resolveDimensionTarget(target, document, context) === null) return null;
  const basis = drawingViewBasis({ normal: view.direction, xDir: view.xDir });
  const group = source.frameDimensionGroups?.find((group) => group.frameId === target.componentId);
  if (basis === null || group === undefined) return null;
  const length = lengthVec3(group.axis);
  if (!Number.isFinite(length) || length <= DISTANCE_MM
    || !withinMagnitude(Math.abs(dotVec3(scaleVec3(group.axis, 1 / length), basis[axis])) - 1, DIRECTION)) return null;
  const datumContext = { axis: basis[axis], center: source.center, viewId: view.id };
  const spans: (readonly [Datum, Datum])[] = [];
  let directionOut = -Infinity;
  for (const id of [group.frameId, ...group.mountedIds]) {
    const instances = context.instances.filter((item) => item.sourceRef === target.sourceRef && item.componentId === id);
    if (instances.length !== 1) return null;
    const span = endDatums(datumContext, instances[0]);
    if (span === null) return null;
    spans.push(span);
    for (const vertex of instances[0].body.vertices) {
      const world = applyPlacementToPoint(instances[0].placement, vertex.position);
      const paper = drawingModelPointToPaper(world, view, document.sheet.scale, context);
      if (paper === null) return null;
      directionOut = Math.max(directionOut, axis === 'x' ? paper[1] : -paper[0]);
    }
  }
  const targets = frameGaps(spans);
  if (targets === null) return null;
  const commonNormalCoordinate = directionOut + offset;
  if (!Number.isFinite(commonNormalCoordinate)) return null;
  const measurement = axis === 'x' ? 'horizontal' : 'vertical';
  return { targets, measurement, commonNormalCoordinate };
}
