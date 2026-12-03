import type { OfflineAssetManifest, OfflineAssetRecord } from '@pointercad/ui/offline-protocol';
import { offlineAssetRequestUrl } from './offlineNetwork.js';
import { inspectPreparedOfflineEdition, inspectPreparedOfflineNavigation, type OfflineReadStoragePort } from './offlineReady.js';
import { verifyOfflineAssetResponse, verifyOfflineOcctResponse } from './offlineTransfer.js';

export class OfflineServingError extends Error {
  constructor(readonly reason: 'route' | 'missing' | 'changed' | 'cancelled', options?: ErrorOptions) {
    super(`Prepared offline asset unavailable: ${reason}`, options);
    this.name = 'OfflineServingError';
  }
}
export interface PreparedOfflineResponder {
  readonly cacheName: string;
  readonly manifest: OfflineAssetManifest;
  respond(url: URL, signal: AbortSignal, decodedOcct?: boolean): Promise<Response>;
}

/** Verify the complete edition once at startup. Every later response still verifies its own bytes.
 * The responder has no network or write port: a missing old asset cannot become a newer one.
 */
export async function loadPreparedOfflineResponder(baseUrl: URL, cacheName: string,
  storage: OfflineReadStoragePort, signal: AbortSignal): Promise<PreparedOfflineResponder> {
  const ready = await inspectPreparedOfflineEdition(baseUrl, cacheName, storage, signal);
  return createPreparedOfflineResponder(baseUrl, storage, ready);
}

export async function loadPreparedOfflineNavigation(baseUrl: URL, cacheName: string, storage: OfflineReadStoragePort,
  signal: AbortSignal, navigation: URL): Promise<{ responder: PreparedOfflineResponder; response?: Response }> {
  const { ready, response } = await inspectPreparedOfflineNavigation(baseUrl, cacheName, storage, signal, navigation);
  return { responder: createPreparedOfflineResponder(baseUrl, storage, ready), response };
}

function createPreparedOfflineResponder(baseUrl: URL, storage: OfflineReadStoragePort,
  ready: Pick<PreparedOfflineResponder, 'cacheName' | 'manifest'>): PreparedOfflineResponder {
  const { cacheName } = ready;
  const routes = new Map<string, OfflineAssetRecord>();
  for (const asset of ready.manifest.assets) {
    routes.set(offlineAssetRequestUrl(baseUrl, asset.url).href, asset);
    routes.set(new URL(asset.url, baseUrl).href, asset);
  }
  return Object.freeze({ ...ready, respond: async (url: URL, requestSignal: AbortSignal, decodedOcct = false): Promise<Response> => {
    if (requestSignal.aborted) throw new OfflineServingError('cancelled');
    const asset = url.search === '' && url.hash === '' ? routes.get(url.href) : undefined;
    if (asset === undefined) throw new OfflineServingError('route');
    let response: Response | undefined;
    try {
      response = await storage.match(new URL(asset.url, baseUrl).href, { cacheName });
      requestSignal.throwIfAborted();
      if (response === undefined) throw new OfflineServingError('missing');
      if (decodedOcct && asset.transport !== undefined && asset.url.startsWith('occt/stream/')) {
        return await verifyOfflineOcctResponse(baseUrl, asset, response, requestSignal);
      }
      return await verifyOfflineAssetResponse(baseUrl, asset, response, requestSignal, () => undefined);
    } catch (error) {
      void response?.body?.cancel().catch(() => undefined);
      if (requestSignal.aborted) throw new OfflineServingError('cancelled', { cause: error });
      if (error instanceof OfflineServingError) throw error;
      throw new OfflineServingError('changed', { cause: error });
    }
  } });
}
