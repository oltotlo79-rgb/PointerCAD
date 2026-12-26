import {
  applyReplacement, bodyWeldOccurrenceScope, embedPart, planReplacement, pruneContextPlaneLinks,
  resolveJointOccurrenceLeaf, syncAccessorySets, syncDrives,
  type AssemblyDocument, type JointOccurrencePath, type PartLibrary, type ResolvedAssembly, type SolidBody,
} from '@pointercad/model';
import { readDocumentBundle } from '@pointercad/io';
import { openFileThrough } from '../file/fileGateway.js';
import { beginDocumentRequest, type DocumentRequest } from '../store/documentRequest.js';
import { useAppStore } from '../store/useAppStore.js';
import { circularWeldPickOwnerMatches } from './circularFilletWeldDraft.js';
import { driveOccurrences } from './driveOccurrences.js';
import { nestedJointCommandContext } from './nestedWeldDraft.js';
import type { AppState } from '../store/appState.js';

type Draft = NonNullable<AppState['assemblyCircularWeldDraft'] | AppState['assemblyFilletWeldDraft']>;
type Failure = 'file' | 'shape' | 'references' | 'stale';

interface MeshHit {
  readonly occurrencePath?: readonly string[];
  readonly partKey: string;
  readonly bodyFeatureId: string;
}

interface Target {
  readonly documentId: string;
  readonly assembly: AssemblyDocument;
  readonly library: PartLibrary;
  readonly draft: Draft;
  readonly path: JointOccurrencePath;
  readonly hostPartRef: string;
  readonly bodyFeatureId: string;
  readonly partKey: string;
  readonly name: string;
  readonly meshOnly: boolean;
}

interface ReplacementDocumentChange {
  readonly previous: AssemblyDocument;
  readonly updated: AssemblyDocument;
}

interface ConfirmReplacement {
  readonly phase: 'confirm';
  readonly request: DocumentRequest;
  readonly target: Target;
  readonly nextName: string;
  readonly assembly: AssemblyDocument;
  readonly library: PartLibrary;
}

export type WeldMeshGuide =
  | { readonly phase: 'choose'; readonly target: Target; readonly issue?: Failure }
  | { readonly phase: 'opening'; readonly target: Target }
  | ConfirmReplacement
  | { readonly phase: 'done'; readonly target: Target; readonly assembly: AssemblyDocument; readonly library: PartLibrary };

function currentWeldCreation(state: AppState): Draft | null {
  const circle = state.assemblyCircularWeldDraft;
  if (circle?.operation === 'create') return circle;
  const straight = state.assemblyFilletWeldDraft;
  return straight !== null && straight.weldId === null ? straight : null;
}

function currentWeldMeshDraft(state: AppState, hit: MeshHit): Draft | null {
  const draft = currentWeldCreation(state);
  return draft !== null && (!('operation' in draft)
    || circularWeldPickOwnerMatches(draft, hit.occurrencePath, hit.bodyFeatureId)) ? draft : null;
}

export function weldMeshSelectionActive(state: AppState): boolean {
  return currentWeldCreation(state) !== null && currentWeldSurfaceAvailable(state);
}

function currentWeldSurfaceAvailable(state: AppState): boolean {
  return state.assembly !== null && state.assemblyView !== null
    && state.assemblyPlacement === null && state.assemblyDrag === null && state.partEdit === null
    && !state.isComputing && !state.assemblyReplacementBusy;
}

/** Saved circular geometry is reselected through the same visible front surface as a new weld. */
export function weldSurfaceSelectionActive(state: AppState): boolean {
  const circle = state.assemblyCircularWeldDraft, solved = state.assemblyView?.source;
  const straight = state.assemblyFilletWeldDraft;
  const circularEdit = circle?.operation === 'replace' && circle.picks.length < 3 && circle.sourceDocument === state.assembly;
  const straightEdit = straight?.reselectFrom !== undefined && straight.reselectFrom === state.assembly
    && (state.assemblyNestedWeldDraft?.picks.length ?? straight.picks.length) < 3;
  const currentView = solved !== undefined && solved.document === state.assembly && solved.library === state.assemblyLibrary;
  return (currentWeldCreation(state) !== null || (currentView && (circularEdit || straightEdit))) && currentWeldSurfaceAvailable(state);
}

function meshAt(state: AppState, hit: MeshHit) {
  if (state.assembly === null || state.assemblyView === null || hit.occurrencePath === undefined) return null;
  const context = nestedJointCommandContext(state.assembly, state.assemblyLibrary, state.assemblyView);
  if (context === null) return null;
  // The picked body is a triangle mesh, so the leaf must resolve without the analytic faces the weld commands need.
  const resolved = resolveJointOccurrenceLeaf(context.inputs, hit.occurrencePath, context.view);
  if (!resolved.ok || resolved.occurrence.partKey !== hit.partKey) return null;
  const occurrence = resolved.occurrence, part = occurrence.leafComponent;
  if (part.source.kind !== 'part' || !part.visible
    || !occurrence.resolvedPart.liveBodyIds.includes(hit.bodyFeatureId)
    || !occurrence.resolvedPart.meshBodies.some(body => body.featureId === hit.bodyFeatureId && body.visible)) return null;
  const bodies = context.bodiesOf(occurrence);
  const actual = bodies?.filter(body => body.featureId === hit.bodyFeatureId);
  if (actual?.length !== 1 || actual[0]?.bodyKind !== 'mesh') return null;
  return { context, occurrence, part, partRef: part.source.partRef, meshOnly: bodies?.every(body => body.bodyKind === 'mesh') === true };
}

export function showWeldMeshGuide(state: AppState, hit: MeshHit | null): boolean {
  if (hit === null || state.assembly === null) return false;
  const draft = currentWeldMeshDraft(state, hit);
  if (draft === null) return false;
  const found = meshAt(state, hit);
  // A nested placement is replaced in its own copy of the nearest owning subassembly (X-07 A). The scope accepts a
  // triangle-only leaf here; only a placement that no scope can reach (shared row, suppressed branch) stays without a guide.
  if (found === null || (found.meshOnly && found.occurrence.path.length > 1
    && bodyWeldOccurrenceScope(found.context, found.occurrence.path, 'anyBody') === null)) return false;
  const target: Target = { documentId: state.activeDocumentId, assembly: state.assembly, library: state.assemblyLibrary,
    draft, path: found.occurrence.path, hostPartRef: found.partRef, bodyFeatureId: hit.bodyFeatureId,
    partKey: hit.partKey, name: found.part.name, meshOnly: found.meshOnly };
  useAppStore.setState({ assemblyWeldMeshGuide: { phase: 'choose', target } });
  return true;
}

function currentTarget(target: Target) {
  const state = useAppStore.getState();
  const hit = { occurrencePath: target.path, partKey: target.partKey, bodyFeatureId: target.bodyFeatureId };
  const draft = currentWeldMeshDraft(state, hit);
  if (state.activeDocumentId !== target.documentId || state.assembly !== target.assembly || state.assemblyLibrary !== target.library
    || !weldMeshSelectionActive(state) || draft !== target.draft) return null;
  const found = meshAt(state, hit);
  return found?.partRef === target.hostPartRef && found.meshOnly === target.meshOnly ? found : null;
}

function hasAnalyticWeldGeometry(bodies: readonly SolidBody[]): boolean {
  return bodies.some(body => body.isValid && body.bodyKind === 'solid'
    && body.faces.some(face => face.surfaceKind === 'plane' || face.surfaceKind === 'cylinder')
    && body.edges.some(edge => edge.curveKind === 'line' || edge.curveKind === 'circle'));
}

function existingConnectionTouchesTarget(target: Target): boolean {
  let owner = target.assembly;
  for (const [index, id] of target.path.entries()) {
    if (owner.jointOccurrenceConnections?.some(record => [record.firstPath, record.secondPath].some(path =>
      path.length === target.path.length - index && path.every((step, subindex) => step === target.path[index + subindex])))) return true;
    if (index === target.path.length - 1) return false;
    const component = owner.components.find(row => row.id === id);
    const next = component?.source.kind === 'subAssembly' ? target.library.assemblies?.get(component.source.assemblyRef) : undefined;
    if (next === undefined) return true;
    owner = next;
  }
  return true;
}

/** `resolved` は、確かめる文書(根か、部分組立)の今の解けた結果。中の輪の位置を引く。 */
function preservesDocumentReferences(state: AppState, change: ReplacementDocumentChange, library: PartLibrary,
  resolved: ResolvedAssembly | undefined): boolean {
  const { previous, updated } = change;
  const accessories = syncAccessorySets(updated, undefined, previous);
  return accessories.ok && accessories.document === updated
    && syncDrives(updated, undefined, previous, driveOccurrences(resolved, library)) === updated
    && state.pruneAssemblyCrossLevelCouplings(updated, library.assemblies ?? new Map()).document === updated
    && pruneContextPlaneLinks(updated, library) === updated;
}

function childAssembly(document: AssemblyDocument, library: PartLibrary, componentId: string): AssemblyDocument | undefined {
  const matches = document.components.filter(component => component.id === componentId);
  const [component] = matches;
  const source = component?.source;
  return matches.length === 1 && source?.kind === 'subAssembly'
    ? library.assemblies?.get(source.assemblyRef) : undefined;
}

function replacementPreservesReferences(state: AppState, plan: ConfirmReplacement): boolean {
  if (state.assemblyUndoStack === null) return false;
  const { target, library } = plan;
  let previous = target.assembly;
  let updated = plan.assembly;
  let resolved = state.assemblyView?.resolved;
  if (!preservesDocumentReferences(state, { previous, updated }, library, resolved)) return false;
  // An intermediate owner can gain a new assemblyRef when a shared branch is copied.
  for (const componentId of target.path.slice(0, -1)) {
    const previousChild = childAssembly(previous, target.library, componentId);
    const updatedChild = childAssembly(updated, library, componentId);
    resolved = resolved?.subAssemblies?.get(componentId)?.resolved;
    if (previousChild === undefined || updatedChild === undefined
      || !preservesDocumentReferences(state, { previous: previousChild, updated: updatedChild }, library, resolved)) return false;
    previous = previousChild;
    updated = updatedChild;
  }
  return true;
}

function preparesExactReplacement(target: Target, partRef: string, library: PartLibrary,
  bodies: readonly SolidBody[], name: string, request: DocumentRequest): ConfirmReplacement | null {
  const item = currentTarget(target);
  if (item === null || partRef === target.hostPartRef) return null;
  const owner = item.occurrence.leafDocument, id = item.part.id;
  // A saved generated connection does not have a general geometry-rebinding contract.
  if (existingConnectionTouchesTarget(target)) return null;
  const replacementPlan = planReplacement(owner, id, { kind: 'part', partRef }, { bodies, exactDimensionReferences: true },
    { before: item.part.name, after: name });
  if (replacementPlan === null || replacementPlan.unmatchedCount > 0 || (replacementPlan.unresolvedDimensionIds?.length ?? 0) > 0) return null;
  const local = applyReplacement(replacementPlan);
  const scope = target.path.length === 1 ? null : bodyWeldOccurrenceScope(item.context, target.path, 'anyBody');
  if (target.path.length > 1 && scope?.context.inputs.document !== owner) return null;
  const scoped = scope?.commit(local);
  if (scope !== null && (scoped === null || scoped === undefined)) return null;
  const assembly = scoped?.document ?? local;
  const combined = scoped?.library.assemblies === undefined ? library : { ...library, assemblies: scoped.library.assemblies };
  const plan: ConfirmReplacement = { phase: 'confirm', request, target, nextName: name, assembly, library: combined };
  return replacementPreservesReferences(useAppStore.getState(), plan) ? plan : null;
}

function isCurrentGuide(state: AppState, guide: WeldMeshGuide): boolean {
  return state.assemblyWeldMeshGuide === guide && state.activeDocumentId === guide.target.documentId;
}

export async function chooseWeldMeshReplacement(guide: Extract<WeldMeshGuide, { readonly phase: 'choose' }>): Promise<void> {
  const before = useAppStore.getState(), runner = before.assemblyReplacementRunner;
  if (!isCurrentGuide(before, guide) || !guide.target.meshOnly || guide.issue === 'stale' || before.assemblyReplacementBusy || runner === null) return;
  const target = guide.target;
  if (currentTarget(target) === null) {
    useAppStore.setState({ assemblyWeldMeshGuide: { phase: 'choose', target, issue: 'stale' } });
    return;
  }
  const request = beginDocumentRequest('assembly.weldMeshReplacement', before);
  const current = () => request.isCurrent() && currentTarget(target) !== null;
  const opening: WeldMeshGuide = { phase: 'opening', target };
  const isOpen = () => isCurrentGuide(useAppStore.getState(), opening);
  const fail = (issue?: Failure) => {
    if (isOpen()) useAppStore.setState({ assemblyWeldMeshGuide: { phase: 'choose', target, ...(issue === undefined ? {} : { issue }) } });
  };
  useAppStore.setState({ assemblyWeldMeshGuide: opening });
  try {
    const picked = await openFileThrough(before.fileGateway, ['pcad']);
    if (!isOpen()) return;
    if (picked === null) return fail();
    if (!current()) return fail('stale');
    const read = await readDocumentBundle(picked.bytes, 'part');
    if (!read.ok || read.bundle.kind !== 'part') return fail('file');
    if (!isOpen() || !current()) return fail('stale');
    const bundle = read.bundle;
    const bodies = await runner.resolve(bundle.document, bundle.attachments, crypto.randomUUID());
    if (!isOpen() || !current()) return fail('stale');
    if (!hasAnalyticWeldGeometry(bodies)) return fail('shape');
    const embedded = await embedPart(target.library, bundle.document, picked.fileName, '', { attachments: bundle.attachments });
    if (!isOpen() || !current()) return fail('stale');
    const prepared = preparesExactReplacement(target, embedded.partRef, embedded.library, bodies, bundle.document.name, request);
    if (prepared === null) return fail('references');
    useAppStore.setState({ assemblyWeldMeshGuide: prepared });
  } catch {
    fail('file');
  }
}

export function confirmWeldMeshReplacement(guide: ConfirmReplacement): void {
  const state = useAppStore.getState();
  if (!isCurrentGuide(state, guide)) return;
  if (!guide.request.isCurrent() || currentTarget(guide.target) === null) {
    useAppStore.setState({ assemblyWeldMeshGuide: { phase: 'choose', target: guide.target, issue: 'stale' } });
    return;
  }
  if (!replacementPreservesReferences(state, guide)) {
    useAppStore.setState({ assemblyWeldMeshGuide: { phase: 'choose', target: guide.target, issue: 'references' } });
    return;
  }
  state.applyAssembly(guide.assembly, guide.library);
  const after = useAppStore.getState();
  if (after.assembly !== guide.assembly || after.assemblyLibrary !== guide.library || after.activeDocumentId !== guide.target.documentId) return;
  useAppStore.setState({ assemblyWeldMeshGuide: { phase: 'done', target: guide.target, assembly: after.assembly, library: after.assemblyLibrary } });
}

function canResumeWeldSelection(state: AppState, guide: Extract<WeldMeshGuide, { phase: 'done' }>): boolean {
  const source = state.assemblyView?.source;
  const prior = guide.target.draft;
  return state.activeDocumentId === guide.target.documentId && state.assembly === guide.assembly
    && state.assemblyLibrary === guide.library && source?.document === guide.assembly && source.library === guide.library
    && currentWeldSurfaceAvailable(state) && state.assemblyMateDraft === null
    && state.assemblyBoltedJointDraft === null && state.assemblyFrameSlotDraft === null
    && state.assemblyComponentPick === null && state.assemblyReplacementPreview === null
    && state.assemblyJointDrive === null && !state.assemblyMotionPlaying && state.assemblyMotionPlacements === null
    && (state.assemblyCircularWeldDraft === null || state.assemblyCircularWeldDraft === prior)
    && (state.assemblyFilletWeldDraft === null || state.assemblyFilletWeldDraft === prior);
}

export function weldMeshReturnReady(state: AppState): boolean {
  const guide = state.assemblyWeldMeshGuide;
  return guide?.phase !== 'done' || canResumeWeldSelection(state, guide);
}

export function dismissWeldMeshGuide(guide: WeldMeshGuide): void {
  if (isCurrentGuide(useAppStore.getState(), guide)) useAppStore.setState({ assemblyWeldMeshGuide: null });
}

export function returnFromWeldMeshGuide(guide: WeldMeshGuide): void {
  const before = useAppStore.getState();
  if (!isCurrentGuide(before, guide) || !weldMeshReturnReady(before)) return;
  dismissWeldMeshGuide(guide);
  if (guide.phase !== 'done') return;
  const state = useAppStore.getState();
  if (state.assemblyWeldMeshGuide !== null || !canResumeWeldSelection(state, guide)) return;
  const prior = guide.target.draft;
  if ('operation' in prior) {
    if (!state.beginCircularWeld([])) return;
    const resumed = useAppStore.getState(), draft = resumed.assemblyCircularWeldDraft;
    if (draft?.operation !== 'create' || resumed.activeDocumentId !== guide.target.documentId
      || resumed.assembly !== guide.assembly || resumed.assemblyLibrary !== guide.library) return;
    const { mode, start, lengths, gaps, radialLeg, normalLeg, radialDirection, normalDirection, materialId } = prior;
    resumed.updateCircularWeldDraft(draft, { mode, start, lengths, gaps, radialLeg, normalLeg, radialDirection, normalDirection, materialId });
  } else if (state.beginFilletWeld([])) {
    const { mode, startSource, lengthsSource, gapsSource, legOnFirstSource, legOnSecondSource, materialId } = prior;
    state.updateFilletWeldDraft({ mode, startSource, lengthsSource, gapsSource, legOnFirstSource, legOnSecondSource, materialId });
  }
}
