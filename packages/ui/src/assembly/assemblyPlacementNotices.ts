import { withinMagnitude, type AssemblyDocument, type Joint, type JointCoordinate, type JointFramePair,
  type ResolvedAssembly, type RigidPlacement } from '@pointercad/model';
import { t, type MessageKey } from '../i18n/t.js';
import type { AppState } from '../store/appState.js';
import { currentOccurrenceDrive, occurrenceDriveKey } from '../store/assemblyOccurrenceDriveSlice.js';
import type { WorkerFigureRefusal } from '../viewport/createWorkerLayer.js';
import { currentAssemblyDragOverlay, displayedAssemblyPlacements } from './dragComponentActions.js';
import { currentJointSliderValue, jointSliderBounds, jointSliderCoordinates, jointSliderReference, jointValueKey,
  type JointSliderBounds } from './jointSlider.js';
import { occurrenceMotionShifted, shownJointFrames } from './shownJointFrames.js';
import { unfollowedMotionNotices } from './unfollowedMotionNotices.js';

function boundText(value: number | null, coordinate: JointCoordinate, lower: boolean): string {
  if (value === null) return lower ? '−∞' : '+∞';
  return String(value) + (coordinate === 'angle' ? '°' : 'mm');
}

function displayedJointValues(state: AppState, placements: ReadonlyMap<string, RigidPlacement> | undefined):
  ReadonlyMap<string, number> | undefined {
  if (placements === undefined) return undefined;
  const drag = currentAssemblyDragOverlay(state);
  if (drag !== null && drag.placements === placements) return drag.jointValues;
  if (placements !== state.assemblyMotionPlacements || state.assemblyMotionSourceDocument !== state.assembly) return undefined;
  const presentation = state.assemblyPresentationPose;
  return presentation?.placements === placements ? presentation.jointValues : state.assemblyMotionJointValues;
}

export function displayedJointAngleReference(state: AppState, placements: ReadonlyMap<string, RigidPlacement> | undefined,
  jointId: string, bounds: JointSliderBounds): number {
  return displayedJointValues(state, placements)?.get(jointValueKey(jointId, 'angle')) ?? jointSliderReference(bounds);
}

interface JointPose {
  readonly document: AssemblyDocument;
  readonly placements: ReadonlyMap<string, RigidPlacement>;
  readonly frames: ReadonlyMap<string, JointFramePair>;
  readonly values?: ReadonlyMap<string, number>;
  readonly path: readonly string[];
  readonly names: readonly string[];
}

function rangeMessage(state: AppState, pose: JointPose, joint: Joint, coordinate: JointCoordinate): string | null {
  const bounds = jointSliderBounds(pose.document, joint, coordinate);
  if (!bounds.ok) return null;
  const { min, max } = bounds.bounds;
  const referenceAngle = coordinate === 'angle'
    ? pose.values?.get(jointValueKey(joint.id, 'angle')) ?? jointSliderReference(bounds.bounds) : undefined;
  const value = currentJointSliderValue({ document: pose.document, joint, coordinate, placements: pose.placements,
    frames: pose.frames.get(joint.id), referenceAngle });
  if (value === null) return null;
  const tolerance = coordinate === 'angle' ? 1e-7 : 1e-8;
  const exceeded = value < (min ?? -Infinity) - tolerance || value > (max ?? Infinity) + tolerance;
  const notice = state.assemblyMotionNotice;
  const endpoint = notice?.kind === 'rangeEnd' && notice.document === state.assembly && notice.placements === pose.placements
    && notice.jointId === joint.id && notice.coordinate === coordinate
    && occurrenceDriveKey(notice.path ?? []) === occurrenceDriveKey(pose.path) && withinMagnitude(value - notice.value, tolerance);
  if (!exceeded && !endpoint) return null;
  const text = t(exceeded ? 'assemblyError.jointOutOfRange' : 'assemblyError.jointRangeEnd')
    .replace('{min}', boundText(min, coordinate, true))
    .replace('{max}', boundText(max, coordinate, false))
    .replace('{value}', boundText(Number(value.toFixed(7)), coordinate, false));
  return [...pose.names, joint.name].join(' / ') + ' ' + text;
}

function appendPoseNotices(notices: string[], state: AppState, pose: JointPose,
  canMeasure: (joint: Joint, coordinate: JointCoordinate) => boolean): void {
  for (const joint of pose.document.joints) {
    if (joint.suppressed || (joint.minValue === null && joint.maxValue === null) || !pose.frames.has(joint.id)) continue;
    for (const coordinate of jointSliderCoordinates(joint)) {
      if (!canMeasure(joint, coordinate)) continue;
      const text = rangeMessage(state, pose, joint, coordinate);
      if (text !== null) notices.push(text);
    }
  }
}

/** The viewport applies one rigid ancestor transform to the whole child pose. Joint coordinates are invariant under it. */
function appendOccurrenceNotices(notices: string[], state: AppState, document: AssemblyDocument,
  resolved: ResolvedAssembly, path: readonly string[], names: readonly string[]): void {
  for (const component of document.components) {
    if (component.suppressed || component.source.kind !== 'subAssembly') continue;
    if (path.length === 0 && state.assemblyView?.placementFallbackIds?.has(component.id) === true) continue;
    const child = resolved.subAssemblies?.get(component.id);
    if (child === undefined) continue;
    const childPath = [...path, component.id], childNames = [...names, component.name];
    const drive = currentOccurrenceDrive(state, childPath);
    const frames = drive?.jointFrames ?? child.resolved.solvedJointFrames;
    if (frames !== undefined) {
      appendPoseNotices(notices, state, { document: child.assembly, path: childPath, names: childNames,
        placements: drive?.placements ?? child.resolved.placements, values: drive?.values, frames }, () => true);
    }
    appendOccurrenceNotices(notices, state, child.assembly, child.resolved, childPath, childNames);
  }
}

function measurements(state: AppState): readonly string[] {
  const document = state.assembly, view = state.assemblyView;
  if (document === null || view?.sourceDocument !== document) return [];
  const placements = displayedAssemblyPlacements(state);
  if (placements === undefined) return [];
  const presentation = state.assemblyPresentationPose;
  const separated = presentation?.placements === placements ? presentation.separatedIds : undefined;
  const notices: string[] = [];
  const frames = shownJointFrames(state);
  if (frames !== undefined) appendPoseNotices(notices, state, { document, placements, frames,
    values: displayedJointValues(state, placements), path: [], names: [] }, (joint, coordinate) => {
    const endpoints = [joint.a.componentId, joint.b.componentId];
    return view.jointTargetErrors?.has(joint.id) !== true && view.unmeasurableJointIds?.has(joint.id) !== true
      && endpoints.every(id => view.placementFallbackIds?.has(id) !== true
        && (coordinate !== 'translation' || separated?.has(id) !== true));
  });
  appendOccurrenceNotices(notices, state, document, view.resolved, [], []);
  return notices;
}

/** 作業員を描けなかった理由の符号 → 状態の行の文(X-12)。理由を足すと、ここに文を書くまで型が通らない。 */
const WORKER_REFUSAL_KEYS = { gpuBudget: 'assembly.worker.refusal.gpuBudget' } as const satisfies
  Record<WorkerFigureRefusal['reason'], MessageKey>;

/** 描けなかった作業員を理由ごとに数え、理由ごとに 1 文にする。 */
function workerRefusalNotices(refusals: readonly WorkerFigureRefusal[]): string[] {
  const counts = new Map<WorkerFigureRefusal['reason'], number>();
  for (const { reason } of refusals) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  return [...counts].map(([reason, count]) => t(WORKER_REFUSAL_KEYS[reason]).replace('{count}', String(count)));
}

/** The common status line keeps actionable motion guidance alongside other assembly messages. */
export function assemblyPlacementNotices(state: AppState): string {
  const document = state.assembly;
  if (document === null || state.partEdit !== null) return '';
  const active = document.components.filter((component) => !component.suppressed);
  const failed = state.assemblyMotionNotice;
  return [
    ...measurements(state),
    ...(state.assemblyDrag !== null && occurrenceMotionShifted(state) ? [t('assembly.motion.beforeOccurrenceMotion')] : []),
    ...unfollowedMotionNotices(state),
    ...(active.length > 0 && !active.some((component) => component.fixed) ? [t('assemblyError.noFixedComponent')] : []),
    ...(failed?.kind === 'failed' && failed.path === undefined && state.assemblyJointDrive === null
      && (failed.jointId === undefined || state.selection.includes(failed.jointId)) ? [t('assembly.motion.failed')] : []),
    ...workerRefusalNotices(state.workerFigureRefusals),
  ].join(' ');
}
