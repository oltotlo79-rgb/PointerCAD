import {
  applyPlacementToPoint, assemblyDimensionRequiredSchema, componentRepresentation, mateTargetForOccurrence, mateTargetOccurrencePath,
  resolveUnchangedAssemblyDimensionReference,
  type AssemblyDimension, type AssemblyDocument, type MateTarget,
  type resolveMateTarget, type Vec3,
} from '@pointercad/model';
import { nextSerialId } from '@pointercad/model/sketch-document';
import { addVec3, distanceVec3, dotVec3, isFiniteVec3, lerpVec3, scaleVec3, subVec3 } from '@pointercad/model/vec3';
import { t, type MessageKey } from '../i18n/t.js';
import { displayNumber } from '../sketch/numericInputPresentation.js';
import { angleDegreesBetween, parallelPlaneDistance, pointPairDistance, type DistanceSpan } from '../solid/measure.js';
import type { AssemblyView } from '../store/assemblySlice.js';
import type { MeasureAngleSpec, MeasureLayerInput } from '../viewport/createMeasureLayer.js';
import { assemblyTargetId, resolveCurrentMateTarget } from './mateCommands.js';
import { assemblyOccurrenceAt } from './mateTargetOccurrence.js';

type TargetOutcome = ReturnType<typeof resolveMateTarget>;
type DimensionKind = AssemblyDimension['kind'];
type Segment = readonly [Vec3, Vec3];

export interface AssemblyDimensionDraft {
  readonly mode: 'dimension';
  readonly documentId: string;
  readonly kind: DimensionKind;
  readonly targets: readonly MateTarget[];
  readonly issue?: string | null;
}

export function assemblyDimensionTargetCount(kind: DimensionKind): number {
  return kind === 'radius' ? 1 : 2;
}

export function assemblyDimensionDraftHint(draft: AssemblyDimensionDraft): MessageKey {
  if (draft.targets.length === assemblyDimensionTargetCount(draft.kind)) return 'measure.dimension3d.ready';
  switch (draft.kind) {
    case 'pointDistance': return 'measure.dimension3d.pickPoint';
    case 'planeDistance': return 'measure.dimension3d.pickPlane';
    case 'planeAngle': return 'measure.dimension3d.pickPlaneAngle';
    case 'lineAngle': return 'measure.dimension3d.pickLine';
    case 'radius': return 'measure.dimension3d.pickCircle';
  }
}
interface DimensionEdge {
  readonly kind: 'line' | 'circle';
  readonly ends: Segment;
  readonly length: number;
}

type DimensionTarget = TargetOutcome & { readonly id?: string; readonly edge?: DimensionEdge };
type ResolvedDimensionTarget = Extract<DimensionTarget, { readonly ok: true }>;

export type AssemblyDimensionIssue = Extract<TargetOutcome, { readonly ok: false }>['code']
  | 'kind' | 'notParallel' | 'duplicate' | 'invalidGeometry';
export type AssemblyDimensionValue =
  | ({ readonly ok: true } & DistanceSpan)
  | { readonly ok: true; readonly value: number; readonly segment: null; readonly angle: MeasureAngleSpec }
  | { readonly ok: false; readonly reason: AssemblyDimensionIssue };

export const ASSEMBLY_DIMENSION_KIND_KEYS: Readonly<Record<DimensionKind, MessageKey>> = {
  pointDistance: 'measure.dimension3d.kind.pointDistance',
  planeDistance: 'measure.dimension3d.kind.planeDistance',
  planeAngle: 'measure.dimension3d.kind.planeAngle',
  lineAngle: 'measure.dimension3d.kind.lineAngle',
  radius: 'measure.dimension3d.kind.radius',
};

export function resolveAssemblyDimensionTarget(document: AssemblyDocument, view: AssemblyView, target: MateTarget,
  saved = false): DimensionTarget {
  const path = mateTargetOccurrencePath(target);
  const occurrence = assemblyOccurrenceAt(document, view.resolved, path);
  const placement = occurrence?.placement;
  const component = saved ? occurrence?.component : undefined;
  const resolveReference = component !== undefined && componentRepresentation(component) !== null
    ? resolveUnchangedAssemblyDimensionReference : undefined;
  let id = assemblyTargetId(target);
  let edge: DimensionEdge | undefined;
  let validBody = true;
  const resolved = resolveCurrentMateTarget(document, view, target, (reference, body) => {
    validBody = body.isValid;
    id = assemblyTargetId(mateTargetForOccurrence(path, reference));
    if (reference.fingerprint.kind !== 'edge' || placement === undefined) return;
    const current = body.edges.find((entry) => entry.index === reference.index);
    if (current === undefined || (current.curveKind !== 'line' && current.curveKind !== 'circle')) return;
    edge = { kind: current.curveKind, length: current.length,
      ends: [applyPlacementToPoint(placement, current.start), applyPlacementToPoint(placement, current.end)] };
  }, resolveReference);
  if (!validBody) return { ok: false, code: 'missingSubShape', message: t('measure.dimension3d.reason.missingSubShape') };
  return { ...resolved, id, ...(edge === undefined ? {} : { edge }) };
}

export function assemblyDimensionTargetFits(kind: DimensionKind, value: ResolvedDimensionTarget): boolean {
  switch (kind) {
    case 'pointDistance': return value.target.kind === 'point';
    case 'planeDistance':
    case 'planeAngle': return value.target.kind === 'plane';
    case 'lineAngle': return value.edge?.kind === 'line';
    case 'radius': return value.edge?.kind === 'circle';
  }
}

function validSpan(span: DistanceSpan): AssemblyDimensionValue {
  return Number.isFinite(span.value) && span.segment.every(isFiniteVec3)
    ? { ok: true, ...span } : { ok: false, reason: 'invalidGeometry' };
}

function radiusValue(value: ResolvedDimensionTarget): AssemblyDimensionValue {
  const { target, edge } = value;
  const { radius, direction } = target;
  // 円弧の軸上点は現在の形から取る。軸上点なしで合致の解決が通る円は全周で、重心が中心。
  if (edge === undefined || radius === null || direction === null) return { ok: false, reason: 'invalidGeometry' };
  const center = target.axisOrigin ?? target.point;
  const toStart = subVec3(edge.ends[0], center);
  const radial = subVec3(toStart, scaleVec3(direction, dotVec3(toStart, direction)));
  const length = Math.hypot(...radial);
  if (!Number.isFinite(length) || length === 0) return { ok: false, reason: 'invalidGeometry' };
  return validSpan({ value: radius, segment: [center, addVec3(center, scaleVec3(radial, radius / length))] });
}

// 既存測定の弧と同じ尺度。直線が端点を共有するときはそこを頂にする。
function sharedEnd(a: DimensionEdge, b: DimensionEdge): Vec3 | undefined {
  return a.ends.find((point) => b.ends.some((other) => distanceVec3(point, other) <= 1e-6));
}

function angleValue(a: ResolvedDimensionTarget, b: ResolvedDimensionTarget): AssemblyDimensionValue {
  const from = a.target.direction;
  const to = b.target.direction;
  const value = from === null || to === null ? null : angleDegreesBetween(from, to);
  if (value === null || !Number.isFinite(value) || from === null || to === null) return { ok: false, reason: 'invalidGeometry' };
  const points = lerpVec3(a.target.point, b.target.point, 0.5);
  if (a.edge !== undefined && b.edge !== undefined && (a.edge.length <= 0 || b.edge.length <= 0)) {
    return { ok: false, reason: 'invalidGeometry' };
  }
  const size = a.edge !== undefined && b.edge !== undefined
    ? Math.min(a.edge.length, b.edge.length) : distanceVec3(a.target.point, b.target.point);
  const apex = a.edge !== undefined && b.edge !== undefined ? sharedEnd(a.edge, b.edge) ?? points : points;
  const radius = Math.max(2, size * 0.3);
  if (!Number.isFinite(radius) || !isFiniteVec3(apex)) return { ok: false, reason: 'invalidGeometry' };
  return { ok: true, value, segment: null, angle: { apex, radius, from, to: dotVec3(from, to) < 0 ? scaleVec3(to, -1) : to } };
}

/** 値は現在の世界座標で計算し、参照の再解決や幾何の条件が崩れたときは理由を返す。 */
export function assemblyDimensionValue(kind: DimensionKind, a: DimensionTarget, b?: DimensionTarget): AssemblyDimensionValue {
  if (!a.ok) return { ok: false, reason: a.code };
  if (!assemblyDimensionTargetFits(kind, a)) return { ok: false, reason: 'kind' };
  if (kind === 'radius') return radiusValue(a);
  if (b === undefined) return { ok: false, reason: 'kind' };
  if (!b.ok) return { ok: false, reason: b.code };
  if (!assemblyDimensionTargetFits(kind, b)) return { ok: false, reason: 'kind' };
  if (a.id !== undefined && a.id === b.id) return { ok: false, reason: 'duplicate' };
  if (kind === 'pointDistance') return validSpan(pointPairDistance(a.target.point, b.target.point));
  if (kind !== 'planeDistance') return angleValue(a, b);
  const normal = a.target.direction;
  const other = b.target.direction;
  if (normal === null || other === null) return { ok: false, reason: 'invalidGeometry' };
  const span = parallelPlaneDistance(a.target.point, normal, b.target.point, other);
  return span === null ? { ok: false, reason: 'notParallel' } : validSpan(span);
}

const valueCache = new WeakMap<AssemblyView, WeakMap<AssemblyDocument, ReadonlyMap<string, AssemblyDimensionValue>>>();

export function assemblyDimensionValues(document: AssemblyDocument, view: AssemblyView): ReadonlyMap<string, AssemblyDimensionValue> {
  let byDocument = valueCache.get(view);
  if (byDocument === undefined) {
    byDocument = new WeakMap<AssemblyDocument, ReadonlyMap<string, AssemblyDimensionValue>>();
    valueCache.set(view, byDocument);
  }
  const cached = byDocument.get(document);
  if (cached !== undefined) return cached;
  const values = new Map((document.assemblyDimensions ?? []).map((dimension) => [dimension.id, assemblyDimensionValue(dimension.kind,
    resolveAssemblyDimensionTarget(document, view, dimension.a, true),
    dimension.b === undefined ? undefined : resolveAssemblyDimensionTarget(document, view, dimension.b, true))] as const));
  byDocument.set(document, values);
  return values;
}

const markCache = new WeakMap<ReadonlyMap<string, AssemblyDimensionValue>, readonly MeasureLayerInput[]>();

export function assemblyDimensionText(kind: DimensionKind, value: number, full = false): string {
  const number = displayNumber(value);
  const unit = kind === 'planeAngle' || kind === 'lineAngle' ? 'measure.unit.degree' : 'numericInput.unit.mm';
  return `${kind === 'radius' ? 'R' : ''}${full ? number.full : number.text} ${t(unit)}`;
}

function dimensionMark(dimension: AssemblyDimension, value: Extract<AssemblyDimensionValue, { readonly ok: true }>): MeasureLayerInput {
  const { kind, leader } = dimension;
  const text = assemblyDimensionText(kind, value.value);
  if (value.segment === null) return {
    result: { kind: kind === 'planeAngle' ? 'faceAngle' : 'edgeAngle', value: value.value, unit: 'degree', segment: null },
    text, angle: { ...value.angle, apex: addVec3(value.angle.apex, leader) }, anchor: null,
  };
  const [a, b] = value.segment;
  if (kind === 'radius') return {
    result: { kind: 'radius', value: value.value, unit: 'mm', segment: value.segment },
    text, angle: null, anchor: null, segmentLabel: addVec3(lerpVec3(a, b, 0.5), leader),
  };
  return {
    result: { kind: kind === 'pointDistance' ? 'pointDistance' : 'faceDistance', value: value.value, unit: 'mm',
      segment: [addVec3(a, leader), addVec3(b, leader)] },
    text, angle: null, anchor: null,
  };
}

export function assemblyDimensionMarks(document: AssemblyDocument, view: AssemblyView): readonly MeasureLayerInput[] {
  const values = assemblyDimensionValues(document, view);
  const cached = markCache.get(values);
  if (cached !== undefined) return cached;
  const marks = (document.assemblyDimensions ?? []).flatMap((dimension) => {
    const value = values.get(dimension.id);
    return value?.ok === true ? [dimensionMark(dimension, value)] : [];
  });
  markCache.set(values, marks);
  return marks;
}

/** 確認済みの参照を文書に足す。距離は従来の二参照、半径は一参照で保存する。 */
export function addAssemblyDimension(
  document: AssemblyDocument,
  kind: DimensionKind,
  targets: readonly MateTarget[],
): { readonly document: AssemblyDocument; readonly dimension: AssemblyDimension } | null {
  const [a, b] = targets;
  if (a === undefined || targets.length !== assemblyDimensionTargetCount(kind)) return null;
  const existing = document.assemblyDimensions ?? [];
  const base = {
    id: nextSerialId(existing.map((item) => item.id), 'dimension-'),
    name: t('measure.dimension3d.defaultName').replace('{count}', String(existing.length + 1)),
    a,
    leader: [0, 0, 0] as const,
  };
  const dimension: AssemblyDimension | null = kind === 'radius' ? { ...base, kind }
    : b === undefined || assemblyTargetId(a) === assemblyTargetId(b) ? null : { ...base, kind, b };
  if (dimension === null) return null;
  return {
    document: { ...document, schemaVersion: Math.max(document.schemaVersion, assemblyDimensionRequiredSchema(kind)),
      assemblyDimensions: [...existing, dimension] },
    dimension,
  };
}

/** 1 つの記入を差し替える。同じ値・無い id なら元の文書のまま(元に戻すに空の段を作らない)。 */
function replaceAssemblyDimension(document: AssemblyDocument, id: string,
  change: (dimension: AssemblyDimension) => AssemblyDimension): AssemblyDocument {
  const existing = document.assemblyDimensions ?? [];
  const current = existing.find((item) => item.id === id);
  if (current === undefined) return document;
  const next = change(current);
  return next === current ? document
    : { ...document, assemblyDimensions: existing.map((item) => item.id === id ? next : item) };
}

/** 名前を変える。空白だけの名前は受けない(元の文書のまま)。 */
export function renameAssemblyDimension(document: AssemblyDocument, id: string, name: string): AssemblyDocument {
  const trimmed = name.trim();
  return replaceAssemblyDimension(document, id, (dimension) =>
    trimmed === '' || trimmed === dimension.name ? dimension : { ...dimension, name: trimmed });
}

/** 札の置き場所(既定位置からのずれ、mm)を変える。有限でない数は受けない。 */
export function moveAssemblyDimensionLeader(
  document: AssemblyDocument,
  id: string,
  leader: readonly [number, number, number],
): AssemblyDocument {
  if (!leader.every((value) => Number.isFinite(value))) return document;
  return replaceAssemblyDimension(document, id, (dimension) =>
    dimension.leader.every((value, index) => value === leader[index]) ? dimension : { ...dimension, leader: [...leader] });
}

/** 記入を消す。全部消しても保存形式の版は下げない(版 27 の前例と同じ。統括の決定)。 */
export function removeAssemblyDimension(document: AssemblyDocument, id: string): AssemblyDocument {
  const existing = document.assemblyDimensions ?? [];
  const kept = existing.filter((item) => item.id !== id);
  return kept.length === existing.length ? document : { ...document, assemblyDimensions: kept };
}
