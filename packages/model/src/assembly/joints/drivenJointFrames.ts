/**
 * 部分組立の中だけの動きを重ねた時の、根のジョイントの枠(組立の版 36)。
 *
 * 枠は端の根の部品の座標で持つ。中の動きの間、根の部品の配置は変わらず、中の部品と、中の部品へ固定した部品だけが動く。動いた分だけ
 * 枠を動かすと、根の配置のまま測った値・範囲外の知らせ・駆動の始まりが、見えている所の値になる。
 */
import { rigidPlacementOf } from '../fastening/frames.js';
import type { JointOccurrencePath } from '../jointOccurrence.js';
import { mateTargetOccurrencePath } from '../nestedMateTargets.js';
import { composePlacement, IDENTITY_QUATERNION, type RigidPlacement } from '../placementMath.js';
import type { ResolvedAssembly, ResolvedSubAssembly } from '../resolveAssembly.js';
import { inversePlacement, relativePlacement } from '../rigidGroups.js';
import type { AssemblyDocument, MateTarget } from '../types.js';
import { transformJointFrame, type JointFrame, type JointFramePair } from './jointFrames.js';

/** 道の先の部品の、道の 1 つ目の部品から見た配置。解けていない時は null。 */
function placementFromRoot(resolved: ResolvedAssembly, [rootId, ...rest]: JointOccurrencePath): RigidPlacement | null {
  let owner = resolved;
  let parentId = rootId;
  let placement: RigidPlacement = { position: [0, 0, 0], rotation: IDENTITY_QUATERNION };
  for (const id of rest) {
    const nested: ResolvedSubAssembly | undefined = owner.subAssemblies?.get(parentId);
    const child: RigidPlacement | undefined = nested?.resolved.placements.get(id);
    if (nested === undefined || child === undefined) return null;
    placement = composePlacement(placement, relativePlacement(nested.placement, child));
    owner = nested.resolved;
    parentId = id;
  }
  return placement;
}

function samePlacement(left: RigidPlacement, right: RigidPlacement): boolean {
  return left.position.every((value, index) => value === right.position[index])
    && left.rotation.every((value, index) => value === right.rotation[index]);
}

/** 端 1 つの、根の部品の座標での動き。中の動きを受けない端は null。 */
function endMotion(document: AssemblyDocument, resolved: ResolvedAssembly, driven: ResolvedAssembly, target: MateTarget): RigidPlacement | null {
  const path = mateTargetOccurrencePath(target);
  const attachedTo = path.length === 1 ? document.components.find(({ id }) => id === path[0])?.attachedTo : undefined;
  if (path.length === 1 && attachedTo === undefined) return null;
  const host = attachedTo?.path ?? path;
  const before = placementFromRoot(resolved, host), after = placementFromRoot(driven, host);
  if (before === null || after === null || samePlacement(before, after)) return null;
  if (attachedTo === undefined) return composePlacement(after, inversePlacement(before));
  const offset = rigidPlacementOf(attachedTo.placement);
  return relativePlacement(composePlacement(before, offset), composePlacement(after, offset));
}

function movedFrame(frame: JointFrame, motion: RigidPlacement | null): JointFrame {
  return motion === null ? frame : transformJointFrame(frame, motion) ?? frame;
}

/** `driven`(中の動きを重ねた解決結果)で見える所へ、端の枠を動かした物。動く端が無ければ同じ物。 */
export function drivenJointFrames(document: AssemblyDocument, resolved: ResolvedAssembly, driven: ResolvedAssembly,
  frames: ReadonlyMap<string, JointFramePair>): ReadonlyMap<string, JointFramePair> {
  const moved = document.joints.flatMap((joint): (readonly [string, JointFramePair])[] => {
    const pair = frames.get(joint.id);
    if (pair === undefined) return [];
    const a = movedFrame(pair.a, endMotion(document, resolved, driven, joint.a));
    const b = movedFrame(pair.b, endMotion(document, resolved, driven, joint.b));
    return a === pair.a && b === pair.b ? [] : [[joint.id, { ...pair, a, b }]];
  });
  return moved.length === 0 ? frames : new Map([...frames, ...moved]);
}
