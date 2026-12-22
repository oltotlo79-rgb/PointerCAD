import type { InterferenceResult, KernelApi, RuntimePhaseJournalSnapshot } from '@pointercad/kernel';
import type { AnalysisBoundarySource } from '../geometry/analysisMesh.js';
import type { FailureText } from '../failureText.js';

/** bridge data exchanged through the model's kernel bridge. Types only; no Worker lifetime. */
import type {
  DrawingProjectionRequest,
  DrawingProjectionResult,
  DrawingSectionRequest,
  DrawingSectionResult,
} from '../drawing/resolveDrawing.js';
import type {
  AssemblyComponent,
} from '../assembly/types.js';
import type {
  ResolvedAssembly,
} from '../assembly/resolveAssembly.js';
import type {
  RigidPlacement,
} from '../assembly/placementMath.js';
import type {
  ResolvedSolidStep,
} from '../part/resolvePart.js';
import type {
  ResolvedFace,
} from '../sketch/types.js';
import type {
  SketchTessellationOutcome,
  SketchOffsetRequestItem,
  SketchOffsetResult,
  SketchProjectionRequestItem,
  SketchProjectionResult,
} from './sketchContracts.js';
import type { SheetRecognitionReply, SheetRecognitionRequestItem } from './sheetRecognition.js';
import type {
  SolidBody,
  SolidRecomputeOutcome,
  PartCancelToken,
  SolidRecomputeOptions,
} from './solidContracts.js';
import type {
  MeasureTarget,
  MeasureOutcome,
  PrintabilityOutcome,
  PrintabilityOptions,
} from './analysisContracts.js';
import type {
  ImportedBrepInspection,
  ShapeExportOptions,
  ShapeExportOutcome,
  ShapeImportOptions,
  ShapeImportOutcome,
} from './exchangeContracts.js';


export interface MeshLedgerOwner {
  readonly dispatchId: string;
  readonly partId: string;
  readonly generation: number;
  readonly kind: 'display' | 'hidden';
  readonly steps: readonly { readonly id: string; readonly key: string }[];
}
/** Only capturePartReleaseClaim can issue a usable claim; copied descriptors are rejected. */
export interface PartReleaseClaim {
  readonly owner: MeshLedgerOwner;
  readonly connectionEpoch: number;
}
export type PartReleaseDisposition =
  | { readonly status: 'released' | 'absent' | 'closed' | 'stale-owner' }
  | { readonly status: 'cleanup-failed' | 'unavailable'; readonly reason: string };
export interface CurrentMeshLedgerInput {
  readonly observationId: string;
  readonly owners: readonly MeshLedgerOwner[];
}
export type CurrentMeshLedgerReceipt =
  | { readonly status: 'unknown'; readonly observationId: string; readonly reason: string }
  | { readonly status: 'known'; readonly observationId: string; readonly hostEpoch: number;
      readonly workerEpochs: readonly { readonly providerId: number; readonly connectionEpoch: number; readonly cache: number; readonly owners: number }[];
      readonly owners: readonly MeshLedgerOwner[]; readonly limitBytes: number;
      readonly workerRetainedBackingBytes: number; readonly hostRetainedBackingBytes: number;
      readonly pendingCloneReservedBytes: number; readonly admittedBoundBytes: number;
      readonly coverage: 'registered-solid-mesh-backings-only';
      readonly unobserved: readonly ['native', 'gpu', 'wasm', 'mesh-metadata', 'other-providers']; };
/** How a wait for every reserved reply clone of the realm ledger ended; never a release, receipt or acceptance. */
export type MeshReplySettlement = 'settled' | 'stopped' | 'timeout' | 'unavailable';
/** Whether the realm ledger changed since a host generation by releases only, and its releasable record count. */
export interface MeshLedgerRelease { readonly releasedOnly: boolean; readonly records: number }
export type SourceMeshBackingInspection =
  | { readonly status: 'unknown'; readonly reason: string }
  | { readonly status: 'known'; readonly hostEpoch: number; readonly inputBackingBytes: number;
      readonly additionalBackingBytes: number; readonly sameSourceBackings: readonly WeakRef<ArrayBuffer>[];
      readonly coverage: 'registered-main-solid-backings-only';
      readonly unobserved: readonly ['native', 'gpu', 'wasm', 'mesh-metadata', 'other-providers']; };
export interface ReferenceMeshLeaseOptions {
  /** Main-side reservation cancellation; never serialized into the Worker owner metadata. */
  readonly shouldCancel?: () => boolean | Promise<boolean>;
  readonly partId: string;
  readonly generation: number;
  readonly maximumLiveMeshBytes: number;
  readonly localMesh?: SolidRecomputeOptions['localMesh'];
}

/** model から幾何カーネルへの唯一の接点。ここ以外から kernel を呼ばない。 */
export interface KernelBridge {
  /**
   * Read topology by the current resolved step/key, including consumed (hidden) upstream bodies.
   * Does not change visibility or rebuild an evicted shape; unavailable keys return failures.
   * Callers must reject old/deleted/suppressed steps and cancellation, and may batch/deduplicate
   * reads within one recomputation only. An omitted reader means hidden references cannot be verified.
   */
  readCachedBodies?(steps: readonly ResolvedSolidStep[], featureIds: readonly string[], lease?: ReferenceMeshLeaseOptions): Promise<SolidRecomputeOutcome>;
  /** Exact bridge-issued descriptor for these result-array identities, never a caller-created assertion. */
  meshLedgerOwner?(bodies: readonly SolidBody[]): MeshLedgerOwner | null;
  capturePartReleaseClaim?(bodies: readonly SolidBody[]): PartReleaseClaim | null;
  /** Actual part cache return or authoritative logical absence/closure, never a void fallback. */
  releasePartClaim?(claim: PartReleaseClaim): Promise<PartReleaseDisposition>;
  captureCurrentMeshLedger?(input: CurrentMeshLedgerInput): Promise<CurrentMeshLedgerReceipt>;
  /**
   * Waits until no reply clone is reserved, so that a capture refused as `pending-reply` (another request's reply still
   * in flight) can be taken again. Bounded by the ledger's reply reservation deadline; `alive` false stops it.
   * It only observes and never settles another request. Omitted means the caller keeps refusing `pending-reply`.
   */
  awaitMeshReplySettlement?(input: { readonly alive: () => boolean }): Promise<MeshReplySettlement>;
  /**
   * Whether the realm ledger changed since the host generation `since` (a known receipt's `hostEpoch`) by releases only,
   * so a stale observation can be taken again as a finite released-only change, and the releasable record count that
   * each such change lowers. It never revalidates a receipt. Omitted means every change counts as growth.
   */
  meshLedgerRelease?(since: number | null): MeshLedgerRelease;
  currentMeshLedgerReceipt?(receipt: CurrentMeshLedgerReceipt): boolean;
  inspectSourceMeshBackings?(receipt: CurrentMeshLedgerReceipt, buffers: readonly ArrayBufferLike[]): Promise<SourceMeshBackingInspection>;
  /** Synchronous managed host/provider-lifetime freshness; publication still requires the async global observation. */
  currentSourceMeshBackingInspection?(inspection: SourceMeshBackingInspection, receipt: CurrentMeshLedgerReceipt): boolean;
  releaseReferenceMeshLease?(owner: MeshLedgerOwner): Promise<{ readonly released: boolean; readonly absent?: boolean; readonly closed?: boolean }>;
  /** Bridge-lifetime actual hidden-owner queue, independent of cancelled recomputation result lifetime. */
  retryReferenceMeshCleanup?(): Promise<{ readonly released: number; readonly retained: number }>;
  pendingReferenceMeshCleanup?(): number;
  /** 面の一覧をカーネルへ渡し、表示用の三角形を受け取る(FR-309)。 */
  tessellateSketchFaces(faces: readonly ResolvedFace[]): Promise<SketchTessellationOutcome>;
  /**
   * 解決済みの段を履歴順にカーネルへ渡し、表示用のボディを受け取る(FR-401〜404、要件§6.3)。
   * 文書が変わったときだけ呼ぶ。ホバー・選択・視点操作では呼ばない。
   *
   * Worker が壊れて応答しなくなったときは例外を投げず、進行中の依頼を
   * 符号 `workerBroken` の失敗として解決する(NFR-RE-1「止めずに警告する」)。
   * 次にこの関数を呼んだときは Worker を作り直してから依頼を出す。作り直すと
   * 形状キャッシュが空になるので、次の再計算は全段作り直しになる(遅くなるが落ちない)。
   */
  recomputeSolids(
    steps: readonly ResolvedSolidStep[],
    options?: SolidRecomputeOptions,
  ): Promise<SolidRecomputeOutcome>;
  /**
   * 輪郭を距離ぶんずらした曲線の列をカーネルへ頼む(FR-321)。
   * 何件でも 1 回の往復でまとめて頼め、1 件失敗しても残りは返る(FR-504)。
   */
  offsetSketchCurves(
    requests: readonly SketchOffsetRequestItem[],
  ): Promise<SketchOffsetResult>;
  /**
   * 立体の面・辺の輪郭を作図面へ投影した曲線をカーネルへ頼む(FR-325)。
   * 何件でも 1 回の往復でまとめて頼め、1 件失敗しても残りは返る(FR-504)。
   */
  projectSketchCurves(
    requests: readonly SketchProjectionRequestItem[],
  ): Promise<SketchProjectionResult>;
  /**
   * 立体と作図面の交線(断面の輪郭)をカーネルへ頼む(FR-325)。
   * **交わらないときは失敗ではなく曲線 0 本**で返る(断るのは呼び出し側)。
   */
  sectionSketchCurves(
    requests: readonly SketchProjectionRequestItem[],
  ): Promise<SketchProjectionResult>;
  /**
   * 段の立体を板金として読む(M-08)。**再計算を起こさない読み取り**で、依頼の順に 1 件ずつ答え、投げない。
   * 任意の口なのは、口を持たない検査用の偽の橋を変えないため(持たない橋では、変換の行が理由つきで断る)。
   */
  recognizeSheetMetal?(requests: readonly SheetRecognitionRequestItem[]): Promise<readonly SheetRecognitionReply[]>;
  /**
   * 覚えてある形を測る(FR-1101、FR-1102)。**再計算を起こさない読み取り。**
   * 対象は立体を作ったフィーチャーの id で指し、`steps` から段の鍵
   * (`ResolvedSolidStep.key`)へ引き直してからカーネルへ渡す(外観の面の照合と同じ流儀)。
   *
   * **`steps` の中に鍵が引けない対象が 1 つでもあれば、カーネルを呼ばずに断る**
   * (測定は読み取りだけなので、ここから再計算を起こさない)。
   */
  measure(
    steps: readonly ResolvedSolidStep[],
    targets: readonly MeasureTarget[],
    kind: 'distance' | 'massProperties',
    reportDiagnostics?: true,
  ): Promise<MeasureOutcome>;
  /**
   * 覚えてある形をファイルへ書き出す(FR-803、FR-804)。**測定と同じく
   * 再計算を起こさない読み取り**で、対象は立体を作ったフィーチャーの id で指し、`steps` から
   * 段の鍵(`ResolvedSolidStep.key`)へ引き直してからカーネルへ渡す。
   *
   * **1 つでも鍵が引けなければ、カーネルを呼ばずに `kind: 'failed'` で断る**(一部だけ
   * 入ったファイルを渡さない、NFR-UX-5)。書けなかった理由も投げずに返す(NFR-RE-1)。
   */
  exportShapes(
    steps: readonly ResolvedSolidStep[],
    options: ShapeExportOptions,
  ): Promise<ShapeExportOutcome>;
  /**
   * ファイルから立体を読み込む(FR-802、FR-811)。**今の文書には触れない**
   * ——読めた形を返すだけで、履歴へ積むかどうかは呼び出し側が決める(NFR-RE-1)。
   *
   * 読めなかった理由は投げずに `kind: 'failed'` で返す(文言の正本は幾何カーネル)。
   */
  importShape(options: ShapeImportOptions): Promise<ShapeImportOutcome>;
  supportsIges?(): Promise<boolean>;
  inspectImportedBrep?(bytes: Uint8Array): Promise<ImportedBrepInspection>;
  /**
   * 3D プリント向けの点検(FR-815)。**測定・書き出しと同じく再計算を
   * 起こさない読み取り**で、対象は立体を作ったフィーチャーの id で指し、`steps` から
   * 段の鍵(`ResolvedSolidStep.key`)へ引き直してからカーネルへ渡す。
   *
   * **1 つでも鍵が引けなければ、カーネルを呼ばずに `kind: 'failed'` で断る**(測定と同じ)。
   * 点検できなかった理由も投げずに返す(NFR-RE-1)。
   *
   * 進み具合と中止は `options` に渡す(`recomputeSolids` と同じ形)。**中止しても結果は
   * 返る**(`PrintabilityReport.cancelled` が真になり、肉厚だけが測ったところまでになる)。
   */
  inspectPrintability(
    steps: readonly ResolvedSolidStep[],
    options: PrintabilityOptions,
  ): Promise<PrintabilityOutcome>;
  dispose(): void;
}

/**
 * Worker が壊れたかどうかを持つ小さな状態機械。
 * Worker そのものには触れないので、実物の Worker を起動できない Node のテストからも
 * 判断のロジックだけを確かめられる(
 * 「Worker の実動作は Node では確かめられない」)。
 */
export interface KernelHealth {
  readonly broken: boolean;
  markBroken(): void;
  /** 作り直したことにする。 */
  reset(): void;
}

/** 既存の結果の型とは別に読む、RPCの決着理由。 */
export type KernelOperationStatus = 'success' | 'failed' | 'cancelled' | 'workerBroken';

/** Worker が壊れて応答しなくなった依頼の失敗に付ける符号(0b-1b)。画面の側は文ではなくこれで見分ける。 */
export type WorkerBrokenCode = Extract<KernelOperationStatus, 'workerBroken'>;
export type KernelOperationCounts = Readonly<Record<KernelOperationStatus, number>>;

/** 部品単位の形の寿命と、再取得が必要な鍵。欠落を通常の計算失敗と混ぜない。 */
export interface ShapeAvailability {
  readonly partId: string;
  readonly missingKeys: readonly string[];
}

/** 既存のKernelBridge実装・テストダブルへ必須メソッドを増やさないための追加の口。 */
export interface AssemblyKernelBridge extends KernelBridge {
  releasePart(partId: string): Promise<void>;
  checkShapeAvailability(partId: string, bodyKeys: readonly string[]): Promise<ShapeAvailability>;
}

export interface AssemblyInterferenceInput {
  readonly requestId: string;
  readonly components: readonly AssemblyComponent[];
  readonly resolved: ResolvedAssembly;
  readonly bodies: ReadonlyMap<string, readonly SolidBody[]>;
  readonly placements: ReadonlyMap<string, RigidPlacement>;
}
export type AssemblyInterferencePairId = readonly [string, string];
export interface AssemblyInterferenceOptions {
  readonly pairs?: readonly AssemblyInterferencePairId[];
  readonly ignoredPairs?: readonly AssemblyInterferencePairId[];
  readonly onProgress?: (progress: AssemblyInterferenceProgress) => void;
  readonly shouldCancel?: PartCancelToken;
}
export interface AssemblyInterferenceProgress {
  readonly requestId: string;
  readonly phase: 'prepare' | 'candidates' | 'common' | 'mesh';
  readonly completedPairs: number;
  readonly totalPairs: number;
  readonly completedComponents: number;
  readonly totalComponents: number;
  readonly currentPair?: AssemblyInterferencePairId;
}
export interface AssemblyInterferenceMesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
  readonly triangleCount: number;
}
export interface AssemblyInterferencePair {
  readonly aComponentId: string;
  readonly bComponentId: string;
  readonly volume: number;
  readonly mesh: AssemblyInterferenceMesh;
}
export interface AssemblyInterferencePairFailure {
  readonly pair: AssemblyInterferencePairId;
  readonly stage: 'input' | 'bounds' | 'union' | 'placement' | 'common' | 'mesh' | 'release';
  readonly code: 'unresolvedPart' | 'missingBody' | 'unsupportedBody' | 'invalidPlacement' | 'boundsFailed'
    | 'unionFailed' | 'meshFailed' | 'invalidInput' | 'buildFailed' | 'invalidResult' | 'measurementFailed'
    | 'occtException' | 'cleanupFailed';
  /** 橋が入力を断った時は理由の名(画面の側が文を持つ)、ほかは kernel の文。 */
  readonly message: string;
  readonly text?: FailureText;
  readonly diagnostic?: InterferenceResult['failures'][number]['diagnostic'];
  readonly missingKeys?: readonly string[];
  readonly cleanupMessages?: readonly string[];
}
export interface AssemblyInterferenceReport {
  readonly requestId: string;
  readonly pairs: readonly AssemblyInterferencePair[];
  readonly failures: readonly AssemblyInterferencePairFailure[];
  readonly skips: readonly { readonly pair: AssemblyInterferencePairId; readonly reason: 'suppressed' | 'hidden' | 'ignored' }[];
  readonly totalPairCount: number;
  readonly checkedPairCount: number;
  readonly skippedPairCount: number;
  readonly pendingPairCount: number;
  readonly cancelled: boolean;
}
export interface AssemblyInterferenceRootFailure {
  readonly code: 'invalidRequest' | 'noComponents' | 'kernelUnavailable' | 'callbackFailed'
    | 'cleanupFailed' | 'unexpectedFailure' | 'workerBroken' | 'rpcFailed';
  readonly message: string;
  readonly text?: FailureText;
  readonly cleanupMessages?: readonly string[];
}
export type AssemblyInterferenceResult = AssemblyInterferenceReport & (
  | { readonly kind: 'checked'; readonly failure: null }
  | { readonly kind: 'failed'; readonly failure: AssemblyInterferenceRootFailure });
export interface InterferenceKernelBridge extends AssemblyKernelBridge {
  checkInterference(input: AssemblyInterferenceInput, options?: AssemblyInterferenceOptions): Promise<AssemblyInterferenceResult>;
}

export interface MonitoredKernelBridge extends InterferenceKernelBridge, AnalysisBoundarySource {
  inspectImportedBrep(bytes: Uint8Array): Promise<ImportedBrepInspection>;
  pendingWaiters(): number;
  /** On-demand metadata read only; not GPU/native allocation or complete transfer coverage. */
  readRuntimePhases(): Promise<RuntimePhaseObservation>;
  beginRuntimePhaseCapture(nonce: string): Promise<void>;
  readRuntimePhaseCapture(nonce: string, mainAcknowledge: number | null, workerAcknowledge: number | null): Promise<RuntimePhaseCapture>;
  endRuntimePhaseCapture(nonce: string): Promise<void>;
  operationCounts(): KernelOperationCounts;
  pendingCallbacks(): number;
  /** この橋のRPCが返した結果(または拒否理由)の分類。別の値ならundefined。 */
  operationStatus(result: unknown): KernelOperationStatus | undefined;
}

/** Web Worker内の幾何カーネルへつなぐ。ブラウザ・Electronのレンダラで使う。 */
export interface DrawingOperationOptions {
  readonly onProgress?: (progress: DrawingOperationProgress) => void;
  readonly shouldCancel?: () => boolean;
}

export interface DrawingOperationProgress {
  readonly completed: number;
  readonly total: number;
  readonly viewId: string | null;
}

export interface DrawingKernelBridge {
  hiddenLineViews(request: DrawingProjectionRequest, options?: DrawingOperationOptions): Promise<DrawingProjectionResult>;
  sectionViews(request: DrawingSectionRequest, options?: DrawingOperationOptions): Promise<DrawingSectionResult>;
}

/** Primitive dispatch-time UI context; source part/library identity is not inferred from it. */
export interface RuntimeUiContext {
  readonly activeDocumentId: string;
  readonly documentVersion: number;
  readonly documentKind: 'part' | 'assembly' | 'drawing' | 'empty';
}
export type MainRuntimePhase = 'dispatch' | 'raw-received' | 'adopted' | 'reply-rejected'
  | 'receiver-acknowledged' | 'receiver-absent' | 'receiver-ack-failed' | 'geometry-cancel-request'
  | 'geometry-cancel-throw' | 'connection-interrupted' | 'connection-close-request' | 'connection-close-failed' | 'connection-closed';
export interface MainRuntimePhaseRecord {
  readonly seq: number;
  readonly phase: MainRuntimePhase;
  readonly connectionEpoch: number;
  readonly dispatchId: string | null;
  readonly partId: string | null;
  readonly generation: number | null;
  readonly kind: 'display' | 'hidden' | null;
  readonly ui: RuntimeUiContext | null;
  readonly epochMs: number | null;
  readonly monoMs: number | null;
}
export interface RuntimePhaseObservation {
  readonly status: 'observed' | 'unknown';
  readonly reason: string | null;
  readonly connectionEpoch: number;
  readonly main: {
    readonly capacity: 256;
    readonly lastSeq: number;
    readonly dropped: number;
    readonly clockDiscontinuities: number;
    readonly missingContexts: number;
    readonly records: readonly MainRuntimePhaseRecord[];
  };
  readonly worker: Awaited<ReturnType<NonNullable<KernelApi['readRuntimePhases']>>> | null;
  readonly coverage: 'runSolidRecompute-call-plus-admission-preclone-and-main-lifetime';
  readonly transport: 'preclone-to-resolved-main-reply-envelope';
  readonly unobserved: readonly string[];
}

export interface RuntimePhaseCapture {
  readonly nonce: string;
  readonly connectionEpoch: number;
  readonly main: RuntimePhaseJournalSnapshot<MainRuntimePhaseRecord>;
  readonly worker: Awaited<ReturnType<NonNullable<KernelApi['readRuntimePhaseCapture']>>>;
}
