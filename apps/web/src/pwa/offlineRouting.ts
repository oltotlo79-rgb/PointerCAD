import { OFFLINE_CONTROL_FILES, OFFLINE_MANUAL_EDITION_QUERY, isPreparedOfflineCacheName } from '@pointercad/ui/offline-protocol';
import { bindOfflineClient, inheritOfflineClient, readOfflineClientBinding, OFFLINE_NETWORK_EDITION,
  OfflineBindingError, type OfflineBindingStorage, type OfflineClientBinding } from './offlineClientBindings.js';
import { OFFLINE_PREPARATION_HEADER, offlineAssetRequestUrl } from './offlineNetwork.js';
import { OFFLINE_CACHE_PREFIX } from './offlinePreparation.js';
import { loadPreparedOfflineNavigation, loadPreparedOfflineResponder, type PreparedOfflineResponder } from './offlineServing.js';

const OCCT_SLOT_HEADER = 'X-PointerCAD-OCCT-Slot';
export const OFFLINE_USAGE_LOCK = 'pointercad-offline-usage-v1';
export interface OfflineFetchInput {
  readonly request: Request;
  readonly clientId: string;
  readonly resultingClientId: string;
  /** Navigations have an empty clientId; the browser identifies the departing page here. */
  readonly replacesClientId?: string;
}
export interface OfflineRoutingOptions {
  readonly baseUrl: URL;
  readonly storage: OfflineBindingStorage & Pick<CacheStorage, 'keys'>;
  readonly locks: Pick<LockManager, 'request'>;
  readonly fetchResponse: typeof fetch;
}
interface ResponderEntry {
  readonly promise: Promise<PreparedOfflineResponder>;
  readonly controller?: AbortController;
  users: number;
  settled: boolean;
}

/** Route only app assets. Binding is committed before a document or its Worker can start.
 * There is deliberately no update of an existing client to another edition.
 */
export class OfflineRouter {
  private readonly responders = new Map<string, ResponderEntry>();
  private readonly base: URL;
  constructor(private readonly options: OfflineRoutingOptions) {
    this.base = new URL(options.baseUrl);
    offlineAssetRequestUrl(this.base, 'index.html');
  }

  /** The Service Worker supplies the authenticated message source, never a caller-supplied client ID. */
  async manualEdition(clientId: string): Promise<string | null> {
    const binding = await readOfflineClientBinding(this.base, clientId, this.options.storage);
    if (binding === undefined) throw new OfflineBindingError('missing');
    return binding.cacheName === OFFLINE_NETWORK_EDITION ? null : binding.cacheName;
  }

  /** Called only for the browser-supplied WindowClient on a private reply port. */
  async permitsOcctSlot(clientId: string, sourceUrl: URL, edition: string, assetUrl: string, identity: string): Promise<boolean> {
    const entryUrl = new URL('index.html', this.base);
    sourceUrl.hash = '';
    if (sourceUrl.href !== this.base.href && sourceUrl.href !== entryUrl.href) return false;
    const binding = await readOfflineClientBinding(this.base, clientId, this.options.storage);
    if (binding?.ownerClientId !== clientId || binding.cacheName !== edition
      || binding.cacheName === OFFLINE_NETWORK_EDITION) return false;
    // The normal route verified this responder. Optional permission must not start a second scan.
    const entry = this.responders.get(binding.cacheName);
    if (entry?.settled !== true) return false;
    const responder = await entry.promise;
    return responder.permitsOcctSlot(new URL(assetUrl), identity);
  }

  async respond(input: OfflineFetchInput): Promise<Response> {
    const { request } = input, url = new URL(request.url), signal = request.signal;
    if (url.origin !== this.base.origin || !url.pathname.startsWith(this.base.pathname) || request.method !== 'GET') {
      return this.options.fetchResponse(request);
    }
    // A currently open old page must download NEW preparation inputs from the network, not itself.
    if (request.headers.get(OFFLINE_PREPARATION_HEADER) === '1') {
      if (request.mode !== 'same-origin' || request.credentials !== 'omit' || request.redirect !== 'error'
        || request.cache !== 'no-store') throw new OfflineBindingError('invalid');
      return this.options.fetchResponse(request);
    }
    const localPath = url.pathname.slice(this.base.pathname.length);
    if (OFFLINE_CONTROL_FILES.includes(localPath)) {
      return this.options.fetchResponse(request, { cache: 'no-store', credentials: 'omit', redirect: 'error' });
    }
    if (request.mode === 'navigate') return this.navigate(input, url);
    if (request.destination === 'worker' || request.destination === 'sharedworker') {
      return this.options.locks.request(OFFLINE_USAGE_LOCK, { mode: 'exclusive' }, async () => {
        signal.throwIfAborted();
        const binding = await inheritOfflineClient(this.base, input.clientId, input.resultingClientId,
          this.options.storage, this.options.locks);
        return this.respondForBinding(binding, request);
      });
    }
    signal.throwIfAborted();
    const binding = await readOfflineClientBinding(this.base, input.clientId, this.options.storage);
    if (binding === undefined) throw new OfflineBindingError('missing');
    const response = this.respondForBinding(binding, request);
    if (binding.ownerClientId !== input.clientId || binding.cacheName === OFFLINE_NETWORK_EDITION
      || request.headers.get(OCCT_SLOT_HEADER) !== '1' || request.destination !== ''
      || request.mode !== 'same-origin' || request.redirect !== 'error'
      || url.href !== offlineAssetRequestUrl(this.base, 'occt/manifest.json').href) return response;
    return this.advertiseOcctSlot(await response, binding.cacheName);
  }

  private advertiseOcctSlot(response: Response, cacheName: string): Response {
    // The header advertises the protocol. Authority comes from the controller's private reply.
    const headers = new Headers(response.headers);
    headers.set(OCCT_SLOT_HEADER, cacheName);
    headers.set('Cache-Control', 'no-store');
    headers.delete('Content-Encoding');
    headers.delete('Content-Length');
    headers.delete('Transfer-Encoding');
    return new Response(response.body, { status: response.status, headers });
  }

  private async navigate(input: OfflineFetchInput, url: URL): Promise<Response> {
    return this.options.locks.request(OFFLINE_USAGE_LOCK, { mode: 'exclusive' }, async () => {
      input.request.signal.throwIfAborted();
      const localPath = url.pathname.slice(this.base.pathname.length);
      // A manual opened from an old app remains with that app; reopening the app selects a new edition.
      const manual = localPath === 'manual' || localPath.startsWith('manual/');
      const explicit = url.searchParams.get(OFFLINE_MANUAL_EDITION_QUERY);
      if (explicit !== null && (!manual || url.searchParams.size !== 1 || !isPreparedOfflineCacheName(explicit))) {
        throw new OfflineBindingError('invalid');
      }
      const previousId = input.clientId || input.replacesClientId || '';
      const parent = manual && previousId !== ''
        ? await readOfflineClientBinding(this.base, previousId, this.options.storage) : undefined;
      if (manual && previousId !== '' && parent === undefined) throw new OfflineBindingError('missing');
      if (explicit !== null && parent !== undefined && explicit !== parent.cacheName) throw new OfflineBindingError('conflict');
      const assetUrl = new URL(url);
      if (explicit !== null) assetUrl.searchParams.delete(OFFLINE_MANUAL_EDITION_QUERY);
      const inherited = explicit ?? parent?.cacheName;
      const selected = inherited === undefined ? await this.latestCompleteEdition(assetUrl, input.request.signal)
        : { cacheName: inherited };
      const binding = { clientId: input.resultingClientId, ownerClientId: input.resultingClientId, cacheName: selected.cacheName };
      // An explicit old edition must still exist and pass verification before a new reader is bound.
      const response = selected.response ?? await this.respondForBinding(binding, input.request, assetUrl);
      try {
        input.request.signal.throwIfAborted();
        await bindOfflineClient(this.base, binding, this.options.storage, this.options.locks);
        return response;
      } catch (error) {
        void response.body?.cancel().catch(() => undefined);
        throw error;
      }
    });
  }

  /** Cache names have insertion order. Preparation creates them serially and publishes the marker last.
   * A partial/broken newer cache cannot displace a complete older edition on a new navigation.
   */
  private async latestCompleteEdition(url: URL, signal: AbortSignal): Promise<{ cacheName: string; response?: Response }> {
    const names = await this.options.storage.keys();
    for (const name of names.reverse()) {
      if (!name.startsWith(OFFLINE_CACHE_PREFIX)) continue;
      signal.throwIfAborted();
      try {
        const { responder, response } = await loadPreparedOfflineNavigation(this.base, name, this.options.storage, signal, url);
        this.responders.set(name, { promise: Promise.resolve(responder), users: 0, settled: true });
        return { cacheName: name, response };
      } catch (error) {
        if (signal.aborted) throw error;
        // Keep the bytes for recovery; neither missing nor invalid storage is deleted here.
      }
    }
    return { cacheName: OFFLINE_NETWORK_EDITION };
  }

  private async respondForBinding(binding: OfflineClientBinding, request: Request, assetUrl = new URL(request.url)): Promise<Response> {
    request.signal.throwIfAborted();
    if (binding.cacheName === OFFLINE_NETWORK_EDITION) return this.options.fetchResponse(request);
    let entry = this.responders.get(binding.cacheName);
    if (entry === undefined) {
      const controller = new AbortController();
      const promise = loadPreparedOfflineResponder(this.base, binding.cacheName, this.options.storage, controller.signal);
      const created: ResponderEntry = { promise, controller, users: 0, settled: false };
      entry = created;
      this.responders.set(binding.cacheName, created);
      void promise.then(() => { created.settled = true; }, () => {
        created.settled = true;
        if (this.responders.get(binding.cacheName) === created) this.responders.delete(binding.cacheName);
      });
    }
    const owned = entry;
    owned.users += 1;
    let rejectCancelled: (reason: unknown) => void = () => undefined;
    const cancelled = new Promise<never>((_resolve, reject) => { rejectCancelled = reject; });
    const abort = (): void => { rejectCancelled(request.signal.reason); };
    request.signal.addEventListener('abort', abort, { once: true });
    let responder: PreparedOfflineResponder;
    try {
      request.signal.throwIfAborted();
      responder = await Promise.race([owned.promise, cancelled]);
    } finally {
      request.signal.removeEventListener('abort', abort);
      owned.users -= 1;
      if (owned.users === 0 && !owned.settled) {
        if (this.responders.get(binding.cacheName) === owned) this.responders.delete(binding.cacheName);
        owned.controller?.abort();
      }
    }
    const decodedOcct = request.destination === '' && request.mode === 'same-origin'
      && request.redirect === 'error' && request.headers.get('X-PointerCAD-OCCT-Decoded') === '1';
    const occt = decodedOcct ? { parentIdentity: request.headers.get('X-PointerCAD-OCCT-Identity') } : undefined;
    return responder.respond(assetUrl, request.signal, occt);
  }
}
