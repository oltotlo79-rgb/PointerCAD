import { IO_LIMITS, readPcadFile } from '@pointercad/io';
import type { MaterialComparisonResult, PartRecomputeResult } from '@pointercad/model';
import { DEFINITION_DIFF_MAX_FILE_BYTES } from './definitionDiffProtocol.js';
import { createMaterialDiffSession, type MaterialDiffSession } from './materialDiffSession.js';
import { partReadFailureMessage } from './partReadFailureText.js';
import { failureMessage } from '../i18n/failureMessage.js';
import { t } from '../i18n/t.js';
import { partErrorMessage } from '../solid/surfaceBodyFailureText.js';

export type MaterialDiffPhase = 'before' | 'after' | 'compare';
const MATERIAL_DIFF_TIMEOUT_MS = 180_000;
const MATERIAL_DIFF_GENERATION = 1;
const limits = { ...IO_LIMITS, archiveCompressedBytes: DEFINITION_DIFF_MAX_FILE_BYTES,
  archiveEntryExpandedBytes: 32 * 1024 * 1024, archiveTotalExpandedBytes: 64 * 1024 * 1024 };
type Failed = Extract<MaterialComparisonResult, { kind: 'failed' }>;
interface Fault {
  readonly stage: string;
  readonly cause: unknown;
}

function failure(key: NonNullable<Failed['text']>['key']): Failed {
  return { kind: 'failed', message: t(key), text: { key, parameters: {} } };
}

export function materialDiffResultMessage(outcome: MaterialComparisonResult): { text: string; error: boolean } | null {
  if (outcome.kind === 'compared') return null;
  if (outcome.kind === 'cancelled') return { text: t('materialDiff.cancelled'), error: false };
  return { text: outcome.text === undefined ? outcome.message : failureMessage(outcome.text), error: true };
}

function read(bytes: Uint8Array) {
  const result = readPcadFile(bytes, { limits });
  if (!result.ok) return { kind: 'failed' as const, message: partReadFailureMessage(result.error) };
  if (result.kind !== 'part') return failure('materialDiff.requiresPart');
  return result;
}
function keysOf(result: PartRecomputeResult, resolvedKeys: ReadonlyMap<string, string>): { keys: readonly string[] } | Failed {
  if (result.generation !== MATERIAL_DIFF_GENERATION) return failure('materialDiff.expired');
  if (result.errors.length > 0) return { kind: 'failed', message: partErrorMessage(result.errors[0]) };
  const keys: string[] = [];
  for (const body of result.bodies) {
    if (!body.isValid || body.bodyKind !== 'solid') return failure('materialDiff.requiresSolid');
    const key = resolvedKeys.get(body.featureId);
    if (key === undefined) return failure('materialDiff.missingBody');
    keys.push(key);
  }
  return { keys };
}

/** 独立した2所有者で保存内容を再計算する。途中結果・失敗を「形の一致」にしない。 */
export function runMaterialDiff(beforeBytes: Uint8Array, afterBytes: Uint8Array, signal: AbortSignal,
  onPhase: (phase: MaterialDiffPhase) => void,
  createSession: () => MaterialDiffSession = createMaterialDiffSession,
): Promise<MaterialComparisonResult> {
  if (signal.aborted) return Promise.resolve({ kind: 'cancelled' });
  return new Promise(resolve => {
    let settled = false, creatingSession = false, session: MaterialDiffSession | undefined;
    const started = performance.now();
    const finish = (result: MaterialComparisonResult, primaryFault?: Fault): void => {
      if (settled) return;
      settled = true; clearTimeout(timeout); signal.removeEventListener('abort', abort);
      const faults = primaryFault === undefined ? [] : [primaryFault];
      try { session?.dispose(); }
      catch (cause) { faults.push({ stage: 'dispose session', cause }); }
      if (faults.length > 0) {
        console.error('PointerCAD material comparison session', result.kind === 'failed' ? result.message : result.kind, faults);
        result = failure('assembly.error.internal');
      }
      resolve(result);
    };
    const abort = (): void => { if (!creatingSession) finish({ kind: 'cancelled' }); };
    const timeout = setTimeout(() => finish(failure('materialDiff.timeout')), MATERIAL_DIFF_TIMEOUT_MS);
    signal.addEventListener('abort', abort, { once: true });
    const cancelled = (): boolean => settled || signal.aborted;
    const checkpoint = (): boolean => {
      if (cancelled()) { abort(); return false; }
      if (performance.now() - started >= MATERIAL_DIFF_TIMEOUT_MS) {
        finish(failure('materialDiff.timeout')); return false;
      }
      return true;
    };
    async function run(): Promise<void> {
      let stage = 'read before';
      try {
        if (!checkpoint()) return;
        onPhase('before'); const before = read(beforeBytes);
        if (!checkpoint()) return;
        if (before.kind === 'failed') { finish(before); return; }
        stage = 'create session';
        let owned: MaterialDiffSession;
        // A synchronous abort from the factory must wait until its owner can be disposed.
        creatingSession = true;
        try { owned = createSession(); session = owned; }
        finally { creatingSession = false; }
        if (!checkpoint()) return;
        stage = 'recompute before';
        const previousKeys = new Map<string, string>();
        const previous = await owned.compute(before.document, { partId: 'comparison:before', generation: MATERIAL_DIFF_GENERATION,
          importedShapes: before.attachments.shapes, shouldCancel: cancelled,
          onResolved: resolved => { for (const step of resolved.steps) previousKeys.set(step.featureId, step.key); } });
        if (!checkpoint()) return;
        if (previous.cancelled) { abort(); return; }
        const beforeKeys = keysOf(previous, previousKeys);
        if (!('keys' in beforeKeys)) { finish(beforeKeys); return; }
        stage = 'read after';
        onPhase('after'); const after = read(afterBytes);
        if (!checkpoint()) return;
        if (after.kind === 'failed') { finish(after); return; }
        stage = 'recompute after';
        const nextKeys = new Map<string, string>();
        const next = await owned.compute(after.document, { partId: 'comparison:after', generation: MATERIAL_DIFF_GENERATION,
          importedShapes: after.attachments.shapes, shouldCancel: cancelled,
          onResolved: resolved => { for (const step of resolved.steps) nextKeys.set(step.featureId, step.key); } });
        if (!checkpoint()) return;
        if (next.cancelled) { abort(); return; }
        const afterKeys = keysOf(next, nextKeys);
        if (!('keys' in afterKeys)) { finish(afterKeys); return; }
        stage = 'compare';
        onPhase('compare');
        if (!checkpoint()) return;
        const result = await owned.compare(beforeKeys.keys, afterKeys.keys, cancelled);
        if (checkpoint()) finish(result);
      } catch (cause) {
        finish(failure('assembly.error.internal'), { stage, cause });
      }
    }
    void run();
  });
}
