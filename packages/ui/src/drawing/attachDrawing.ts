import { drawingViewBasis, type DrawingDocument, type DrawingSource, type Vector3 } from '@pointercad/drawing';
import { createDrawingResolveKernel, drawingSourceInputOf, IDENTITY_PLACEMENT, refreshDrawing, resolveDrawing, resolveHoleSchedule, buildSheetFlatHoleSchedule,
  type AssemblyKernelBridge, type DrawingKernelBridge, type DrawingSourceLibrary, type DrawingSourceResolution,
  type ResolvedDrawing, type EmbeddedDrawingSource, type HoleScheduleResult, type ImportedShapeBytes, type PartDocument, type PartRecomputeOptions, type PartRecomputeResult, type ResolvedPart,
} from '@pointercad/model';

import { failureMessage } from '../i18n/failureMessage.js';
import { t } from '../i18n/t.js';
import { isDrawingOutputCancelled } from './drawingOutputFailure.js';
import { DrawingCreationError } from './drawingCreationError.js';
import { useAppStore } from '../store/useAppStore.js';
import { recomputePartWithMath as recomputePart } from '../math/recomputePartWithMath.js';
import { prepareAssemblyDrawingSource, type PreparedAssemblyDrawing } from './prepareAssemblyDrawingSource.js';
import { prepareFlatDrawingSource } from './prepareFlatDrawingSource.js';
import { prepareThreadDrawingShapes } from './threadDrawingShapePlan.js';
import { attachDerivedThreadRepair } from './derivedThreadReferenceHost.js';
import { partErrorMessage } from '../solid/surfaceBodyFailureText.js';

function cancelledDrawingRefresh(): Error {
  const error = new Error(t('drawing.error.viewFailed'));
  error.name = 'AbortError';
  return error;
}

class DrawingPartRecomputeFailure extends Error {}

function drawingRefreshFailure(error: unknown): Extract<Awaited<ReturnType<typeof refreshDrawing>>, { ok: false }> {
  const message = error instanceof Error ? error.message : t('drawing.error.viewFailed');
  if (error instanceof DrawingCreationError || error instanceof DrawingPartRecomputeFailure || isDrawingOutputCancelled(error)) {
    return { ok: false, message };
  }
  console.error('PointerCAD drawing refresh', error);
  return { ok: false, message, text: { key: 'assembly.error.internal', parameters: {} } };
}

export type DrawingPartRecomputer = (document: PartDocument, options: PartRecomputeOptions) => Promise<PartRecomputeResult>;
interface Request {
  readonly document: DrawingDocument;
  readonly sources: DrawingSourceLibrary;
  readonly importedShapes: ImportedShapeBytes;
  readonly documentId: string;
  readonly documentVersion: number;
}
interface Prepared {
  readonly partId: string;
  readonly shapePartId: string;
  readonly entry: EmbeddedDrawingSource;
  readonly document: PartDocument;
  readonly importedShapes: ImportedShapeBytes;
  readonly result: DrawingSourceResolution;
  readonly resolved: ResolvedPart;
  readonly holes: Map<string, HoleScheduleResult>;
}

/** メッシュの座標全体で外接範囲を取る。球の頂点の欠落や大配列のspreadに依存しない。 */
function sourceCenter(result: PartRecomputeResult): Vector3 {
  let xmin = Infinity, ymin = Infinity, zmin = Infinity;
  let xmax = -Infinity, ymax = -Infinity, zmax = -Infinity;
  for (const body of result.bodies) {
    const values = body.mesh.positions;
    for (let index = 0; index + 2 < values.length; index += 3) {
      const x = values[index], y = values[index + 1], z = values[index + 2];
      if (![x, y, z].every(Number.isFinite)) throw new Error(t('drawing.error.viewFailed'));
      xmin = Math.min(xmin, x); ymin = Math.min(ymin, y); zmin = Math.min(zmin, z);
      xmax = Math.max(xmax, x); ymax = Math.max(ymax, y); zmax = Math.max(zmax, z);
    }
  }
  if (!Number.isFinite(xmin)) throw new DrawingCreationError('drawing.error.noSolid');
  return [(xmin + xmax) / 2, (ymin + ymax) / 2, (zmin + zmax) / 2];
}

async function drawingOwnersAvailable(bridge: AssemblyKernelBridge, owners: Iterable<readonly [string, readonly string[]]>):
  Promise<boolean> {
  for (const [id, keys] of owners) {
    if (keys.length > 0 && (await bridge.checkShapeAvailability(id, keys)).missingKeys.length > 0) return false;
  }
  return true;
}

async function preparedDrawingAvailable(bridge: AssemblyKernelBridge, prepared: Prepared, projectionOwnerId: string): Promise<boolean> {
  const projectionKeys = [...prepared.result.threadDrawingShapes?.values() ?? []].map((shape) => shape.projectionBodyId);
  return drawingOwnersAvailable(bridge, [[prepared.shapePartId, prepared.result.bodyIds], [projectionOwnerId, projectionKeys]]);
}

async function standaloneDrawingSource(sourceRef: string, result: PartRecomputeResult,
  replay: Parameters<typeof prepareThreadDrawingShapes>[0], partId: string): Promise<DrawingSourceResolution> {
  const dimensionInstances = result.bodies.map((body) => {
    const step = replay.real.steps.find((item) => item.visible && item.featureId === body.featureId);
    if (step === undefined) throw new Error(t('drawing.error.viewFailed'));
    return { sourceRef, bodyId: step.key, body, placement: IDENTITY_PLACEMENT };
  });
  const threadDrawingShapes = await prepareThreadDrawingShapes(replay);
  if (replay.shouldCancel()) throw cancelledDrawingRefresh();
  const bodyIds = dimensionInstances.map((instance) => instance.bodyId);
  const available = await replay.bridge.checkShapeAvailability(partId, bodyIds);
  if (replay.shouldCancel()) throw cancelledDrawingRefresh();
  if (available.missingKeys.length > 0) throw new Error(t('drawing.error.viewFailed'));
  return { bodyIds, dimensionInstances, center: sourceCenter(result),
    ...(threadDrawingShapes.size === 0 ? {} : { threadDrawingShapes }) };
}

/** 図面の元部品・投影・寸法を直列に更新し、最新文書だけを画面へ渡す(P8-28/39/40)。 */
type CandidateProjection = (document: DrawingDocument, stillCurrent: () => boolean) => Promise<ResolvedDrawing | null>;
let projectCandidate: CandidateProjection | null = null;

export function projectDrawingSheetCandidate(document: DrawingDocument, stillCurrent: () => boolean): Promise<ResolvedDrawing | null> {
  return projectCandidate?.(document, stillCurrent) ?? Promise.resolve(null);
}

type RunCandidate = <Result>(stillCurrent: () => boolean, project: () => Promise<Result>) => Promise<Result | null>;
function projectDerivedDrawing(prepareDrawingSource: (source: DrawingSource) => Promise<DrawingSourceResolution>,
  kernel: ReturnType<typeof createDrawingResolveKernel>, runCandidate: RunCandidate): ReturnType<typeof attachDerivedThreadRepair> {
  return attachDerivedThreadRepair((document, expected, stillCurrent) => runCandidate(stillCurrent, async () => {
    const source = await prepareDrawingSource(document.source);
    return source === expected && stillCurrent()
      ? resolveDrawing(document, { ...kernel, prepareDrawingSource: () => Promise.resolve(source) }) : null;
  }));
}

export function attachDrawing(
  bridge: AssemblyKernelBridge & DrawingKernelBridge,
  recompute: DrawingPartRecomputer = (document, options) => recomputePart(document, bridge, options),
): () => void {
  let detached = false;
  let running = false;
  let queued: Request | null = null;
  let latest: Request | null = null;
  let current: Request | null = null;
  let prepared: Prepared | null = null;
  let preparedAssembly: { readonly entry: EmbeddedDrawingSource; readonly documentId: string; readonly output: PreparedAssemblyDrawing } | null = null;
  const retained = new Set<string>();

  const obsolete = (request: Request): boolean => detached || latest !== request;
  const release = async (): Promise<void> => {
    prepared = null;
    preparedAssembly = null;
    for (const id of retained) { await bridge.releasePart(id); retained.delete(id); }
  };

  const prepareDrawingSource = async (source: DrawingSource): Promise<DrawingSourceResolution> => {
    const request = current;
    if (request === null || obsolete(request)) throw cancelledDrawingRefresh();
    const entry = request.sources.sources.find((item) => item.metadata.sourceRef === source.sourceRef
      && item.metadata.contentHash === source.contentHash && item.metadata.sourceKind === source.sourceKind);
    if (entry === undefined) throw new DrawingCreationError('drawing.error.selectSource');
    const input = drawingSourceInputOf(entry);
    if (input?.sourceKind === 'assembly') {
      if (preparedAssembly?.entry === entry && preparedAssembly.documentId === request.documentId) {
        if (await drawingOwnersAvailable(bridge, preparedAssembly.output.owners) && !obsolete(request)) return preparedAssembly.output.result;
      }
      await release();
      if (obsolete(request)) throw cancelledDrawingRefresh();
      const output = await prepareAssemblyDrawingSource(input, source.sourceRef, request.documentId,
        bridge, recompute, () => obsolete(request), (id) => { retained.add(id); });
      if (obsolete(request)) throw cancelledDrawingRefresh();
      preparedAssembly = { entry, documentId: request.documentId, output };
      return output.result;
    }
    if (input?.sourceKind !== 'part' || !('sketches' in entry.document)) {
      throw new DrawingCreationError('drawing.error.selectSource');
    }
    const partId = `drawing:${request.documentId}:${source.sourceRef}`;
    const shapePartId = input.flatSheet === undefined ? partId : `${partId}:flat`;
    const projectionOwnerId = JSON.stringify(['thread-projection', request.documentId, source.sourceRef]);
    // 取り込み直しとUndoは文書と添付を一組で切り替える。前版の原本へ戻さない。
    const importedShapes = entry.attachments?.shapes ?? request.importedShapes;
    if ([...retained].some((id) => id !== partId && id !== shapePartId && id !== projectionOwnerId)) await release();
    if (prepared !== null && prepared.partId === partId && prepared.entry === entry && prepared.document === entry.document
      && prepared.importedShapes === importedShapes) {
      if (await preparedDrawingAvailable(bridge, prepared, projectionOwnerId) && !obsolete(request)) return prepared.result;
      prepared = null;
    }
    if (obsolete(request)) throw cancelledDrawingRefresh();
    retained.add(partId);
    const resolved = new Map<string, ResolvedPart>();
    const result = await recompute(entry.document, { partId, importedShapes,
      shouldCancel: () => obsolete(request), onResolved: (part) => { resolved.set(partId, part); } });
    if (result.cancelled || obsolete(request)) throw cancelledDrawingRefresh();
    if (result.errors.length > 0) throw new DrawingPartRecomputeFailure(result.errors.map(partErrorMessage).join('\n'));
    const part = resolved.get(partId);
    if (part === undefined || result.bodies.length === 0) throw new DrawingCreationError('drawing.error.noSolid');
    if (input.flatSheet !== undefined) {
      retained.add(shapePartId);
      const flat = await prepareFlatDrawingSource(entry.document, input.flatSheet, source.sourceRef, result, bridge, shapePartId, () => obsolete(request));
      if (obsolete(request)) throw cancelledDrawingRefresh();
      const available = await bridge.checkShapeAvailability(shapePartId, flat.result.bodyIds);
      if (available.missingKeys.length > 0) throw new Error(t('drawing.error.viewFailed'));
      prepared = { partId, shapePartId, entry, document: entry.document, importedShapes, result: flat.result, resolved: part, holes: new Map() };
      return flat.result;
    }
    const output = await standaloneDrawingSource(source.sourceRef, result, {
      document: entry.document, real: part, bodies: result.bodies, ownerId: projectionOwnerId,
      bridge, recompute, attachments: importedShapes, shouldCancel: () => obsolete(request), retain: (id) => { retained.add(id); },
    }, partId);
    prepared = { partId, shapePartId, entry, document: entry.document, importedShapes, result: output, resolved: part, holes: new Map() };
    return output;
  };
  let candidateCurrent: (() => boolean) | null = null;
  const options = { shouldCancel: () => current === null || obsolete(current) || candidateCurrent?.() === false };
  const kernel = createDrawingResolveKernel({
    hiddenLineViews: (request) => bridge.hiddenLineViews(request, options),
    sectionViews: (request) => bridge.sectionViews(request, options),
  }, prepareDrawingSource);

  async function withHoleTables(request: Request, source: DrawingSourceResolution): Promise<DrawingSourceResolution> {
    const part = prepared;
    const tables = request.document.tables.filter((table) => table.kind === 'hole');
    if (tables.length === 0) return source;
    const holeTables = new Map<string, HoleScheduleResult>();
    const holeTableErrors = new Map<string, string>();
    for (const table of tables) {
      const viewId = table.options.viewId;
      const view = typeof viewId === 'string' ? source.viewFrames?.get(viewId)?.view ?? request.document.views.find((item) => item.id === viewId) : undefined;
      const basis = view === undefined ? null : drawingViewBasis({ normal: view.direction, xDir: view.xDir });
      const x = table.options.datumX ?? 0, y = table.options.datumY ?? 0, z = table.options.datumZ ?? 0;
      if (part === null || basis === null || typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number') {
        holeTables.set(table.id, { ok: false, reason: 'invalidFrame' }); continue;
      }
      const frame = { datum: [x, y, z] as const, x: basis.x, y: basis.y };
      const cacheKey = JSON.stringify(frame);
      const cached = part.holes.get(cacheKey);
      if (cached !== undefined) { holeTables.set(table.id, cached); continue; }
      const result = source.sheetFlat === undefined ? await resolveHoleSchedule(part.document, part.resolved, bridge, frame,
        { partId: part.partId, shouldCancel: () => obsolete(request) }) : buildSheetFlatHoleSchedule(source.sheetFlat.outline, frame);
      if (obsolete(request)) throw cancelledDrawingRefresh();
      if (!result.ok && result.reason === 'cancelled') throw cancelledDrawingRefresh();
      if (!result.ok && result.reason === 'kernelFailed') {
        holeTableErrors.set(table.id, result.text === undefined ? result.message ?? t('drawing.error.viewFailed') : failureMessage(result.text));
        continue;
      }
      // 一つの表の失敗で、同じ文書の別の表や投影の結果を失わない。
      const rows: HoleScheduleResult = result;
      part.holes.set(cacheKey, rows); holeTables.set(table.id, rows);
    }
    return { ...source, holeTables, ...(holeTableErrors.size === 0 ? {} : { holeTableErrors }) };
  }

  async function drain(): Promise<void> {
    running = true;
    try {
      while (queued !== null && !detached) {
        const request = queued;
        queued = null;
        current = request;
        try {
          const result = await refreshDrawing(request.document, kernel, {
            onThreadReferenceRepair: (plan, source) => { if (!obsolete(request)) derivedRepair.capture(request, source, plan); },
            describeUnexpectedFailure: (error) => obsolete(request)
              ? { ok: false, message: t('drawing.error.viewFailed') } : drawingRefreshFailure(error),
          });
          const source = prepared?.result ?? preparedAssembly?.output.result ?? null;
          const output = !obsolete(request) && result.ok && !result.projection.cancelled && source !== null
            ? await withHoleTables(request, { ...source, viewFrames: result.projection.viewFrames }) : null;
          if (!obsolete(request)) useAppStore.getState().setDrawingResolution(request.document, result, output, request.documentId);
        } catch (error) {
          if (!obsolete(request)) useAppStore.getState().setDrawingResolution(request.document, drawingRefreshFailure(error), null, request.documentId);
        }
      }
    } finally {
      running = false;
      current = null;
      if (detached || latest === null) await release();
    }
  }

  function enqueue(): void {
    derivedRepair.reset();
    const state = useAppStore.getState();
    if (state.drawing === null) {
      latest = null; queued = null;
      if (!running) void release().catch(() => { /* Worker終了時は所有先も破棄される。 */ });
      return;
    }
    const request = { document: state.drawing, sources: state.drawingSources,
      importedShapes: state.drawingImportedShapes, documentId: state.activeDocumentId, documentVersion: state.documentVersion };
    latest = request;
    queued = request;
    useAppStore.setState({ drawingBusy: true, drawingMessage: null, drawingTargets: [] });
    if (!running) void drain().catch((error: unknown) => { console.error('PointerCAD drawing refresh cleanup', error); });
  }
  async function runCandidate<Result>(stillCurrent: () => boolean, project: () => Promise<Result>): Promise<Result | null> {
    const request = latest;
    if (detached || running || request === null || !stillCurrent()) return null;
    running = true;
    current = request;
    candidateCurrent = stillCurrent;
    try {
      const result = await project();
      return obsolete(request) || !stillCurrent() ? null : result;
    } catch (error) {
      if (!obsolete(request) && stillCurrent()) console.error('PointerCAD candidate drawing projection', error);
      return null;
    } finally {
      candidateCurrent = null;
      running = false;
      current = null;
      if (queued !== null && !detached) {
        void drain().catch((error: unknown) => { console.error('PointerCAD drawing refresh cleanup', error); });
      } else if (detached || latest === null) {
        void release().catch(() => { /* Worker shutdown disposes its ownership. */ });
      }
    }
  }
  const resolveCandidate: CandidateProjection = (document, stillCurrent) =>
    runCandidate(stillCurrent, () => resolveDrawing(document, kernel));
  const derivedRepair = projectDerivedDrawing(prepareDrawingSource, kernel, runCandidate);
  projectCandidate = resolveCandidate;
  const unsubscribe = useAppStore.subscribe((next, previous) => {
    if (next.drawing !== previous.drawing || next.drawingSources !== previous.drawingSources
      || next.drawingImportedShapes !== previous.drawingImportedShapes || next.activeDocumentId !== previous.activeDocumentId) enqueue();
  });
  enqueue();
  return () => {
    detached = true; latest = null; queued = null; unsubscribe();
    if (projectCandidate === resolveCandidate) projectCandidate = null;
    derivedRepair.detach();
    if (!running) void release().catch(() => { /* Worker終了時は所有先も破棄される。 */ });
  };
}
