import { createDecodedOcctSlotResponse, verifyOcctDecodedResponse, type VerifiedOcctResponse } from './compiledOcctModule.js';
import { desktopIdentity } from './desktopOcctPreparation.js';
import type { OcctDiagnosticObserver, OcctDiagnosticTime } from './desktopOcctPreparation.js';
import type { OcctAssetManifestStream } from './occtAssetManifest.js';

// One replaceable response per deployment scope, within the approved expanded OCCT storage budget.
const CACHE_NAME = 'pointercad-web-occt-decoded-v1';
const MAX_STORED_BYTES = 20_573_524;
const ASSET_HEADER = 'X-PointerCAD-OCCT-Asset';
const REVISION_HEADER = 'X-PointerCAD-OCCT-Revision';
const OFFLINE_SLOT_MESSAGE = 'pointercad-offline-occt-slot/1';
const PERMIT_WAIT_MS = 150;
const OFFLINE_FILL_LIFETIME_MS = 60_000;
const OFFLINE_PREPARATION_LOCK = 'pointercad-offline-preparation-v1';
const PREPARED_EDITION_PREFIX = 'pointercad-offline-edition-v1-';
const SLOT_REVISION = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const pendingWrites = new WeakMap<VerifiedOcctResponse, (signal: AbortSignal) => Promise<void>>();

interface WebOcctSolidVisit {
  readonly usedBefore: boolean;
  record(): void;
}

const SOLID_USE_MARKER = 'created';
let solidVisit: WebOcctSolidVisit | null | undefined;

function readSolidVisit(): WebOcctSolidVisit | null {
  try {
    if (typeof window === 'undefined' || !import.meta.env?.PROD || window.top !== window ||
        !['http:', 'https:'].includes(location.protocol) || 'pointercadDesktop' in window ||
        desktopIdentity() !== undefined) return null;
    const manifest = new URL(`${import.meta.env.BASE_URL}occt/manifest.json`, location.href);
    if (manifest.origin !== location.origin) return null;
    const key = `pointercad-web-solid-use-v1:${manifest.pathname}`;
    const storage = window.localStorage;
    const usedBefore = storage.getItem(key) === SOLID_USE_MARKER;
    let recorded = usedBefore;
    return {
      usedBefore,
      record() {
        if (recorded) return;
        try { storage.setItem(key, SOLID_USE_MARKER); recorded = true; }
        catch { /* A denied or full store cannot affect the committed geometry. */ }
      },
    };
  } catch { return null; }
}

/** One immutable read per page lifetime, before this visit can commit a solid. */
export function webOcctSolidVisit(): WebOcctSolidVisit | null {
  if (solidVisit === undefined) solidVisit = readSolidVisit();
  return solidVisit;
}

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

type CacheExpectation = Parameters<typeof verifyOcctDecodedResponse>[1];

function slotGeneration(stream: OcctAssetManifestStream, expected: CacheExpectation): string {
  return [stream.file, stream.transportSha256, stream.transportByteLength, expected.sha256, expected.byteLength].join(':');
}

async function verifyStoredOcct(stored: Response, expected: CacheExpectation, source: 'storage' | 'offline-slot',
  current: () => boolean, observe: OcctDiagnosticObserver, signal?: AbortSignal): Promise<VerifiedOcctResponse | undefined> {
  // Publish timing only for the accepted acquisition. The main interval includes failed optional reads.
  const timing: { phase: string; time: OcctDiagnosticTime }[] = [];
  const record = (phase: string): void => {
    if (import.meta.env.VITE_PCAD_E2E === '1') {
      timing.push({ phase, time: { atEpochMs: Date.now(), atPerformanceMs: performance.now() } });
    }
  };
  record('response-headers');
  const verified = await verifyOcctDecodedResponse(stored, expected, source, signal, record);
  signal?.throwIfAborted();
  if (!current()) return undefined;
  for (const { phase, time } of timing) observe(phase, time);
  return verified;
}

interface OfflineSlotRequest {
  readonly container: ServiceWorkerContainer;
  readonly controller: ServiceWorker;
  readonly edition: string;
}

const geometryApplied = new EventTarget();
type PermitDecision = 'granted' | 'denied' | 'invalid-reply' | 'timeout' | 'cancelled' | 'controller-changed' | 'unavailable';

function slotIdentity(stream: OcctAssetManifestStream, expected: CacheExpectation): string {
  return [expected.sha256, expected.byteLength, stream.transportSha256, stream.transportByteLength].join(':');
}

function observeOfflineSlot(owner: OfflineSlotRequest, expected: CacheExpectation, stream: OcctAssetManifestStream,
  stage: 'lookup' | 'read-permit' | 'write-permit' | 'fill', outcome: string, revision?: string): void {
  if (import.meta.env.VITE_PCAD_E2E !== '1') return;
  try {
    console.debug('[pcad:occt-offline-slot]', JSON.stringify({
      format: OFFLINE_SLOT_MESSAGE, edition: owner.edition, assetUrl: expected.url, identity: slotIdentity(stream, expected),
      controller: owner.controller.scriptURL, stage, outcome, revision, atEpochMs: Date.now(),
    }));
  } catch { /* Observing an optional route cannot change it. */ }
}
let firstGeometryApplied = false;

/** Called after the editor adopts a successful whole-part result with actual geometry. */
export function noteWebOcctGeometryApplied(): void {
  if (firstGeometryApplied) return;
  firstGeometryApplied = true;
  geometryApplied.dispatchEvent(new Event('ready'));
}

function afterGeometryPaint(signal: AbortSignal, remainingMs: number): Promise<boolean> {
  if (signal.aborted || remainingMs <= 0) return Promise.resolve(false);
  return new Promise(resolve => {
    let frame: number | undefined;
    let afterPaint: ReturnType<typeof setTimeout> | undefined;
    function finish(painted: boolean): void {
      geometryApplied.removeEventListener('ready', schedule);
      signal.removeEventListener('abort', abort);
      clearTimeout(expiry);
      clearTimeout(afterPaint);
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      resolve(painted);
    }
    const abort = (): void => finish(false);
    const schedule = (): void => {
      // Run outside the render callback, after the result has had a frame to paint.
      frame = window.requestAnimationFrame(() => { afterPaint = setTimeout(() => finish(true), 0); });
    };
    const expiry = setTimeout(abort, remainingMs);
    signal.addEventListener('abort', abort, { once: true });
    if (firstGeometryApplied) schedule();
    else geometryApplied.addEventListener('ready', schedule, { once: true });
  });
}

/** The manifest advertisement identifies the edition to compare. Only this controller can grant use. */
async function requestSlotPermit(owner: OfflineSlotRequest, stream: OcctAssetManifestStream,
  expected: CacheExpectation, signal?: AbortSignal): Promise<PermitDecision> {
  const channel = new MessageChannel();
  const { edition } = owner;
  const { url: assetUrl } = expected;
  const identity = slotIdentity(stream, expected);
  const request = { format: OFFLINE_SLOT_MESSAGE, edition, assetUrl, identity };
  const deadline = performance.now() + PERMIT_WAIT_MS;
  let onAbort: () => void = () => undefined;
  let onControllerChange: () => void = () => undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<PermitDecision>(resolve => {
      onAbort = () => resolve('cancelled');
      onControllerChange = () => resolve('controller-changed');
      channel.port1.onmessage = (event: MessageEvent<unknown>) => {
        if (performance.now() >= deadline) { resolve('timeout'); return; }
        if (signal?.aborted) { onAbort(); return; }
        if (owner.container.controller !== owner.controller) { onControllerChange(); return; }
        const value = event.data;
        if (value === null) { resolve('denied'); return; }
        const matches = typeof value === 'object'
          && 'format' in value && value.format === request.format && 'edition' in value && value.edition === edition
          && 'assetUrl' in value && value.assetUrl === assetUrl && 'identity' in value && value.identity === identity;
        resolve(matches ? 'granted' : 'invalid-reply');
      };
      channel.port1.onmessageerror = () => resolve('invalid-reply');
      signal?.addEventListener('abort', onAbort, { once: true });
      owner.container.addEventListener('controllerchange', onControllerChange, { once: true });
      timer = setTimeout(() => resolve('timeout'), PERMIT_WAIT_MS);
      if (signal?.aborted) onAbort();
      else if (owner.container.controller !== owner.controller) onControllerChange();
      else owner.controller.postMessage(request, [channel.port2]);
    });
  } catch {
    return 'unavailable';
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    owner.container.removeEventListener('controllerchange', onControllerChange);
    channel.port1.close();
    channel.port2.close();
  }
}

interface OfflineSlotFill {
  readonly key: string;
  readonly owner: OfflineSlotRequest;
  readonly stream: OcctAssetManifestStream;
  readonly expected: CacheExpectation;
  readonly revision: string | null | undefined;
  readonly expiresAt: number;
}

async function fillOfflineSlot(slot: OfflineSlotFill, verified: VerifiedOcctResponse, signal: AbortSignal): Promise<void> {
  const { key, owner, stream, expected, revision, expiresAt } = slot;
  const pageLifetime = new AbortController();
  const lifetime = pageLifetime.signal;
  const abort = (): void => pageLifetime.abort();
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  const current = (): boolean => !lifetime.aborted && performance.now() < expiresAt
    && owner.container.controller === owner.controller && document.visibilityState === 'visible';
  const announce = (outcome: string, publishedRevision?: string): void =>
    observeOfflineSlot(owner, expected, stream, 'fill', outcome, publishedRevision);
  let putting = false;
  let closed = false;
  const pagehide = (): void => {
    closed = true;
    announce(putting ? 'pagehide-during-put' : 'skipped-pagehide');
    pageLifetime.abort();
  };
  window.addEventListener('pagehide', pagehide, { once: true });
  announce('pending');
  try {
    if (!await afterGeometryPaint(lifetime, expiresAt - performance.now()) || !current()) {
      if (!closed) announce(signal.aborted ? 'cancelled'
        : owner.container.controller !== owner.controller ? 'controller-changed'
        : document.visibilityState !== 'visible' ? 'skipped-hidden' : 'expired');
      return;
    }
    announce('geometry-frame');
    const permit = await requestSlotPermit(owner, stream, expected, lifetime);
    observeOfflineSlot(owner, expected, stream, 'write-permit', permit);
    if (permit !== 'granted' || !current()) {
      if (!closed) announce(document.visibilityState !== 'visible' && !signal.aborted
        && owner.container.controller === owner.controller ? 'skipped-hidden' : 'skipped-after-permit');
      return;
    }
    const storage = globalThis.caches;
    // Do not let a pinned old page replace the slot after preparation of a newer edition.
    const committed = await navigator.locks.request(OFFLINE_PREPARATION_LOCK, { ifAvailable: true }, async preparation => {
      if (preparation === null || !current()) return false;
      const names = await storage.keys();
      if (names.reverse().find(name => name.startsWith(PREPARED_EDITION_PREFIX)) !== owner.edition || !current()) return false;
      return navigator.locks.request(CACHE_NAME + ':' + key, { ifAvailable: true }, async lock => {
        if (lock === null || !current()) return false;
        const previous = await storage.match(key, { cacheName: CACHE_NAME });
        const currentRevision = previous?.headers.get(REVISION_HEADER);
        release(previous);
        if (currentRevision !== revision || !current()) return false;
        const cache = await storage.open(CACHE_NAME);
        if (!current()) return false;
        const published = crypto.randomUUID();
        const response = createDecodedOcctSlotResponse(verified, {
          'Content-Type': 'application/wasm',
          'Content-Length': String(verified.byteLength),
          [ASSET_HEADER]: slotGeneration(stream, expected),
          [REVISION_HEADER]: published,
        });
        putting = true;
        announce('put-start', published);
        await cache.put(key, response);
        announce('committed', published);
        return true;
      });
    });
    if (!committed && !closed) announce('skipped-before-put');
  } catch {
    announce('failed');
  } finally {
    window.removeEventListener('pagehide', pagehide);
    signal.removeEventListener('abort', abort);
  }
}

/** Read, or reserve an optional fill of, the same slot as the ordinary online path. */
export async function lookupOfflineWebOcctSlot(manifestUrl: string, stream: OcctAssetManifestStream, expected: CacheExpectation,
  owner: OfflineSlotRequest, observe: OcctDiagnosticObserver, signal?: AbortSignal): Promise<CacheLookup | undefined> {
  const announce = (outcome: string, revision?: string): void =>
    observeOfflineSlot(owner, expected, stream, 'lookup', outcome, revision);
  const current = (): boolean => owner.container.controller === owner.controller && !signal?.aborted;
  const recordInterrupted = (): void => announce(signal?.aborted ? 'cancelled' : 'controller-changed');
  try {
    if (!current()) { recordInterrupted(); return undefined; }
    if (expected.byteLength !== MAX_STORED_BYTES || typeof globalThis.caches === 'undefined' || navigator.locks === undefined) {
      announce('unavailable');
      return undefined;
    }
    const key = new URL('decoded-cache-v1/engine.wasm', manifestUrl).href;
    return await navigator.locks.request(CACHE_NAME + ':' + key, { mode: 'shared', ifAvailable: true }, async lock => {
      if (!current()) { recordInterrupted(); return undefined; }
      if (lock === null) { announce('busy'); return undefined; }
      const stored = await globalThis.caches.match(key, { cacheName: CACHE_NAME });
      try {
        if (!current()) { recordInterrupted(); return undefined; }
        const revision = stored?.headers.get(REVISION_HEADER);
        // An empty or unrelated slot only needs metadata. Do not hold up its canonical fetch for permission.
        if (stored === undefined) announce('empty');
        else if (typeof revision !== 'string' || !SLOT_REVISION.test(revision)
          || stored.headers.get(ASSET_HEADER) !== slotGeneration(stream, expected)) announce('stale');
        else {
          const permit = await requestSlotPermit(owner, stream, expected, signal);
          observeOfflineSlot(owner, expected, stream, 'read-permit', permit, revision);
          if (!current()) { recordInterrupted(); return undefined; }
          if (permit !== 'granted') { announce('permit-fallback', revision); return undefined; }
          const hit = await verifyStoredOcct(stored, expected, 'offline-slot', current, observe, signal).catch(() => undefined);
          if (!current()) { recordInterrupted(); return undefined; }
          if (hit !== undefined) {
            announce('hit', revision);
            return { verified: hit, remember: () => undefined };
          }
          announce('invalid-body', revision);
        }
        const slot = { key, owner, stream, expected, revision, expiresAt: performance.now() + OFFLINE_FILL_LIFETIME_MS };
        return { remember(verified: VerifiedOcctResponse) {
          pendingWrites.set(verified, lifetime => fillOfflineSlot(slot, verified, lifetime));
        } };
      } finally {
        release(stored);
      }
    });
  } catch {
    announce('unavailable');
    return undefined;
  }
}

export async function lookupWebOcctCache(
  manifestUrl: string,
  stream: OcctAssetManifestStream,
  expected: CacheExpectation,
  observe: OcctDiagnosticObserver,
  signal?: AbortSignal,
): Promise<CacheLookup | undefined> {
  if (expected.byteLength > MAX_STORED_BYTES) return undefined;
  let stored: Response | undefined;
  try {
    if (!canUseWebCache() || typeof globalThis.caches === 'undefined') return undefined;
    const storage = globalThis.caches;
    const key = new URL('decoded-cache-v1/engine.wasm', manifestUrl).href;
    const generation = slotGeneration(stream, expected);
    signal?.throwIfAborted();
    stored = await storage.match(key, { cacheName: CACHE_NAME });
    signal?.throwIfAborted();
    if (!canUseWebCache()) return undefined;
    const revision = stored?.headers.get(REVISION_HEADER);
    if (stored?.headers.get(ASSET_HEADER) === generation) {
      try {
        const verified = await verifyStoredOcct(stored, expected, 'storage', canUseWebCache, observe, signal);
        return verified === undefined ? undefined : { verified, remember: () => undefined };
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
