import {
  createKernelBridge,
  createOffsetCache,
  createProjectionCache,
  createSheetRecognitionPass,
  createSubShapeCache,
} from '@pointercad/model';
import { useEffect } from 'react';

import { attachBeamAnalysis, type BeamWorkerStatistics } from '../beam/attachBeamAnalysis.js';
import { attachPlasticBar } from '../plasticBar/attachPlasticBar.js';
import { attachFatigue } from '../fatigue/attachFatigue.js';
import { attachFatigueStrain } from '../fatigueStrain/attachFatigueStrain.js';
import { attachFatigueLocalCycle } from '../fatigueLocalCycle/attachFatigueLocalCycle.js';
import { attachSolidAnalysis } from '../solidAnalysis/attachSolidAnalysis.js';
import { attachSolidPlastic } from '../solidPlastic/attachSolidPlastic.js';
import { attachSolidFinite } from '../solidFinite/attachSolidFinite.js';
import { attachShellAnalysis } from '../shellAnalysis/attachShellAnalysis.js';
import { attachAssembly } from '../assembly/attachAssembly.js';
import { attachAssemblyInterference } from '../assembly/attachAssemblyInterference.js';
import { attachDrawing } from '../drawing/attachDrawing.js';
import { attachSheetMetal } from '../sheetMetal/attachSheetMetal.js';
import { attachScripting } from '../scripting/attachScripting.js';
import { attachFunctionPlot } from '../functionPlot/attachFunctionPlot.js';
import { activeDocumentKind, type DocumentKind } from '../store/documentKind.js';
import { startAutoSave } from '../file/attachAutoSave.js';
import type { FileGateway } from '../file/fileGateway.js';
import { setFileGateway } from '../file/installFileGateway.js';
import { createPartExchanger } from '../file/partExchanger.js';
import { attachDisplaySettings } from '../shell/applyDisplaySettings.js';
import { AppShell } from '../shell/AppShell.js';
import { createPartMeasurer } from '../solid/measureCommands.js';
import { createPartInspector } from '../solid/printCheckCommands.js';
import {
  attachExchangeKernel,
  attachPartInspector,
  attachPartMeasure,
  attachPartRecompute,
  attachSolidToolPreparation,
} from '../store/attachKernel.js';
import type { RecomputeOutcome } from '../store/recomputeSlice.js';
import { useAppStore } from '../store/useAppStore.js';
import { currentOccurrenceDrive } from '../store/assemblyOccurrenceDriveSlice.js';
import { clearCachesOnDocumentChange } from './documentScopedCaches.js';
import { recomputePartWithMath as recomputePart } from '../math/recomputePartWithMath.js';

type RuntimePhaseObservation = Awaited<ReturnType<ReturnType<typeof createKernelBridge>['readRuntimePhases']>>;
type RuntimePhaseCaptureControl = Pick<ReturnType<typeof createKernelBridge>,
  'beginRuntimePhaseCapture' | 'readRuntimePhaseCapture' | 'endRuntimePhaseCapture'>;

/** One shown flexible-subassembly drive (E2E only): the occurrence path, its child joint values and child placements. */
interface AssemblyOccurrenceDriveTestStats {
  readonly key: string;
  readonly path: readonly string[];
  readonly values: readonly { readonly key: string; readonly value: number }[];
  readonly placements: readonly { readonly id: string; readonly position: readonly number[]; readonly rotation: readonly number[] }[];
}

/**
 * 検査だけが使う読み取り口の 1 件ぶんの形(下の `useEffect` の注釈が理由)。
 * e2e/tests/recompute.ts はこの型を import するだけで、形を書き写さない(正本はここ 1 か所)。
 */
export interface RecomputeStats {
  readonly pendingWaiters: number;
  readonly activeDocumentKind: DocumentKind;
  /** 作り直さずに済んだ段の数(ストアの `cacheHits`)。 */
  readonly cacheHits: number;
  /** 計算中か(ストアの `isComputing`)。 */
  readonly isComputing: boolean;
  /** 最後に開始を依頼した再計算の世代。 */
  readonly requestedGeneration: number;
  /** 最後に結末まで記録した再計算の世代。 */
  readonly completedGeneration: number;
  /** `completedGeneration` の結末。 */
  readonly lastOutcome: RecomputeOutcome;
}

interface AssemblyTestStats {
  readonly components: readonly {
    readonly id: string;
    readonly name: string;
    readonly fixed: boolean;
    readonly sourceKind: string;
    readonly sourceRef: string;
    readonly resolved: { readonly position: readonly number[]; readonly rotation: readonly number[] } | null;
    readonly displayed: { readonly position: readonly number[]; readonly rotation: readonly number[] } | null;
  }[];
  readonly mateIds: readonly string[];
  readonly jointIds: readonly string[];
  readonly stepIds: readonly string[];
  readonly diagnosis: {
    readonly converged: boolean;
    readonly provenConflictMateIds: readonly string[];
    readonly suspectedConflictMateIds: readonly string[];
    readonly unresolvedMateIds: readonly string[];
  } | null;
  readonly jointValues: readonly { readonly key: string; readonly value: number }[];
  readonly interferenceSelectedKey: string | null;
  /** 2 部品を選んだ時に出している隙間(mm)。出していなければ null。 */
  readonly gapMm: number | null;
}

declare global {
  interface Window {
    /**
     * **検査専用**。いまの再計算の様子を読む(アプリは 1 か所も呼ばない)。
     * 頁を開いてから `PointerCadApp` が載るまでの間は `undefined`。
     */
    pcadRecomputeStats?: () => RecomputeStats;
    /** Read-only actual FEM Worker ownership; available only in E2E builds. */
    pcadBeamWorkers?: () => BeamWorkerStatistics;
    /** E2E-only Worker counts of the plastic-bar attachment (same shape as pcadBeamWorkers). */
    pcadPlasticBarWorkers?: () => BeamWorkerStatistics;
    /** E2E-only actual managed bridge; metadata subset, never physical resident proof. */
    pcadRuntimePhases?: () => Promise<RuntimePhaseObservation>;
    pcadRuntimePhaseCapture?: RuntimePhaseCaptureControl;
    /** E2E専用。VITE_PCAD_E2E=1 のビルドだけが設定する。 */
    pcadSetFileGateway?: (gateway: FileGateway) => void;
    /** E2E専用。試験で差し替えたファイル口を起動時の値へ戻す。 */
    pcadResetFileGateway?: () => void;
    /** E2E専用。保存値を書き換えず、解決済み・表示中の組立状態を読む。 */
    pcadAssemblyStats?: () => AssemblyTestStats;
    /** E2E専用。表示中の入れ子の置き場所ごとの子ジョイントの駆動(一時的な動きの状態。文書・履歴・保存に入らない)を読む。 */
    pcadAssemblyOccurrenceDrives?: () => readonly AssemblyOccurrenceDriveTestStats[];
  }
}

/**
 * アプリの入口。Web 版とデスクトップ版で同じものを使う(要件§1.5、機能差を作らない)。
 *
 * 起動時は空のスケッチ 1 本だけを持つ部品(ストアの初期値 `createEmptyPartDocument()`)から
 * 始め(NFR-UX-6)、部品文書が変わるたびに計算し直す(要件§6.3)。
 * `recomputePart` は面が 1 枚も無く立体の段も無ければカーネルを呼ばないので、起動直後に
 * 50MB の WASM は読み込まれない。最初に面を作ったときに読み込みが起き、そのあいだは
 * 計算中の札が出る。計算の進み具合と中止(NFR-PF-4)も同じ経路で流れる。
 */
export function PointerCadApp(): React.JSX.Element {
  useEffect(() => {
    const bridge = createKernelBridge(() => {
      const state = useAppStore.getState();
      return { activeDocumentId: state.activeDocumentId, documentVersion: state.documentVersion,
        documentKind: activeDocumentKind(state) };
    });
    const runtimePhases = () => bridge.readRuntimePhases();
    const runtimePhaseCapture: RuntimePhaseCaptureControl = {
      beginRuntimePhaseCapture: nonce => bridge.beginRuntimePhaseCapture(nonce),
      readRuntimePhaseCapture: (nonce, main, worker) => bridge.readRuntimePhaseCapture(nonce, main, worker),
      endRuntimePhaseCapture: nonce => bridge.endRuntimePhaseCapture(nonce),
    };
    const initialFileGateway = useAppStore.getState().fileGateway;
    window.pcadRecomputeStats = () => {
      const state = useAppStore.getState();
      return {
        pendingWaiters: bridge.pendingWaiters(),
        activeDocumentKind: activeDocumentKind(state),
        cacheHits: state.cacheHits,
        isComputing: state.isComputing,
        requestedGeneration: state.requestedGeneration,
        completedGeneration: state.completedGeneration,
        lastOutcome: state.lastOutcome,
      };
    };
    if (import.meta.env.VITE_PCAD_E2E === '1') {
      window.pcadRuntimePhases = runtimePhases;
      window.pcadRuntimePhaseCapture = runtimePhaseCapture;
      window.pcadSetFileGateway = setFileGateway;
      window.pcadResetFileGateway = () => { setFileGateway(initialFileGateway); };
      window.pcadAssemblyOccurrenceDrives = () => {
        const state = useAppStore.getState();
        return [...state.assemblyOccurrenceDrives]
          .filter(([, entry]) => currentOccurrenceDrive(state, entry.path) === entry)
          .map(([key, entry]) => ({ key, path: [...entry.path],
            values: [...entry.values].map(([valueKey, value]) => ({ key: valueKey, value })),
            placements: [...entry.placements].map(([id, placement]) => ({ id, position: [...placement.position],
              rotation: [...placement.rotation] })) }));
      };
      window.pcadAssemblyStats = () => {
        const state = useAppStore.getState();
        const assembly = state.assembly;
        const view = state.assemblyView;
        const displayed = state.assemblyMotionPlacements !== null
          && state.assemblyMotionSourceDocument === assembly
          ? state.assemblyMotionPlacements : view?.resolved.placements;
        return {
          components: (assembly?.components ?? []).map((component) => {
            const source = component.source;
            const sourceRef = source.kind === 'part' ? source.partRef
              : source.kind === 'subAssembly' ? source.assemblyRef : `${source.catalog}/${source.size}`;
            const resolved = view?.resolved.placements.get(component.id);
            const shown = displayed?.get(component.id);
            return {
              id: component.id, name: component.name, fixed: component.fixed,
              sourceKind: source.kind, sourceRef,
              resolved: resolved === undefined ? null : { position: [...resolved.position], rotation: [...resolved.rotation] },
              displayed: shown === undefined ? null : { position: [...shown.position], rotation: [...shown.rotation] },
            };
          }),
          mateIds: assembly?.mates.map((mate) => mate.id) ?? [],
          jointIds: assembly?.joints.map((joint) => joint.id) ?? [],
          stepIds: assembly?.presentation.map((step) => step.id) ?? [],
          diagnosis: view?.diagnosis === null || view?.diagnosis === undefined ? null : {
            converged: view.diagnosis.converged,
            provenConflictMateIds: [...view.diagnosis.provenConflictMateIds],
            suspectedConflictMateIds: [...view.diagnosis.suspectedConflictMateIds],
            unresolvedMateIds: [...view.diagnosis.unresolvedMateIds],
          },
          jointValues: [...state.assemblyMotionJointValues].map(([key, value]) => ({ key, value })),
          interferenceSelectedKey: state.assemblyInterferenceSelectedKey,
          gapMm: state.measurement?.result.kind === 'bodyDistance' ? state.measurement.result.value : null,
        };
      };
    }
    const solidAnalysis = attachSolidAnalysis(bridge);
    const solidPlastic = attachSolidPlastic(bridge);
    const solidFinite = attachSolidFinite(bridge);
    const shellAnalysis = attachShellAnalysis(bridge);
    const beam = attachBeamAnalysis();
    const plasticBar = attachPlasticBar();
    const detachFatigue = attachFatigue();
    const detachFatigueStrain = attachFatigueStrain();
    const detachFatigueLocalCycle = attachFatigueLocalCycle();
    const beamStatistics = () => beam.statistics();
    if (import.meta.env.VITE_PCAD_E2E === '1') window.pcadBeamWorkers = beamStatistics;
    const plasticBarStatistics = () => plasticBar.statistics();
    if (import.meta.env.VITE_PCAD_E2E === '1') window.pcadPlasticBarWorkers = plasticBarStatistics;
    const detachAssembly = attachAssembly(bridge);
    const detachAssemblyInterference = attachAssemblyInterference(bridge);
    const detachDrawing = attachDrawing(bridge);
    const detachSheetMetal = attachSheetMetal(bridge);
    const detachScripting = attachScripting(bridge);
    const detachFunctionPlot = attachFunctionPlot(bridge);
    // オフセット(FR-321)の計算済みの結果を持ち回る。1 つ作って渡さないと
    // 呼び出しのたびにカーネルへ頼み直すことになる(NFR-PF-2、`recomputePart` の注釈)。
    const offsets = createOffsetCache();
    // 投影・交差(FR-325)と、立体の面・辺・頂点の選び直し(FR-328〜330 の
    // 上流追従)も同じ理由で持ち回る。持ち回らないと、上流が変わっていない再計算でも
    // 毎回カーネルへ頼み直し、解決も 2 巡することになる(NFR-PF-2、NFR-PF-3)。
    const projections = createProjectionCache();
    const subShapes = createSubShapeCache();
    // 立体を板金へ変える行(M-08)の認識の答えも持ち回る。板金の窓の確かめ(純な解決)も同じ答えで解けるよう店へ付ける。
    const sheetRecognitions = createSheetRecognitionPass();
    useAppStore.getState().setSheetRecognitionLookup(sheetRecognitions.lookup);
    // attachPartRecompute より先に差し替えを見張る。板金の認識は外観だけの履歴移動で残す。
    const unwatchDocument = clearCachesOnDocumentChange([offsets, projections, subShapes], sheetRecognitions);
    const solidToolPreparation = attachSolidToolPreparation(() => bridge.prepareForSolidTool());
    const detach = attachPartRecompute((document, options) =>
      recomputePart(document, bridge, { ...options, offsets, projections, subShapes, sheetRecognitions,
        onResolved: resolved => {
          options.onResolved?.(resolved);
          solidAnalysis.captureResolved(document, options.generation ?? 0, resolved);
          solidPlastic.captureResolved(document, options.generation ?? 0, resolved);
          solidFinite.captureResolved(document, options.generation ?? 0, resolved);
          shellAnalysis.captureResolved(document, options.generation ?? 0, resolved);
        } }),
    );
    /*
     * 測定・質量特性(FR-1101、FR-1102)。**再計算とは別の口**で、覚えてある形を
     * 読むだけ。組み立ては `solid/measureCommands.ts` にあり、ここは
     * カーネルの口と覚え書き(上の 3 つ)を渡すだけにする。同じ覚え書きを渡さないと、
     * 段の鍵が食い違って「測れませんでした」になる。
     */
    const detachMeasure = attachPartMeasure(
      createPartMeasurer({
        measure: async (steps, targets, kind) => {
          try { return await bridge.measure(steps, targets, kind, true); }
          catch (error) {
            console.error('PointerCAD measurement transport', kind, error);
            return { kind: 'failed', message: '', diagnostic: 'internal' };
          }
        },
        offsets,
        projections,
        subShapes,
        sheetRecognitions,
        // 読み込んだ形(FR-802)は文書の外にあるので、解くたびにストアの表を渡す。
        // 渡さないと読み込んだ立体だけ段が作れず、測れも書き出せもしなくなる。
        importedShapes: () => useAppStore.getState().importedShapes,
      }),
    );
    /*
     * 書き出しと読み込み(FR-802、FR-803)。**測定とまったく同じ形の配線**で、
     * 覚えてある形を読むだけ(再計算は起こさない)。同じ覚え書きを渡さないと、段の鍵が
     * 食い違って「もとになる立体が見つかりませんでした」になる。
     *
     * 今の文書と外観の照合はストアから読む。**書き出しのたびに読む**(押した時点の
     * 文書で書き出すため。ここで 1 度だけ読むと、開き直した後も古い文書を書き出す)。
     */
    const detachExchange = attachExchangeKernel(
      createPartExchanger({
        snapshot: () => {
          const state = useAppStore.getState();
          return { document: state.document, appearanceMatches: state.appearanceMatches };
        },
        exportShapes: (steps, options) => bridge.exportShapes(steps, options),
        importShape: (options) => bridge.importShape(options),
        supportsIges: () => bridge.supportsIges?.() ?? Promise.resolve(false),
        inspectImportedBrep: (bytes) => bridge.inspectImportedBrep(bytes),
        offsets,
        projections,
        subShapes,
        sheetRecognitions,
        importedShapes: () => useAppStore.getState().importedShapes,
      }),
    );
    /*
     * 3D プリントの点検(FR-815)。**測定・書き出しとまったく同じ形の配線**で、
     * 覚えてある形を読むだけ(再計算は起こさない)。同じ覚え書きを渡さないと
     * 段の鍵が食い違って「もとになる立体が見つかりませんでした」になる。
     */
    const detachInspect = attachPartInspector(
      createPartInspector({
        inspectPrintability: (steps, options) => bridge.inspectPrintability(steps, options),
        offsets,
        projections,
        subShapes,
        sheetRecognitions,
        importedShapes: () => useAppStore.getState().importedShapes,
      }),
    );

    return () => {
      solidAnalysis.dispose();
      solidPlastic.dispose();
      solidFinite.dispose();
      shellAnalysis.dispose();
      beam.dispose();
      plasticBar.dispose();
      detachFatigue();
      detachFatigueStrain();
      detachFatigueLocalCycle();
      if (window.pcadBeamWorkers === beamStatistics) delete window.pcadBeamWorkers;
      if (window.pcadPlasticBarWorkers === plasticBarStatistics) delete window.pcadPlasticBarWorkers;
      detachSheetMetal();
      detachScripting();
      detachFunctionPlot();
      detachDrawing();
      detachInspect();
      detachExchange();
      detachMeasure();
      detach();
      solidToolPreparation?.();
      unwatchDocument();
      if (useAppStore.getState().sheetRecognitionLookup === sheetRecognitions.lookup) useAppStore.getState().setSheetRecognitionLookup(null);
      detachAssemblyInterference();
      detachAssembly();
      if (window.pcadRuntimePhases === runtimePhases) delete window.pcadRuntimePhases;
      if (window.pcadRuntimePhaseCapture === runtimePhaseCapture) delete window.pcadRuntimePhaseCapture;
      delete window.pcadRecomputeStats;
      delete window.pcadSetFileGateway;
      delete window.pcadResetFileGateway;
      delete window.pcadAssemblyStats;
      delete window.pcadAssemblyOccurrenceDrives;
      recomputePart.releaseOwner(bridge);
      bridge.dispose();
    };
  }, []);

  useEffect(() => {
    /*
     * 自動保存とクラッシュ復元(FR-805、NFR-RE-2)。控えがあれば案内を出し、
     * 文書が変わったら 5 分ごとに控えを書く。中身は `attachAutoSave.ts` にあり、
     * ここは始めて片付けるだけにする。
     */
    return startAutoSave();
  }, []);

  useEffect(() => {
    /*
     * 表示テーマ・拡大率をルート要素へ反映する(FR-908、FR-909)。起動時の値をすぐに
     * 反映し、以後はストアの `displaySettings` の変化を見張って追従する(切り替えは
     * 再起動なしに即時反映)。中身は `applyDisplaySettings.ts` にあり、
     * ここは始めて片付けるだけにする。
     */
    return attachDisplaySettings(document.documentElement);
  }, []);

  return <AppShell />;
}
