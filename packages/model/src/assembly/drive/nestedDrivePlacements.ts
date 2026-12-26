/**
 * 掛けたベルト・チェーンを、解いた後の輪へ置く(組立の版 36)。
 *
 * 輪は、根の合致・ジョイントと、部分組立の中の合致・ジョイントを解いた後の所に在り、文書に保存した置き方とは違い得る(解は文書へ
 * 書き戻さない)。文書は変えずに、掛けた時と同じ計算(`plannedDriveParts`)で、解いた配置だけを直す。掛け直せない記録(中心距離が
 * 選んだ長さに合わない など)の部品は動かさず、接合チェック(syncDrives.ts の `driveChecks`)が同じ輪の位置で理由を出す。
 * 掛けた部品そのものが、抑制していない合致・ジョイントの端に在る記録も動かさない(解いた所が、利用者が決めた位置)。
 */
import { withinMagnitude } from '../../numericTolerance.js';
import { rigidPlacementOf } from '../fastening/frames.js';
import type { RigidPlacement } from '../placementMath.js';
import type { ResolvedAssembly } from '../resolveAssembly.js';
import type { AssemblyDocument } from '../types.js';
import { driveRequestOfRecord, plannedDriveParts } from './applyDrive.js';
import { PRODUCT_DRIVE_CATALOG, type DriveCatalog } from './driveCatalog.js';
import type { DriveRecord, DriveRecordMember } from './driveRecord.js';
import { driveWheelOf } from './driveWheels.js';

/** 部分組立の中の部品か、中の部品へ固定した部品に掛けた記録。 */
export function nestedDriveRecords(document: AssemblyDocument): readonly DriveRecord[] {
  const attached = new Set(document.components.filter(({ attachedTo }) => attachedTo !== undefined).map(({ id }) => id));
  return (document.drives ?? []).filter(({ members }) =>
    members.some(({ componentId, path }) => path !== undefined || attached.has(componentId)));
}

/** 今の配置と同じとみなす差(位置は mm、向きは四元数の成分)。計算の丸めの分だけ。 */
const SAME_PLACEMENT_TOLERANCE = 1e-9;

function samePlacement(left: RigidPlacement, right: RigidPlacement): boolean {
  return left.position.every((value, axis) => withinMagnitude(value - right.position[axis], SAME_PLACEMENT_TOLERANCE))
    && left.rotation.every((value, index) => withinMagnitude(value - right.rotation[index], SAME_PLACEMENT_TOLERANCE));
}

/** 掛けた部品を、`resolved` の輪の位置へ置き直した解決結果。置き直す物が無ければ同じ物。 */
export function placeNestedDriveParts(document: AssemblyDocument, resolved: ResolvedAssembly,
  catalog: DriveCatalog = PRODUCT_DRIVE_CATALOG): ResolvedAssembly {
  const constrained = new Set([...document.mates, ...document.joints].filter(({ suppressed }) => !suppressed)
    .flatMap(({ a, b }) => [a.componentId, b.componentId]));
  const moved = (document.drives ?? []).flatMap((record): (readonly [string, RigidPlacement])[] => {
    if (record.componentIds.some((id) => constrained.has(id))) return [];
    const request = driveRequestOfRecord(record);
    const planned = request === null ? null : plannedDriveParts(document, resolved.placements, catalog, request, { solved: resolved });
    if (planned?.ok !== true || planned.value.parts.length !== record.componentIds.length) return [];
    return planned.value.parts.flatMap(({ placement }, index) => {
      const id = record.componentIds[index], next = rigidPlacementOf(placement);
      const current = resolved.placements.get(id);
      return current === undefined || samePlacement(current, next) ? [] : [[id, next] as const];
    });
  });
  return moved.length === 0 ? resolved : { ...resolved, placements: new Map([...resolved.placements, ...moved]) };
}

/** 動いて見えるとみなす差(位置は mm、向きは単位ベクトル・四元数の成分)。輪が自分の軸の周りに回る時の、解く計算の残りより大きい値。 */
const VISIBLE_MOVE_TOLERANCE = 1e-3;

const near = (left: readonly number[], right: readonly number[]): boolean =>
  left.every((value, index) => withinMagnitude(value - right[index], VISIBLE_MOVE_TOLERANCE));

/** `shown`(動きを重ねた結果)で、輪の中心か軸が `resolved` と違う所に在るのに、掛けた部品が元の所に残る記録が在るか。 */
export function drivePartsLeftBehind(document: AssemblyDocument, resolved: ResolvedAssembly, shown: ResolvedAssembly,
  catalog: DriveCatalog = PRODUCT_DRIVE_CATALOG): boolean {
  const wheelMoved = (member: DriveRecordMember): boolean => {
    const before = driveWheelOf(document, resolved.placements, catalog, member, { solved: resolved });
    const after = driveWheelOf(document, shown.placements, catalog, member, { solved: shown });
    return before.ok && after.ok && !(near(before.wheel.center, after.wheel.center) && near(before.wheel.axis, after.wheel.axis));
  };
  const stays = (id: string): boolean => {
    const before = resolved.placements.get(id), after = shown.placements.get(id);
    return before !== undefined && after !== undefined && near(before.position, after.position) && near(before.rotation, after.rotation);
  };
  return (document.drives ?? []).some(({ members, componentIds }) => componentIds.some(stays) && members.some(wheelMoved));
}
