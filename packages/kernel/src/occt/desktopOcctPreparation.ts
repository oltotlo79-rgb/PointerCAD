/**
 * The Desktop renderer's OCCT preparation request and the parent-fetch diagnostics, without Vite's `?url` assets.
 *
 * The parent broker imports this statically, so the one preparation IPC can leave in the same task as the first
 * OCCT-requiring Worker request instead of after the parent's next free turn. Main still owns every verification
 * and keeps its lazy order: nothing here runs before that first request.
 */

declare const __PCAD_DESKTOP_OCCT_IDENTITY__: unknown;

export interface OcctDiagnosticTime {
  readonly atEpochMs: number;
  readonly atPerformanceMs: number;
}

export type OcctDiagnosticObserver = (phase: string, time?: OcctDiagnosticTime) => void;

export function diagnosticObserver(owner: 'parent-fetch' | 'worker'): OcctDiagnosticObserver {
  const started = performance.now(), instanceId = crypto.randomUUID();
  return (phase, time) => {
    if (import.meta.env.VITE_PCAD_E2E === '1') console.debug('[pcad:kernel-startup]', JSON.stringify({
      owner, instanceId, phase, atEpochMs: time?.atEpochMs ?? Date.now(), timeOrigin: performance.timeOrigin,
      elapsedMs: (time?.atPerformanceMs ?? performance.now()) - started,
    }));
  };
}

export function desktopIdentity(): { readonly sha256: string; readonly byteLength: number } | undefined {
  if (typeof __PCAD_DESKTOP_OCCT_IDENTITY__ === 'undefined') return undefined;
  const value = __PCAD_DESKTOP_OCCT_IDENTITY__;
  if (typeof value !== 'object' || value === null || !('sha256' in value) ||
      !('byteLength' in value) || typeof value.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(value.sha256) || typeof value.byteLength !== 'number' ||
      !Number.isSafeInteger(value.byteLength) || value.byteLength <= 0 || value.byteLength > 64 * 1024 * 1024) {
    throw new Error('Desktop OCCT build identity is invalid.');
  }
  return { sha256: value.sha256, byteLength: value.byteLength };
}

export function isDesktopOcctBridge(value: unknown): value is { prepareOcctTransport: () => unknown } {
  return typeof value === 'object' && value !== null &&
    'prepareOcctTransport' in value && typeof value.prepareOcctTransport === 'function';
}

/** A preparation request already sent, with the parent-fetch observer that recorded its fetch-start. */
export interface StartedDesktopOcctPreparation {
  readonly observe: (phase: string) => void;
  readonly preparation: Promise<unknown>;
}

/**
 * Sends the no-argument preparation request now, when every precondition of the normal Desktop fetch already holds
 * (app: document, valid build identity, the preload bridge, not aborted). Otherwise it sends nothing and returns
 * undefined, and the normal fetch checks and reports exactly as before. The reply is validated only by that fetch.
 */
export function startDesktopOcctPreparation(signal?: AbortSignal): StartedDesktopOcctPreparation | undefined {
  if (typeof window === 'undefined' || location.protocol !== 'app:' || signal?.aborted === true) return undefined;
  let identity: ReturnType<typeof desktopIdentity>;
  try { identity = desktopIdentity(); } catch { return undefined; }
  const bridge: unknown = 'pointercadDesktop' in window ? window.pointercadDesktop : undefined;
  if (identity === undefined || !isDesktopOcctBridge(bridge)) return undefined;
  // Preparation, cache reads and any cache fill belong to the original fetch interval.
  const observe = diagnosticObserver('parent-fetch');
  observe('fetch-start');
  let preparation: Promise<unknown>;
  try {
    preparation = Promise.resolve(bridge.prepareOcctTransport());
  } catch (error: unknown) {
    preparation = Promise.reject(error instanceof Error ? error : new Error('Desktop OCCT preparation failed.', { cause: error }));
  }
  // The normal fetch awaits it after its import; keep an earlier rejection observed until then.
  void preparation.catch(() => undefined);
  return { observe, preparation };
}
