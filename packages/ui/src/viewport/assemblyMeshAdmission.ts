import type { AssemblyDocument, AssemblyKernelBridge, EmbeddedPartAttachments,
  PartDocument, PartLibrary, PartRecomputeResult, SolidBody } from '@pointercad/model';
import type { AppState } from '../store/appState.js';
import { assemblyBackgroundLibrary, assemblyCalculation } from '../store/partEditActions.js';
import type { AssemblyGeometryBundle } from './createAssemblyLayer.js';
import type { MeshBodyLayout } from '../store/recomputeSlice.js';
import { mainDisplayMeshBackings } from './mainMeshBackings.js';

type LedgerOwner = NonNullable<ReturnType<NonNullable<AssemblyKernelBridge['meshLedgerOwner']>>>;
type LedgerReceipt = Awaited<ReturnType<NonNullable<AssemblyKernelBridge['captureCurrentMeshLedger']>>>;
type BackingInspection = Awaited<ReturnType<NonNullable<AssemblyKernelBridge['inspectSourceMeshBackings']>>>;

/** Actual source result; the Assembly request never relabels a cache-hit source generation. */
export interface AssemblySourceMeshOwner {
  readonly document: PartDocument;
  readonly attachments: EmbeddedPartAttachments | undefined;
  readonly result: PartRecomputeResult;
  readonly bodies: readonly SolidBody[];
  readonly layouts: readonly MeshBodyLayout[];
  readonly displayOwner: LedgerOwner | null;
  readonly hiddenOwners: readonly LedgerOwner[];
  readonly current: () => boolean;
}

/** Nonstored publication evidence; never part of AssemblySnapshot or saved documents. */
export interface AssemblyMeshOwnership {
  readonly document: AssemblyDocument;
  readonly library: PartLibrary;
  readonly activeDocumentId: string;
  readonly documentVersion: number;
  readonly generation: number;
  readonly outcome: AppState['lastOutcome'];
  readonly timelineIndex: AppState['timelineIndex'];
  readonly cancelRequestCount: number;
  readonly bodies: ReadonlyMap<string, readonly SolidBody[]>;
  readonly sources: ReadonlyMap<string, AssemblySourceMeshOwner>;
  readonly receipt: LedgerReceipt;
  readonly backingInspection: BackingInspection;
  readonly backingInspectionCurrent: () => boolean;
  readonly uiSnapshot: { readonly epoch: number; readonly buffers: readonly { readonly buffer: WeakRef<ArrayBuffer>; readonly bytes: number }[] };
  readonly receiptCurrent: () => boolean;
  readonly publicationCurrent: () => boolean;
  /** Producer-owned exact-publication refresh; no Doc/version/generation/Undo change or borrowed release. */
  readonly refreshOwnership?: (expected: AssemblyMeshOwnership) => Promise<AssemblyMeshOwnership | null>;
}

export interface AssemblyMeshAdmission {
  readonly bundle: AssemblyGeometryBundle;
  readonly ownership: AssemblyMeshOwnership;
  readonly state: AppState;
}

function count(value: number): boolean { return Number.isSafeInteger(value) && value >= 0; }

function layoutsCurrent(source: AssemblySourceMeshOwner): boolean {
  if (source.bodies !== source.result.bodies || source.bodies.length !== source.layouts.length) return false;
  return source.bodies.every((body, index) => {
    const layout = source.layouts[index];
    if (layout === undefined) return false;
    const mesh = body.mesh, frame = body.coordinateFrame;
    return body === layout.body && mesh === layout.mesh && frame === layout.frame
      && mesh.positions === layout.positions && mesh.normals === layout.normals && mesh.indices === layout.indices
      && mesh.edgePositions === layout.edges && mesh.triangleCount === layout.triangleCount
      && frame?.maximumFloat32ErrorMm === layout.error && frame?.maximumLiveMeshBytes === layout.budget
      && mesh.positions.byteLength === layout.byteLengths[0] && mesh.normals.byteLength === layout.byteLengths[1]
      && mesh.indices.byteLength === layout.byteLengths[2] && mesh.edgePositions.byteLength === layout.byteLengths[3]
      && (frame === undefined || frame.origin.every((value, at) => value === layout.origin[at]));
  });
}

/**
 * receipt.owners indexed by dispatchId, built once per frozen issued owner list (a bridge receipt never changes).
 * sourceCurrent used to scan the whole list for every required owner: with one display owner per distinct part
 * definition, one admission check was O(sources x owners) and the assembly layer repeats it on every allocation, so a
 * 1,000-definition publication blocked the page for minutes. The compared fields and the result are the same;
 * an unfrozen list is indexed again on every call because it could change after a check.
 */
const issuedOwnersByDispatch = new WeakMap<readonly LedgerOwner[], ReadonlyMap<string, readonly LedgerOwner[]>>();
function issuedOwnersOf(owners: readonly LedgerOwner[]): ReadonlyMap<string, readonly LedgerOwner[]> {
  const cached = issuedOwnersByDispatch.get(owners);
  if (cached !== undefined) return cached;
  const byDispatch = new Map<string, LedgerOwner[]>();
  for (const issued of owners) {
    const same = byDispatch.get(issued.dispatchId);
    if (same === undefined) byDispatch.set(issued.dispatchId, [issued]); else same.push(issued);
  }
  if (Object.isFrozen(owners)) issuedOwnersByDispatch.set(owners, byDispatch);
  return byDispatch;
}

function nativeAndImportedBodiesMatch(source: AssemblySourceMeshOwner): boolean {
  const native = source.result.nativeDisplayBodies;
  if (native === undefined) return !source.bodies.some(body => body.bodyKind === 'mesh');
  return source.result.mainMeshBacking !== undefined && native.length < source.bodies.length
    && source.bodies.every((body, index) => index < native.length
      ? body === native[index] && body.bodyKind !== 'mesh' : body.bodyKind === 'mesh');
}

function sourceCurrent(source: AssemblySourceMeshOwner, receipt: LedgerReceipt): boolean {
  if (!source.current() || !layoutsCurrent(source) || !nativeAndImportedBodiesMatch(source)
    || source.result.cancelled || source.result.errors.length > 0) return false;
  const display = source.displayOwner;
  const native = source.result.nativeDisplayBodies ?? source.bodies;
  if ((native.length > 0 || source.result.mainMeshBacking !== undefined) && (display === null || display.kind !== 'display'
    || display.generation !== source.result.generation)) return false;
  const required = display === null ? source.hiddenOwners : [display, ...source.hiddenOwners];
  if (receipt.status !== 'known' || required.some(owner => !(issuedOwnersOf(receipt.owners).get(owner.dispatchId) ?? []).some(issued =>
    issued.dispatchId === owner.dispatchId && issued.partId === owner.partId
    && issued.generation === owner.generation && issued.kind === owner.kind
    && issued.steps.length === owner.steps.length && issued.steps.every((step, index) =>
      step.id === owner.steps[index]?.id && step.key === owner.steps[index]?.key)))) return false;
  if (source.result.mainMeshBacking === undefined && !native.some(body => body.coordinateFrame !== undefined)) return true;
  const accounting = source.result.meshJsAccounting;
  if (accounting === undefined || accounting.reading.status !== 'known'
    || accounting.documentId !== source.document.id || accounting.partId !== display?.partId
    || accounting.generation !== source.result.generation) return false;
  const reading = accounting.reading;
  // The original frame is checked against its original issued source receipt.
  // The fresh global limit can be smaller; allocation admission uses that fresh limit below.
  return native.every(body => {
    const frame = body.coordinateFrame;
    return frame !== undefined && frame.space === 'local' && frame.origin.length === 3
      && frame.origin.every(Number.isFinite) && Number.isFinite(frame.maximumFloat32ErrorMm)
      && frame.maximumFloat32ErrorMm > 0 && frame.maximumLiveMeshBytes === reading.limitBytes;
  });
}

/** Publication identity only: stale receipt/inspection never makes display admission valid.
 * The producer must still acquire fresh issued evidence and recheck this boundary after each await. */
export function currentAssemblyMeshPublication(owner: AssemblyMeshOwnership, state: AppState): boolean {
  const view = state.assemblyView;
  const calculation = assemblyCalculation(state);
  if (view === null || view.meshOwnership !== owner || state.assembly !== owner.document
    || view.sourceDocument !== owner.document || assemblyBackgroundLibrary(state) !== owner.library
    || state.activeDocumentId !== owner.activeDocumentId || state.documentVersion !== owner.documentVersion
    || calculation.requestedGeneration !== owner.generation || calculation.completedGeneration !== owner.generation
    || calculation.lastOutcome !== owner.outcome || calculation.timelineIndex !== owner.timelineIndex
    || calculation.cancelRequestCount !== owner.cancelRequestCount || calculation.recomputeCancelled
    || state.drawing !== null || view.bodies !== owner.bodies || !owner.publicationCurrent()) return false;
  for (const [key, source] of owner.sources) {
    if (owner.bodies.get(key) !== source.bodies || !source.current() || !layoutsCurrent(source)
      || source.result.cancelled || source.result.errors.length > 0) return false;
  }
  for (const key of owner.bodies.keys()) if (!owner.sources.has(key)) return false;
  return true;
}

function currentImportedSourceBackings(source: AssemblySourceMeshOwner,
  main: NonNullable<PartRecomputeResult['mainMeshBacking']>): ReadonlySet<ArrayBuffer> | null {
  const reading = source.result.meshJsAccounting?.reading;
  const importBudget = main.limitBytes - main.retainedBackingBytes;
  // The bridge may reserve less than the native capacity requested by the model.
  if (reading?.status !== 'known' || !Number.isSafeInteger(reading.limitBytes)
    || reading.limitBytes <= 0 || reading.limitBytes > importBudget) return null;
  const imported = source.result.nativeDisplayBodies === undefined ? []
    : source.bodies.slice(source.result.nativeDisplayBodies.length);
  if (!imported.every(body => {
    const frame = body.coordinateFrame;
    return frame?.space === 'local' && frame.origin.length === 3 && frame.origin.every(value => value === 0)
      && Number.isFinite(frame.maximumFloat32ErrorMm) && frame.maximumFloat32ErrorMm > 0
      && frame.maximumLiveMeshBytes === importBudget;
  })) return null;
  return mainDisplayMeshBackings(source.bodies, main);
}

function checkedAssemblyBackingBudget(admission: AssemblyMeshAdmission, state: AppState): AssemblyBackingBudget | null {
  const owner = admission.ownership, receipt = owner.receipt;
  if (!currentAssemblyMeshPublication(owner, state)
    || admission.bundle.sourceDocument !== owner.document || admission.bundle.sourceBodies !== owner.bodies
    || !owner.receiptCurrent() || receipt.status !== 'known'
    || owner.backingInspection.status !== 'known' || !owner.backingInspectionCurrent()) return null;
  if (!Number.isSafeInteger(receipt.limitBytes) || receipt.limitBytes <= 0 || receipt.limitBytes > 512 * 1024 * 1024
    || !count(receipt.admittedBoundBytes) || receipt.admittedBoundBytes > receipt.limitBytes
    || !count(receipt.workerRetainedBackingBytes) || !count(receipt.hostRetainedBackingBytes)
    || !count(receipt.pendingCloneReservedBytes)
    || receipt.admittedBoundBytes !== receipt.workerRetainedBackingBytes + receipt.hostRetainedBackingBytes + receipt.pendingCloneReservedBytes
    || receipt.coverage !== 'registered-solid-mesh-backings-only') return null;
  const mainBackings = new Set<ArrayBuffer>();
  // Nonvisible Parts still own global retained resources and exact current source documents.
  for (const [key, source] of owner.sources) {
    if (owner.bodies.get(key) !== source.bodies || !sourceCurrent(source, receipt)) return null;
    const main = source.result.mainMeshBacking;
    if (main === undefined) continue;
    const buffers = currentImportedSourceBackings(source, main);
    if (buffers === null) return null;
    for (const buffer of buffers) mainBackings.add(buffer);
  }
  for (const key of owner.bodies.keys()) if (!owner.sources.has(key)) return null;
  // A mate failure does not invalidate successful source Parts; publicationCurrent binds the actual outcome.
  if (!admission.bundle.parts.every(part => {
    const canonicalPart = part.sourcePartKey ?? part.partKey;
    if (part.sourcePartKey !== undefined && (part.proxy === undefined || part.partKey !== `display-${part.proxy}:${canonicalPart}`)) return false;
    const source = owner.sources.get(canonicalPart);
    return source !== undefined && owner.bodies.get(canonicalPart) === part.bodies
      && source.bodies === part.bodies && sourceCurrent(source, receipt);
  })) return null;
  return assemblySourceBackingBudget(owner, mainBackings);
}

export function currentAssemblyMeshAdmission(admission: AssemblyMeshAdmission, state: AppState): boolean {
  return checkedAssemblyBackingBudget(admission, state) !== null;
}

export function captureAssemblyMeshAdmission(bundle: AssemblyGeometryBundle, state: AppState): AssemblyMeshAdmission | null {
  const ownership = state.assemblyView?.meshOwnership;
  if (ownership === undefined) return null;
  const admission = Object.freeze({ bundle, ownership, state });
  return currentAssemblyMeshAdmission(admission, state) ? admission : null;
}

interface AssemblyBackingBudget {
  readonly limitBytes: number;
  readonly baselineBytes: number;
  readonly sourceUiBackings: ReadonlySet<ArrayBufferLike>;
}

function assemblySourceBackingBudget(owner: AssemblyMeshOwnership, mainBackings: ReadonlySet<ArrayBuffer>): AssemblyBackingBudget | null {
  const { receipt, backingInspection, uiSnapshot } = owner;
  if (receipt?.status !== 'known' || backingInspection?.status !== 'known') return null;
  const sourceUiBackings = new Set<ArrayBufferLike>();
  for (const reference of backingInspection.sameSourceBackings) {
    const buffer = reference.deref();
    if (buffer !== undefined) sourceUiBackings.add(buffer);
  }
  const liveImports = new Set(liveAssemblyImportedBackings());
  if ([...mainBackings].some(buffer => !liveImports.has(buffer))) return null;
  if (liveImports.size === 0) return { limitBytes: receipt.limitBytes, baselineBytes: receipt.admittedBoundBytes, sourceUiBackings };
  const inspected = currentAssemblyInspectionInputs(uiSnapshot);
  if (inspected === null) return null;
  let baselineBytes = receipt.admittedBoundBytes;
  for (const buffer of liveImports) {
    if (!inspected.has(buffer)) return null;
    if (!sourceUiBackings.has(buffer)) baselineBytes += buffer.byteLength;
    sourceUiBackings.add(buffer);
  }
  return count(baselineBytes) && baselineBytes <= receipt.limitBytes
    ? { limitBytes: receipt.limitBytes, baselineBytes, sourceUiBackings } : null;
}

function currentAssemblyInspectionInputs(snapshot: AssemblyMeshOwnership['uiSnapshot']): ReadonlySet<ArrayBufferLike> | null {
  const inputs = new Set<ArrayBufferLike>();
  for (const entry of snapshot.buffers) {
    const buffer = entry.buffer.deref();
    if (buffer === undefined) continue;
    if (buffer.byteLength !== entry.bytes) return null;
    inputs.add(buffer);
  }
  return inputs;
}

/** Read the current combined bound before allocating display copies. */
export function assemblyMeshBudget(admission: AssemblyMeshAdmission, state: AppState): AssemblyBackingBudget | null {
  assemblyUiBackings.retryRegistration();
  if (!assemblyUiBackings.known()) return null;
  const budget = checkedAssemblyBackingBudget(admission, state);
  if (budget === null) return null;
  const snapshot = admission.ownership.uiSnapshot;
  const knownInputs = currentAssemblyInspectionInputs(snapshot);
  if (knownInputs === null) return null;
  // Older uninspected backing remains unknown; newly allocated display copies are disjoint.
  return assemblyUiBackings.buffers().some(buffer => !knownInputs.has(buffer)
    && !assemblyUiBackings.allocatedAfter(buffer, snapshot.epoch)) ? null : budget;
}

/** A realm ledger for one class of main-thread backing. Each instance keeps its own membership.
 * Retirement releases an owner's reservation, not another borrower's live JS backing.
 * Weak liveness is a registered-backing bound, not a native/GPU/whole-process reading. */
export class AssemblyUiBackingLedger {
  private readonly identities = new WeakMap<ArrayBufferLike, number>();
  private readonly backings = new Map<number, WeakRef<ArrayBufferLike>>();
  private readonly reservations = new Map<object, number>();
  private readonly unregistered = new Set<ArrayBufferLike>();
  private readonly allocatedAt = new WeakMap<ArrayBufferLike, number>();
  private nextIdentity = 0;
  private revision = 0;

  epoch(): number { return this.revision; }
  known(): boolean { return this.unregistered.size === 0; }
  allocatedAfter(buffer: ArrayBufferLike, capturedGeneration: number): boolean { return (this.allocatedAt.get(buffer) ?? -1) > capturedGeneration; }

  retainUnregistered(buffer: ArrayBufferLike): void { this.unregistered.add(buffer); this.revision += 1; }

  retryRegistration(): void {
    for (const buffer of this.unregistered) {
      try { this.adopt([buffer]); this.unregistered.delete(buffer); this.revision += 1; }
      catch { /* Exact unregistered backing remains strongly owned and unknown. */ }
    }
  }

  allocated(buffer: ArrayBufferLike): void {
    this.retainUnregistered(buffer);
    if (!this.allocatedAt.has(buffer)) this.allocatedAt.set(buffer, this.revision);
    this.adopt([buffer]);
    this.unregistered.delete(buffer); this.revision += 1;
  }

  buffers(): readonly ArrayBufferLike[] {
    const result: ArrayBufferLike[] = [];
    for (const [id, reference] of this.backings) {
      const buffer = reference.deref();
      if (buffer === undefined) { this.backings.delete(id); this.revision += 1; }
      else result.push(buffer);
    }
    return result;
  }

  bytes(): number { return this.buffers().reduce((sum, buffer) => sum + buffer.byteLength, 0); }

  pending(except?: object): number {
    let bytes = 0;
    for (const [owner, reserved] of this.reservations) if (owner !== except) bytes += reserved;
    return bytes;
  }

  /** Reserve before allocating. baseline and limit must come from one current issued receipt. */
  reserve(owner: object, bytes: number, baseline: number, limit: number, sourceBackings: ReadonlySet<ArrayBufferLike> = new Set()): void {
    this.retryRegistration();
    if (!this.known()) throw new Error('Actual display backing registration is unknown');
    const live = this.buffers(), overlap = live.filter(buffer => sourceBackings.has(buffer)).reduce((sum, buffer) => sum + buffer.byteLength, 0);
    const total = baseline + live.filter(buffer => !sourceBackings.has(buffer)).reduce((sum, buffer) => sum + buffer.byteLength, 0)
      + this.pending(owner) + bytes;
    if (![bytes, baseline, limit, total].every(Number.isSafeInteger) || bytes < 0 || baseline < 0
      || limit <= 0 || overlap > baseline || total > limit) throw new RangeError('Assembly UI backing reservation exceeded');
    this.reservations.set(owner, bytes); this.revision += 1;
  }

  /** Register each actual newly allocated backing before publishing it or releasing its reservation. */
  adopt(buffers: Iterable<ArrayBufferLike>): void {
    for (const buffer of buffers) {
      if (this.identities.has(buffer)) continue;
      const id = ++this.nextIdentity;
      const weak = new WeakRef(buffer);
      this.identities.set(buffer, id); this.backings.set(id, weak); this.revision += 1;
    }
  }

  retire(owner: object): void {
    if (this.reservations.delete(owner)) this.revision += 1;
    // No backing deletion: another Scene, a failed disposer, or an external borrower may still hold it.
  }
}

/** Every Scene and Assembly layer uses this union for its own allocated copies. */
export const assemblyUiBackings = new AssemblyUiBackingLedger();

// Track imported source buffers separately from Worker replies and newly allocated viewport copies.
const assemblyImportedBackings = new AssemblyUiBackingLedger();
let assemblyImportGrowth = 0;

export function registerAssemblyImportedBackings(result: PartRecomputeResult): void {
  const main = result.mainMeshBacking;
  if (main === undefined) return;
  const previous = assemblyImportedBackings.epoch();
  assemblyImportedBackings.adopt(main.buffers);
  if (assemblyImportedBackings.epoch() !== previous) assemblyImportGrowth = assemblyImportedBackings.epoch();
}

export function assemblyImportedBackingGeneration(): number {
  return assemblyImportGrowth;
}

// 組立の部品の持ち主(下見の計算の分を含む)を返し終えた回数。返す事は公開を変えずに受領を古くするので、
// 表示の取り直しの 1 回の許しは、返し終えるごとに戻す(viewportCanvasAssemblyInput.ts の assemblyReady)。
let assemblyPartReturns = 0;

export function noteAssemblyPartReturned(): void {
  assemblyPartReturns += 1;
}

export function assemblyPartReturnCount(): number {
  return assemblyPartReturns;
}

/** Retired buffers stay in the bound while a view or attachment still holds them. */
export function liveAssemblyImportedBackings(): readonly ArrayBufferLike[] {
  return assemblyImportedBackings.buffers().filter(buffer => buffer.byteLength > 0);
}
