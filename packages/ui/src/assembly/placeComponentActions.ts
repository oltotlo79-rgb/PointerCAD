import { readDocumentBundle, type ReadDocumentBundleResult } from '@pointercad/io';
import {
  contextLinksLostBy,
  createEmptyPartDocument,
  embedPart,
  emptyEmbeddedPartAttachments,
  findComponent,
  setComponentSuppressed,
  setFixed,
  setVisible,
  type EmbedPartResult,
  type EmbeddedPartAttachments,
  type PartDocument,
  type PartLibrary,
} from '@pointercad/model';
import { lostReferenceMessage } from '../file/lostReferenceNotice.js';
import { rememberOrigin, reselectOrigin, type SelectedOrigin } from '../file/selectedOrigin.js';
import { openFileThrough, type FileGateway, type PickedTypedFile } from '../file/fileGateway.js';
import { openErrorMessage } from '../file/partFile.js';
import type { AppState } from '../store/appState.js';
import { createPartLineageId, createSecureUuid, SecurePartIdentityError } from '../store/documentIdentity.js';
import type { AssemblyPlacementState } from '../store/assemblySlice.js';
import { activeComponentPick, endCopyPick } from '../store/componentPickActions.js';
import { useAppStore } from '../store/useAppStore.js';
import { duplicateComponent as duplicateComponentDocument, placePart, placementFromSources, removeComponents,
  placementNumbers, ZERO_PLACEMENT_SOURCES, type PlacementInputOutcome } from './placeComponent.js';
import { NO_PLACEMENT_ROTATION, placementRotationWithAngles, settledPlacementRotation, type PlacementRotation } from './placementRotation.js';
import { steelStockMaterialId } from './standardPartPicker.js';
import { placementPreviewSettlementIsCurrent, settleIssuedPlacementPreviews } from './placementPreviewSettlement.js';

interface PlaceComponentDeps {
  readonly choose: (gateway: FileGateway) => Promise<PickedTypedFile | null>;
  readonly read: (bytes: Uint8Array) => Promise<ReadDocumentBundleResult>;
  readonly embed: (
    library: PartLibrary,
    document: PartDocument,
    fileName: string,
    path: string,
    options: { readonly attachments: EmbeddedPartAttachments },
  ) => Promise<EmbedPartResult>;
}

const DEFAULT_DEPS: PlaceComponentDeps = {
  choose: (gateway) => openFileThrough(gateway, ['pcad']),
  read: (bytes) => readDocumentBundle(bytes, 'part'),
  embed: (library, document, fileName, path, options) =>
    embedPart(library, document, fileName, path, options),
};

// A chooser grant lives as long as its decoded placement candidate and never enters the assembly snapshot.
const pendingOrigins = new WeakMap<PartDocument, SelectedOrigin | null>();

function isCurrentPlacement(state: AssemblyPlacementState | null, requestId: string, documentId: string): boolean {
  return state?.requestId === requestId && state.documentId === documentId;
}

/** 開いている「3D で押して入れる」(部品のファイル)の点の頼みか(R-05)。 */
function partFilePickOpen(state: AppState): boolean {
  const pick = activeComponentPick(state);
  return pick?.purpose === 'placementPoint' && pick.placement?.kind === 'partFile';
}

/**
 * 部品のファイルの「3D で押して入れる」の頼み(R-05)を店から消す欄。頼みは窓が受ける間だけ開くので、窓を閉じても店に残ると、
 * 次の窓で前の回しのまま生き返る。窓を開く時・閉じる時・確定の時に消す。頼みが無ければ何も消さない。
 */
function endPartFilePick(state: AppState): Partial<Pick<AppState, 'assemblyComponentPick'>> {
  return state.assemblyComponentPick?.placement?.kind === 'partFile' ? { assemblyComponentPick: null } : {};
}

/**
 * 部品のファイルの置く窓の「置く」が使う置く向き(R-05): 「3D で押して入れる」の頼みが開いていれば、その今の回し(仮の姿の向き。
 * 数で打っている途中の回しは決めて足し、決められない一回りは捨てる)。無ければ押した時に窓へ移した回し。回していなければ undefined。
 * 確定と、窓の向きの文が使う(見えている向き・文・置く向きを揃える)。
 */
export function placementRotationAtCommit(state: AppState): PlacementRotation | undefined {
  const pick = activeComponentPick(state);
  if (partFilePickOpen(state) && pick?.placementRotation !== undefined) return settledPlacementRotation(pick.placementRotation);
  const placement = state.assemblyPlacement;
  return placement === null || placement.kind === 'choosing' ? undefined : placement.placementRotation;
}

/** 空の部品は配置を確定するまで位置欄だけが持つ。 */
export function startCreatePart(): void {
  const state = useAppStore.getState();
  if (state.assembly === null || state.assemblyPlacement !== null) return;
  let id: string;
  let requestId: string;
  try {
    id = createPartLineageId();
    requestId = createSecureUuid();
  } catch (error) {
    if (!(error instanceof SecurePartIdentityError)) throw error;
    state.setFileMessage({ key: 'assembly.createPart.identityUnavailable', failed: true });
    return;
  }
  const document = { ...createEmptyPartDocument(), id };
  useAppStore.setState({
    assemblyComponentPick: null,
    assemblyPlacement: {
      kind: 'ready', requestId, documentId: state.activeDocumentId,
      fileName: `${document.name}.pcad`, document, attachments: emptyEmbeddedPartAttachments(), sources: ['0', '0', '0'],
    },
  });
}

/** 選択と読込を始める。非同期の各境界で文書IDと要求IDを再確認する。 */
export async function startPlaceComponent(deps: PlaceComponentDeps = DEFAULT_DEPS): Promise<void> {
  const before = useAppStore.getState();
  if (before.assembly === null) return;
  const requestId = crypto.randomUUID();
  const documentId = before.activeDocumentId;
  // 複写して置く頼みと、前の窓の部品のファイルの頼み(R-05)は、窓を開くと消す(窓を閉じても・次の窓でも生き返らない)。
  // 前の窓が取り消しを通らずに閉じた時(履歴が空の時の元に戻すなど)の残りも、ここで消える(startCreatePart と同じ)。
  useAppStore.setState({ assemblyPlacement: { kind: 'choosing', requestId, documentId }, ...endCopyPick(before), ...endPartFilePick(before) });
  let picked: PickedTypedFile | null;
  try {
    picked = await deps.choose(before.fileGateway);
  } catch {
    const current = useAppStore.getState();
    if (isCurrentPlacement(current.assemblyPlacement, requestId, documentId) &&
        current.activeDocumentId === documentId) {
      useAppStore.setState({ assemblyPlacement: null });
      current.setFileMessage({ key: 'file.openFailed', failed: true });
    }
    return;
  }
  let current = useAppStore.getState();
  if (!isCurrentPlacement(current.assemblyPlacement, requestId, documentId) ||
      current.activeDocumentId !== documentId) return;
  if (picked === null) {
    useAppStore.setState({ assemblyPlacement: null });
    return;
  }
  let result: ReadDocumentBundleResult;
  try {
    result = await deps.read(picked.bytes);
  } catch {
    current = useAppStore.getState();
    if (isCurrentPlacement(current.assemblyPlacement, requestId, documentId) &&
        current.activeDocumentId === documentId) {
      useAppStore.setState({ assemblyPlacement: null });
      current.setFileMessage({ key: 'file.openFailed', failed: true });
    }
    return;
  }
  current = useAppStore.getState();
  if (!isCurrentPlacement(current.assemblyPlacement, requestId, documentId) ||
      current.activeDocumentId !== documentId) return;
  if (!result.ok) {
    useAppStore.setState({ assemblyPlacement: null });
    current.setFileMessage({ ...openErrorMessage(result.error), failed: true });
    return;
  }
  if (result.bundle.kind !== 'part') {
    useAppStore.setState({ assemblyPlacement: null });
    current.setFileMessage({ key: 'file.openFailed', failed: true });
    return;
  }
  pendingOrigins.set(result.bundle.document, picked.origin ?? null);
  useAppStore.setState({
    assemblyPlacement: {
      kind: 'ready', requestId, documentId, fileName: picked.fileName,
      document: result.bundle.document, attachments: result.bundle.attachments,
      // 欄は 0 から始め、窓を開いた時に全選択する(打てばそのまま置き換わる。UI の点検の指摘 20)。
      sources: ['0', '0', '0'],
    },
  });
}

/** XYZ式の1欄を更新する。読込中・確定中・古い要求には書き込まない。 */
export function updatePlaceComponentSource(index: 0 | 1 | 2, source: string): void {
  const placement = useAppStore.getState().assemblyPlacement;
  if (placement === null || placement.kind !== 'ready') return;
  const sources: [string, string, string] = [...placement.sources];
  sources[index] = source;
  useAppStore.setState({ assemblyPlacement: { ...placement, sources } });
}

export function updatePlaceComponentAngle(index: 0 | 1 | 2, source: string): void {
  const placement = useAppStore.getState().assemblyPlacement;
  if (placement?.kind !== 'ready') return;
  const angleSources: [string, string, string] = [...(placement.angleSources ?? ZERO_PLACEMENT_SOURCES)];
  angleSources[index] = source;
  useAppStore.setState({ assemblyPlacement: { ...placement, angleSources } });
}

/** 配置欄を確定する。不正入力なら文書も履歴も変えず、欄の理由だけを返す。 */
export async function commitPlaceComponent(
  deps: PlaceComponentDeps = DEFAULT_DEPS,
): Promise<PlacementInputOutcome | null> {
  const before = useAppStore.getState();
  const pending = before.assemblyPlacement;
  if (before.assembly === null || pending === null || pending.kind !== 'ready') {
    return null;
  }
  const placement = placementFromSources(before.assembly, pending.sources);
  if (!placement.ok) return placement;
  const angles = placementFromSources(before.assembly, pending.angleSources ?? ZERO_PLACEMENT_SOURCES);
  if (!angles.ok) return angles;
  const assembly = before.assembly;
  const library = before.assemblyLibrary;
  const ownsPlacement = () => {
    const current = useAppStore.getState();
    return isCurrentPlacement(current.assemblyPlacement, pending.requestId, pending.documentId)
      && current.activeDocumentId === pending.documentId && current.fileGateway === before.fileGateway
      && current.assembly === assembly && current.assemblyLibrary === library;
  };
  // 置く向き(R-05): 「3D で押して入れる」の頼みが開いていれば今の回し(点を押さずに確定しても見えている向き)を窓へ移す。頼みは閉じる。
  const rotation = placementRotationAtCommit(before);
  useAppStore.setState({ assemblyPlacement: { ...pending, kind: 'committing', ...(rotation === undefined ? {} : { placementRotation: rotation }) },
    ...endPartFilePick(before) });
  if (!ownsPlacement()) return placement;
  try {
    const embedded = await deps.embed(library, pending.document, pending.fileName, '', { attachments: pending.attachments });
    if (!ownsPlacement()) return placement;
    // 鋼材の部品文書(編集できる鋼材)は、元の鋼材の鋼種の材質を部品に付ける(K-06)。部品文書の形は変えない。
    // 置く向きがあれば、その向きで置く(無ければ今までどおり回さない)。
    const pose = { ...placement.placement,
      rotation: placementRotationWithAngles(rotation ?? NO_PLACEMENT_ROTATION, placementNumbers(angles.placement)) };
    const placed = placePart(assembly, embedded.partRef, pending.document.name, pose,
      steelStockMaterialId(pending.document.steelStockSource));
    const metadata = embedded.library.partFiles.find(file => file.ref === embedded.partRef);
    const selectedOrigin = pendingOrigins.get(pending.document);
    pendingOrigins.delete(pending.document);
    if (metadata !== undefined && selectedOrigin !== undefined) {
      const reference = { kind: 'part', documentId: pending.document.id, metadata } as const;
      if (embedded.reused && selectedOrigin !== null) {
        await reselectOrigin(before.fileGateway, reference, selectedOrigin, ownsPlacement);
        if (!ownsPlacement()) return placement;
      }
    }
    // Settle every actual issuer after the last async preparation. A new preview between
    // the settlement promise and this continuation invalidates its generation.
    const previewGeneration = await settleIssuedPlacementPreviews();
    if (!ownsPlacement()) return placement;
    const current = useAppStore.getState();
    if (!placementPreviewSettlementIsCurrent(previewGeneration)) {
      useAppStore.setState({ assemblyPlacement: null });
      current.setFileMessage({ key: 'assembly.recomputeFailed', failed: true });
      return placement;
    }
    if (metadata !== undefined && selectedOrigin !== undefined && !embedded.reused) {
      rememberOrigin(before.fileGateway, { kind: 'part', documentId: pending.document.id, metadata }, selectedOrigin);
    }
    current.applyAssembly(placed.document, embedded.library);
    const applied = useAppStore.getState();
    if (applied.activeDocumentId === pending.documentId
      && applied.assemblyUndoStack?.past.at(-1) === current.assemblyUndoStack?.present) {
      applied.setSelection([placed.component.id]);
    }
  } catch {
    const current = useAppStore.getState();
    if (isCurrentPlacement(current.assemblyPlacement, pending.requestId, pending.documentId) &&
        current.activeDocumentId === pending.documentId) {
      useAppStore.setState({ assemblyPlacement: null });
      current.setFileMessage({ key: 'file.openFailed', failed: true });
    }
  }
  return placement;
}

/** 置く窓を閉じる。部品のファイルの頼み(R-05)も閉じる(店に残さない)。 */
export function cancelPlaceComponent(): void {
  useAppStore.setState({ assemblyPlacement: null, ...endPartFilePick(useAppStore.getState()) });
}

function selectedComponentIds(): readonly string[] {
  const state = useAppStore.getState();
  const assembly = state.assembly;
  if (assembly === null) return [];
  return state.selection.filter((id) => findComponent(assembly, id) !== undefined);
}

export function duplicateSelectedComponent(): void {
  const id = selectedComponentIds()[0];
  if (id === undefined) return;
  duplicateAssemblyComponent(id);
}

/** 指定した部品を複製する。ツリーとツールバーの共通入口。 */
export function duplicateAssemblyComponent(componentId: string): void {
  const state = useAppStore.getState();
  if (state.assembly === null) return;
  const result = duplicateComponentDocument(state.assembly, componentId);
  if (result.component === null) return;
  state.applyAssembly(result.document);
  state.setSelection([result.component.id]);
}

export function deleteSelectedComponents(): void {
  const ids = selectedComponentIds();
  if (ids.length === 0) return;
  deleteAssemblyComponents(ids);
}

/** 指定した部品をまとめて削除し、存在しなくなった選択・ホバーも同時に掃除する。外れたアセンブリの中の参照は名を知らせる。 */
export function deleteAssemblyComponents(componentIds: readonly string[]): void {
  const state = useAppStore.getState();
  const assembly = state.assembly;
  if (assembly === null) return;
  const ids = componentIds.filter((id) => findComponent(assembly, id) !== undefined);
  if (ids.length === 0) return;
  const removed = new Set(ids);
  const next = removeComponents(assembly, ids);
  state.applyAssembly(next);
  const after = useAppStore.getState();
  after.setFileMessage(lostReferenceMessage(contextLinksLostBy(assembly, next, state.assemblyLibrary)));
  after.setSelection(after.selection.filter((id) => !removed.has(id)));
  if (after.hoveredElementId !== null && removed.has(after.hoveredElementId)) after.setHovered(null);
}

export function toggleSelectedFixed(): void {
  const id = selectedComponentIds()[0];
  if (id !== undefined) toggleAssemblyComponentFixed(id);
}

export function toggleAssemblyComponentFixed(componentId: string): void {
  const state = useAppStore.getState();
  if (state.assembly === null) return;
  const component = findComponent(state.assembly, componentId);
  if (component === undefined) return;
  state.applyAssembly(setFixed(state.assembly, component.id, !component.fixed));
}

export function toggleSelectedVisible(): void {
  const id = selectedComponentIds()[0];
  if (id !== undefined) toggleAssemblyComponentVisible(id);
}

export function toggleAssemblyComponentVisible(componentId: string): void {
  const state = useAppStore.getState();
  if (state.assembly === null) return;
  const component = findComponent(state.assembly, componentId);
  if (component === undefined) return;
  state.applyAssembly(setVisible(state.assembly, component.id, !component.visible));
}

export function toggleAssemblyComponentSuppressed(componentId: string): void {
  const state = useAppStore.getState();
  if (state.assembly === null) return;
  const component = findComponent(state.assembly, componentId);
  if (component === undefined) return;
  state.applyAssembly(setComponentSuppressed(state.assembly, component.id, !component.suppressed));
}
