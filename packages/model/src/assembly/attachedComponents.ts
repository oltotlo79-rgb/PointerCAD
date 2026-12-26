/**
 * 部分組立の中の部品へ固定した部品(`AssemblyComponent.attachedTo`。組立の版 36)。
 *
 * 置く所は、相手の部品の世界の配置に `attachedTo.placement` を重ねた所。相手は部分組立の中の合致・ジョイントで動くので、
 * 部分組立を解くたびに置き直す。外側の合致・ジョイントでは、相手の部分組立(道の 1 つ目)と 1 つの剛体として動く(rigidGroups.ts)。
 */
import { expressionValueFromNumber } from '@pointercad/expression';

import { withinMagnitude } from '../numericTolerance.js';
import { placeNestedDriveParts } from './drive/nestedDrivePlacements.js';
import type { PartLibrary } from './partLibrary.js';
import { composePlacement, normalizeQuaternion, type RigidPlacement } from './placementMath.js';
import type { ResolvedAssembly } from './resolveAssembly.js';
import { relativePlacement } from './rigidGroups.js';
import type { AssemblyComponent, AssemblyDocument, Placement } from './types.js';

type Attachment = NonNullable<AssemblyComponent['attachedTo']>;

function rigidPlacement({ position: [x, y, z], rotation }: Placement): RigidPlacement {
  return { position: [x.value, y.value, z.value], rotation };
}

/** 道の先の部品の世界の配置。解けていない・抑制されている時は undefined。 */
function hostPlacement(resolved: ResolvedAssembly, path: Attachment['path']): RigidPlacement | undefined {
  let owner: ResolvedAssembly | undefined = resolved;
  for (const id of path.slice(0, -1)) owner = owner?.subAssemblies?.get(id)?.resolved;
  return owner?.placements.get(path[path.length - 1]);
}

/**
 * 固定した部品を、相手の今の位置へ置き直した解決結果。掛けたベルト・チェーンも、続けて輪の今の位置へ置く。置き直す物が無ければ
 * 同じ物。相手の位置が分からない部品は動かさない。
 */
export function placeAttachedComponents(document: AssemblyDocument, resolved: ResolvedAssembly): ResolvedAssembly {
  const moved = document.components.flatMap(({ id, attachedTo, suppressed }): (readonly [string, RigidPlacement])[] => {
    const host = attachedTo === undefined || suppressed ? undefined : hostPlacement(resolved, attachedTo.path);
    return attachedTo === undefined || host === undefined ? []
      : [[id, composePlacement(host, rigidPlacement(attachedTo.placement))]];
  });
  return placeNestedDriveParts(document, moved.length === 0 ? resolved
    : { ...resolved, placements: new Map([...resolved.placements, ...moved]) });
}

/** 保存した配置が画面と同じとみなす差(位置は mm、向きは四元数の成分)。計算の丸めの分だけ。 */
const SAME_PLACEMENT_TOLERANCE = 1e-9;

/** 値の変わらない座標は今の式を残して、`next` へ書き直した配置。全部同じなら今の物。 */
function settledPlacement(saved: Placement, next: RigidPlacement): Placement {
  const position = (axis: 0 | 1 | 2) => withinMagnitude(next.position[axis] - saved.position[axis].value, SAME_PLACEMENT_TOLERANCE)
    ? saved.position[axis] : expressionValueFromNumber(next.position[axis]);
  const settled = [position(0), position(1), position(2)] as const;
  const before = normalizeQuaternion(saved.rotation), after = normalizeQuaternion(next.rotation);
  const sameRotation = after.every((value, index) => withinMagnitude(value - before[index], SAME_PLACEMENT_TOLERANCE));
  return sameRotation && settled.every((value, index) => value === saved.position[index]) ? saved
    : { position: settled, rotation: sameRotation ? saved.rotation : after };
}

/**
 * 固定した部品に保存した配置を、相手の部分組立から見て画面(`shown`)と同じ所へ書き直した文書。直す物が無ければ同じ文書。
 *
 * 画面の配置は相手から決まるので、中の合致・ジョイントで相手が動くと、保存した配置は古くなる。固定した部品を直接動かす操作は、
 * 部分組立を保存した配置どうしの相対のまま一緒に動かす(`moveComponent`)ので、その前にここを通す。
 */
export function settleAttachedPlacements(document: AssemblyDocument, shown: ReadonlyMap<string, RigidPlacement>): AssemblyDocument {
  const components = document.components.map((component) => {
    const { attachedTo } = component;
    if (attachedTo === undefined || component.suppressed) return component;
    const root = document.components.find(({ id }) => id === attachedTo.path[0]);
    const host = shown.get(attachedTo.path[0]), own = shown.get(component.id);
    if (root === undefined || host === undefined || own === undefined) return component;
    const placement = settledPlacement(component.placement,
      composePlacement(rigidPlacement(root.placement), relativePlacement(host, own)));
    return placement === component.placement ? component : { ...component, placement };
  });
  return components.every((component, index) => component === document.components[index]) ? document : { ...document, components };
}

/** 道の先の部品が在るか(途中はどれも部分組立)。 */
function hasHost(document: AssemblyDocument, library: PartLibrary, path: Attachment['path']): boolean {
  let owner: AssemblyDocument | undefined = document;
  for (const id of path.slice(0, -1)) {
    const source: AssemblyComponent['source'] | undefined = owner?.components.find((component) => component.id === id)?.source;
    owner = source?.kind === 'subAssembly' ? library.assemblies?.get(source.assemblyRef) : undefined;
  }
  return owner?.components.some((component) => component.id === path[path.length - 1]) === true;
}

/**
 * 相手の部品が無くなった固定と、部分組立へ差し替えた部品の固定を外した文書(部品は残す)。外す物が無ければ同じ文書。
 * 固定する側を部分組立にしないので、固定が続いて輪になる事は無い。
 */
export function pruneAttachedComponents(document: AssemblyDocument, library: PartLibrary): AssemblyDocument {
  const lost = ({ attachedTo, source }: AssemblyComponent): boolean => attachedTo !== undefined
    && (source.kind === 'subAssembly' || !hasHost(document, library, attachedTo.path));
  if (!document.components.some(lost)) return document;
  return { ...document, components: document.components.map((component) =>
    lost(component) ? { ...component, attachedTo: undefined } : component) };
}

/** 固定を外した文書。`shown`(画面に出ている配置)を渡すと、外した後もそこに残る。固定していない部品なら同じ文書。 */
export function releaseAttachedComponent(document: AssemblyDocument, componentId: string, shown?: RigidPlacement): AssemblyDocument {
  if (!document.components.some(({ id, attachedTo }) => id === componentId && attachedTo !== undefined)) return document;
  const kept: { readonly placement?: Placement } = shown === undefined ? {} : { placement: { rotation: shown.rotation, position: [
    expressionValueFromNumber(shown.position[0]), expressionValueFromNumber(shown.position[1]), expressionValueFromNumber(shown.position[2])] } };
  return { ...document, components: document.components.map((component) =>
    component.id === componentId ? { ...component, ...kept, attachedTo: undefined } : component) };
}
