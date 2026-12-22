import { canPersistAssemblyPartEdit, canPersistPartAttachments } from '@pointercad/io';
import {
  createAssemblyDocumentBundle, createEmptyPartDocument, createUndoStack, DEFAULT_WORK_PLANE_ID, findComponent, replacePartDocument, resolveSketch,
  pruneContextPlaneLinks, pruneLibraryContextLinks, withContextPlaneLink,
  type AssemblyComponent, type AssemblyDocument, type ContextReferenceLink, type EmbeddedPartAttachments, type EmbeddedPartFile,
  type JointOccurrencePath, type PartDocument, type PartLibrary, type UndoStack,
} from '@pointercad/model';
import type { StoreApi } from 'zustand';
import { sharedPartOccurrenceCount } from '../assembly/partOccurrenceCount.js';
import type { MessageKey } from '../i18n/t.js';
import { retainPartOrigin } from '../file/selectedOrigin.js';
import type { AppState } from './appState.js';
import type { AssemblySnapshot } from './assemblySlice.js';
import { endCopyPick } from './componentPickActions.js';
import { activeSketchOf, documentEditPatch, documentPatch, documentWithIssuanceLedger, prepareDocumentEdit, rememberTimelineHintShown,
  type DocumentEditPlacement } from './documentDerived.js';
import { freshPartInteraction, type ApplyDocumentOptions } from './documentSlice.js';
import { captureDocumentIdentity, compareDocumentIdentity, type DocumentIdentity } from './documentRequestCore.js';

/** The parent and embedded entry observed before an editing operation starts. */
interface AssemblyPartEditTarget extends AssemblySnapshot {
  readonly identity: DocumentIdentity;
  readonly numericInputRevision: number;
  readonly cancelRequestCount: number;
  readonly workPlaneId: AppState['workPlaneId'];
  readonly timelineIndex: AppState['timelineIndex'];
  readonly selection: AppState['selection'];
  readonly constraintPrompt: AppState['constraintPrompt'];
  readonly constraintTargets: AppState['constraintTargets'];
  readonly componentId: string;
  readonly part: PartDocument;
  readonly file: EmbeddedPartFile;
  readonly attachments: EmbeddedPartAttachments;
  readonly session: symbol | undefined;
}

/** targetUnavailable の中身(W-01。断る文を分ける): 組立の読み込み・更新の途中、部品が無い・抑制・部品のファイルでない、中身が無い。 */
type AssemblyPartEditUnavailableCause = 'assemblyChanging' | 'componentMissing' | 'suppressed' | 'notPart' | 'definitionMissing';

type AssemblyPartEditCapture =
  | { readonly ok: true; readonly target: AssemblyPartEditTarget }
  | { readonly ok: false; readonly reason: 'targetUnavailable'; readonly cause: AssemblyPartEditUnavailableCause }
  | { readonly ok: false; readonly reason: 'targetPartShared' | 'targetCountUnknown' };

const UNAVAILABLE_KEYS: Readonly<Record<AssemblyPartEditUnavailableCause, MessageKey>> = {
  assemblyChanging: 'assembly.partEdit.refusal.assemblyChanging', componentMissing: 'assembly.partEdit.refusal.componentMissing',
  suppressed: 'assembly.partEdit.refusal.suppressed', notPart: 'assembly.partEdit.refusal.notPart',
  definitionMissing: 'assembly.partEdit.refusal.definitionMissing',
};

type AssemblyPartEditCommit = 'applied' | 'unchanged' | 'stale' | 'failed';

export interface AssemblyPartEditActions {
  readonly captureEditableAssemblyPart: (componentId: string) => AssemblyPartEditCapture;
  readonly commitEditedAssemblyPart: (target: AssemblyPartEditTarget, part: PartDocument,
    attachments?: EmbeddedPartAttachments, adopt?: AssemblyPartAdoption) => Promise<AssemblyPartEditCommit>;
  /** 部分組立の中の部品は、行 ID と置いた部品までの道(nestedPartRows.ts の nestedPartOccurrencePath)を渡す。 */
  readonly beginAssemblyPartEdit: (componentId: string, occurrencePath?: JointOccurrencePath) => boolean;
  readonly endAssemblyPartEdit: () => void;
  readonly setPartEditContextPick: (kind: PartEditContextPickKind | null) => void;
  readonly commitAssemblyPartPlacement: (placement: DocumentEditPlacement, adopt?: AssemblyPartAdoption) => Promise<AssemblyPartEditCommit>;
}

export interface AssemblyPartAdoption {
  readonly contextPlaneLink?: ContextReferenceLink;
  readonly isCurrent?: (state: AppState) => boolean;
  readonly patch?: (state: AppState, fields: Partial<AppState>) => Partial<AppState>;
  readonly onApplied?: (state: AppState) => void;
}

type RetainedPart = Pick<AppState, 'document' | 'undoStack' | 'importedShapes' | 'importedMeshes' | 'canvases'
  | 'canvasPixelSizes' | 'canvasImageLoads' | 'canvasImageRetries' | 'timelineIndex' | 'workPlaneId'>;
type AssemblyCalculation = Pick<AppState, 'requestedGeneration' | 'completedGeneration' | 'lastOutcome' | 'isComputing'
  | 'cancelRequestCount' | 'recomputeCancelled' | 'recomputeProgress' | 'errorMessage' | 'cacheHits' | 'timelineIndex'>;

export type PartEditContextPickKind = 'plane' | 'holeCenters' | 'outline';
interface PartEditContextPick { readonly kind: PartEditContextPickKind }

export interface AssemblyPartEdit {
  readonly id: symbol;
  /** 根の部品は部品の id、部分組立の中の部品は部品の一覧と描画の行 ID(createAssemblyLayer.ts の flattenAssemblyGeometry)。 */
  readonly componentId: string;
  /** 部分組立の中の部品を直す時だけ、根から置いた部品までの道(保存しない。行 ID の文字列を分けて作らない)。 */
  readonly occurrencePath?: JointOccurrencePath;
  readonly partRef: string;
  readonly contextPick: PartEditContextPick | null;
  readonly retained: RetainedPart;
  readonly parentCalculation: AssemblyCalculation;
  readonly backgroundLibrary: AssemblySnapshot['library'];
}

function retainedPartOf(state: AppState): RetainedPart {
  return { document: state.document, undoStack: state.undoStack,
    importedShapes: state.importedShapes, importedMeshes: state.importedMeshes, canvases: state.canvases,
    canvasPixelSizes: state.canvasPixelSizes, canvasImageLoads: state.canvasImageLoads,
    canvasImageRetries: state.canvasImageRetries, timelineIndex: state.timelineIndex, workPlaneId: state.workPlaneId };
}

/** 子の作図・立体を計算中も、親の採用判定は親の依頼と結果を読む。 */
export function assemblyCalculation(state: AppState): AssemblyCalculation {
  return state.partEdit?.parentCalculation ?? state;
}

/** The solved context stays in its original frame while only the edited definition changes. */
export function assemblyBackgroundLibrary(state: AppState): AssemblySnapshot['library'] {
  return state.partEdit?.backgroundLibrary ?? state.assemblyLibrary;
}

export function assemblyCalculationPatch(state: AppState, fields: Partial<AssemblyCalculation>): Partial<AppState> {
  return state.partEdit === null ? fields
    : { partEdit: { ...state.partEdit, parentCalculation: { ...state.partEdit.parentCalculation, ...fields } } };
}

function calculationOf(state: AppState): AssemblyCalculation {
  const { requestedGeneration, completedGeneration, lastOutcome, isComputing, cancelRequestCount,
    recomputeCancelled, recomputeProgress, errorMessage, cacheHits, timelineIndex } = state;
  return { requestedGeneration, completedGeneration, lastOutcome, isComputing, cancelRequestCount,
    recomputeCancelled, recomputeProgress, errorMessage, cacheHits, timelineIndex };
}

const emptyResolvedSketch = resolveSketch(activeSketchOf(createEmptyPartDocument()));

function clearPartResults(): Partial<AppState> {
  return { bodies: [], resolvedPartSketches: null, referenceRepairBodies: null, meshJsAccounting: null,
    stagedSolid: null, solidCreationCommit: null, recomputeProgress: null, sketchMesh: null, resolvedSketch: emptyResolvedSketch };
}

export function finishAssemblyPartEdit(state: AppState): Partial<AppState> {
  const edit = state.partEdit;
  if (edit === null) return {};
  const retained = edit.retained;
  return { ...documentPatch({ ...state, ...retained }, retained.document, retained.undoStack, true),
    ...retained, ...freshPartInteraction(), ...clearPartResults(), ...edit.parentCalculation,
    partEdit: null, canUndo: state.canUndo, canRedo: state.canRedo };
}

function attachWorkingPart(state: AppState, target: AssemblyPartEditTarget, fresh: boolean): Partial<AppState> {
  const document = target.part, attachments = target.attachments;
  const fields = { importedShapes: attachments.shapes, importedMeshes: attachments.meshes, canvases: attachments.canvases };
  const source = { ...state, ...(fresh ? {
    ...freshPartInteraction(), workPlaneId: DEFAULT_WORK_PLANE_ID,
    canvasPixelSizes: new Map(), canvasImageLoads: new Map(), canvasImageRetries: new Map(),
  } : {}), ...fields };
  const placement = { document, timelineIndex: null, inserted: false };
  const patch = documentEditPatch(source, placement, createUndoStack(document), fresh, undefined);
  return { ...patch, ...fields, documentVersion: state.documentVersion,
    ...(fresh ? { ...freshPartInteraction(), ...clearPartResults(), isComputing: true } : {}) };
}

/** Update the working part in the same publication as the parent's saved snapshot and history. */
export function syncAssemblyPartEdit(state: AppState, stack: UndoStack<AssemblySnapshot>, fromHistory: boolean): Partial<AppState> {
  const edit = state.partEdit;
  if (edit === null) return {};
  const previous = state.assemblyLibrary.parts.get(edit.partRef);
  const next = capture({ ...state, assembly: stack.present.document, assemblyLibrary: stack.present.library,
    assemblyUndoStack: stack }, edit.componentId, edit.occurrencePath);
  if (!next.ok || next.target.file.ref !== edit.partRef) {
    return finishAssemblyPartEdit(state);
  }
  const { document, library } = stack.present;
  const keepBackground = !fromHistory && state.assembly === document && sameOtherParts(edit.backgroundLibrary, library, edit.partRef);
  const partEdit = keepBackground ? edit : { ...edit, backgroundLibrary: library, contextPick: null };
  if (!fromHistory && next.target.part === previous && next.target.attachments === state.assemblyLibrary.attachments.get(edit.partRef)) {
    return partEdit === edit ? {} : { partEdit };
  }
  return { ...attachWorkingPart(state, next.target, fromHistory), partEdit };
}

function sameOtherEntries<T>(left: ReadonlyMap<string, T>, right: ReadonlyMap<string, T>, editRef: string): boolean {
  if (left.size !== right.size) return false;
  for (const [ref, value] of left) if (ref !== editRef && right.get(ref) !== value) return false;
  return true;
}

function sameOtherParts(left: AssemblySnapshot['library'], right: AssemblySnapshot['library'], editRef: string): boolean {
  return left.assemblies === right.assemblies && sameOtherEntries(left.parts, right.parts, editRef)
    && sameOtherEntries(left.attachments, right.attachments, editRef);
}

/**
 * 道の各階を文書と library の組立の定義でたどった、置いた部品の行(X-07)。道の id は配列の要素のまま照らす。
 * 同じ id の行が無い・2 つある・途中が部分組立でない・定義が無い時は componentMissing、途中の部分組立が抑制なら suppressed。
 */
function componentOnPath(assembly: AssemblyDocument, library: PartLibrary,
  path: JointOccurrencePath): AssemblyComponent | 'componentMissing' | 'suppressed' {
  let document = assembly;
  for (const [index, id] of path.entries()) {
    const rows = document.components.filter(component => component.id === id);
    const row = rows[0];
    if (rows.length !== 1 || row === undefined) return 'componentMissing';
    if (index === path.length - 1) return row;
    const child = row.source.kind === 'subAssembly' ? library.assemblies?.get(row.source.assemblyRef) : undefined;
    if (child === undefined) return 'componentMissing';
    if (row.suppressed) return 'suppressed';
    document = child;
  }
  return 'componentMissing';
}

function capture(state: AppState, componentId: string, occurrencePath?: JointOccurrencePath): AssemblyPartEditCapture {
  const { assembly, assemblyLibrary: library, assemblyUndoStack: history } = state;
  const unavailable = (cause: AssemblyPartEditUnavailableCause): AssemblyPartEditCapture => ({ ok: false, reason: 'targetUnavailable', cause });
  if (assembly === null || history === null || history.present.document !== assembly || history.present.library !== library) {
    return unavailable('assemblyChanging');
  }
  const component = occurrencePath === undefined ? findComponent(assembly, componentId) ?? 'componentMissing'
    : componentOnPath(assembly, library, occurrencePath);
  if (typeof component === 'string') return unavailable(component);
  if (component.suppressed) return unavailable('suppressed');
  if (component.source.kind !== 'part') return unavailable('notPart');
  const { partRef } = component.source;
  const part = library.parts.get(partRef), attachments = library.attachments.get(partRef);
  const file = library.partFiles.find(entry => entry.ref === partRef);
  if (part === undefined || attachments === undefined || file === undefined) return unavailable('definitionMissing');
  const occurrences = sharedPartOccurrenceCount(assembly, library, partRef);
  if (!occurrences.complete) return { ok: false, reason: 'targetCountUnknown' };
  if (occurrences.count !== 1) return { ok: false, reason: 'targetPartShared' };
  return {
    ok: true,
    target: { document: assembly, library, componentId, part, file, attachments,
      identity: captureDocumentIdentity(state), selection: state.selection,
      numericInputRevision: state.numericInputRevision, cancelRequestCount: state.cancelRequestCount,
      constraintPrompt: state.constraintPrompt, constraintTargets: state.constraintTargets,
      workPlaneId: state.workPlaneId, timelineIndex: state.timelineIndex, session: state.partEdit?.id },
  };
}

/** 組立のほかの操作(置く・合致・ドラッグ・動きの再生・差し替え)の途中か。途中は部品を直し始めない。 */
function assemblyOperationBusy(state: AppState): boolean {
  return state.assemblyPlacement !== null || state.assemblyMateDraft !== null || state.assemblyDrag !== null
    || state.assemblyMotionPlaying || state.assemblyReplacementBusy;
}

/**
 * 組立の中で部品を直し始めるのを断る理由の文(W-01)。始められる時は null。beginAssemblyPartEdit と同じ順に照らす:
 * 別の部品を直している・ほかの操作の途中・capture の理由(targetUnavailable は中身ごと)・保存できない添付。
 */
export function assemblyPartEditRefusal(state: AppState, componentId: string, occurrencePath?: JointOccurrencePath): MessageKey | null {
  if (state.partEdit !== null) return 'assembly.partEdit.refusal.editing';
  if (assemblyOperationBusy(state)) return 'assembly.partEdit.refusal.busy';
  const target = capture(state, componentId, occurrencePath);
  if (!target.ok) {
    return target.reason === 'targetUnavailable' ? UNAVAILABLE_KEYS[target.cause]
      : target.reason === 'targetPartShared' ? 'assembly.partEdit.refusal.targetPartShared' : 'assembly.partEdit.refusal.targetCountUnknown';
  }
  const { part, attachments, file } = target.target;
  return canPersistPartAttachments(part, attachments, file.ref) ? null : 'assembly.partEdit.refusal.attachments';
}

function ownsTarget(state: AppState, target: AssemblyPartEditTarget): boolean {
  return compareDocumentIdentity(target.identity, state) === 'current' && state.selection === target.selection
    && state.partEdit?.id === target.session && (state.partEdit === null || state.partEdit.componentId === target.componentId)
    && state.numericInputRevision === target.numericInputRevision
    && state.cancelRequestCount === target.cancelRequestCount
    && state.constraintPrompt === target.constraintPrompt && state.constraintTargets === target.constraintTargets
    && state.workPlaneId === target.workPlaneId && state.timelineIndex === target.timelineIndex;
}

/** Run the successful interaction changes in the same turn that adopts the working document. */
export function commitWorkingPartDocument(
  state: AppState, document: PartDocument, onApplied: (state: AppState) => void,
  options?: ((state: AppState) => boolean) | Pick<ApplyDocumentOptions, 'createdSolidFeatureIds'>,
): boolean | Promise<boolean> {
  const documentOptions = typeof options === 'object' ? options : undefined;
  const edit = state.partEdit;
  if (edit === null) {
    state.applyDocument(document, documentOptions);
    onApplied(state);
    return true;
  }
  const isCurrent = typeof options === 'function' ? options : undefined;
  const featureIds = documentOptions?.createdSolidFeatureIds;
  const adoption: AssemblyPartAdoption = {
    onApplied, ...(isCurrent === undefined ? {} : { isCurrent }),
    ...(featureIds === undefined ? {} : {
      patch: (current, fields) => fields.partEdit?.id === edit.id && fields.document?.id === document.id
        ? { solidCreationCommit: { featureIds, cancelRequestCount: current.cancelRequestCount } }
        : {},
    }),
  };
  return state.commitAssemblyPartPlacement(prepareDocumentEdit(state, document, false), adoption)
    .then(outcome => outcome === 'applied');
}

/** Commit an edited definition into the current assembly history and keep its saved part reference. */
export function createAssemblyPartEditActions(set: StoreApi<AppState>['setState'], get: () => AppState): AssemblyPartEditActions {
  let pending: { readonly session: symbol; readonly document: PartDocument; readonly result: Promise<AssemblyPartEditCommit>;
    readonly isCurrent: (state: AppState) => boolean } | null = null;
  return {
    captureEditableAssemblyPart: componentId => capture(get(), componentId),
    beginAssemblyPartEdit: (componentId, occurrencePath) => {
      const state = get();
      const target = capture(state, componentId, occurrencePath);
      if (state.partEdit !== null || assemblyOperationBusy(state)
        || !target.ok || !canPersistPartAttachments(target.target.part, target.target.attachments, target.target.file.ref)) return false;
      // 複写して置く頼み(R-05)は、ここで消す。選択を直に空にするので、終わりで部品の選択を戻すと生き返るため。
      set({ ...attachWorkingPart(state, target.target, true), ...endCopyPick(state), canUndo: state.canUndo, canRedo: state.canRedo,
        partEdit: { id: Symbol(), componentId, ...(occurrencePath === undefined ? {} : { occurrencePath }),
          partRef: target.target.file.ref, contextPick: null,
          retained: retainedPartOf(state), parentCalculation: calculationOf(state), backgroundLibrary: state.assemblyLibrary } });
      return true;
    },
    endAssemblyPartEdit: () => {
      const state = get();
      if (state.partEdit === null) return;
      const { componentId, occurrencePath } = state.partEdit;
      // 部分組立の中の部品は、道でたどれる時だけ、直す前と同じ行を選び直す。
      const present = occurrencePath === undefined ? state.assembly?.components.some(component => component.id === componentId) === true
        : state.assembly !== null && typeof componentOnPath(state.assembly, state.assemblyLibrary, occurrencePath) !== 'string';
      set({ ...finishAssemblyPartEdit(state), selection: present ? [componentId] : [] });
    },
    setPartEditContextPick: kind => {
      const state = get(), edit = state.partEdit;
      if (edit === null || (edit.contextPick?.kind ?? null) === kind) return;
      if (kind !== null) state.setActiveTool('select');
      set(current => current.partEdit?.id === edit.id
        ? { partEdit: { ...current.partEdit, contextPick: kind === null ? null : { kind } } } : {});
      if (kind !== null) {
        state.setFileMessage({ key: kind === 'plane' ? 'assembly.partEdit.planeCopyPrompt' : 'assembly.partEdit.projectionPrompt', failed: false });
      } else if (state.fileMessage?.key === 'assembly.partEdit.planeCopyPrompt' || state.fileMessage?.key === 'assembly.partEdit.planeCopyUnavailable'
        || state.fileMessage?.key === 'assembly.partEdit.projectionPrompt' || state.fileMessage?.key === 'assembly.partEdit.projectionUnavailable') {
        state.setFileMessage(null);
      }
    },
    commitAssemblyPartPlacement: (placement, adopt) => {
      const state = get(), edit = state.partEdit;
      if (edit === null || placement.timelineIndex !== null) return Promise.resolve('stale');
      if (pending?.session === edit.id && pending.isCurrent(state)) {
        return pending.document === placement.document ? pending.result : Promise.resolve('stale');
      }
      const captured = capture(state, edit.componentId, edit.occurrencePath);
      if (!captured.ok || captured.target.file.ref !== edit.partRef) return Promise.resolve('stale');
      const next = documentWithIssuanceLedger(state, placement.document, false);
      const result = state.commitEditedAssemblyPart(captured.target, next, {
        shapes: state.importedShapes, meshes: state.importedMeshes, canvases: state.canvases,
      }, adopt).then(outcome => {
        const current = get();
        if (outcome === 'applied' && current.activeDocumentId === state.activeDocumentId && current.partEdit?.id === edit.id) {
          rememberTimelineHintShown(current);
        }
        if (outcome === 'failed' && ownsTarget(current, captured.target) && adopt?.isCurrent?.(current) !== false) {
          current.setFileMessage({ key: 'assembly.partEdit.commitFailed', failed: true });
        }
        return outcome;
      }).finally(() => {
        if (pending?.result === result) pending = null;
      });
      pending = { session: edit.id, document: placement.document, result,
        isCurrent: current => ownsTarget(current, captured.target) && adopt?.isCurrent?.(current) !== false };
      return result;
    },
    commitEditedAssemblyPart: async (target, part, attachments = target.attachments, adopt) => {
      const before = get();
      const isCurrent = (state: AppState): boolean => ownsTarget(state, target) && adopt?.isCurrent?.(state) !== false;
      if (!isCurrent(before) || part.id !== target.part.id) return 'stale';
      if (part === target.part && attachments === target.attachments) return 'unchanged';
      if (!canPersistPartAttachments(part, attachments, target.file.ref)) return 'failed';
      let updated: AssemblySnapshot['library'];
      let parent = target.document;
      try {
        updated = await replacePartDocument(target.library, target.file.ref, part, {
          attachments, importedAt: target.file.importedAt,
        });
        if (!isCurrent(get())) return 'stale';
        const file = updated.partFiles.find(entry => entry.ref === target.file.ref);
        if (file === undefined || updated === target.library) return 'stale';
        if (file.contentHash === target.file.contentHash && file.attachmentsDigest === target.file.attachmentsDigest) {
          return 'unchanged';
        }
        if (adopt?.contextPlaneLink !== undefined) {
          const linked = withContextPlaneLink(parent, updated, adopt.contextPlaneLink);
          if ('code' in linked) {
            return 'failed';
          }
          parent = linked;
        }
        updated = pruneLibraryContextLinks(updated);
        parent = pruneContextPlaneLinks(parent, updated);
        if (!await canPersistAssemblyPartEdit(createAssemblyDocumentBundle(parent, updated))) {
          return isCurrent(get()) ? 'failed' : 'stale';
        }
      } catch {
        return isCurrent(get()) ? 'failed' : 'stale';
      }
      const current = get();
      if (!isCurrent(current)) return 'stale';
      current.applyAssembly(parent, updated, adopt);
      const applied = get();
      if (applied.assemblyLibrary !== updated || applied.activeDocumentId !== target.identity.activeDocumentId) return 'stale';
      const file = updated.partFiles.find(entry => entry.ref === target.file.ref);
      if (file !== undefined) retainPartOrigin(current.fileGateway, part.id, target.file, file);
      if (applied.partEdit?.id === target.session && applied.numericInputRevision === target.numericInputRevision
        && applied.cancelRequestCount === target.cancelRequestCount) adopt?.onApplied?.(applied);
      return 'applied';
    },
  };
}
