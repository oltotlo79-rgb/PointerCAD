import { verifyOcctDecodedResponse, type VerifiedOcctResponse } from './compiledOcctModule.js';
import type { OcctDiagnosticObserver, OcctDiagnosticTime } from './desktopOcctPreparation.js';
import type { OcctAssetManifestStream } from './occtAssetManifest.js';

// One replaceable response per deployment scope, within the approved expanded OCCT storage budget.
const CACHE_NAME = 'pointercad-web-occt-decoded-v1';
const MAX_STORED_BYTES = 20_573_524;
const ASSET_HEADER = 'X-PointerCAD-OCCT-Asset';
const REVISION_HEADER = 'X-PointerCAD-OCCT-Revision';
const pendingWrites = new WeakMap<VerifiedOcctResponse, (signal: AbortSignal) => Promise<void>>();

interface CacheLookup {
  readonly verified?: VerifiedOcctResponse;
  remember(verified: VerifiedOcctResponse): void;
}

function canUseWebCache(): boolean {
  return typeof window !== 'undefined' && typeof navigator !== 'undefined' && navigator.onLine
    && navigator.serviceWorker?.controller == null && navigator.locks !== undefined;
}

function release(response: Response | undefined): void {
  if (response !== undefined && !response.bodyUsed) void response.body?.cancel().catch(() => undefined);
}

export async function lookupWebOcctCache(
  manifestUrl: string,
  stream: OcctAssetManifestStream,
  expected: Parameters<typeof verifyOcctDecodedResponse>[1],
  observe: OcctDiagnosticObserver,
  signal?: AbortSignal,
): Promise<CacheLookup | undefined> {
  if (expected.byteLength > MAX_STORED_BYTES) return undefined;
  let stored: Response | undefined;
  try {
    if (!canUseWebCache() || typeof globalThis.caches === 'undefined') return undefined;
    const storage = globalThis.caches;
    const key = new URL('decoded-cache-v1/engine.wasm', manifestUrl).href;
    const generation = [stream.file, stream.transportSha256, stream.transportByteLength,
      expected.sha256, expected.byteLength].join(':');
    signal?.throwIfAborted();
    stored = await storage.match(key, { cacheName: CACHE_NAME });
    signal?.throwIfAborted();
    if (!canUseWebCache()) return undefined;
    const revision = stored?.headers.get(REVISION_HEADER);
    if (stored?.headers.get(ASSET_HEADER) === generation) {
      // A failed optional read falls back to one normal HTTP acquisition. Commit the actual timing
      // of the accepted acquisition only; the fetch interval already includes any failed cache work.
      const timing: { phase: string; time: OcctDiagnosticTime }[] = [];
      const record = (phase: string): void => {
        if (import.meta.env.VITE_PCAD_E2E === '1') {
          timing.push({ phase, time: { atEpochMs: Date.now(), atPerformanceMs: performance.now() } });
        }
      };
      try {
        record('response-headers');
        const verified = await verifyOcctDecodedResponse(stored, expected, 'storage', signal, record);
        signal?.throwIfAborted();
        if (!canUseWebCache()) return undefined;
        for (const { phase, time } of timing) observe(phase, time);
        return { verified, remember: () => undefined };
      } catch {
        signal?.throwIfAborted();
        // CacheStorage is only an optimization. The canonical response can replace damaged bytes.
      }
    }
    return { remember(verified) {
      pendingWrites.set(verified, async lifetime => {
        if (lifetime.aborted || !canUseWebCache()) return;
        await navigator.locks.request(CACHE_NAME + ':' + key, { ifAvailable: true }, async lock => {
          if (lock === null || lifetime.aborted || !canUseWebCache()) return;
          const current = await storage.match(key, { cacheName: CACHE_NAME });
          const currentRevision = current?.headers.get(REVISION_HEADER);
          release(current);
          // A different tab has filled/replaced the slot since this request checked it.
          if (currentRevision !== revision || lifetime.aborted || !canUseWebCache()) return;
          const cache = await storage.open(CACHE_NAME);
          if (lifetime.aborted || !canUseWebCache()) return;
          await cache.put(key, new Response(verified.bytes, { headers: {
            'Content-Type': 'application/wasm',
            'Content-Length': String(verified.byteLength),
            [ASSET_HEADER]: generation,
            [REVISION_HEADER]: crypto.randomUUID(),
          } }));
        });
      });
    } };
  } catch {
    signal?.throwIfAborted();
    return undefined;
  } finally {
    release(stored);
  }
}

/** Transfer the optional fill to the broker, which waits for successful Worker initialization. */
export function takeWebOcctCacheWrite(verified: VerifiedOcctResponse, signal: AbortSignal): (() => Promise<void>) | undefined {
  const write = pendingWrites.get(verified);
  if (write === undefined) return undefined;
  pendingWrites.delete(verified);
  return () => signal.aborted ? Promise.resolve() : write(signal).catch(() => undefined);
}
