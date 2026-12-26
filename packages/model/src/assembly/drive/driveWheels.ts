/**
 * 掛ける部品 1 つの輪(世界の座標の中心・軸と大きさ)を、記録の形の指定(DriveRecordMember)と解いた配置から作る(Q-04)。
 *
 * - 軸の指定が無い時は、部品の族が決めた輪(`DriveCatalog.wheel`。中心・軸は部品の座標)を使う。
 * - 軸の指定が部品自身の原点の X・Y・Z 軸の時は、部品の原点を中心、その軸を輪の軸にする(溝・歯の中央の面が部品の原点を通る部品)。
 *   大きさは指定(member.size)を先に、無ければ族の輪の大きさ。
 * - 面を選んだ軸(subShape)・ほかの部品の軸・原点の点と平面は、今は扱わない(axisNotSupported。面で選ぶのは後)。
 * 世界の座標へは、解いた配置(表示の配置)で移す。部分組立の中の部品(member.path)は、根の部分組立の配置に、中の合致・ジョイントを
 * 解いた後の、部分組立から見た配置を順に重ねる。解いた組立が無い時だけ、部分組立の文書に保存した置き方を重ねる。
 */

import type { Vec3 } from '../../sketch/vec3.js';
import { rigidPlacementOf } from '../fastening/frames.js';
import { applyPlacementToDirection, applyPlacementToPoint, composePlacement, type RigidPlacement } from '../placementMath.js';
import type { ResolvedAssembly, ResolvedSubAssembly } from '../resolveAssembly.js';
import { relativePlacement } from '../rigidGroups.js';
import type { AssemblyComponent, AssemblyDocument, OriginElement } from '../types.js';
import type { DriveCatalog } from './driveCatalog.js';
import type { DriveRecordMember } from './driveRecord.js';
import type { DriveWheel, DriveWheelSize } from './driveTypes.js';

/** 輪を作れない理由。 */
export type DriveWheelIssue =
  | 'unknownComponent' | 'suppressedComponent' | 'noPlacement' | 'notCatalogWheel' | 'noWheelSize' | 'axisNotSupported';

/** 解いた組立から、部分組立の中の部品の位置を引く。 */
interface DriveSolvedOccurrences {
  readonly solved: ResolvedAssembly;
  /** 今の部分組立の文書。解いた時と違う文書の部分組立は、解いた位置を使わずに、文書に保存した置き方を読む。 */
  readonly documents?: ReadonlyMap<string, AssemblyDocument>;
}

/** 部分組立の中の部品の引き方。解いた組立か、解いた組立が無い時の部分組立の文書(部品の一式の `assemblies`。鍵は `assemblyRef`)。 */
export type DriveSubAssemblies = ReadonlyMap<string, AssemblyDocument> | DriveSolvedOccurrences;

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
  const direction = axis.kind === 'origin' && axis.componentId === member.componentId ? ORIGIN_AXES[axis.element] : undefined;
  if (direction === undefined) return { ok: false, issue: 'axisNotSupported' };
  const size = member.size ?? catalogWheel?.size;
  const faceWidth = catalogWheel?.catalogFaceWidthMm;
  const beltSection = member.size === undefined ? catalogWheel?.catalogBeltSection : undefined;
  return size === undefined ? { ok: false, issue: 'noWheelSize' } : { ok: true, center: PART_ORIGIN, axis: direction, size,
    ...(faceWidth === undefined ? {} : { catalogFaceWidthMm: faceWidth }),
    ...(beltSection === undefined ? {} : { catalogBeltSection: beltSection }) };
}

/** 2 つの指定が同じ部品か(部分組立の中の部品は、道の全体が同じ物)。 */
export function sameDriveMember(left: DriveRecordMember, right: DriveRecordMember): boolean {
  const a: readonly string[] = left.path ?? [];
  const b: readonly string[] = right.path ?? [];
  return left.componentId === right.componentId && a.length === b.length && a.every((id, index) => id === b[index]);
}

/** 引き方の、解いた組立(文書だけを渡された時は無い)。 */
export function solvedDriveAssembly(assemblies: DriveSubAssemblies | undefined): ResolvedAssembly | undefined {
  return assemblies !== undefined && 'solved' in assemblies ? assemblies.solved : undefined;
}

/** 今の部分組立と同じ文書を解いた結果。無い時は undefined。 */
function solvedOccurrence(owner: ResolvedAssembly | undefined, componentId: string, assemblyRef: string,
  documents: ReadonlyMap<string, AssemblyDocument> | undefined): ResolvedSubAssembly | undefined {
  const nested = owner?.subAssemblies?.get(componentId);
  return nested?.assemblyRef === assemblyRef && (documents === undefined || documents.get(assemblyRef) === nested.assembly) ? nested : undefined;
}

/** 掛ける部品と、その世界の配置。 */
function memberComponent(document: AssemblyDocument, placements: ReadonlyMap<string, RigidPlacement>, member: DriveRecordMember,
  assemblies: DriveSubAssemblies | undefined):
  { readonly ok: true; readonly component: AssemblyComponent; readonly placement: RigidPlacement }
  | { readonly ok: false; readonly issue: DriveWheelIssue } {
  const root = document.components.find((candidate) => candidate.id === member.componentId);
  if (root === undefined) return { ok: false, issue: 'unknownComponent' };
  if (root.suppressed) return { ok: false, issue: 'suppressedComponent' };
  const rootPlacement = placements.get(root.id);
  if (rootPlacement === undefined) return { ok: false, issue: 'noPlacement' };
  let component: AssemblyComponent = root;
  let placement: RigidPlacement = rootPlacement;
  let owner: ResolvedAssembly | undefined = solvedDriveAssembly(assemblies);
  const documents = assemblies !== undefined && 'solved' in assemblies ? assemblies.documents : assemblies;
  for (const id of member.path ?? []) {
    const source: AssemblyComponent['source'] = component.source;
    if (source.kind !== 'subAssembly') return { ok: false, issue: 'unknownComponent' };
    const nested: ResolvedSubAssembly | undefined = solvedOccurrence(owner, component.id, source.assemblyRef, documents);
    const inner: AssemblyComponent | undefined = (nested?.assembly ?? documents?.get(source.assemblyRef))?.components
      .find((candidate) => candidate.id === id);
    if (inner === undefined) return { ok: false, issue: 'unknownComponent' };
    if (inner.suppressed) return { ok: false, issue: 'suppressedComponent' };
    const solved: RigidPlacement | undefined = nested?.resolved.placements.get(id);
    if (nested !== undefined && solved === undefined) return { ok: false, issue: 'noPlacement' };
    placement = composePlacement(placement, nested === undefined || solved === undefined
      ? rigidPlacementOf(inner.placement) : relativePlacement(nested.placement, solved));
    component = inner;
    owner = nested?.resolved;
  }
  return { ok: true, component, placement };
}

/** 掛ける部品 1 つの輪(世界の座標)。`assemblies` は、部分組立の中の部品に掛ける時に読む。 */
export function driveWheelOf(document: AssemblyDocument, placements: ReadonlyMap<string, RigidPlacement>, catalog: DriveCatalog,
  member: DriveRecordMember, assemblies?: DriveSubAssemblies): DriveWheelResult {
  const found = memberComponent(document, placements, member, assemblies);
  if (!found.ok) return found;
  const { component, placement } = found;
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
