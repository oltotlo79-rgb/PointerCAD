import { lostReferenceMessage, lostReferenceMessageAlong } from '../file/lostReferenceNotice.js';
import { rememberOrigin } from '../file/selectedOrigin.js';
import { cancelOriginCheck } from '../file/checkExternalOrigins.js';
import { activeAssemblyDocument } from '../store/documentKind.js';
import { readDocumentBundle, type ReadDocumentBundleResult } from '@pointercad/io';
import {
  buildStandardPartFromSource, contextLinksLostBy,
  ensureCatalogVariantReplacementInputs, hasCatalogVariantReplacement, planCatalogVariantReplacement,
  embedPart, emptyEmbeddedPartAttachments,
  partKeyOf,
  placedPartName,
  planRepresentationChange,
  PRODUCT_CATALOG_REGISTRY,
  representationChanges,
  splitRepresentationChanges,
  type AssemblyDocument,
  type RepresentationReferenceKind,
  type SolidBody,
  type ThreadRepresentation,
  replacePartDocument,
  findComponent,
  hasPartLineageId,
  nestedComponentEditScope,
  type AssemblyComponent,
  type EmbedPartResult,
  type EmbeddedPartAttachments,
  type PartDocument,
  type PartLibrary,
} from '@pointercad/model';
import {
  openFileThrough,
  type FileGateway,
  type PickedFile,
  type PickedTypedFile,
} from '../file/fileGateway.js';
import { openErrorMessage } from '../file/partFile.js';
import { showPlaneLinkNotice } from '../file/planeLinkNotice.js';
import type { AppState } from '../store/appState.js';
import { useAppStore } from '../store/useAppStore.js';
import { boltedJointRebuildNotice, componentsUsingPart } from './boltedJointRebuild.js';
import { cancelMate } from './mateActions.js';
import { ensureEndCapCasterInputs, isReplaceablePipeCap, planEndCapCasterReplacement } from './endCapCasterReplacement.js';
import { nestedComponentPathOf } from './nestedComponentEdit.js';
import { sharedPartOccurrenceCount as countPartOccurrences } from './partOccurrenceCount.js';
import { reachableFrom } from './refreshSubAssembly.js';
import {
  confirmComponentReplacement,
  placeSubAssemblyBundle,
  prepareComponentReplacement,
  rematchOuterReferences,
  type NestedReplacement,
  type PreparedReplacement,
} from './replaceCommands.js';

export interface PlaceSubAssemblyDeps {
  readonly choose: (gateway: FileGateway) => Promise<PickedFile | null>;
  readonly read: (bytes: Uint8Array) => Promise<ReadDocumentBundleResult>;
}

const SUB_ASSEMBLY_DEPS: PlaceSubAssemblyDeps = {
  choose: (gateway) => gateway.openPcad('assembly'),
  read: (bytes) => readDocumentBundle(bytes, 'assembly'),
};

export interface ReplaceComponentDeps {
  readonly choose: (gateway: FileGateway) => Promise<PickedTypedFile | null>;
  readonly read: (bytes: Uint8Array) => Promise<ReadDocumentBundleResult>;
  readonly embed: (
    library: PartLibrary,
    document: PartDocument,
    fileName: string,
    attachments: EmbeddedPartAttachments,
  ) => Promise<EmbedPartResult>;
}

const REPLACEMENT_DEPS: ReplaceComponentDeps = {
  choose: (gateway) => openFileThrough(gateway, ['pcad']),
  read: (bytes) => readDocumentBundle(bytes, 'part'),
  embed: (library, document, fileName, attachments) =>
    embedPart(library, document, fileName, '', { attachments }),
};

function currentRequest(
  requestId: string,
  documentId: string,
  assembly: NonNullable<ReturnType<typeof useAppStore.getState>['assembly']>,
  library: PartLibrary,
): boolean {
  const state = useAppStore.getState();
  return state.assemblyReplacementRequestId === requestId
    && state.activeDocumentId === documentId
    && state.assembly === assembly
    && state.assemblyLibrary === library;
}

/**
 * 差し替え・取り込み直しを確定した直後に、替わった部品を板に持つ締結を「作り直しを待つ」一覧にする(J-02 P8)。
 * 締結が無ければ一覧を閉じる。確定(applyAssembly)の後の文書と元部品の一式で数える。
 */
function noticeBoltedJointRebuild(componentIds: readonly string[]): void {
  const state = useAppStore.getState();
  useAppStore.setState({ assemblyBoltedJointRebuild: state.assembly === null ? null
    : boltedJointRebuildNotice(state.activeDocumentId, state.assembly, state.assemblyLibrary, componentIds) });
}

function finishRequest(requestId: string): void {
  if (useAppStore.getState().assemblyReplacementRequestId === requestId) {
    useAppStore.setState({ assemblyReplacementBusy: false, assemblyReplacementRequestId: null });
  }
}

/** `.pcada` を選び、参照一式を衝突しない名前へ写して1回のUndoで置く。 */
export async function startPlaceSubAssembly(
  deps: PlaceSubAssemblyDeps = SUB_ASSEMBLY_DEPS,
): Promise<void> {
  const before = useAppStore.getState();
  if (before.assembly === null || before.assemblyReplacementBusy) return;
  cancelMate();
  const assembly = before.assembly;
  const library = before.assemblyLibrary;
  const documentId = before.activeDocumentId;
  const requestId = crypto.randomUUID();
  useAppStore.setState({ assemblyReplacementBusy: true, assemblyReplacementRequestId: requestId,
    assemblyReplacementPreview: null });
  try {
    const picked = await deps.choose(before.fileGateway);
    if (!currentRequest(requestId, documentId, assembly, library) || picked === null) return;
    const read = await deps.read(picked.bytes);
    if (!currentRequest(requestId, documentId, assembly, library)) return;
    if (!read.ok || read.bundle.kind !== 'assembly') {
      useAppStore.getState().setFileMessage({
        ...(read.ok ? { key: 'file.openFailed' as const } : openErrorMessage(read.error)),
        failed: true,
      });
      return;
    }
    const currentFileDocument = before.assemblyFileName !== null
      && before.assemblyFileName === picked.name
      ? before.savedAssembly?.document
      : undefined;
    const placed = placeSubAssemblyBundle(assembly, library, read.bundle, currentFileDocument);
    if (!placed.ok) {
      useAppStore.setState({ errorMessage: placed.message });
      return;
    }
    const current = useAppStore.getState();
    current.applyAssembly(placed.document, placed.library);
    current.setSelection([placed.component.id]);
    showPlaneLinkNotice(read.droppedPlaneLinks);
  } catch {
    if (currentRequest(requestId, documentId, assembly, library)) {
      useAppStore.getState().setFileMessage({ key: 'file.openFailed', failed: true });
    }
  } finally {
    finishRequest(requestId);
  }
}

/**
 * 差し替える部品。根の部品を 1 つ選んでいればそれ(今まで通り)。そうでなく、部品の一覧の部分組立の中の部品の行を 1 つだけ
 * 選んでいれば、それを持つ下の組立と道(X-07 C。その配置だけを写して変える)。
 */
interface ReplaceTarget {
  readonly owner: AssemblyDocument;
  readonly component: AssemblyComponent;
  readonly nested: Omit<NestedReplacement, 'bodies'> | undefined;
}

function replaceTargetOf(state: AppState, assembly: AssemblyDocument): ReplaceTarget | null {
  const selected = state.selection.map((id) => findComponent(assembly, id)).filter((item) => item !== undefined);
  const component = selected.length === 1 ? selected[0] : undefined;
  if (component !== undefined) return { owner: assembly, component, nested: undefined };
  const rowId = state.selection.length === 1 ? state.selection[0] : undefined;
  const path = rowId === undefined ? null : nestedComponentPathOf(assembly, state.assemblyView, rowId);
  const scope = path === null ? null : nestedComponentEditScope(assembly, state.assemblyLibrary, path);
  return path === null || scope === null ? null : { owner: scope.owner, component: scope.component, nested: { root: assembly, path } };
}

/**
 * 部分組立の中の部品の差し替えを、根の文書まで書いた結果(店は変えない)。その部品を指す外側の合致・寸法も選び直す。
 * 道を辿れない・計画を立てた下の組立が変わった時は null。
 */
function writeNestedReplacement(prepared: PreparedReplacement, library: PartLibrary, nested: NestedReplacement):
  ReturnType<typeof rematchOuterReferences> | null {
  const scope = nestedComponentEditScope(nested.root, library, nested.path);
  if (scope === null || scope.owner !== prepared.plan.before) return null;
  const written = scope.commit(confirmComponentReplacement(prepared));
  return written === null ? null : rematchOuterReferences(written, nested.path, nested.bodies);
}

/** 外側の組立の合致も選び直せない時は確認を求め、その数を予告に足す。 */
function withOuterReferences(prepared: PreparedReplacement, library: PartLibrary, nested: NestedReplacement | undefined): PreparedReplacement {
  const outer = nested === undefined ? null : writeNestedReplacement(prepared, library, nested);
  if (outer === null || outer.affectedCount === 0) return prepared;
  const { affectedCount, unmatchedCount } = outer;
  return { ...prepared, requiresConfirmation: prepared.requiresConfirmation || unmatchedCount > 0,
    outerReferences: { affectedCount, unmatchedCount } };
}

/**
 * 差し替えを確定する(元に戻す 1 回)。部分組立の中の部品(`nested`)は、予告を作った時の根から道を辿り直し、計画を立てた
 * 下の組立がそのままの時だけ、その配置の部分組立へ書く(同じ部分組立のほかの配置は変わらない)。確定の後は替えた部品の行を選ぶ。
 * アセンブリの中の参照が外れる時は、確定の後に名を知らせる(中の部品では外側の組立の参照も)。入れた時は true。
 */
function applyPreparedReplacement(prepared: PreparedReplacement, library: PartLibrary, nested: NestedReplacement | undefined): boolean {
  const state = useAppStore.getState();
  if (nested === undefined) {
    const replaced = confirmComponentReplacement(prepared);
    state.applyAssembly(replaced, library);
    useAppStore.getState().setSelection([prepared.plan.componentId]);
    useAppStore.getState().setFileMessage(lostReferenceMessage(contextLinksLostBy(prepared.plan.before, replaced, library)));
    return true;
  }
  const next = writeNestedReplacement(prepared, library, nested);
  if (next === null) return false;
  state.applyAssembly(next.document, next.library);
  useAppStore.getState().setSelection([nested.path.join('/')]);
  useAppStore.getState().setFileMessage(lostReferenceMessageAlong({ document: nested.root, library }, next, nested.path));
  return true;
}

/**
 * 選択部品の新しい形を計算し、必要な場合だけ非モーダル予告を開く。部分組立の中の部品(X-07 C)は、それを持つ下の組立で
 * 計画を立て、その配置だけへ書く。締結の作り直しの知らせは根の部品だけ(boltedJointRebuildNotice は根の部品を数える)。
 */
export async function startReplaceSelectedComponent(
  deps: ReplaceComponentDeps = REPLACEMENT_DEPS,
): Promise<void> {
  const before = useAppStore.getState();
  const assembly = before.assembly;
  if (assembly === null || before.assemblyReplacementBusy || before.assemblyReplacementRunner === null) return;
  const target = replaceTargetOf(before, assembly);
  if (target === null) return;
  const { component } = target;
  const componentId = component.id;
  cancelMate();
  const library = before.assemblyLibrary;
  const runner = before.assemblyReplacementRunner;
  const documentId = before.activeDocumentId;
  const requestId = crypto.randomUUID();
  useAppStore.setState({ assemblyReplacementBusy: true, assemblyReplacementRequestId: requestId,
    assemblyReplacementPreview: null });
  try {
    const picked = await deps.choose(before.fileGateway);
    if (!currentRequest(requestId, documentId, assembly, library) || picked === null) return;
    const read = await deps.read(picked.bytes);
    if (!currentRequest(requestId, documentId, assembly, library)) return;
    if (!read.ok || read.bundle.kind !== 'part') {
      useAppStore.getState().setFileMessage({
        ...(read.ok ? { key: 'file.openFailed' as const } : openErrorMessage(read.error)), failed: true,
      });
      return;
    }
    const embedded = await deps.embed(library, read.bundle.document, picked.fileName, read.bundle.attachments);
    if (!currentRequest(requestId, documentId, assembly, library)) return;
    const bodies = await runner.resolve(read.bundle.document, read.bundle.attachments, requestId);
    if (!currentRequest(requestId, documentId, assembly, library)) return;
    const nested = target.nested === undefined ? undefined : { ...target.nested, bodies };
    const planned = prepareComponentReplacement(
      target.owner,
      componentId,
      { kind: 'part', partRef: embedded.partRef },
      bodies,
      {
        before: placedPartName(component.source, { library, registry: PRODUCT_CATALOG_REGISTRY, buildStandardPartFromSource }),
        after: read.bundle.document.name,
      },
    );
    if (planned === null) return;
    const prepared = withOuterReferences(planned, embedded.library, nested);
    if (!prepared.requiresConfirmation) {
      if (applyPreparedReplacement(prepared, embedded.library, nested) && nested === undefined) noticeBoltedJointRebuild([componentId]);
      return;
    }
    useAppStore.setState({
      assemblyReplacementPreview: { documentId, prepared, library: embedded.library, ...(nested === undefined ? {} : { nested }) },
    });
  } catch {
    if (currentRequest(requestId, documentId, assembly, library)) {
      useAppStore.getState().setFileMessage({ key: 'file.openFailed', failed: true });
    }
  } finally {
    finishRequest(requestId);
  }
}

/** Reuse the replacement confirmation with an atomic catalogue and frame change. */
export async function startReplaceFromAssemblyTool(): Promise<void> {
  const before = useAppStore.getState();
  const { assembly, assemblyLibrary: library, activeDocumentId: documentId, assemblyView: view } = before;
  const [capId] = before.selection;
  const cap = assembly === null ? undefined : findComponent(assembly, capId);
  const variant = cap !== undefined && hasCatalogVariantReplacement(cap);
  if (cap === undefined || (!variant && !isReplaceablePipeCap(cap))) return startReplaceSelectedComponent();
  if (assembly === null || before.isComputing || before.assemblyReplacementBusy
    || before.assemblyReplacementPreview !== null || before.selection.length !== 1) return;

  cancelMate();
  useAppStore.getState().setSelection([capId]);
  const requestId = crypto.randomUUID();
  useAppStore.setState({ assemblyReplacementBusy: true, assemblyReplacementRequestId: requestId });
  const isCurrent = (): boolean => currentRequest(requestId, documentId, assembly, library)
    && useAppStore.getState().assemblyView === view && useAppStore.getState().selection[0] === capId
    && useAppStore.getState().selection.length === 1 && !useAppStore.getState().isComputing;
  const showRefusal = (): void => useAppStore.setState({ assemblyReplacementPreview: { documentId, library, prepared: null,
    refusal: { before: assembly, componentId: capId,
      key: variant ? 'assembly.replace.catalogBatchUnavailable' : 'assembly.replace.endCapUnavailable' } } });
  try {
    await (variant ? ensureCatalogVariantReplacementInputs() : ensureEndCapCasterInputs());
    if (!isCurrent()) return;
    if (variant) {
      const change = planCatalogVariantReplacement(assembly, capId);
      if (change === null) showRefusal();
      else useAppStore.setState({ assemblyReplacementPreview: { documentId, library, prepared: {
        plan: change.replacement, requiresConfirmation: true, catalogBatchCount: change.changedCount,
      } } });
      return;
    }
    const change = view === null ? null : planEndCapCasterReplacement(assembly, view, capId);
    if (change === null) showRefusal();
    else useAppStore.setState({ assemblyReplacementPreview: { documentId, library, prepared: {
      plan: change.replacement, requiresConfirmation: true,
      endCapLengthChange: { before: change.previousLength, after: change.nextLength },
    } } });
  } catch {
    if (isCurrent()) showRefusal();
  } finally {
    finishRequest(requestId);
  }
}

export function confirmReplacementPreview(): void {
  const state = useAppStore.getState();
  const preview = state.assemblyReplacementPreview;
  if (preview === null || preview.prepared === null || state.activeDocumentId !== preview.documentId
    || state.assembly !== (preview.nested?.root ?? preview.prepared.plan.before)) return;
  const componentId = preview.prepared.plan.componentId;
  if (!applyPreparedReplacement(preview.prepared, preview.library, preview.nested) || preview.nested !== undefined) return;
  if (preview.prepared.catalogBatchCount === undefined) noticeBoltedJointRebuild(preview.prepared.changedComponentIds ?? [componentId]);
}

/**
 * 形の表し方を替えた結果。`result` の 'unavailable' は新しい形を作れなかった(組立はそのまま)。'referenced' は替える部品の全部が、
 * 面・辺・点の指紋を持つ記録に指されているので断った(組立はそのまま)。'none' は替える部品が無い・途中で取り消された。
 * `held` は指されているので替えずに残した部品の数、`kinds` はそれを指す記録の種類(splitRepresentationChanges)。
 */
interface RepresentationChangeOutcome {
  readonly result: 'applied' | 'confirm' | 'unavailable' | 'referenced' | 'none';
  readonly held: number;
  readonly kinds: readonly RepresentationReferenceKind[];
}

/**
 * 部品 `componentIds`(null なら組立の直下の全部)の形の表し方を替える(X-15c)。新しい形は同じ元ごとに 1 度だけ計算し、
 * 合致・ジョイント・組立寸法を新しい形の上で選び直す。選び直せない参照が在る時は予告を開き、無ければ 1 回の Undo で替える。
 * 面・辺・点の指紋を持つ記録(ボルト締結・アセンブリの中の参照・すみ肉溶接)に指される部品は替えずに残し、残りだけを替える
 * (全部が指されている時は形を計算せずに断る)。
 */
export async function startRepresentationChange(componentIds: readonly string[] | null,
  representation: ThreadRepresentation): Promise<RepresentationChangeOutcome> {
  const before = useAppStore.getState();
  const { assembly, assemblyLibrary: library, activeDocumentId: documentId, assemblyReplacementRunner: runner } = before;
  if (assembly === null || runner === null || before.assemblyReplacementBusy
    || before.assemblyReplacementPreview !== null) return { result: 'none', held: 0, kinds: [] };
  const { free: changes, held, kinds } = splitRepresentationChanges(assembly,
    representationChanges(assembly, componentIds, representation));
  const outcome = (result: RepresentationChangeOutcome['result']): RepresentationChangeOutcome => ({ result, held: held.length, kinds });
  if (changes.length === 0) return outcome(held.length === 0 ? 'none' : 'referenced');
  cancelMate();
  const requestId = crypto.randomUUID();
  useAppStore.setState({ assemblyReplacementBusy: true, assemblyReplacementRequestId: requestId });
  try {
    const shapes = new Map<string, readonly SolidBody[]>();
    for (const { source } of changes) {
      const key = partKeyOf(source);
      if (shapes.has(key)) continue;
      const part = buildStandardPartFromSource(source);
      const bodies = part === null ? []
        : await runner.resolve(part, emptyEmbeddedPartAttachments(), `${requestId}:${String(shapes.size)}`);
      if (!currentRequest(requestId, documentId, assembly, library)) return outcome('none');
      if (bodies.length === 0) return outcome('unavailable');
      shapes.set(key, bodies);
    }
    const plan = planRepresentationChange(assembly, changes,
      changes.map(({ source }) => ({ bodies: shapes.get(partKeyOf(source)) ?? [] })));
    if (plan === null) return outcome('unavailable');
    const changedComponentIds = changes.map(({ componentId }) => componentId);
    const requiresConfirmation = plan.unmatchedCount > 0 || (plan.unresolvedDimensionIds?.length ?? 0) > 0;
    const prepared = { plan, requiresConfirmation, changedComponentIds };
    if (prepared.requiresConfirmation) {
      useAppStore.setState({ assemblyReplacementPreview: { documentId, prepared, library } });
      return outcome('confirm');
    }
    useAppStore.getState().applyAssembly(confirmComponentReplacement(prepared));
    noticeBoltedJointRebuild(changedComponentIds);
    return outcome('applied');
  } catch {
    return outcome(currentRequest(requestId, documentId, assembly, library) ? 'unavailable' : 'none');
  } finally {
    finishRequest(requestId);
  }
}

export function cancelReplacementPreview(): void {
  useAppStore.setState({ assemblyReplacementPreview: null });
}

/** Count the part occurrences used by source refresh. */
export function sharedPartOccurrenceCount(
  assembly: AssemblyDocument, library: PartLibrary, partRef: string,
): { readonly count: number; readonly complete: boolean } {
  return countPartOccurrences(assembly, library, partRef);
}

export { hasPartLineageId } from '@pointercad/model';

interface RefreshPartDeps {
  readonly choose: ReplaceComponentDeps['choose'];
  readonly read: ReplaceComponentDeps['read'];
  readonly replace: (
    library: PartLibrary, partRef: string, document: PartDocument,
    attachments: EmbeddedPartAttachments,
  ) => Promise<PartLibrary>;
}

const REFRESH_PART_DEPS: RefreshPartDeps = {
  choose: REPLACEMENT_DEPS.choose,
  read: REPLACEMENT_DEPS.read,
  replace: (library, partRef, document, attachments) =>
    replacePartDocument(library, partRef, document, { attachments }),
};

/**
 * 部品の中身が `previous` から `next` へ替わって外れるアセンブリの中の参照の知らせ。根の組立と、根から辿れる部分組立の中を数える
 * (部分組立は、何か所に置いてあっても 1 回)。外れる物が無ければ null。
 */
function refreshLostMessage(document: AssemblyDocument, previous: PartLibrary, next: PartLibrary): ReturnType<typeof lostReferenceMessage> {
  const nested = [...reachableFrom({ document, library: previous }).assemblies].flatMap((ref) => previous.assemblies?.get(ref) ?? []);
  return lostReferenceMessage([document, ...nested].flatMap((owner) => contextLinksLostBy(owner, owner, next, previous)));
}

/** Updates the shared source; never rematches or rewrites saved mate targets. */
export function refreshPartReadiness(
  state: ReturnType<typeof useAppStore.getState>, componentId: string,
): { readonly ready: boolean; readonly reasonKey: 'assembly.refresh.busy' | 'assembly.refresh.partOnly' | null } {
  if (activeAssemblyDocument(state) === null) return { ready: false, reasonKey: 'assembly.refresh.partOnly' };
  if (state.assemblyReplacementBusy || state.assemblyReplacementPreview !== null
    || state.assemblyPlacement !== null || state.assemblyMateDraft !== null
    || state.assemblyDrag !== null || state.isComputing) {
    return { ready: false, reasonKey: 'assembly.refresh.busy' };
  }
  const component = state.assembly === null ? undefined : findComponent(state.assembly, componentId);
  const source = component?.source;
  if (source?.kind !== 'part'
    || !state.assemblyLibrary.parts.has(source.partRef)
    || !state.assemblyLibrary.partFiles.some(file => file.ref === source.partRef)) {
    return { ready: false, reasonKey: 'assembly.refresh.partOnly' };
  }
  return { ready: true, reasonKey: null };
}

export async function startRefreshPartSource(
  componentId: string, deps: RefreshPartDeps = REFRESH_PART_DEPS,
): Promise<void> {
  const before = useAppStore.getState();
  if (!refreshPartReadiness(before, componentId).ready || before.assembly === null) return;
  const assembly = before.assembly;
  const component = findComponent(assembly, componentId);
  if (component?.source.kind !== 'part') return;
  const partRef = component.source.partRef;
  const library = before.assemblyLibrary;
  const source = library.parts.get(partRef);
  const provenance = library.partFiles.find(file => file.ref === partRef);
  if (source === undefined || provenance === undefined) return;
  const documentId = before.activeDocumentId;
  const requestId = crypto.randomUUID();
  const ownsRequest = (): boolean => {
    if (!currentRequest(requestId, documentId, assembly, library)) return false;
    if (activeAssemblyDocument(useAppStore.getState()) !== assembly) return false;
    const current = findComponent(assembly, componentId);
    return current === component && current.source.kind === 'part'
      && current.source.partRef === partRef && library.parts.get(partRef) === source;
  };
  useAppStore.setState({ assemblyReplacementBusy: true, assemblyReplacementRequestId: requestId });
  try {
    const picked = await deps.choose(before.fileGateway);
    if (!ownsRequest() || picked === null || picked.kind !== 'pcad') return;
    const read = await deps.read(picked.bytes);
    if (!ownsRequest()) return;
    if (!read.ok || read.bundle.kind !== 'part') {
      useAppStore.getState().setFileMessage({
        ...(read.ok ? { key: 'file.openFailed' as const } : openErrorMessage(read.error)), failed: true,
      });
      return;
    }
    if (read.bundle.document.id !== source.id) {
      useAppStore.getState().setFileMessage({ key: 'assembly.refresh.foreignDocument', failed: true });
      return;
    }
    const next = await deps.replace(library, partRef, read.bundle.document, read.bundle.attachments);
    if (!ownsRequest()) return;
    const updated = next.partFiles.find(file => file.ref === partRef);
    if (updated === undefined || next.parts.get(partRef)?.id !== source.id) return;
    if (updated.contentHash === provenance.contentHash && updated.attachmentsDigest === provenance.attachmentsDigest) {
      rememberOrigin(before.fileGateway, { kind: 'part', documentId: source.id, metadata: provenance }, picked.origin ?? null);
      cancelOriginCheck();
      return;
    }
    if (!hasPartLineageId(source)) {
      const occurrences = sharedPartOccurrenceCount(assembly, library, partRef);
      const approved = await useAppStore.getState().requestPartSourceConfirm({
        requestId, sourceName: source.name, fileName: picked.fileName,
        occurrenceCount: occurrences.count, countComplete: occurrences.complete,
        isCurrent: ownsRequest,
      });
      if (!approved || !ownsRequest()) return;
    }
    rememberOrigin(before.fileGateway, { kind: 'part', documentId: source.id, metadata: updated }, picked.origin ?? null);
    const lost = refreshLostMessage(assembly, library, next);
    useAppStore.getState().applyAssembly(assembly, next);
    useAppStore.getState().setFileMessage(lost);
    noticeBoltedJointRebuild(componentsUsingPart(assembly, partRef));
  } catch {
    if (ownsRequest()) useAppStore.getState().setFileMessage({ key: 'file.openFailed', failed: true });
  } finally {
    useAppStore.getState().answerPartSourceConfirm(requestId, false);
    finishRequest(requestId);
  }
}
