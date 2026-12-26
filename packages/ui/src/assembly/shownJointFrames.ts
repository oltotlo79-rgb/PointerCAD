/**
 * 画面に見えている、解いた組立と根のジョイントの枠。部分組立の中だけの動きの間は、中の部品と、中の部品へ固定した部品(枠はその端)を、
 * 見える所へ動かした物。スライダーの値・範囲外の知らせ・駆動は、根の配置とこの枠から同じ値を読む。
 */
import { drivenJointFrames, withinMagnitude, type JointFramePair, type ResolvedAssembly, type RigidPlacement } from '@pointercad/model';

import type { AppState } from '../store/appState.js';
import { drivenAssembly } from './drivenAssembly.js';
import { shownOccurrencePlacements, type OccurrenceMotionState } from './shownOccurrencePlacements.js';

type JointFrames = ReadonlyMap<string, JointFramePair>;

interface ShownAssembly {
  readonly view: NonNullable<AppState['assemblyView']>;
  readonly resolved: ResolvedAssembly;
  readonly frames: JointFrames | undefined;
}

/** 直前に作った物(中の動きの一覧ごと)。画面が読むたびに同じ物を返す。 */
const drivenShown = new WeakMap<AppState['assemblyOccurrenceDrives'], ShownAssembly>();

function shownAssembly(state: OccurrenceMotionState): ShownAssembly | null {
  const { assembly: document, assemblyView: view } = state;
  if (view === null) return null;
  const { resolved, jointFrames } = view;
  const occurrences = shownOccurrencePlacements(state);
  if (document === null || occurrences.size === 0) return { view, resolved, frames: jointFrames };
  const last = drivenShown.get(state.assemblyOccurrenceDrives);
  if (last?.view === view) return last;
  const driven = drivenAssembly(document, resolved, resolved.placements, occurrences);
  const shown: ShownAssembly = { view, resolved: driven,
    frames: jointFrames === undefined ? undefined : drivenJointFrames(document, resolved, driven, jointFrames) };
  drivenShown.set(state.assemblyOccurrenceDrives, shown);
  return shown;
}

export function shownJointFrames(state: OccurrenceMotionState): JointFrames | undefined {
  return shownAssembly(state)?.frames;
}

/** 解いた組立に、部分組立の中だけの動きを重ねた物(根だけの動きは重ねない)。中の動きが無ければ解いた組立そのもの。 */
export function shownResolvedAssembly(state: OccurrenceMotionState): ResolvedAssembly | undefined {
  return shownAssembly(state)?.resolved;
}

/** 動いていないとみなす差(位置は mm、向きは四元数の成分)。計算の丸めの分だけ。 */
const SAME_PLACEMENT_TOLERANCE = 1e-9;

function samePlacement(left: RigidPlacement, right: RigidPlacement | undefined): boolean {
  return right !== undefined
    && left.position.every((value, axis) => withinMagnitude(value - right.position[axis], SAME_PLACEMENT_TOLERANCE))
    && left.rotation.every((value, index) => withinMagnitude(value - right.rotation[index], SAME_PLACEMENT_TOLERANCE));
}

/** 部分組立の中だけの動きで、根の部品か根のジョイントの枠が、動く前と違う所に見えているか。 */
export function occurrenceMotionShifted(state: OccurrenceMotionState): boolean {
  const shown = shownAssembly(state);
  if (shown === null) return false;
  const { view, resolved, frames } = shown;
  return frames !== view.jointFrames || (resolved !== view.resolved
    && [...resolved.placements].some(([id, placement]) => !samePlacement(placement, view.resolved.placements.get(id))));
}
