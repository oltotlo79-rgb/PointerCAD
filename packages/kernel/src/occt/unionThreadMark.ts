import type {
  BRepBuilderAPI_MakeShape, OpenCascadeInstance, TopoDS_Shape, TopTools_IndexedMapOfShape,
} from 'opencascade.js/dist/opencascade.full.js';

import type { ThreadMarkInfo, Vec3Tuple } from '../types.js';
import { createAllocations, type Allocations } from './allocations.js';
import { cylindricalFaceSpan } from './cylindricalFaceSpan.js';
import { releaseGeometryOnError } from './solidGeometryFailure.js';

interface AxialRange {
  readonly low: number;
  readonly high: number;
}

const PRINCIPAL_AXES = [0, 1, 2] as const;
type PrincipalAxis = typeof PRINCIPAL_AXES[number];
type UnionHistory = Pick<BRepBuilderAPI_MakeShape, 'Modified' | 'IsDeleted'>;

interface ThreadSideProof {
  readonly axis: PrincipalAxis;
  readonly thread: AxialRange;
  readonly history: UnionHistory | undefined;
}

/** 主軸に平行なねじだけ、丸めを増やさず母材の包絡を軸に沿って比べられる。 */
function principalAxis(direction: Vec3Tuple): PrincipalAxis | undefined {
  return PRINCIPAL_AXES.find((axis) => Math.abs(direction[axis]) === 1
    && direction.every((coordinate, index) => index === axis || coordinate === 0));
}

/** 証拠の読取りだけを任意とし、ネイティブ領域の解放は呼び出し側が行う。 */
function readMarkEvidence<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/** 表示メッシュと形状許容差の膨らみを使わず、実B-repを包む範囲を測る。 */
function axialBounds(oc: OpenCascadeInstance, shape: TopoDS_Shape, axis: PrincipalAxis, keep: Allocations['keep']): AxialRange | undefined {
  const box = keep(new oc.Bnd_Box_1());
  oc.BRepBndLib.AddOptimal(shape, box, false, false);
  if (box.IsVoid() || box.IsOpen()) return undefined;
  box.SetGap(0);
  const min = keep(box.CornerMin());
  const max = keep(box.CornerMax());
  const minimum: Vec3Tuple = [min.X(), min.Y(), min.Z()];
  const maximum: Vec3Tuple = [max.X(), max.Y(), max.Z()];
  const low = minimum[axis], high = maximum[axis];
  return Number.isFinite(low) && Number.isFinite(high) && low <= high ? { low, high } : undefined;
}

function overlapsOpenRange(one: AxialRange, other: AxialRange): boolean {
  return Math.min(one.high, other.high) > Math.max(one.low, other.low);
}

function containsThreadSide(
  oc: OpenCascadeInstance,
  shaft: TopoDS_Shape,
  output: TopoDS_Shape,
  proof: ThreadSideProof,
  keep: Allocations['keep'],
): boolean {
  const maps = readMarkEvidence(() => {
    const kind = oc.TopAbs.ShapeTypeFromString_1('FACE');
    const originals = keep(new oc.TopTools_IndexedMapOfShape_1());
    const result = keep(new oc.TopTools_IndexedMapOfShape_1());
    oc.TopExp.MapShapes_1(shaft, kind, originals);
    oc.TopExp.MapShapes_1(output, kind, result);
    return { originals, result, count: originals.Size() };
  });
  if (maps === undefined) return false;
  for (let number = 1; number <= maps.count; number += 1) {
    if (isRetainedThreadSide(oc, maps.originals, number, maps.result, proof)) return true;
  }
  return false;
}

function isRetainedThreadSide(
  oc: OpenCascadeInstance,
  originals: TopTools_IndexedMapOfShape,
  number: number,
  output: TopTools_IndexedMapOfShape,
  proof: ThreadSideProof,
): boolean {
  const owned = createAllocations();
  const { keep, release } = owned;
  const matched = readMarkEvidence(() => {
    const original = keep(originals.FindKey(number));
    const index = output.FindIndex(original);
    const side = keep(new oc.BRepAdaptor_Surface_2(keep(oc.TopoDS.Face_1(original)), true));
    if (side.GetType() === oc.GeomAbs_SurfaceType.GeomAbs_Plane) return false;
    const range = axialBounds(oc, original, proof.axis, keep);
    if (range === undefined || !overlapsOpenRange(range, proof.thread)) return false;
    if (index > 0 && original.IsEqual(keep(output.FindKey(index)))) return true;
    return side.GetType() === oc.GeomAbs_SurfaceType.GeomAbs_Cylinder
      && hasModifiedCylinderSide(oc, original, output, proof, owned);
  });
  release();
  return matched === true;
}

function completeCylinderSupport(oc: OpenCascadeInstance, shape: TopoDS_Shape, axis: PrincipalAxis, owned: Allocations):
  { readonly key: string; readonly range: AxialRange } | null {
  const { keep } = owned;
  const face = keep(oc.TopoDS.Face_1(shape));
  const side = keep(new oc.BRepAdaptor_Surface_2(face, true));
  if (side.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Cylinder) return null;
  const cylinder = keep(side.Cylinder());
  const direction = keep(keep(cylinder.Axis()).Direction());
  const location = keep(cylinder.Location());
  if (principalAxis([direction.X(), direction.Y(), direction.Z()]) !== axis) return null;
  const center: Vec3Tuple = [location.X(), location.Y(), location.Z()];
  const forward: Vec3Tuple = [axis === 0 ? 1 : 0, axis === 1 ? 1 : 0, axis === 2 ? 1 : 0];
  const radius = cylinder.Radius();
  const span = cylindricalFaceSpan(oc, face, center, forward, radius, owned);
  if (span === null) return null;
  const low = center[axis] + span[0], high = center[axis] + span[1];
  if (!Number.isFinite(low) || !Number.isFinite(high)) return null;
  return { key: JSON.stringify([radius, ...center.filter((_, index) => index !== axis)]), range: { low, high } };
}

function coversThread(ranges: readonly AxialRange[], thread: AxialRange): boolean {
  let high = thread.low;
  for (const range of [...ranges].sort((a, b) => a.low - b.low)) {
    if (range.low > high) return false;
    high = Math.max(high, range.high);
    if (high >= thread.high) return true;
  }
  return false;
}

function hasModifiedCylinderSide(oc: OpenCascadeInstance, input: TopoDS_Shape, output: TopTools_IndexedMapOfShape,
  proof: ThreadSideProof, owned: Allocations): boolean {
  const { history, axis, thread } = proof;
  if (history === undefined || history.IsDeleted(input)) return false;
  const support = completeCylinderSupport(oc, input, axis, owned);
  if (support === null || !coversThread([support.range], thread)) return false;
  const { keep } = owned;
  const modifications = keep(history.Modified(input));
  const list = keep(new oc.TopTools_ListOfShape_3(modifications));
  if (list.Size() > output.Size()) return false;
  const parts: AxialRange[] = [];
  while (list.Size() > 0) {
    const changed = keep(list.First_1());
    list.RemoveFirst();
    const index = output.FindIndex(changed);
    if (index < 1) continue;
    const face = keep(output.FindKey(index));
    if (!changed.IsSame(face) || face.Orientation_1() !== input.Orientation_1()) continue;
    const part = completeCylinderSupport(oc, face, axis, owned);
    if (part?.key === support.key) parts.push(part.range);
  }
  return coversThread(parts, thread);
}

/** 相手の実体がねじの開区間に入らず、同じ側面または同じ円筒支持面の実加工履歴がある場合だけ印を継ぐ。 */
export function retainsExternalUnionMark(
  oc: OpenCascadeInstance,
  shaft: TopoDS_Shape,
  other: TopoDS_Shape,
  output: TopoDS_Shape,
  mark: ThreadMarkInfo,
  history?: UnionHistory,
): boolean {
  const axis = principalAxis(mark.direction);
  if (mark.drawing?.kind !== 'external' || axis === undefined || !(mark.length > 0)) return false;
  const start = mark.origin[axis];
  const end = start + mark.direction[axis] * mark.length;
  const thread = { low: Math.min(start, end), high: Math.max(start, end) };
  if (!Number.isFinite(start) || !Number.isFinite(end) || !(thread.high > thread.low)) return false;
  const { keep, release } = createAllocations();
  let retained: boolean;
  try {
    const adjoining = readMarkEvidence(() => axialBounds(oc, other, axis, keep));
    retained = adjoining !== undefined && (adjoining.high <= thread.low || adjoining.low >= thread.high)
      && containsThreadSide(oc, shaft, output, { axis, thread, history }, keep);
  } catch (error) {
    releaseGeometryOnError(release, error);
  }
  release();
  return retained;
}
