/** P7-18: only a completed release writes component placements to one document. */
import { exactExpressionValueFromNumber } from '@pointercad/expression';
import { mountReleasedComponent } from './mountReleasedComponent.js';
import type { AssemblyMateFaceHit } from '../viewport/createAssemblyLayer.js';
import { moveComponent, normalizeQuaternion, prepareMateDrag, resolveMatePair, settleAttachedPlacements, solveMateDrag, validDragPlacement,
  type AssemblyDocument, type RigidPlacement, type PreparedMateDrag, type MateDragOptions,
  type MateDragOutcome, type PartLibrary, type Vec3, type WorkPlane, type MateResidualTargetPair } from '@pointercad/model';
import { componentDragTarget, finiteComponentDragVector } from '../viewport/dragComponent.js';
import { useAppStore } from '../store/useAppStore.js';
import type { AssemblyOccurrenceDrive } from '../store/assemblyOccurrenceDriveSlice.js';
import type { AssemblyView } from '../store/assemblySlice.js';
import { coupledDragFollow, type CoupledDragOutcome } from './coupledComponentDrag.js';
import { resolveCurrentMateTarget } from './mateCommands.js';
import { currentAssemblyDragOverlay } from './assemblyDisplayPlacements.js';
import { measurePoseJointValues } from './jointSlider.js';

/**
 * interrupted: the drag ended for a change the user did not make in this drag (shown above the save message, A-26).
 * waiting / operation / selectionKind / tool: why a drag did not start (W-01・R-12): the shape is still being solved,
 * a placement or mate is in progress, the pick kind is not the solid, the tool is not select.
 * notReady: a 3D press was dropped because the shape or the display was still being prepared (it was not taken).
 */
export type AssemblyDragNotice = 'dragging' | 'fixed' | 'waiting' | 'operation' | 'selectionKind' | 'tool' | 'unavailable'
  | 'cancelled' | 'failed' | 'complete' | 'limited' | 'interrupted' | 'notReady';
export interface AssemblyDragState {
  readonly token: string;
  readonly document: AssemblyDocument;
  readonly library: PartLibrary;
  readonly documentId: string;
  readonly version: number;
  readonly generation: number;
  readonly view: AssemblyView;
  readonly plane: WorkPlane;
  readonly grab: Vec3;
  readonly origin: Vec3;
  readonly prepared: PreparedMateDrag;
  readonly placements: ReadonlyMap<string, RigidPlacement>;
  /** the occurrence drives shown when the drag began, given back when a coupled preview ends without a release. */
  readonly occurrenceDrives: ReadonlyMap<string, AssemblyOccurrenceDrive>;
  /** the coupled child drives the last frame published (null when the last frame turned no coupled joint). */
  readonly published: ReadonlyMap<string, AssemblyOccurrenceDrive> | null;
}
export interface AssemblyDragOverlay {
  readonly document: AssemblyDocument;
  readonly library: PartLibrary;
  readonly documentId: string;
  readonly version: number;
  readonly generation: number;
  readonly placements: ReadonlyMap<string, RigidPlacement>;
  readonly validatedIds: readonly string[];
  readonly jointValues?: ReadonlyMap<string, number>;
}
type DragRequestOptions = Pick<MateDragOptions, 'maxIterations' | 'maxTimeMs' | 'now'>;

/**
 * The same published geometry. The same-publication ownership refresh (attachAssembly refreshOwnership) republishes a
 * copy that differs only in meshOwnership, so that alone does not end a drag (A-26); every other field is compared by
 * reference, so a new solve, document or body set still does.
 */
function samePublishedView(current: AssemblyView | null, view: AssemblyView): boolean {
  if (current === view) return true;
  if (current === null) return false;
  const keys = new Set([...Object.keys(current), ...Object.keys(view)]);
  keys.delete('meshOwnership');
  return [...keys].every(key => Reflect.get(current, key) === Reflect.get(view, key));
}

/**
 * Why the drag no longer holds: 'input' when the user changed the pick kind, tool, mate or placement (a quiet cancel),
 * 'state' when the document, generation, computation or published geometry changed under it. null while it holds.
 */
function componentDragStaleness(drag: AssemblyDragState): 'input' | 'state' | null {
  const state = useAppStore.getState();
  if (state.assemblyDrag?.token !== drag.token) return 'state';
  if (state.assemblyMateDraft !== null || state.assemblyPlacement !== null || state.selectionKind !== 'body'
    || state.activeTool !== 'select') return 'input';
  return state.assembly === drag.document && state.assemblyLibrary === drag.library
    && state.activeDocumentId === drag.documentId && state.documentVersion === drag.version
    && state.requestedGeneration === drag.generation && !state.isComputing && samePublishedView(state.assemblyView, drag.view)
    ? null : 'state';
}

/** A result belongs to one document, geometry generation and input operation. */
export function currentComponentDrag(drag: AssemblyDragState): boolean {
  return componentDragStaleness(drag) === null;
}

/** Ends a drag that no longer holds: quietly for the user's own switch, visibly for any other change. */
function cancelStaleComponentDrag(drag: AssemblyDragState): boolean {
  const staleness = componentDragStaleness(drag);
  if (staleness !== null) cancelOwnedComponentDrag(drag, staleness === 'input' ? 'cancelled' : 'interrupted');
  return staleness !== null;
}

export function beginComponentDrag(componentId: string, plane: WorkPlane, grab: Vec3): boolean {
  const state = useAppStore.getState();
  const document = state.assembly, view = state.assemblyView;
  const component = document?.components.find((item) => item.id === componentId);
  const refuse = (notice: AssemblyDragNotice): false => {
    useAppStore.setState({ assemblyDragNotice: notice }); return false;
  };
  if (state.assemblyDrag !== null) return false;
  if (component?.fixed) return refuse('fixed');
  if (document === null || component === undefined || component.suppressed || !component.visible) return refuse('unavailable');
  if (view === null || view.sourceDocument !== document || state.isComputing) return refuse('waiting');
  // 合致を作り始めると選ぶ種類が面になるので、途中の操作を選ぶ種類より先に言う。
  if (state.assemblyPlacement !== null || state.assemblyMateDraft !== null) return refuse('operation');
  if (state.selectionKind !== 'body') return refuse('selectionKind');
  if (state.activeTool !== 'select') return refuse('tool');
  if (!finiteComponentDragVector(grab, 3) || !finiteComponentDragVector(plane.origin, 3)
    || !finiteComponentDragVector(plane.normal, 3)) return refuse('failed');
  try {
    const targets = new Map<string, MateResidualTargetPair>();
    for (const mate of document.mates) {
      if (mate.suppressed) continue;
      const { a, b } = resolveMatePair(mate, (target) => resolveCurrentMateTarget(document, view, target));
      if (a.ok && b.ok) targets.set(mate.id, { a: a.target, b: b.target });
    }
    const result = prepareMateDrag(document, targets, view.resolved.placements, componentId,
      { jointFrames: view.jointFrames });
    if (!result.ok) return refuse(result.reason === 'invalidInput' ? 'failed' : 'unavailable');
    const origin = result.drag.initial.get(componentId)?.position;
    if (origin === undefined) return refuse('unavailable');
    const drag: AssemblyDragState = { token: crypto.randomUUID(), document, library: state.assemblyLibrary,
      documentId: state.activeDocumentId, version: state.documentVersion, generation: state.requestedGeneration,
      view, plane, grab: [...grab], origin: [...origin], prepared: result.drag, placements: result.drag.initial,
      occurrenceDrives: state.assemblyOccurrenceDrives, published: null };
    useAppStore.setState({ assemblyDrag: drag, assemblyDragOverlay: { document, library: drag.library, documentId: drag.documentId,
      version: drag.version, generation: drag.generation, placements: drag.placements,
      validatedIds: drag.prepared.variableSet.movableComponentIds, jointValues: measureDragJoints(drag, drag.placements) }, assemblyDragNotice: 'dragging' });
    return true;
  } catch { return refuse('failed'); }
}

/** The drives to show again when a coupled preview ends: only if nothing else replaced the ones this drag published. */
function restoredDrives(drag: AssemblyDragState): { readonly assemblyOccurrenceDrives: ReadonlyMap<string, AssemblyOccurrenceDrive> } | null {
  const state = useAppStore.getState();
  return state.assembly === drag.document && state.assemblyLibrary === drag.library
    && state.activeDocumentId === drag.documentId && state.documentVersion === drag.version
    && drag.published !== null && state.assemblyOccurrenceDrives === drag.published
    ? { assemblyOccurrenceDrives: drag.occurrenceDrives } : null;
}

/** Cancel never runs another solve and never restores an old document into a new one. */
export function cancelComponentDrag(notice: AssemblyDragNotice = 'cancelled'): void {
  const drag = useAppStore.getState().assemblyDrag;
  if (drag !== null) cancelOwnedComponentDrag(drag, notice);
}

/** A completed or interrupted request may cancel only the input operation it captured. */
function cancelOwnedComponentDrag(drag: AssemblyDragState, notice: AssemblyDragNotice = 'cancelled'): void {
  if (useAppStore.getState().assemblyDrag?.token !== drag.token) return;
  useAppStore.setState({ assemblyDrag: null, assemblyDragOverlay: null, assemblyDragNotice: notice, ...restoredDrives(drag) });
}

function confinedPlacements(drag: AssemblyDragState, placements: ReadonlyMap<string, RigidPlacement>): boolean {
  const movable = new Set(drag.prepared.variableSet.movableComponentIds);
  for (const [id, original] of drag.prepared.initial) {
    const placement = placements.get(id);
    if (placement === undefined || !validDragPlacement(placement)) return false;
    if (!movable.has(id) && (!placement.position.every((n, axis) => n === original.position[axis])
      || !placement.rotation.every((n, axis) => n === original.rotation[axis]))) return false;
  }
  return placements.size === drag.prepared.initial.size;
}

interface DragStep {
  readonly result: MateDragOutcome;
  readonly coupled: Exclude<CoupledDragOutcome, { readonly kind: 'refused' }>;
}

function requestComponentDrag(pointer: Vec3, phase: 'frame' | 'release', options: DragRequestOptions): DragStep | null {
  const drag = useAppStore.getState().assemblyDrag;
  if (drag === null) return null;
  if (cancelStaleComponentDrag(drag)) return null;
  const target = componentDragTarget(drag.origin, drag.grab, pointer);
  if (target === null) { cancelOwnedComponentDrag(drag, 'failed'); return null; }
  try {
    const result = solveMateDrag(drag.prepared, target, { ...options, phase,
      maxIterations: options.maxIterations ?? (phase === 'frame' ? 5 : 50), placements: drag.placements,
      shouldCancel: () => !currentComponentDrag(drag) });
    if (cancelStaleComponentDrag(drag)) return null;
    if (!result.hardSatisfied || !confinedPlacements(drag, result.placements)) {
      if (phase === 'release') cancelOwnedComponentDrag(drag, 'failed');
      else useAppStore.setState({ assemblyDragNotice: 'failed' });
      return null;
    }
    // a drag that turns the parent joint of a saved cross-level gear or the joint of a saved cam carries every
    // coupled child (the same follow as every other parent-level motion), or is refused whole with the reason shown.
    const coupled = coupledDragFollow({ document: drag.document, view: drag.view, initial: drag.prepared.initial }, result.placements);
    if (coupled.kind === 'refused') {
      useAppStore.setState({ assemblyCrossLevelMotionNotice: coupled.notice });
      if (phase === 'release') cancelOwnedComponentDrag(drag, 'failed');
      else useAppStore.setState({ assemblyDragNotice: 'failed' });
      return null;
    }
    if (phase === 'frame') {
      // The parent preview and its coupled children in one update; a frame that turns no coupled joint shows the drives
      // of the drag start again.
      const drives = coupled.kind === 'coupled' ? { assemblyOccurrenceDrives: coupled.drives, assemblyCrossLevelMotionNotice: null }
        : restoredDrives(drag);
      const jointValues = measureDragJoints(drag, result.placements);
      useAppStore.setState({ assemblyDrag: { ...drag, placements: result.placements, published: coupled.kind === 'coupled' ? coupled.drives : null },
        assemblyDragOverlay: { document: drag.document, library: drag.library, documentId: drag.documentId, version: drag.version,
          generation: drag.generation, placements: result.placements, validatedIds: drag.prepared.variableSet.movableComponentIds, jointValues },
        assemblyDragNotice: result.stop === 'stationary' ? 'limited' : 'dragging', ...drives });
    }
    return { result, coupled };
  } catch { cancelOwnedComponentDrag(drag, 'failed'); return null; }
}

export function moveComponentDrag(pointer: Vec3, options: DragRequestOptions = {}): MateDragOutcome | null {
  return requestComponentDrag(pointer, 'frame', options)?.result ?? null;
}

function measureDragJoints(drag: AssemblyDragState, placements: ReadonlyMap<string, RigidPlacement>,
  driven?: ReadonlyMap<string, number>): ReadonlyMap<string, number> {
  const prior = currentAssemblyDragOverlay(useAppStore.getState())?.jointValues
    ?? measurePoseJointValues(drag.document, drag.view.jointFrames, drag.prepared.initial);
  return measurePoseJointValues(drag.document, drag.view.jointFrames, placements,
    driven === undefined ? prior : new Map([...prior, ...driven]));
}

/** The drop mount takes the place of the ordinary release: one document edit (one Undo step) while the drag is current. */
function commitMountedRelease(drag: AssemblyDragState, document: AssemblyDocument): boolean {
  if (!currentComponentDrag(drag)) { cancelOwnedComponentDrag(drag, 'failed'); return false; }
  cancelOwnedComponentDrag(drag, 'complete');
  const state = useAppStore.getState();
  if (state.assembly !== drag.document || state.assemblyLibrary !== drag.library
    || state.activeDocumentId !== drag.documentId || state.documentVersion !== drag.version
    || state.requestedGeneration !== drag.generation || state.assemblyDrag !== null || state.isComputing
    || state.assemblyPlacement !== null || state.assemblyMateDraft !== null || state.selectionKind !== 'body'
    || state.activeTool !== 'select' || !samePublishedView(state.assemblyView, drag.view)) return false;
  state.applyAssembly(document);
  return true;
}

export function finishComponentDrag(pointer: Vec3, options: DragRequestOptions = {}, mountHit?: AssemblyMateFaceHit): boolean {
  const drag = useAppStore.getState().assemblyDrag;
  if (drag === null) return false;
  if (mountHit !== undefined && pointer.some((value, index) => value !== drag.grab[index]) && currentComponentDrag(drag)) {
    const attempt = mountReleasedComponent(drag, mountHit);
    switch (attempt.kind) {
      case 'notMounted': break;
      case 'failed': cancelOwnedComponentDrag(drag, 'failed'); return false;
      case 'mounted': return commitMountedRelease(drag, attempt.document);
      default: return attempt satisfies never;
    }
  }
  const step = requestComponentDrag(pointer, 'release', options);
  if (step === null || !step.result.committable || !currentComponentDrag(drag)) { cancelOwnedComponentDrag(drag, 'failed'); return false; }
  const result = step.result;
  if (step.coupled.kind === 'coupled') {
    // joint motion, not a placement edit. The parent placements, the reached joint values and every coupled child
    // are published together like a joint drive: no document edit, no Undo step, not saved.
    useAppStore.setState({ assemblyDrag: null, assemblyDragOverlay: null, assemblyDragNotice: null,
      assemblyMotionTime: 0, assemblyMotionPlaying: false, assemblyMotionPlacements: result.placements,
      assemblyMotionSourceDocument: drag.document, assemblyPresentationPose: null,
      assemblyMotionJointValues: measureDragJoints(drag, result.placements, step.coupled.values), assemblyMotionNotice: null,
      // A running cooperative top-level drive no longer owns the motion (it checks assemblyJointDrive before each slice).
      assemblyJointDrive: null, assemblyOccurrenceDrives: step.coupled.drives, assemblyCrossLevelMotionNotice: null });
    return true;
  }
  const document = componentDragDocument(drag.document, drag.prepared.initial, result.placements);
  if (document === null) { cancelOwnedComponentDrag(drag, 'failed'); return false; }
  // End the session before subscribers or capture release can deliver another end event.
  useAppStore.setState({ assemblyDrag: null,
    assemblyDragOverlay: document === drag.document ? null : { document, library: drag.library, documentId: drag.documentId,
      version: drag.version, generation: drag.generation + 1, placements: result.placements,
      validatedIds: drag.prepared.variableSet.movableComponentIds, jointValues: measureDragJoints(drag, result.placements) },
    assemblyDragNotice: result.stop === 'stationary' ? 'limited' : document === drag.document ? null : 'complete',
    ...restoredDrives(drag) });
  if (document !== drag.document) useAppStore.getState().applyAssembly(document);
  return true;
}

export { componentDragPlacements, currentAssemblyDragOverlay, displayedAssemblyPlacements } from './assemblyDisplayPlacements.js';

/**
 * Compare with the displayed start, preserving untouched stored expressions and fields. A component attached inside a
 * subassembly is first written back to where it was displayed, because its group moves by the stored placements.
 */
export function componentDragDocument(document: AssemblyDocument,
  initial: ReadonlyMap<string, RigidPlacement>, placements: ReadonlyMap<string, RigidPlacement>): AssemblyDocument | null {
  const settled = settleAttachedPlacements(document, initial);
  let result = settled;
  for (const component of settled.components) {
    if (component.suppressed) continue;
    const before = initial.get(component.id), after = placements.get(component.id);
    if (before === undefined || after === undefined || !validDragPlacement(before) || !validDragPlacement(after)) return null;
    const rotation = normalizeQuaternion(after.rotation), originalRotation = normalizeQuaternion(before.rotation);
    const sameRotation = rotation.every((value, axis) => value === originalRotation[axis]);
    const samePosition = after.position.every((value, axis) => value === before.position[axis]);
    if (samePosition && sameRotation) continue;
    if (component.fixed) return null;
    const position = (axis: 0 | 1 | 2) => after.position[axis] === before.position[axis]
      ? component.placement.position[axis] : exactExpressionValueFromNumber(after.position[axis]);
    result = moveComponent(result, component.id, { position: [position(0), position(1), position(2)],
      rotation: sameRotation ? component.placement.rotation : rotation });
  }
  return result === settled ? document : result;
}
