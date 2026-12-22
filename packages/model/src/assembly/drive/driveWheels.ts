/**
 * 掛ける部品 1 つの輪(世界の座標の中心・軸と大きさ)を、記録の形の指定(DriveRecordMember)と解いた配置から作る(Q-04)。
 *
 * - 軸の指定が無い時は、部品の族が決めた輪(`DriveCatalog.wheel`。中心・軸は部品の座標)を使う。
 * - 軸の指定が部品自身の原点の X・Y・Z 軸の時は、部品の原点を中心、その軸を輪の軸にする(溝・歯の中央の面が部品の原点を通る部品)。
 *   大きさは指定(member.size)を先に、無ければ族の輪の大きさ。
 * - 面を選んだ軸(subShape)・ほかの部品の軸・原点の点と平面は、今は扱わない(axisNotSupported。面で選ぶのは後。design.md §9 の R8)。
 * 世界の座標へは、解いた配置(表示の配置)で移す。
 */

import type { Vec3 } from '../../sketch/vec3.js';
import { applyPlacementToDirection, applyPlacementToPoint, type RigidPlacement } from '../placementMath.js';
import type { AssemblyComponent, AssemblyDocument, OriginElement } from '../types.js';
import type { DriveCatalog } from './driveCatalog.js';
import type { DriveRecordMember } from './driveRecord.js';
import type { DriveWheel, DriveWheelSize } from './driveTypes.js';

/** 輪を作れない理由。 */
export type DriveWheelIssue =
  | 'unknownComponent' | 'suppressedComponent' | 'noPlacement' | 'notCatalogWheel' | 'noWheelSize' | 'axisNotSupported';

type DriveWheelResult = { readonly ok: true; readonly wheel: DriveWheel } | { readonly ok: false; readonly issue: DriveWheelIssue };
type LocalWheel = { readonly ok: true; readonly center: Vec3; readonly axis: Vec3; readonly size: DriveWheelSize;
  readonly catalogFaceWidthMm?: number; readonly catalogTimingProfile?: string; readonly catalogBeltSection?: string }
  | { readonly ok: false; readonly issue: DriveWheelIssue };

/** 部品の原点の軸のうち、輪の軸にできる物(部品の座標)。 */
const ORIGIN_AXES: Readonly<Partial<Record<OriginElement, Vec3>>> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const PART_ORIGIN: Vec3 = [0, 0, 0];

/** 部品の座標の輪。 */
function localWheel(component: AssemblyComponent, catalog: DriveCatalog, member: DriveRecordMember): LocalWheel {
  const catalogWheel = catalog.wheel(component.source);
  const { axis } = member;
  if (axis === undefined) {
    if (catalogWheel === null) return { ok: false, issue: 'notCatalogWheel' };
    if (member.size === undefined) return { ok: true, ...catalogWheel };
    // 大きさを手で入れた輪には、規格部品の歯形・溝の種類を付けない。
    const { center, axis: ownAxis, catalogFaceWidthMm } = catalogWheel;
    return { ok: true, center, axis: ownAxis, size: member.size, ...(catalogFaceWidthMm === undefined ? {} : { catalogFaceWidthMm }) };
  }
  const direction = axis.kind === 'origin' && axis.componentId === component.id ? ORIGIN_AXES[axis.element] : undefined;
  if (direction === undefined) return { ok: false, issue: 'axisNotSupported' };
  const size = member.size ?? catalogWheel?.size;
  const faceWidth = catalogWheel?.catalogFaceWidthMm;
  const beltSection = member.size === undefined ? catalogWheel?.catalogBeltSection : undefined;
  return size === undefined ? { ok: false, issue: 'noWheelSize' } : { ok: true, center: PART_ORIGIN, axis: direction, size,
    ...(faceWidth === undefined ? {} : { catalogFaceWidthMm: faceWidth }),
    ...(beltSection === undefined ? {} : { catalogBeltSection: beltSection }) };
}

/** 掛ける部品 1 つの輪(世界の座標)。 */
export function driveWheelOf(document: AssemblyDocument, placements: ReadonlyMap<string, RigidPlacement>, catalog: DriveCatalog,
  member: DriveRecordMember): DriveWheelResult {
  const component = document.components.find((candidate) => candidate.id === member.componentId);
  if (component === undefined) return { ok: false, issue: 'unknownComponent' };
  if (component.suppressed) return { ok: false, issue: 'suppressedComponent' };
  const placement = placements.get(component.id);
  if (placement === undefined) return { ok: false, issue: 'noPlacement' };
  const local = localWheel(component, catalog, member);
  if (!local.ok) return local;
  return {
    ok: true,
    wheel: { center: applyPlacementToPoint(placement, local.center), axis: applyPlacementToDirection(placement, local.axis), size: local.size,
      ...(local.catalogFaceWidthMm === undefined ? {} : { catalogFaceWidthMm: local.catalogFaceWidthMm }),
      ...(local.catalogTimingProfile === undefined ? {} : { catalogTimingProfile: local.catalogTimingProfile }),
      ...(local.catalogBeltSection === undefined ? {} : { catalogBeltSection: local.catalogBeltSection }) },
  };
}
