/**
 * 一時的な動きの表示の間、付いて来ない物が在る事を状態の行へ知らせる文。
 *
 * - 根のジョイントの駆動で輪が動いても、掛けたベルト・チェーンは解いた所に残る(中の動きが重なる時だけ、輪へ付け直して描く)。
 * - 部分組立の中だけの動きで段をまたぐ連動の親の端が動いても、子の組は動かない。
 */
import {
  crossLevelCamTranslation, drivePartsLeftBehind, evaluateCrossLevelCamCouplings, evaluateCrossLevelGearCouplings, exceedsMagnitude,
  type AssemblyDocument, type JointCoordinate,
} from '@pointercad/model';

import { t } from '../i18n/t.js';
import type { AppState } from '../store/appState.js';
import { currentOccurrenceDrive } from '../store/assemblyOccurrenceDriveSlice.js';
import { displayedAssemblyPlacements } from './assemblyDisplayPlacements.js';
import { drivenAssembly, hasOccurrenceFollowers } from './drivenAssembly.js';
import { currentJointSliderValue, jointValueKey } from './jointSlider.js';
import { shownJointFrames } from './shownJointFrames.js';
import { shownOccurrencePlacements } from './shownOccurrencePlacements.js';

/** 連動の関係から外れて見えるとみなす差(度か mm)。解く時の許容より十分に大きい値。 */
const OUT_OF_STEP_TOLERANCE = 1e-3;

/** 根の動きの表示の間、輪が動いたのに元の所に残るベルト・チェーンが在るか。 */
function beltsLeftBehind(state: AppState): boolean {
  const { assembly: document, assemblyView: view, assemblyMotionPlacements: placements } = state;
  if (document === null || view?.sourceDocument !== document || placements === null
    || state.assemblyMotionSourceDocument !== document || (document.drives ?? []).length === 0) return false;
  const occurrences = shownOccurrencePlacements(state);
  const shown = occurrences.size > 0 && hasOccurrenceFollowers(document)
    ? drivenAssembly(document, view.resolved, placements, occurrences) : { ...view.resolved, placements };
  return drivePartsLeftBehind(document, view.resolved, shown);
}

/** 段をまたぐ連動 1 つ: 親の角度から、子のジョイントの値を出す。 */
interface CrossLevelRelation {
  readonly parentJointId: string;
  readonly child: { readonly path: readonly string[]; readonly jointId: string };
  readonly coordinate: JointCoordinate;
  readonly childValueAt: (parentAngle: number) => number;
}

function crossLevelRelations(document: AssemblyDocument): readonly CrossLevelRelation[] {
  const gears = evaluateCrossLevelGearCouplings(document), cams = evaluateCrossLevelCamCouplings(document);
  return [
    ...(gears.ok ? gears.couplings : []).map(({ parentJointId, child, ratio, phaseDeg }): CrossLevelRelation =>
      ({ parentJointId, child, coordinate: 'angle', childValueAt: (angle) => ratio * angle + phaseDeg })),
    ...(cams.ok ? cams.cams : []).map((cam): CrossLevelRelation =>
      ({ parentJointId: cam.camJointId, child: cam.child, coordinate: 'translation', childValueAt: (angle) => crossLevelCamTranslation(cam, angle) })),
  ];
}

/** 見えている子のジョイントの値。角度の周回は `expected` に近い方で読む。 */
function shownChildValue(state: AppState, { child, coordinate }: CrossLevelRelation, expected: number): number | null {
  const [first, ...rest] = child.path;
  let nested = state.assemblyView?.resolved.subAssemblies?.get(first);
  for (const id of rest) nested = nested?.resolved.subAssemblies?.get(id);
  const joint = nested?.assembly.joints.find(({ id }) => id === child.jointId);
  if (nested === undefined || joint === undefined) return null;
  const drive = currentOccurrenceDrive(state, child.path);
  return currentJointSliderValue({ document: nested.assembly, joint, coordinate, referenceAngle: expected,
    placements: drive?.placements ?? nested.resolved.placements,
    frames: (drive?.jointFrames ?? nested.resolved.solvedJointFrames)?.get(joint.id) });
}

/** 中だけの動きで親のジョイントの端が動いて見え、子の値が連動の関係から外れている組が在るか。 */
function crossLevelChildLeftBehind(state: AppState): boolean {
  const { assembly: document, assemblyView: view } = state;
  if (document === null || view?.sourceDocument !== document) return false;
  const frames = shownJointFrames(state), placements = displayedAssemblyPlacements(state);
  if (frames === undefined || frames === view.jointFrames || placements === undefined) return false;
  const values = state.assemblyMotionSourceDocument === document ? state.assemblyMotionJointValues : undefined;
  return crossLevelRelations(document).some((relation) => {
    const joint = document.joints.find(({ id }) => id === relation.parentJointId), pair = frames.get(relation.parentJointId);
    if (joint === undefined || pair === undefined || pair === view.jointFrames?.get(joint.id)) return false;
    const angle = currentJointSliderValue({ document, joint, coordinate: 'angle', placements, frames: pair,
      referenceAngle: values?.get(jointValueKey(joint.id, 'angle')) });
    if (angle === null) return false;
    const expected = relation.childValueAt(angle), actual = shownChildValue(state, relation, expected);
    return actual !== null && exceedsMagnitude(actual - expected, OUT_OF_STEP_TOLERANCE);
  });
}

export function unfollowedMotionNotices(state: AppState): readonly string[] {
  return [
    ...(beltsLeftBehind(state) ? [t('assembly.motion.beltsBeforeMotion')] : []),
    ...(crossLevelChildLeftBehind(state) ? [t('assembly.motion.crossLevelChildBeforeMotion')] : []),
  ];
}
