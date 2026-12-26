import { exceedsMagnitude, withinMagnitude } from '../numericTolerance.js';
import {
  dimensionSeries, drawingViewBasis, fitTolerance, formatDimension, movePointAcrossBreak, normalizedDrawingDirection, resolveDimensionTolerance,
  type Dimension, type DimensionKind, type DimensionSeriesResult, type DimensionTarget, type DimensionTolerance, type DrawingDocument, type DrawingView, type DrawingViewBasis, type Point2, type Vector3,
} from '@pointercad/drawing';
import { evaluateExpression } from '@pointercad/expression';
import { crossVec3, dotVec3, subVec3 } from '../sketch/vec3.js';
import { analyzeParameters } from '../parameters/parameterTable.js';
import { resolveSubShapeReference, type SolidBody } from '../kernelBridge.js';
import { createSubShapeReference } from '../kernelBridge/createSubShapeReference.js';
import { applyPlacementToDirection, applyPlacementToPoint, type RigidPlacement } from '../assembly/placementMath.js';
import type { DrawingProjectionCurve, DrawingSourceResolution } from './resolveDrawing.js';
import type { ConstructedDrawingView } from './viewConstruction.js';
import { dimensionAngleDirections } from './dimensionAngle.js';

export type ResolvedDimensionTarget =
  | { readonly kind: 'point'; readonly point: Vector3; readonly paperPoint: Point2 }
  | { readonly kind: 'line'; readonly from: Vector3; readonly to: Vector3; readonly paperFrom: Point2; readonly paperTo: Point2; readonly length: number }
  | { readonly kind: 'circle' | 'arc'; readonly center: Vector3; readonly axis: Vector3; readonly radius: number; readonly length: number;
      /** 辺の厳密な線重心。半円の2つの候補を見分けるために使い、円の中心とは混同しない。 */
      readonly centroid?: Vector3;
      readonly from: Vector3; readonly to: Vector3; readonly paperCenter: Point2; readonly paperFrom: Point2; readonly paperTo: Point2 }
  | { readonly kind: 'plane'; readonly point: Vector3; readonly normal: Vector3; readonly paperPoint: Point2 }
  | { readonly kind: 'sphere'; readonly center: Vector3; readonly radius: number; readonly paperCenter: Point2 };
type DrawingShapeTarget = Extract<DimensionTarget, { readonly kind: 'subShape' }>;

export interface DrawingDimensionInstance {
  readonly sourceRef: string;
  /** Workerの投影へ渡したボディの鍵。featureIdと混同しない。 */
  readonly bodyId: string;
  readonly componentId?: string;
  readonly body: SolidBody;
  readonly threadRepresentation?: DrawingShapeTarget['threadRepresentation'];
  /**
   * 表し方だけを替えた同じ部品との違い(形が違うか・外ねじの部品か)。別の部品の文書を作るので、参照の表し方と今の表し方が違う時だけ呼ぶ。
   * 参照へは写さず、保存もしない。無ければ、表し方の違いをそのまま形の違いと数える。
   */
  readonly representationSwitch?: () => { readonly differs: boolean; readonly externalThread: boolean };
  readonly placement: RigidPlacement;
}

/** 採用された図面の形に、選んだ時の配置と表し方を結び付ける。 */
export function drawingShapeTarget(instance: DrawingDimensionInstance, viewId: string, ref: DrawingShapeTarget['ref']): DrawingShapeTarget {
  const { sourceRef, componentId, threadRepresentation } = instance;
  return { kind: 'subShape', viewId, sourceRef, ref,
    ...(componentId === undefined ? {} : { componentId }),
    ...(threadRepresentation === undefined ? {} : { threadRepresentation }) };
}

/**
 * 参照を選んだ時と今とで、形の表し方が違うか。違いと数えるのは表し方どうしだけで、表し方の無い部品へ替わった時は形の照合に任せる。
 * 表し方が違っても 2 つの形が同じ部品は、違いと数えない。
 */
export function drawingRepresentationDiffers(target: DrawingShapeTarget, instance: DrawingDimensionInstance): boolean {
  if (target.threadRepresentation === undefined || instance.threadRepresentation === undefined
    || target.threadRepresentation === instance.threadRepresentation) return false;
  return instance.representationSwitch?.().differs !== false;
}

/** 同じ配置と体を一意に特定してから、選んだ時の表し方だけを照らす。形の変更への追従は呼び出し側の参照の解決に任せる。 */
export function drawingShapeInstance(target: DrawingShapeTarget, instances: readonly DrawingDimensionInstance[]): DrawingDimensionInstance | null {
  const matches = instances.filter(item => item.sourceRef === target.sourceRef && item.componentId === target.componentId
    && item.body.featureId === target.ref.bodyFeatureId);
  if (matches.length !== 1) return null;
  return drawingRepresentationDiffers(target, matches[0]) ? null : matches[0];
}

/** HLRが由来を確定できた辺だけを保存参照へ変える。輪郭や曖昧な由来はnull。 */
export function drawingTargetFromProjection(
  curve: DrawingProjectionCurve, viewId: string, sourceRef: string, instances: readonly DrawingDimensionInstance[],
  annotation = false,
): DimensionTarget | null {
  const source = curve.provenance;
  if (source.kind !== 'edge' || source.dimensionTarget !== true || typeof source.bodyId !== 'string'
    || typeof source.edgeIndex !== 'number' || !Number.isInteger(source.edgeIndex) || source.edgeIndex < 0
    || (source.occurrenceId !== null && typeof source.occurrenceId !== 'string')
    || !Array.isArray(source.parameterRange) || source.parameterRange.length !== 2
    || !source.parameterRange.every((value: unknown) => typeof value === 'number' && Number.isFinite(value))) return null;
  const candidates = instances.filter((instance) => instance.sourceRef === sourceRef && instance.bodyId === source.bodyId
    && (instance.componentId ?? null) === source.occurrenceId);
  if (candidates.length !== 1) return null;
  const instance = candidates[0];
  if (!instance.body.isValid) return null;
  const edges = instance.body.edges.filter((item) => item.index === source.edgeIndex);
  if (edges.length !== 1) return null;
  const edge = edges[0];
  const edgeRef = instance.body.origins?.state === 'tracked' ? createSubShapeReference(instance.body, 'edge', edge.index)
    : { bodyFeatureId: instance.body.featureId, index: edge.index, fingerprint: {
      kind: 'edge' as const, curveKind: edge.curveKind, length: edge.length, position: edge.midpoint, axis: edge.axis, radius: edge.radius,
    } };
  const adjacentMachiningFaces = edgeRef === null && annotation ? instance.body.faces.flatMap((face) => {
    if (!face.boundaryEdgeIndices?.includes(edge.index)) return [];
    const ref = createSubShapeReference(instance.body, 'face', face.index);
    const identity = ref?.origin?.shapeKind === 'face' ? ref.origin.identity : undefined;
    return ref !== null && (identity?.kind === 'hole-face' || (identity?.kind === 'blend-face' && identity.operation === 'chamfer')) ? [ref] : [];
  }) : [];
  const ref = edgeRef ?? (adjacentMachiningFaces.length === 1 ? adjacentMachiningFaces[0] : null);
  if (ref === null) return null;
  return drawingShapeTarget(instance, viewId, ref);
}
export interface DimensionResolveContext {
  readonly viewFrames?: ReadonlyMap<string, ConstructedDrawingView>;
  readonly instances: readonly DrawingDimensionInstance[];
  /** resolveDrawingと同じ、配置済み元モデル全体の中心。 */
  readonly modelCenter: Vector3;
}
/** UIの寸法・注記・選択・書き出しで派生図の座標を渡し忘れないための共通入口。 */
export function drawingDimensionContext(source: DrawingSourceResolution): DimensionResolveContext {
  return { instances: source.dimensionInstances ?? [], modelCenter: source.center, viewFrames: source.viewFrames };
}

export function resolvedDimensionView(id: string, document: DrawingDocument, context: Pick<DimensionResolveContext, 'viewFrames'>): DrawingView | undefined {
  const frame = context.viewFrames?.get(id);
  return frame?.explosionMissing === true ? undefined : frame?.view ?? document.views.find((view) => view.id === id);
}

/** 見る向き・原点・縮尺・破断後の配置は、モデルの測定座標とは別に扱う。 */
export function drawingModelPointToPaper(point: Vector3, view: DrawingView, sheetScale: number,
  context: DimensionResolveContext): Point2 | null {
  const basis = drawingViewBasis({ normal: view.direction, xDir: view.xDir });
  const scale = view.scale ?? sheetScale;
  if (basis === null || !Number.isFinite(scale) || scale <= 0) return null;
  const frame = context.viewFrames?.get(view.id);
  const relative = subVec3(point, frame?.modelCenter ?? context.modelCenter);
  const paper: Point2 = [view.position[0] + dotVec3(relative, basis.x) * scale, view.position[1] + dotVec3(relative, basis.y) * scale];
  return frame?.breakSpec === undefined ? paper : movePointAcrossBreak(paper, frame.breakSpec);
}
export interface ResolvedDrawingDimension {
  readonly dimension: Dimension;
  readonly targets: readonly ResolvedDimensionTarget[];
  readonly value: number | null;
  /** 座標寸法は基準点からの図のX/Y成分。単一の距離へ潰さない。 */
  readonly coordinates: Point2 | null;
  readonly text: string;
  readonly status: 'resolved' | 'unresolved';
  readonly reason: 'target' | 'measurement' | 'view' | null;
  readonly displayTolerance?: DimensionTolerance;
  readonly progressive?: Extract<DimensionSeriesResult, { readonly ok: true; readonly kind: 'progressive' }>;
}

/** 線間距離の初期配置と描画で、2本目の終点への対角方向を誤って使わない。 */
export function drawingDimensionPaperEnds(targets: readonly ResolvedDimensionTarget[], kind?: DimensionKind): readonly [Point2, Point2] | null {
  const [first, second] = targets;
  if (first === undefined) return null;
  if (kind === 'chordLength') return targets.length === 1 && first.kind === 'arc' ? [first.paperFrom, first.paperTo] : null;
  if (second === undefined) return first.kind === 'line' ? [first.paperFrom, first.paperTo] : null;
  if (first.kind === 'line' && second.kind === 'line') {
    const dx = first.paperTo[0] - first.paperFrom[0], dy = first.paperTo[1] - first.paperFrom[1], squared = dx * dx + dy * dy;
    if (squared < 1e-18) return null;
    const along = ((second.paperFrom[0] - first.paperFrom[0]) * dx + (second.paperFrom[1] - first.paperFrom[1]) * dy) / squared;
    return [[first.paperFrom[0] + along * dx, first.paperFrom[1] + along * dy], second.paperFrom];
  }
  const center = (target: ResolvedDimensionTarget): Point2 => target.kind === 'line'
    ? [(target.paperFrom[0] + target.paperTo[0]) / 2, (target.paperFrom[1] + target.paperTo[1]) / 2]
    : target.kind === 'point' || target.kind === 'plane' ? target.paperPoint : target.paperCenter;
  return [center(first), center(second)];
}

const GEOMETRY_TOLERANCE = 1e-7;
function parallel(a: Vector3, b: Vector3): boolean {
  const first = normalizedDrawingDirection(a), second = normalizedDrawingDirection(b);
  return first !== null && second !== null && 1 - Math.abs(dotVec3(first, second)) <= GEOMETRY_TOLERANCE;
}

/** 共通の参照解決で一意な候補だけを使う。同じfeatureIdでも別の部品へ逃がさない。 */
export function resolveDimensionTarget(
  target: DimensionTarget, document: DrawingDocument, context: DimensionResolveContext,
): ResolvedDimensionTarget | null {
  const view = resolvedDimensionView(target.viewId, document, context);
  if (view === undefined) return null;
  const basis = drawingViewBasis({ normal: view.direction, xDir: view.xDir });
  const scale = view.scale ?? document.sheet.scale;
  if (basis === null || !Number.isFinite(scale) || scale <= 0) return null;
  const paper = (point: Vector3): Point2 => {
    // 向きと縮尺は上で検証済み。同じ変換を注記と面選択にも使う。
    const frame = context.viewFrames?.get(view.id);
    const relative = subVec3(point, frame?.modelCenter ?? context.modelCenter);
    const mapped: Point2 = [view.position[0] + dotVec3(relative, basis.x) * scale, view.position[1] + dotVec3(relative, basis.y) * scale];
    return frame?.breakSpec === undefined ? mapped : movePointAcrossBreak(mapped, frame.breakSpec);
  };
  if (target.kind === 'point') {
    // 紙面だけにある点からモデルの長さを逆算しない。
    return target.modelPoint === undefined || !target.modelPoint.every(Number.isFinite) ? null
      : { kind: 'point', point: target.modelPoint, paperPoint: paper(target.modelPoint) };
  }
  if (target.sourceRef !== document.source.sourceRef) return null;
  const instance = drawingShapeInstance(target, context.viewFrames?.get(target.viewId)?.explosion?.dimensionInstances ?? context.instances);
  if (instance === null) return null;
  const resolution = resolveSubShapeReference(instance.body, target.ref);
  if (resolution.status !== 'matched') return null;
  const reference = resolution.match.reference;
  const point = (value: Vector3) => applyPlacementToPoint(instance.placement, value);
  const direction = (value: Vector3) => applyPlacementToDirection(instance.placement, value);
  if (reference.fingerprint.kind === 'vertex') {
    const vertex = instance.body.vertices.find((item) => item.index === reference.index);
    if (vertex === undefined) return null;
    const current = point(vertex.position);
    return { kind: 'point', point: current, paperPoint: paper(current) };
  }
  if (reference.fingerprint.kind === 'edge') {
    const edge = instance.body.edges.find((item) => item.index === reference.index);
    if (edge === undefined || !Number.isFinite(edge.length) || edge.length <= 0) return null;
    const from = point(edge.start), to = point(edge.end);
    if (edge.curveKind === 'line') return { kind: 'line', from, to, length: edge.length, paperFrom: paper(from), paperTo: paper(to) };
    if (edge.curveKind !== 'circle' || edge.axisOrigin == null || edge.axis === null || edge.radius === null || edge.radius <= 0) return null;
    const center = point(edge.axisOrigin);
    const full = withinMagnitude(edge.length - 2 * Math.PI * edge.radius, GEOMETRY_TOLERANCE * Math.max(1, edge.length))
      && Math.hypot(...subVec3(from, to)) <= GEOMETRY_TOLERANCE;
    return { kind: full ? 'circle' : 'arc', center, centroid: point(edge.midpoint), axis: direction(edge.axis), radius: edge.radius, length: edge.length,
      from, to, paperCenter: paper(center), paperFrom: paper(from), paperTo: paper(to) };
  }
  const face = instance.body.faces.find((item) => item.index === reference.index);
  if (face === undefined) return null;
  if (face.surfaceKind === 'plane' && face.axis !== null) {
    const current = point(face.centroid);
    return { kind: 'plane', point: current, normal: direction(face.axis), paperPoint: paper(current) };
  }
  // 部分的な球面の重心を球の中心として使わない。kernelで解析中心を公開してから解決する。
  if (face.surfaceKind === 'sphere' && face.axisOrigin != null && face.radius !== null && face.radius > 0) {
    const center = point(face.axisOrigin);
    return { kind: 'sphere', center, radius: face.radius, paperCenter: paper(center) };
  }
  return null;
}

/** 注記の引出点。曲面の面積重心は注記位置にだけ使い、寸法の測定値には使わない。 */
export function resolveDrawingAnnotationTarget(target: DimensionTarget, document: DrawingDocument, context: DimensionResolveContext): Point2 | null {
  if (target.kind === 'subShape' && target.ref.fingerprint.kind === 'face') {
    if (target.sourceRef !== document.source.sourceRef) return null;
    const view = resolvedDimensionView(target.viewId, document, context);
    if (view === undefined) return null;
    const basis = drawingViewBasis({ normal: view.direction, xDir: view.xDir });
    const scale = view.scale ?? document.sheet.scale;
    const instance = drawingShapeInstance(target, context.viewFrames?.get(target.viewId)?.explosion?.dimensionInstances ?? context.instances);
    if (basis === null || !Number.isFinite(scale) || scale <= 0 || instance === null) return null;
    const resolution = resolveSubShapeReference(instance.body, target.ref);
    if (resolution.status !== 'matched') return null;
    const face = instance.body.faces.find((item) => item.index === resolution.match.reference.index);
    if (face === undefined) return null;
    return drawingModelPointToPaper(applyPlacementToPoint(instance.placement, face.centroid), view, document.sheet.scale, context);
  }
  const resolved = resolveDimensionTarget(target, document, context);
  if (resolved === null) return null;
  if (resolved.kind === 'point' || resolved.kind === 'plane') return resolved.paperPoint;
  if (resolved.kind === 'line') return [(resolved.paperFrom[0] + resolved.paperTo[0]) / 2, (resolved.paperFrom[1] + resolved.paperTo[1]) / 2];
  return resolved.paperCenter;
}

function segment(target: ResolvedDimensionTarget): readonly [Vector3, Vector3] | null {
  return target.kind === 'line' ? [target.from, target.to] : null;
}
function centerPoint(target: ResolvedDimensionTarget): Vector3 | null {
  return target.kind === 'point' ? target.point
    : target.kind === 'circle' || target.kind === 'arc' || target.kind === 'sphere' ? target.center : null;
}
function measurementEnds(targets: readonly ResolvedDimensionTarget[]): readonly [Vector3, Vector3] | null {
  if (targets.length === 1) return segment(targets[0]);
  if (targets.length !== 2) return null;
  const first = centerPoint(targets[0]), second = centerPoint(targets[1]);
  return first === null || second === null ? null : [first, second];
}
function directionOf(target: ResolvedDimensionTarget): Vector3 | null {
  return target.kind === 'line' ? normalizedDrawingDirection(subVec3(target.to, target.from)) : target.kind === 'plane' ? normalizedDrawingDirection(target.normal) : null;
}
function measure(dimension: Dimension, targets: readonly ResolvedDimensionTarget[], basis: DrawingViewBasis): number | null {
  const first = targets[0];
  if (first === undefined) return null;
  if (dimension.kind === 'radius' || dimension.kind === 'diameter' || dimension.kind === 'sphereRadius' || dimension.kind === 'sphereDiameter') {
    const sphere = dimension.kind === 'sphereRadius' || dimension.kind === 'sphereDiameter';
    if (targets.length !== 1 || (sphere ? first.kind !== 'sphere' : first.kind !== 'circle' && first.kind !== 'arc')) return null;
    if (!('radius' in first)) return null;
    return first.radius * (dimension.kind === 'diameter' || dimension.kind === 'sphereDiameter' ? 2 : 1);
  }
  if (dimension.kind === 'chordLength') {
    if (targets.length !== 1 || first.kind !== 'arc' || dimension.measurement !== 'trueDistance'
      || Math.hypot(first.paperTo[0] - first.paperFrom[0], first.paperTo[1] - first.paperFrom[1]) <= GEOMETRY_TOLERANCE) return null;
    const length = Math.hypot(...subVec3(first.to, first.from));
    return length > GEOMETRY_TOLERANCE ? length : null;
  }
  if (dimension.kind === 'slope' || dimension.kind === 'taper') {
    const second = targets[1];
    if (dimension.measurement !== 'angle' || targets.length !== 2 || first.kind !== 'line' || second.kind !== 'line') return null;
    const a = normalizedDrawingDirection(subVec3(first.to, first.from));
    const b = normalizedDrawingDirection(subVec3(second.to, second.from));
    if (a === null || b === null) return null;
    const paperA = [first.paperTo[0] - first.paperFrom[0], first.paperTo[1] - first.paperFrom[1]];
    const paperB = [second.paperTo[0] - second.paperFrom[0], second.paperTo[1] - second.paperFrom[1]];
    if (withinMagnitude(paperA[0] * paperB[1] - paperA[1] * paperB[0], GEOMETRY_TOLERANCE)) return null;
    const n = crossVec3(a, b);
    const sine = Math.hypot(...n), cosine = Math.abs(dotVec3(a, b));
    if (sine <= GEOMETRY_TOLERANCE || cosine <= GEOMETRY_TOLERANCE
      || exceedsMagnitude(dotVec3(subVec3(second.from, first.from), n), GEOMETRY_TOLERANCE * sine)) return null;
    const angle = Math.atan2(sine, cosine);
    return dimension.kind === 'slope' ? Math.tan(angle) : 2 * Math.tan(angle / 2);
  }
  if (dimension.kind === 'symmetricHalf') {
    if (dimension.measurement !== 'trueDistance' || targets.length !== 2 || first.kind !== 'point' || targets[1].kind !== 'point') return null;
    const second = targets[1];
    if (Math.hypot(second.paperPoint[0] - first.paperPoint[0], second.paperPoint[1] - first.paperPoint[1]) <= GEOMETRY_TOLERANCE) return null;
    const full = 2 * Math.hypot(...subVec3(second.point, first.point));
    return full > GEOMETRY_TOLERANCE ? full : null;
  }
  if (dimension.kind === 'keyway' || dimension.kind === 'keywayDepth') {
    const second = targets[1];
    if (dimension.measurement !== 'trueDistance' || targets.length !== 2 || first.kind !== 'line' || second.kind !== 'line') return null;
    const along = normalizedDrawingDirection(subVec3(first.to, first.from));
    if (along === null || !parallel(along, subVec3(second.to, second.from))) return null;
    const width = Math.hypot(...crossVec3(subVec3(second.from, first.from), along));
    const projected = drawingDimensionPaperEnds(targets);
    return width > GEOMETRY_TOLERANCE && projected !== null
      && Math.hypot(projected[1][0] - projected[0][0], projected[1][1] - projected[0][1]) > GEOMETRY_TOLERANCE ? width : null;
  }
  if (dimension.kind === 'arcLength') return targets.length === 1 && (first.kind === 'circle' || first.kind === 'arc') ? first.length : null;
  if (dimension.kind === 'angle') {
    if (targets.length !== 2) return null;
    if (first.kind === 'line' && targets[1].kind === 'line') {
      const rays = dimensionAngleDirections(first, targets[1]);
      if (rays === null) return null;
      const a = normalizedDrawingDirection(rays.first), b = normalizedDrawingDirection(rays.second);
      return a === null || b === null ? null : Math.acos(Math.max(-1, Math.min(1, dotVec3(a, b)))) * 180 / Math.PI;
    }
    const a = directionOf(first), b = directionOf(targets[1]);
    return a === null || b === null ? null : Math.acos(Math.max(-1, Math.min(1, dotVec3(a, b)))) * 180 / Math.PI;
  }
  const ends = measurementEnds(targets);
  if (ends !== null) {
    const vector = subVec3(ends[1], ends[0]);
    if (dimension.measurement === 'horizontal') return Math.abs(dotVec3(vector, basis.x));
    if (dimension.measurement === 'vertical') return Math.abs(dotVec3(vector, basis.y));
    if (dimension.measurement === 'trueDistance') return Math.hypot(...vector);
    return null;
  }
  if (targets.length === 2) {
    const second = targets[1];
    if (first.kind === 'plane' && second.kind === 'plane' && parallel(first.normal, second.normal)) {
      const normal = normalizedDrawingDirection(first.normal);
      return normal === null ? null : Math.abs(dotVec3(subVec3(second.point, first.point), normal));
    }
    if (first.kind === 'line' && second.kind === 'line' && parallel(subVec3(first.to, first.from), subVec3(second.to, second.from))) {
      const direction = normalizedDrawingDirection(subVec3(first.to, first.from));
      if (direction === null) return null;
      const offset = subVec3(second.from, first.from);
      const along = dotVec3(offset, direction);
      return Math.hypot(offset[0] - along * direction[0], offset[1] - along * direction[1], offset[2] - along * direction[2]);
    }
  }
  return null;
}

/** 文書を開く/再計算する際に1回呼び、得た結果を描画へ渡す。保存文書は書き換えない。 */
export function resolveDrawingDimensions(document: DrawingDocument, context: DimensionResolveContext): readonly ResolvedDrawingDimension[] {
  const cache = new Map<string, ResolvedDimensionTarget | null>();
  const analysis = analyzeParameters(document.parameters, []);
  const toleranceValue = (value: number | { readonly source: string }): number | null => {
    if (typeof value === 'number') return value;
    const evaluated = evaluateExpression(value.source, analysis);
    return evaluated.ok ? evaluated.value.value : null;
  };
  return document.dimensions.map((dimension): ResolvedDrawingDimension => {
    const unresolved = (reason: 'target' | 'measurement' | 'view', targets: readonly ResolvedDimensionTarget[] = []): ResolvedDrawingDimension => ({
      dimension, targets, value: null, coordinates: null, text: '？', status: 'unresolved', reason,
    });
    const view = resolvedDimensionView(dimension.targets[0]?.viewId ?? '', document, context);
    if (view === undefined || dimension.targets.some((target) => target.viewId !== view.id)) return unresolved('view');
    const basis = drawingViewBasis({ normal: view.direction, xDir: view.xDir });
    if (basis === null) return unresolved('view');
    const targets: ResolvedDimensionTarget[] = [];
    for (const target of dimension.targets) {
      const key = JSON.stringify(target);
      if (!cache.has(key)) cache.set(key, resolveDimensionTarget(target, document, context));
      const current = cache.get(key);
      if (current == null) return unresolved('target', targets);
      targets.push(current);
    }
    let coordinates: Point2 | null = null;
    if (dimension.measurement === 'coordinate') {
      if (dimension.kind !== 'coordinate') return unresolved('measurement', targets);
      const ends = measurementEnds(targets);
      if (ends === null) return unresolved('measurement', targets);
      const vector = subVec3(ends[1], ends[0]);
      coordinates = [dotVec3(vector, basis.x), dotVec3(vector, basis.y)];
      if (!coordinates.every(Number.isFinite)) return unresolved('measurement', targets);
    }
    let progressive: ResolvedDrawingDimension['progressive'];
    if (dimension.series !== undefined) {
      if (dimension.kind !== 'length' || !['horizontal', 'vertical'].includes(dimension.measurement)
        || targets.some((target) => target.kind !== 'point')) return unresolved('measurement', targets);
      const series = dimensionSeries({ kind: dimension.series.kind, baseIndex: dimension.series.baseIndex,
        axis: dimension.measurement === 'horizontal' ? 'x' : 'y', commonNormalCoordinate: dimension.placement.commonNormalCoordinate,
        view: { normal: view.direction, xDir: view.xDir }, points: targets.flatMap((target, index) => target.kind === 'point'
          ? [{ id: JSON.stringify(dimension.targets[index]), modelPoint: target.point, paperPoint: target.paperPoint }] : []) });
      if (!series.ok || series.kind !== 'progressive') return unresolved('measurement', targets);
      progressive = series;
    }
    const value = coordinates === null && progressive === undefined ? measure(dimension, targets, basis) : null;
    if (coordinates === null && progressive === undefined && (value === null || !Number.isFinite(value))) return unresolved('measurement', targets);
    let displayTolerance: DimensionTolerance | undefined;
    if (dimension.basic === true && (dimension.reference || dimension.tolerance !== undefined || dimension.fit !== undefined)) return unresolved('measurement', targets);
    if (dimension.fit !== undefined) {
      if (value === null || dimension.tolerance !== undefined || !['length', 'diameter'].includes(dimension.kind)) return unresolved('measurement', targets);
      const fit = fitTolerance(value, dimension.fit.symbol);
      if (fit === null) return unresolved('measurement', targets);
      if (dimension.fit.showDeviation) displayTolerance = { kind: 'deviation', ...fit };
    } else if (dimension.tolerance !== undefined) {
      if (dimension.tolerance.kind === 'symmetric') {
        const current = toleranceValue(dimension.tolerance.value);
        if (current === null) return unresolved('measurement', targets);
        displayTolerance = { kind: 'symmetric', value: current };
      } else {
        const upper = toleranceValue(dimension.tolerance.upper), lower = toleranceValue(dimension.tolerance.lower);
        if (upper === null || lower === null) return unresolved('measurement', targets);
        displayTolerance = { kind: 'deviation', upper, lower };
      }
      if (resolveDimensionTolerance(displayTolerance) === null) return unresolved('measurement', targets);
    }
    const coordinateText = coordinates?.map((value, index) => `${index === 0 ? 'X' : 'Y'}: ${formatDimension({ value, kind: 'coordinate', tolerance: displayTolerance })}`).join(' / ');
    const annotatedCoordinates = coordinateText === undefined ? '' : `${dimension.prefix ?? ''}${coordinateText}${dimension.suffix ?? ''}`;
    const progressiveText = progressive?.ticks.map((tick) => formatDimension({ value: tick.value, kind: 'length', prefix: dimension.prefix,
      suffix: dimension.suffix, tolerance: displayTolerance, reference: dimension.reference })).join(' / ');
    const text = progressiveText ?? (coordinates !== null ? (dimension.reference ? `(${annotatedCoordinates})` : annotatedCoordinates) : formatDimension({ value, kind: dimension.kind, prefix: dimension.prefix,
      fitSymbol: dimension.fit?.symbol, suffix: dimension.suffix, decimals: dimension.fit === undefined ? undefined : 4,
      tolerance: displayTolerance, reference: dimension.reference }));
    return { dimension, targets, value, coordinates, text, status: 'resolved', reason: null,
      ...(displayTolerance === undefined ? {} : { displayTolerance }), ...(progressive === undefined ? {} : { progressive }) };
  });
}
