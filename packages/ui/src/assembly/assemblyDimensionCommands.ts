import {
  ASSEMBLY_DIMENSIONS_SCHEMA,
  type AssemblyDimension,
  type AssemblyDocument,
  type MateTarget,
  type MateTargetKind,
  type resolveMateTarget,
  type Vec3,
} from '@pointercad/model';
import { nextSerialId } from '@pointercad/model/sketch-document';
import { addVec3 } from '@pointercad/model/vec3';
import { t } from '../i18n/t.js';
import { displayNumber } from '../sketch/numericInputPresentation.js';
import { parallelPlaneDistance, pointPairDistance, type DistanceSpan } from '../solid/measure.js';
import type { AssemblyView } from '../store/assemblySlice.js';
import type { MeasurementState } from '../viewport/createMeasureLayer.js';
import { resolveCurrentMateTarget } from './mateCommands.js';

/**
 * 組立の 3D の寸法記入(N-30)の値と、文書を変える命令(純関数。ストアにも three.js にも触れない)。
 *
 * 値は保存しない(「導出できるものは保存しない」)。開くたび・形や配置が変わるたびに、指した 2 つを合致と同じ
 * `resolveCurrentMateTarget` で世界座標へ解き、測る道具と同じ芯(`pointPairDistance`・`parallelPlaneDistance`)で測る。
 * カーネルは呼ばない。外れた記入は消さずに、理由の符号だけを返す(文は画面の側の一覧)。
 */

type TargetOutcome = ReturnType<typeof resolveMateTarget>;

/** 値を出せない理由の符号。対象を解けない理由(合致と同じ)・種類が合わない・平行でない。 */
export type AssemblyDimensionIssue = Extract<TargetOutcome, { readonly ok: false }>['code'] | 'kind' | 'notParallel';

export type AssemblyDimensionValue =
  | ({ readonly ok: true } & DistanceSpan)
  | { readonly ok: false; readonly reason: AssemblyDimensionIssue };

/** 記入の種類が 2 つの対象に求める種類(頂点 2 つ・平らな面 2 枚)。 */
const TARGET_KIND: Readonly<Record<AssemblyDimension['kind'], MateTargetKind>> = {
  pointDistance: 'point',
  planeDistance: 'plane',
};

/** 解いた 2 つの対象から値を出す。種類が合わない・平らな面が平行でない時は理由の符号。 */
export function assemblyDimensionValue(kind: AssemblyDimension['kind'], a: TargetOutcome, b: TargetOutcome): AssemblyDimensionValue {
  if (!a.ok) return { ok: false, reason: a.code };
  if (!b.ok) return { ok: false, reason: b.code };
  const wanted = TARGET_KIND[kind];
  if (a.target.kind !== wanted || b.target.kind !== wanted) return { ok: false, reason: 'kind' };
  if (kind === 'pointDistance') return { ok: true, ...pointPairDistance(a.target.point, b.target.point) };
  const normal = a.target.direction;
  const other = b.target.direction;
  if (normal === null || other === null) return { ok: false, reason: 'kind' };
  const span = parallelPlaneDistance(a.target.point, normal, b.target.point, other);
  return span === null ? { ok: false, reason: 'notParallel' } : { ok: true, ...span };
}

const valueCache = new WeakMap<AssemblyView, WeakMap<AssemblyDocument, ReadonlyMap<string, AssemblyDimensionValue>>>();

/** 文書の全部の記入の値(記入の id → 値)。表示と文書の組ごとに 1 回だけ解く(描き直しのたびに解き直さない)。 */
export function assemblyDimensionValues(document: AssemblyDocument, view: AssemblyView): ReadonlyMap<string, AssemblyDimensionValue> {
  let byDocument = valueCache.get(view);
  if (byDocument === undefined) {
    byDocument = new WeakMap<AssemblyDocument, ReadonlyMap<string, AssemblyDimensionValue>>();
    valueCache.set(view, byDocument);
  }
  const cached = byDocument.get(document);
  if (cached !== undefined) return cached;
  const values = new Map((document.assemblyDimensions ?? []).map((dimension) => [dimension.id, assemblyDimensionValue(dimension.kind,
    resolveCurrentMateTarget(document, view, dimension.a), resolveCurrentMateTarget(document, view, dimension.b))] as const));
  byDocument.set(document, values);
  return values;
}

const markCache = new WeakMap<ReadonlyMap<string, AssemblyDimensionValue>, readonly MeasurementState[]>();

/**
 * 3D の画面に出す寸法線と値の札(値を出せた記入だけ。外れた記入は出さない)。寸法線は測った 2 点を札の置き場所のずれだけ
 * 平行に動かした線で、札はその真ん中(測る道具の層の札の置き方)。値は有効 6 桁(全部の桁は木の行の説明)。
 */
export function assemblyDimensionMarks(document: AssemblyDocument, view: AssemblyView): readonly MeasurementState[] {
  const values = assemblyDimensionValues(document, view);
  const cached = markCache.get(values);
  if (cached !== undefined) return cached;
  const marks = (document.assemblyDimensions ?? []).flatMap((dimension): MeasurementState[] => {
    const value = values.get(dimension.id);
    if (value?.ok !== true) return [];
    const segment: readonly [Vec3, Vec3] = [addVec3(value.segment[0], dimension.leader), addVec3(value.segment[1], dimension.leader)];
    return [{
      result: { kind: dimension.kind === 'pointDistance' ? 'pointDistance' : 'faceDistance', value: value.value, unit: 'mm', segment },
      text: `${displayNumber(value.value).text} ${t('numericInput.unit.mm')}`,
      angle: null,
      anchor: null,
    }];
  });
  markCache.set(values, marks);
  return marks;
}

/** 選んだ 2 つの対象の種類から、残せる記入の種類。頂点 2 つと平らな面 2 枚だけ(平行かは値の計算で確かめる)。 */
export function assemblyDimensionKindOf(a: MateTargetKind, b: MateTargetKind): AssemblyDimension['kind'] | null {
  if (a === 'point' && b === 'point') return 'pointDistance';
  if (a === 'plane' && b === 'plane') return 'planeDistance';
  return null;
}

/**
 * 記入を 1 つ足す。違う部品の 2 つだけ(合致の打ちかけと同じ制約。同じ部品の中の 2 つは最初の版では受けない)。
 * 記入を使った文書は保存形式の版 28 を名乗る(`Math.max`。版 27 の手動の直交の接合と同じ形)。
 */
export function addAssemblyDimension(
  document: AssemblyDocument,
  kind: AssemblyDimension['kind'],
  targets: readonly [MateTarget, MateTarget],
): { readonly document: AssemblyDocument; readonly dimension: AssemblyDimension } | null {
  const [a, b] = targets;
  if (a.componentId === b.componentId) return null;
  const existing = document.assemblyDimensions ?? [];
  const dimension: AssemblyDimension = {
    id: nextSerialId(existing.map((item) => item.id), 'dimension-'),
    name: t('measure.dimension3d.defaultName').replace('{count}', String(existing.length + 1)),
    kind,
    a,
    b,
    leader: [0, 0, 0],
  };
  return {
    document: { ...document, schemaVersion: Math.max(document.schemaVersion, ASSEMBLY_DIMENSIONS_SCHEMA),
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

/** 札の置き場所(測った 2 点の中点からのずれ、mm)を変える。有限でない数は受けない。 */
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
