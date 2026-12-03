import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { compileVerifiedOcctResponse } from './compiledOcctModule.js';
import { fetchVerifiedOcctForBroker, loadLegacyOcct, loadManifestOcct, loadOcctForBrowser, type OcctModuleOptions } from './loadOcct.browser.js';
import type { OcctAssetManifest } from './occtAssetManifest.js';
import { noteWebOcctGeometryApplied, takeWebOcctCacheWrite } from './webOcctCache.js';
import { desktopOcctTransportOrigin, desktopOcctTransportUrl } from './desktopOcctTransportContract.js';

// Native WASM: answer() = 42.
const wasm = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 127,
  3, 2, 1, 0, 7, 10, 1, 6, 97, 110, 115, 119, 101, 114, 0, 0,
  10, 6, 1, 4, 0, 65, 42, 11,
]);
const manifestUrl = 'https://pointercad.example/occt/manifest.json';
const assetUrl = 'https://pointercad.example/occt/native.bin';
it('shares an in-flight browser load but releases its rejection for the next explicit call', async () => {
  const refuse = vi.fn((): Promise<WebAssembly.Module> => Promise.reject(new Error('unavailable module offer')));
  const first = loadOcctForBrowser(refuse);
  expect(loadOcctForBrowser(refuse)).toBe(first);
  await expect(first).rejects.toBeDefined();
  expect(refuse).toHaveBeenCalledTimes(1);
  const retry = loadOcctForBrowser(refuse);
  expect(retry).not.toBe(first);
  expect(loadOcctForBrowser(refuse)).toBe(retry);
  await expect(retry).rejects.toBeDefined();
  expect(refuse).toHaveBeenCalledTimes(2);
  // This verifies cache lifetime only, not native instantiation; broker tests verify real WASM bytes.
});
const streamUrl = `https://pointercad.example/occt/stream/opencascade.full-${sha256(wasm)}.wasm`;

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function manifest(bytes: Uint8Array = wasm, compressedLength = 1): OcctAssetManifest {
  return {
    compression: 'gzip',
    sha256: sha256(bytes),
    byteLength: bytes.byteLength,
    parts: [{ order: 0, file: 'native.bin', byteLength: compressedLength }],
  };
}

function streamingManifest(bytes: Uint8Array = wasm): OcctAssetManifest {
  const compressed = gzipSync(bytes);
  const legacy = manifest(bytes, compressed.byteLength);
  return {
    ...legacy,
    stream: {
      file: `stream/opencascade.full-${legacy.sha256}.wasm`,
      compression: 'gzip',
      transportByteLength: compressed.byteLength,
      transportSha256: sha256(compressed),
      decodedByteLength: bytes.byteLength,
      decodedSha256: legacy.sha256,
    },
  };
}

function asset(bytes: Uint8Array, headers: HeadersInit, status = 200, url = assetUrl): Response {
  // Node Buffer#slice may expose its larger slab via .buffer; copy exact bytes.
  const response = new Response(Uint8Array.from(bytes).buffer, { headers, status });
  Object.defineProperty(response, 'url', { value: url });
  return response;
}

function result(instance: WebAssembly.Instance): unknown {
  const exported = instance.exports.answer;
  if (typeof exported !== 'function') throw new Error('native fixture lost answer');
  return Reflect.apply(exported, undefined, []);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});


/** The regular loader only opens the production-sized slot. Use real length/SHA and private ports. */
function offlineSlotFixture() {
  const bytes = new Uint8Array(20_573_524);
  bytes.set(wasm);
  const manifest = streamingManifest(bytes);
  const stream = manifest.stream;
  if (stream === undefined) throw new Error('missing slot fixture stream');
  const url = new URL(stream.file, manifestUrl).href;
  const edition = 'pointercad-offline-edition-v1-' + 'a'.repeat(64) + '-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const identity = [stream.decodedSha256, stream.decodedByteLength, stream.transportSha256, stream.transportByteLength].join(':');
  const permit = { format: 'pointercad-offline-occt-slot/1', edition, assetUrl: url, identity };
  const slotAssetHeader: string = [
    stream.file,
    stream.transportSha256,
    stream.transportByteLength,
    stream.decodedSha256,
    stream.decodedByteLength,
  ].join(':');
  const revision = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';
  const key = new URL('decoded-cache-v1/engine.wasm', manifestUrl).href;
  const frame = vi.fn<(callback: FrameRequestCallback) => number>(() => 1);
  const page = Object.assign(new EventTarget(), { requestAnimationFrame: frame, cancelAnimationFrame: vi.fn() });
  const doc = { visibilityState: 'visible' };
  let stored: Response | undefined;
  const put = vi.fn((storedKey: string, response: Response) => {
    expect(storedKey).toBe(key);
    stored = response;
    return Promise.resolve();
  });
  const storage = {
    match: vi.fn<CacheStorage['match']>((storedKey, options) => {
      expect(storedKey).toBe(key);
      expect(options?.cacheName).toBe('pointercad-web-occt-decoded-v1');
      return Promise.resolve(stored);
    }),
    open: () => Promise.resolve({ put }),
    keys: () => Promise.resolve([edition]),
  };
  const post = vi.fn((request: unknown, ports: MessagePort[]) => {
    expect(request).toEqual(permit);
    ports[0]?.postMessage(permit);
  });
  const controller = { scriptURL: 'https://pointercad.example/service-worker.js', postMessage: post };
  const sw = Object.assign(new EventTarget(), { controller });
  vi.stubEnv('DEV', false);
  vi.stubEnv('BASE_URL', '/');
  vi.stubGlobal('location', new URL('https://pointercad.example/'));
  vi.stubGlobal('window', Object.assign(page, { top: page }));
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', { onLine: false, serviceWorker: sw, locks: {
    request: (_name: string, _options: LockOptions, run: (lock: object) => Promise<unknown>) => run({}),
  } });
  vi.stubGlobal('caches', storage);
  const fetchMock = vi.fn((input: string | URL, options: RequestInit) => {
    const headers = new Headers(options.headers);
    if (String(input) === url) {
      expect(headers.get('X-PointerCAD-OCCT-Decoded')).toBe('1');
      expect(headers.get('X-PointerCAD-OCCT-Identity')).toBe(identity);
      return Promise.resolve(asset(bytes, {
        'Content-Type': 'application/wasm', 'X-PointerCAD-OCCT-Decoded': '1', 'X-PointerCAD-OCCT-Identity': identity,
      }, 200, url));
    }
    expect(new URL(input, location.href).href).toBe(manifestUrl);
    expect(headers.get('X-PointerCAD-OCCT-Slot')).toBe('1');
    const response = new Response(JSON.stringify(manifest), {
      headers: { 'Content-Type': 'application/json', 'X-PointerCAD-OCCT-Slot': edition },
    });
    Object.defineProperty(response, 'url', { value: manifestUrl });
    return Promise.resolve(response);
  });
  vi.stubGlobal('fetch', fetchMock);

  const pull = vi.fn();
  function seed(kind: 'valid' | 'corrupt' | 'stale') {
    const input = kind === 'corrupt' ? Uint8Array.from(bytes) : bytes;
    if (kind === 'corrupt') input[0] = 1;
    const streamBody = new ReadableStream<Uint8Array>({
      pull(target) { pull(); target.enqueue(input); target.close(); },
    }, { highWaterMark: 0 });
    stored = new Response(streamBody, { headers: {
      'Content-Type': 'application/wasm', 'Content-Length': String(bytes.byteLength),
      'X-PointerCAD-OCCT-Revision': revision,
      'X-PointerCAD-OCCT-Asset': kind === 'stale' ? 'old' : slotAssetHeader,
    } });
  }
  const load = async (signal?: AbortSignal) => {
    const verified = await fetchVerifiedOcctForBroker(signal, '');
    if (verified === undefined) throw new Error('missing verified offline OCCT');
    return verified;
  };
  return { bytes, stream, edition, permit, post, sw, controller, seed, pull, fetchMock, load, put, frame, page };
}

describe('browser OCCT loader paths', () => {
  it('prepares the no-argument desktop transport then verifies the genuine decoded HTTP response', async () => {
    const identity = { sha256: sha256(wasm), byteLength: wasm.byteLength };
    const url = desktopOcctTransportUrl(identity.sha256);
    vi.stubGlobal('location', new URL('app://pointercad/index.html'));
    vi.stubGlobal('__PCAD_DESKTOP_OCCT_IDENTITY__', identity);
    const order: string[] = [];
    const prepare = vi.fn(() => { order.push('prepare'); return Promise.resolve({ kind: 'http', url, ...identity }); });
    vi.stubGlobal('window', { pointercadDesktop: { prepareOcctTransport: prepare } });
    const original = asset(wasm, { 'Content-Type': 'application/wasm', 'Content-Encoding': 'gzip' }, 200, url);
    const fetchMock = vi.fn<(input: string | URL, options: RequestInit) => Promise<Response>>(() => {
      order.push('fetch');
      return Promise.resolve(original);
    });
    vi.stubGlobal('fetch', fetchMock);
    const lifetime = new AbortController();
    const verified = await fetchVerifiedOcctForBroker(lifetime.signal);
    if (verified === undefined) throw new Error('missing desktop HTTP verification');
    lifetime.abort();
    expect(fetchMock.mock.calls[0]?.[1].signal?.aborted).toBe(false);
    expect(verified.response).toBe(original);
    expect(result(await WebAssembly.instantiate(await compileVerifiedOcctResponse(verified)))).toBe(42);
    expect(order).toEqual(['prepare', 'fetch']);
    expect(prepare).toHaveBeenCalledWith();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retains the verified app path only for explicit port conflict', async () => {
    const direct = 'app://pointercad/assets/opencascade.full-fixture.wasm';
    vi.stubGlobal('location', new URL('app://pointercad/index.html'));
    vi.stubGlobal('__PCAD_DESKTOP_OCCT_IDENTITY__', { sha256: sha256(wasm), byteLength: wasm.byteLength });
    vi.stubGlobal('window', { pointercadDesktop: { prepareOcctTransport: () => Promise.resolve({ kind: 'direct', reason: 'port-unavailable' }) } });
    const original = asset(wasm, { 'Content-Type': 'application/wasm' }, 200, direct);
    const fetchMock = vi.fn<(input: string | URL, options: RequestInit) => Promise<Response>>((input) => {
      expect(String(input)).toBe(direct);
      return Promise.resolve(original);
    });
    vi.stubGlobal('fetch', fetchMock);
    const lifetime = new AbortController();
    const verified = await fetchVerifiedOcctForBroker(lifetime.signal, direct);
    if (verified === undefined) throw new Error('missing verified conflict fallback');
    lifetime.abort();
    expect(fetchMock.mock.calls[0]?.[1].signal?.aborted).toBe(false);
    expect(verified.response).toBe(original);
    expect(result(await WebAssembly.instantiate(await compileVerifiedOcctResponse(verified)))).toBe(42);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(direct);
  });

  it('never converts malformed IPC, denied preparation, or corrupt HTTP bytes into direct fallback', async () => {
    const identity = { sha256: sha256(wasm), byteLength: wasm.byteLength };
    const url = desktopOcctTransportUrl(identity.sha256);
    vi.stubGlobal('location', new URL('app://pointercad/index.html'));
    vi.stubGlobal('__PCAD_DESKTOP_OCCT_IDENTITY__', identity);
    const prepare = vi.fn<() => Promise<unknown>>(() => Promise.resolve({ kind: 'direct', reason: 'permission-denied' }));
    vi.stubGlobal('window', { pointercadDesktop: { prepareOcctTransport: prepare } });
    const fetchMock = vi.fn(() => Promise.resolve(asset(wasm, { 'Content-Type': 'application/wasm', 'Content-Encoding': 'gzip' }, 200, url)));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchVerifiedOcctForBroker()).rejects.toThrow('build identity');
    expect(fetchMock).not.toHaveBeenCalled();
    prepare.mockRejectedValueOnce(new Error('denied'));
    await expect(fetchVerifiedOcctForBroker()).rejects.toThrow('denied');
    expect(fetchMock).not.toHaveBeenCalled();
    prepare.mockResolvedValue({ kind: 'http', url, ...identity });
    const changed = wasm.slice(); changed[changed.length - 2] = 43;
    fetchMock.mockResolvedValue(asset(changed, { 'Content-Type': 'application/wasm', 'Content-Encoding': 'gzip' }, 200, url));
    await expect(fetchVerifiedOcctForBroker()).rejects.toThrow('SHA-256');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('accepts a launch-selected loopback origin only in automated-test builds', async () => {
    const identity = { sha256: sha256(wasm), byteLength: wasm.byteLength };
    const selected = desktopOcctTransportUrl(identity.sha256, desktopOcctTransportOrigin(50123));
    vi.stubGlobal('location', new URL('app://pointercad/index.html'));
    vi.stubGlobal('__PCAD_DESKTOP_OCCT_IDENTITY__', identity);
    const prepare = vi.fn<() => Promise<unknown>>(() => Promise.resolve({ kind: 'http', url: selected, ...identity }));
    vi.stubGlobal('window', { pointercadDesktop: { prepareOcctTransport: prepare } });
    const fetchMock = vi.fn((input: string | URL) => {
      expect(String(input)).toBe(selected);
      return Promise.resolve(asset(wasm, { 'Content-Type': 'application/wasm', 'Content-Encoding': 'gzip' }, 200, selected));
    });
    vi.stubGlobal('fetch', fetchMock);
    // Product build: a non-fixed port is a foreign listener and is never contacted.
    vi.stubEnv('VITE_PCAD_E2E', '0');
    await expect(fetchVerifiedOcctForBroker()).rejects.toThrow('build identity');
    expect(fetchMock).not.toHaveBeenCalled();
    vi.stubEnv('VITE_PCAD_E2E', '1');
    const verified = await fetchVerifiedOcctForBroker();
    if (verified === undefined) throw new Error('missing launch-selected HTTP verification');
    expect(result(await WebAssembly.instantiate(await compileVerifiedOcctResponse(verified)))).toBe(42);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // Test builds still reject other hosts, short or privileged ports, queries and altered identities before fetch.
    for (const url of [selected.replace('127.0.0.1', 'localhost'), `http://127.0.0.1:80/occt/${identity.sha256}.wasm`,
      `${selected}?x=1`, selected.replace(identity.sha256, 'b'.repeat(64))]) {
      prepare.mockResolvedValueOnce({ kind: 'http', url, ...identity });
      await expect(fetchVerifiedOcctForBroker()).rejects.toThrow('build identity');
    }
    prepare.mockResolvedValueOnce({ kind: 'http', url: `http://127.0.0.1:1023/occt/${identity.sha256}.wasm`, ...identity });
    await expect(fetchVerifiedOcctForBroker()).rejects.toThrow('origin is invalid');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // The same streamed SHA verification applies to the selected port.
    const changed = wasm.slice(); changed[changed.length - 2] = 43;
    fetchMock.mockResolvedValueOnce(asset(changed, { 'Content-Type': 'application/wasm', 'Content-Encoding': 'gzip' }, 200, selected));
    await expect(fetchVerifiedOcctForBroker()).rejects.toThrow('SHA-256');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('cancels pending preparation promptly and never fetches after a late IPC response', async () => {
    const identity = { sha256: sha256(wasm), byteLength: wasm.byteLength };
    vi.stubGlobal('location', new URL('app://pointercad/index.html'));
    vi.stubGlobal('__PCAD_DESKTOP_OCCT_IDENTITY__', identity);
    let release: (value: unknown) => void = () => undefined;
    const pending = new Promise<unknown>(resolve => { release = resolve; });
    vi.stubGlobal('window', { pointercadDesktop: { prepareOcctTransport: () => pending } });
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();
    const loading = fetchVerifiedOcctForBroker(controller.signal);
    controller.abort();
    await expect(loading).rejects.toMatchObject({ name: 'AbortError' });
    release({ kind: 'http', url: desktopOcctTransportUrl(identity.sha256), ...identity });
    await pending;
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('verifies and compiles the build-pinned app asset for the real parent broker', async () => {
    vi.stubGlobal('location', new URL('app://pointercad/index.html'));
    vi.stubGlobal('__PCAD_DESKTOP_OCCT_IDENTITY__', { sha256: sha256(wasm), byteLength: wasm.byteLength });
    const direct = 'app://pointercad/assets/opencascade.full-fixture.wasm';
    const fetchMock = vi.fn(() => Promise.resolve(asset(wasm, { 'Content-Type': 'application/wasm' }, 200, direct)));
    vi.stubGlobal('fetch', fetchMock);
    const verified = await fetchVerifiedOcctForBroker(undefined, direct);
    if (verified === undefined) throw new Error('app asset silently fell back');
    expect(result(await WebAssembly.instantiate(await compileVerifiedOcctResponse(verified)))).toBe(42);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never silently falls back from missing build identity, cross-host URLs, 404 or altered app bytes', async () => {
    vi.stubGlobal('location', new URL('app://pointercad/index.html'));
    const direct = 'app://pointercad/assets/opencascade.full-fixture.wasm';
    await expect(fetchVerifiedOcctForBroker(undefined, direct)).rejects.toThrow('identity is missing');
    vi.stubGlobal('__PCAD_DESKTOP_OCCT_IDENTITY__', { sha256: sha256(wasm), byteLength: wasm.byteLength });
    const fetchMock = vi.fn(() => Promise.resolve(asset(wasm, { 'Content-Type': 'application/wasm' }, 404, direct)));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchVerifiedOcctForBroker(undefined, direct.replace('pointercad', 'other'))).rejects.toThrow('URL');
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(fetchVerifiedOcctForBroker(undefined, direct)).rejects.toThrow('404');
    const changed = wasm.slice(); changed[changed.length - 2] = 43;
    fetchMock.mockImplementation(() => Promise.resolve(asset(changed, { 'Content-Type': 'application/wasm' }, 200, direct)));
    await expect(fetchVerifiedOcctForBroker(undefined, direct)).rejects.toThrow('SHA-256');
  });

  it('uses the bundled direct WASM path for a production HTTP Desktop renderer', async () => {
    vi.stubEnv('DEV', false);
    vi.stubGlobal('location', new URL('https://pointercad.example/app/'));
    const fetchMock = vi.fn(() => Promise.resolve(asset(wasm, {
      'Content-Type': 'text/html',
    }, 404, manifestUrl)));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchVerifiedOcctForBroker(undefined, '/assets/opencascade.full.wasm'))
      .resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('verifies the parent HTTP response and compiles it after document cancellation', async () => {
    vi.stubEnv('DEV', false);
    vi.stubEnv('BASE_URL', '/');
    vi.stubGlobal('location', new URL('https://pointercad.example/app/'));
    const headers = { 'Content-Type': 'application/wasm', 'Content-Encoding': 'gzip' };
    const original = asset(wasm, headers, 200, streamUrl);
    let delivered = original;
    const fetchMock = vi.fn<(input: string | URL, options: RequestInit) => Promise<Response>>((input) => {
      if (String(input).endsWith('/occt/manifest.json')) {
        const response = new Response(JSON.stringify(streamingManifest()), {
          headers: { 'Content-Type': 'application/json' },
        });
        Object.defineProperty(response, 'url', { value: manifestUrl });
        return Promise.resolve(response);
      }
      return Promise.resolve(delivered);
    });
    vi.stubGlobal('fetch', fetchMock);
    const lifetime = new AbortController();
    const verified = await fetchVerifiedOcctForBroker(lifetime.signal, '');
    if (verified === undefined) throw new Error('missing parent verification');
    const transfer = fetchMock.mock.calls[1]?.[1].signal;
    expect(transfer).not.toBe(lifetime.signal);
    expect(transfer?.aborted).toBe(false);
    expect(verified.response).toBe(original);
    expect(original.bodyUsed).toBe(false);

    const compile = vi.spyOn(WebAssembly, 'compileStreaming');
    const compiling = compileVerifiedOcctResponse(verified);
    lifetime.abort();
    const module = await compiling;
    expect(lifetime.signal.aborted).toBe(true);
    expect(transfer?.aborted).toBe(false);
    expect(compile).toHaveBeenCalledTimes(1);
    expect(compile).toHaveBeenCalledWith(original);
    expect(original.bodyUsed).toBe(true);
    expect(result(await WebAssembly.instantiate(module))).toBe(42);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const changed = wasm.slice();
    changed[changed.length - 2] = 43;
    delivered = asset(changed, headers, 200, streamUrl);
    await expect(fetchVerifiedOcctForBroker(undefined, '')).rejects.toThrow('SHA-256');
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[3]?.[1].signal?.aborted).toBe(true);
  });

  it('aborts the parent HTTP transfer while the verifier reads the body', async () => {
    vi.stubEnv('DEV', false);
    vi.stubEnv('BASE_URL', '/');
    vi.stubGlobal('location', new URL('https://pointercad.example/'));
    const lifetime = new AbortController();
    const pull = vi.fn(() => { lifetime.abort(); });
    const fetchMock = vi.fn((input: string | URL, options: RequestInit) => {
      if (new URL(input, location.href).href === manifestUrl) {
        const manifestResponse = new Response(JSON.stringify(streamingManifest()), {
          headers: { 'Content-Type': 'application/json' },
        });
        Object.defineProperty(manifestResponse, 'url', { value: manifestUrl });
        return Promise.resolve(manifestResponse);
      }
      expect(String(input)).toBe(streamUrl);
      const transfer = options.signal;
      if (transfer == null) throw new Error('missing HTTP transfer signal');
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          transfer.addEventListener('abort', () => { controller.error(transfer.reason); }, { once: true });
        },
        pull,
      }, { highWaterMark: 0 });
      const response = new Response(body, { headers: {
        'Content-Type': 'application/wasm', 'Content-Encoding': 'gzip',
      } });
      Object.defineProperty(response, 'url', { value: streamUrl });
      return Promise.resolve(response);
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchVerifiedOcctForBroker(AbortSignal.abort(), '')).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(fetchVerifiedOcctForBroker(lifetime.signal, '')).rejects.toMatchObject({ name: 'AbortError' });
    expect(pull).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const transfer = fetchMock.mock.calls[1]?.[1].signal;
    expect(transfer).not.toBe(lifetime.signal);
    expect(transfer?.aborted).toBe(true);
    expect(transfer?.reason).toBe(lifetime.signal.reason);
  });

  it('fails closed when the production parent cannot fetch its manifest', async () => {
    vi.stubEnv('DEV', false);
    vi.stubGlobal('location', new URL('https://pointercad.example/app/'));
    const fetchMock = vi.fn(() => Promise.resolve(asset(wasm, {
      'Content-Type': 'text/html',
    }, 404, manifestUrl)));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchVerifiedOcctForBroker(undefined, '')).rejects.toThrow('manifest が見つかりません');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed JSON in a production Web manifest without using direct WASM', async () => {
    vi.stubEnv('DEV', false);
    vi.stubGlobal('location', new URL('https://pointercad.example/app/'));
    const fetchMock = vi.fn(() => {
      const response = new Response('{', {
        headers: { 'Content-Type': 'application/json' },
      });
      Object.defineProperty(response, 'url', { value: manifestUrl });
      return Promise.resolve(response);
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchVerifiedOcctForBroker(undefined, '')).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fills one online slot after compile and re-verifies it on use, falling back for corruption and edition changes', async () => {
    vi.stubEnv('DEV', false);
    vi.stubEnv('BASE_URL', '/');
    vi.stubGlobal('location', new URL('https://pointercad.example/'));
    vi.stubGlobal('window', {});
    vi.stubGlobal('navigator', { onLine: true, locks: {
      request: (_name: string, _options: object, run: (lock: object) => Promise<void>) => run({}),
    } });
    let bytes = Uint8Array.from(wasm), stored: Response | undefined;
    const put = vi.fn((_key: string, response: Response) => { stored = response; return Promise.resolve(); });
    const match = vi.fn<(key: string, options: CacheQueryOptions) => Promise<Response | undefined>>(
      () => Promise.resolve(stored?.clone()));
    vi.stubGlobal('caches', { match, open: () => Promise.resolve({ put }) });
    const requestedUrls: string[] = [];
    vi.stubGlobal('fetch', (input: RequestInfo | URL): Promise<Response> => {
      // Fetch resolves the BASE_URL-relative manifest against the page; the stream arrives as an absolute URL.
      const requestedUrl = new URL(input instanceof Request ? input.url : input, location.href).href;
      requestedUrls.push(requestedUrl);
      const manifest = streamingManifest(bytes);
      if (requestedUrl === manifestUrl) {
        const response = new Response(JSON.stringify(manifest), { headers: { 'Content-Type': 'application/json' } });
        Object.defineProperty(response, 'url', { value: manifestUrl });
        return Promise.resolve(response);
      }
      const expectedStreamUrl = manifest.stream === undefined
        ? undefined : new URL(manifest.stream.file, manifestUrl).href;
      if (requestedUrl === expectedStreamUrl) {
        return Promise.resolve(asset(bytes, {
          'Content-Type': 'application/wasm', 'Content-Encoding': 'gzip',
        }, 200, expectedStreamUrl));
      }
      return Promise.reject(new Error(`Unexpected OCCT fetch URL: ${requestedUrl}`));
    });

    async function acquire(): Promise<NonNullable<Awaited<ReturnType<typeof fetchVerifiedOcctForBroker>>>> {
      const verified = await fetchVerifiedOcctForBroker(undefined, '');
      if (verified === undefined) throw new Error('expected the broker loader to verify OCCT');
      return verified;
    }
    const lifetime = new AbortController();
    const first = await acquire(), simultaneous = await acquire();
    expect(requestedUrls).toEqual([manifestUrl, streamUrl, manifestUrl, streamUrl]);
    expect(put).not.toHaveBeenCalled();
    expect(result(await WebAssembly.instantiate(await compileVerifiedOcctResponse(first)))).toBe(42);
    await takeWebOcctCacheWrite(first, lifetime.signal)?.();
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]?.[0]).toBe('https://pointercad.example/occt/decoded-cache-v1/engine.wasm');
    expect(match.mock.calls[0]?.[1]).toEqual({ cacheName: 'pointercad-web-occt-decoded-v1' });

    // The second tab saw the same empty slot but must not write after the first tab publishes.
    await compileVerifiedOcctResponse(simultaneous);
    await takeWebOcctCacheWrite(simultaneous, lifetime.signal)?.();
    expect(put).toHaveBeenCalledTimes(1);

    requestedUrls.length = 0;
    const hit = await acquire();
    expect(result(await WebAssembly.instantiate(await compileVerifiedOcctResponse(hit)))).toBe(42);
    expect(requestedUrls).toEqual([manifestUrl]);

    const headers = stored?.headers;
    if (headers === undefined) throw new Error('decoded cache fill missing');
    const altered = wasm.slice(); altered[altered.length - 2] = 43;
    stored = new Response(altered, { headers });
    requestedUrls.length = 0;
    const recovered = await acquire();
    expect(result(await WebAssembly.instantiate(await compileVerifiedOcctResponse(recovered)))).toBe(42);
    expect(requestedUrls).toEqual([manifestUrl, streamUrl]);
    put.mockRejectedValueOnce(new DOMException('quota', 'QuotaExceededError'));
    await takeWebOcctCacheWrite(recovered, lifetime.signal)?.();
    expect(put).toHaveBeenCalledTimes(2);

    bytes = altered;
    requestedUrls.length = 0;
    const next = await acquire();
    const nextStreamUrl = new URL(`stream/opencascade.full-${sha256(altered)}.wasm`, manifestUrl).href;
    expect(requestedUrls).toEqual([manifestUrl, nextStreamUrl]);
    expect(result(await WebAssembly.instantiate(await compileVerifiedOcctResponse(next)))).toBe(43);
    await takeWebOcctCacheWrite(next, lifetime.signal)?.();
    expect(put.mock.calls.map(([key]) => key)).toEqual(Array<string>(3)
      .fill('https://pointercad.example/occt/decoded-cache-v1/engine.wasm'));
  });

  it('consumes a controlled decoded response only after the normal manifest and complete byte checks', async () => {
    vi.stubEnv('DEV', false);
    vi.stubGlobal('location', new URL('https://pointercad.example/'));
    vi.stubGlobal('navigator', { onLine: false, serviceWorker: Object.assign(new EventTarget(), { controller: {} }) });
    const match = vi.fn();
    vi.stubGlobal('caches', { match });
    let body = Uint8Array.from(wasm);
    const fetchMock = vi.fn((input: string | URL, options: RequestInit) => {
      if (String(input) === streamUrl) {
        expect(new Headers(options.headers).get('X-PointerCAD-OCCT-Decoded')).toBe('1');
        return Promise.resolve(asset(body, {
          'Content-Type': 'application/wasm', 'Content-Length': String(body.byteLength), 'X-PointerCAD-OCCT-Decoded': '1',
        }, 200, streamUrl));
      }
      const response = new Response(JSON.stringify(streamingManifest()), { headers: { 'Content-Type': 'application/json' } });
      Object.defineProperty(response, 'url', { value: manifestUrl });
      return Promise.resolve(response);
    });
    vi.stubGlobal('fetch', fetchMock);
    const verified = await fetchVerifiedOcctForBroker(undefined, '');
    if (verified === undefined) throw new Error('controlled edition skipped the OCCT verifier');
    const compile = vi.spyOn(WebAssembly, 'compile');
    expect(result(await WebAssembly.instantiate(await compileVerifiedOcctResponse(verified)))).toBe(42);
    body = wasm.slice(); body[body.length - 2] = 43;
    await expect(fetchVerifiedOcctForBroker(undefined, '')).rejects.toThrow('SHA-256');
    expect(compile).toHaveBeenCalledTimes(1);
    expect(match).not.toHaveBeenCalled();
  });

  it('compiles a bound offline stream only after its whole body and identity match', async () => {
    vi.stubEnv('DEV', false);
    vi.stubGlobal('location', new URL('https://pointercad.example/'));
    const serviceWorker = Object.assign(new EventTarget(), { controller: {} });
    vi.stubGlobal('navigator', { onLine: false, serviceWorker });
    const match = vi.fn();
    vi.stubGlobal('caches', { match });
    const manifest = streamingManifest();
    const stream = manifest.stream;
    if (stream === undefined) throw new Error('missing fixture stream');
    const identity = [stream.decodedSha256, stream.decodedByteLength,
      stream.transportSha256, stream.transportByteLength].join(':');
    let preparedIdentity = identity, body = Uint8Array.from(wasm), switchController = false;
    const fetchMock = vi.fn((input: string | URL, options: RequestInit) => {
      if (String(input) === streamUrl) {
        const requested = new Headers(options.headers);
        expect(requested.get('X-PointerCAD-OCCT-Decoded')).toBe('1');
        expect(requested.get('X-PointerCAD-OCCT-Identity')).toBe(identity);
        if (switchController) serviceWorker.controller = {};
        return Promise.resolve(asset(body, {
          'Content-Type': 'application/wasm', 'X-PointerCAD-OCCT-Decoded': '1', 'X-PointerCAD-OCCT-Identity': preparedIdentity,
        }, 200, streamUrl));
      }
      const response = new Response(JSON.stringify(manifest), { headers: { 'Content-Type': 'application/json' } });
      Object.defineProperty(response, 'url', { value: manifestUrl });
      return Promise.resolve(response);
    });
    vi.stubGlobal('fetch', fetchMock);
    const verified = await fetchVerifiedOcctForBroker(undefined, '');
    if (verified === undefined) throw new Error('bound edition skipped the OCCT verifier');
    expect(result(await WebAssembly.instantiate(await compileVerifiedOcctResponse(verified)))).toBe(42);

    preparedIdentity = identity + ':other';
    await expect(fetchVerifiedOcctForBroker(undefined, '')).rejects.toThrow();
    preparedIdentity = identity;
    body[body.length - 2] = 43;
    await expect(fetchVerifiedOcctForBroker(undefined, '')).rejects.toThrow('SHA-256');
    body = Uint8Array.of(...wasm, 0);
    await expect(fetchVerifiedOcctForBroker(undefined, '')).rejects.toThrow('byteLength');
    body = Uint8Array.from(wasm);
    switchController = true;
    await expect(fetchVerifiedOcctForBroker(undefined, '')).rejects.toThrow();
    expect(match).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(10);
    expect(fetchMock.mock.calls[9]?.[1].signal?.aborted).toBe(true);
  });


  it.each(['valid', 'wrong-format', 'wrong-edition', 'wrong-asset', 'wrong-identity',
    'denied', 'expired', 'unavailable', 'corrupt', 'stale'] as const)(
    'uses the actual offline slot only for a matching live permit and full verified bytes (%s)', async kind => {
      const f = offlineSlotFixture();
      f.seed(kind === 'corrupt' || kind === 'stale' ? kind : 'valid');
      f.post.mockImplementation((request, ports) => {
        expect(request).toEqual(f.permit);
        const port = ports[0];
        if (kind === 'denied') { port?.postMessage(null); return; }
        if (kind === 'unavailable') throw new DOMException('port unavailable', 'InvalidStateError');
        if (kind === 'expired') {
          // Deliver a genuine reply after the clock deadline while the port's timeout callback has not run.
          const lateNow = performance.now() + 151;
          vi.spyOn(performance, 'now').mockReturnValue(lateNow);
        }
        port?.postMessage({
          format: kind === 'wrong-format' ? 'other-protocol/1' : f.permit.format,
          edition: kind === 'wrong-edition' ? f.edition + '-old' : f.edition,
          assetUrl: kind === 'wrong-asset' ? f.permit.assetUrl + '?other' : f.permit.assetUrl,
          identity: kind === 'wrong-identity' ? f.permit.identity + ':other' : f.permit.identity,
        });
      });
      const digest = vi.spyOn(crypto.subtle, 'digest');
      const verified = await f.load();
      expect(verified.sha256).toBe(f.stream.decodedSha256);
      expect(verified.byteLength).toBe(f.bytes.byteLength);
      expect(f.fetchMock).toHaveBeenCalledTimes(kind === 'valid' ? 1 : 2);
      expect(f.post).toHaveBeenCalledTimes(kind === 'stale' ? 0 : 1);
      expect(f.pull).toHaveBeenCalledTimes(kind === 'valid' || kind === 'corrupt' ? 1 : 0);
      expect(digest).toHaveBeenCalledTimes(kind === 'corrupt' ? 2 : 1);
      expect(f.put).not.toHaveBeenCalled();
    },
  );

  it.each(['cancel', 'controller-change'] as const)('abandons the read when the parent is interrupted (%s)', async kind => {
    const f = offlineSlotFixture();
    f.seed('valid');
    const lifetime = new AbortController();
    f.post.mockImplementation(() => {
      if (kind === 'cancel') lifetime.abort();
      else {
        f.sw.controller = { ...f.controller };
        f.sw.dispatchEvent(new Event('controllerchange'));
      }
    });
    await expect(f.load(lifetime.signal)).rejects.toThrow();
    expect(f.fetchMock).toHaveBeenCalledTimes(1);
    expect(f.pull).not.toHaveBeenCalled();
    expect(f.put).not.toHaveBeenCalled();
  });

  it('leaves an empty offline slot alone until adopted geometry has a frame, and skips a page that closes first', async () => {
    const f = offlineSlotFixture();
    const lifetime = new AbortController();
    const first = await f.load();
    expect(f.fetchMock).toHaveBeenCalledTimes(2);
    expect(f.post).not.toHaveBeenCalled();
    expect(f.put).not.toHaveBeenCalled();
    const firstWrite = takeWebOcctCacheWrite(first, lifetime.signal);
    expect(firstWrite).toBeTypeOf('function');
    const interrupted = firstWrite?.();
    expect(f.frame).not.toHaveBeenCalled();
    f.page.dispatchEvent(new Event('pagehide'));
    await interrupted;
    expect(f.post).not.toHaveBeenCalled();
    expect(f.put).not.toHaveBeenCalled();

    const reopened = await f.load();
    const write = takeWebOcctCacheWrite(reopened, lifetime.signal);
    expect(write).toBeTypeOf('function');
    expect(takeWebOcctCacheWrite(reopened, lifetime.signal)).toBeUndefined();
    const pending = write?.();
    expect(f.put).not.toHaveBeenCalled();
    noteWebOcctGeometryApplied();
    expect(f.frame).toHaveBeenCalledTimes(1);
    expect(f.put).not.toHaveBeenCalled();
    const frame = f.frame.mock.calls[0]?.[0];
    if (frame === undefined) throw new Error('geometry frame was never requested');
    frame(performance.now());
    await pending;
    expect(f.post).toHaveBeenCalledTimes(1); // Re-authorized for the write after the frame.
    expect(f.put).toHaveBeenCalledTimes(1);
  });

  it('verifies decoded HTTP bytes before native streaming compile and glue instantiation', async () => {
    const stages: string[] = [];
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(asset(wasm, {
      'Content-Type': 'application/wasm', 'Content-Encoding': 'gzip',
    }, 200, streamUrl))));
    const factory = vi.fn(async (options: OcctModuleOptions) => {
      expect(options.wasmBinary).toBeUndefined();
      expect(options.instantiateWasm).toBeTypeOf('function');
      let actual: unknown;
      options.instantiateWasm?.({}, (instance) => { actual = result(instance); });
      await vi.waitFor(() => { expect(actual).toBe(42); });
      return { actual };
    });
    const output = await loadManifestOcct(
      { manifest: streamingManifest(), url: manifestUrl }, factory, (name) => { stages.push(name); },
    );
    expect(output.actual).toBe(42);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(stages).toEqual([
      'fetch-start', 'response-headers', 'downloaded', 'verify-start', 'verified',
      'compile-start', 'compile-end', 'instantiate', 'factory-start',
      'native-instantiate-start', 'native-instantiate-end', 'receive-instance-start',
      'receive-instance-end', 'factory-end', 'instantiate-end',
    ]);
  });

  it('reports factory completion only when it resolves and ignores new diagnostic callback failures', async () => {
    const stages: string[] = [];
    let releaseFactory!: () => void;
    const factoryCompletion = new Promise<void>(resolve => { releaseFactory = resolve; });
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(asset(wasm, {
      'Content-Type': 'application/wasm', 'Content-Encoding': 'gzip',
    }, 200, streamUrl))));
    const loading = loadManifestOcct({ manifest: streamingManifest(), url: manifestUrl }, async options => {
      const native = await new Promise<WebAssembly.Instance>(resolve => {
        if (options.instantiateWasm === undefined) throw new Error('verified hook missing');
        options.instantiateWasm({}, instance => { resolve(instance); });
      });
      await factoryCompletion;
      return result(native);
    }, name => {
      stages.push(name);
      if (name.startsWith('native-instantiate-') || name.startsWith('receive-instance-')
        || name.startsWith('factory-')) throw new Error('diagnostic sink failed');
    });
    await vi.waitFor(() => expect(stages).toContain('receive-instance-end'));
    expect(stages).not.toContain('factory-end');
    expect(stages).not.toContain('instantiate-end');
    releaseFactory();
    expect(await loading).toBe(42);
    expect(stages.indexOf('factory-end')).toBeGreaterThan(stages.indexOf('receive-instance-end'));
    expect(stages.at(-1)).toBe('instantiate-end');
  });

  it('preserves gzip decompression and expanded SHA verification for offline/old assets', async () => {
    const compressed = gzipSync(wasm);
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(asset(compressed, {
      'Content-Type': 'application/wasm', 'Content-Encoding': 'gzip',
    }))));
    const stages: string[] = [];
    const factory = vi.fn(async (options: OcctModuleOptions) => {
      expect(options.instantiateWasm).toBeUndefined();
      expect(options.wasmBinary).toBeDefined();
      if (options.wasmBinary === undefined) throw new Error('missing verified binary');
      const compiled = await WebAssembly.compile(options.wasmBinary);
      return result(await WebAssembly.instantiate(compiled));
    });
    const output = await loadManifestOcct(
      { manifest: manifest(wasm, compressed.byteLength), url: manifestUrl },
      factory, (name) => { stages.push(name); },
    );
    expect(output).toBe(42);
    expect(stages).toEqual(['downloaded', 'verified', 'instantiate']);
  });

  it('fetches a distinct legacy .bin only when the stream headers are unsuitable', async () => {
    const compressed = gzipSync(wasm);
    const fetchMock = vi.fn((url: URL) => Promise.resolve(
      url.href === streamUrl
        ? asset(wasm, { 'Content-Type': 'application/octet-stream' }, 200, streamUrl)
        : asset(compressed, { 'Content-Type': 'application/octet-stream' }),
    ));
    vi.stubGlobal('fetch', fetchMock);
    const factory = vi.fn(async (options: OcctModuleOptions) => {
      if (options.wasmBinary === undefined) throw new Error('legacy bytes missing');
      return result(await WebAssembly.instantiate(await WebAssembly.compile(options.wasmBinary)));
    });
    expect(await loadManifestOcct({ manifest: streamingManifest(), url: manifestUrl },
      factory, () => undefined)).toBe(42);
    expect(fetchMock.mock.calls.map(([url]) => url.href)).toEqual([streamUrl, assetUrl]);
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it('uses the separate legacy .bin when only Content-Encoding is wrong', async () => {
    const compressed = gzipSync(wasm);
    const fetchMock = vi.fn((url: URL) => Promise.resolve(
      url.href === streamUrl
        ? asset(wasm, { 'Content-Type': 'application/wasm' }, 200, streamUrl)
        : asset(compressed, { 'Content-Type': 'application/octet-stream' }),
    ));
    vi.stubGlobal('fetch', fetchMock);
    const actual = await loadManifestOcct({ manifest: streamingManifest(), url: manifestUrl },
      async (options) => {
        if (options.wasmBinary === undefined) throw new Error('legacy bytes missing');
        return result(await WebAssembly.instantiate(await WebAssembly.compile(options.wasmBinary)));
      }, () => undefined);
    expect(actual).toBe(42);
    expect(fetchMock.mock.calls.map(([url]) => url.href)).toEqual([streamUrl, assetUrl]);
  });

  it('rejects excess decoded bytes without fetching the legacy asset or exposing a module', async () => {
    const larger = new Uint8Array(wasm.byteLength + 1);
    larger.set(wasm);
    const fetchMock = vi.fn(() => Promise.resolve(asset(larger, {
      'Content-Type': 'application/wasm', 'Content-Encoding': 'gzip',
    }, 200, streamUrl)));
    vi.stubGlobal('fetch', fetchMock);
    const factory = vi.fn(() => Promise.resolve(1));
    await expect(loadManifestOcct({ manifest: streamingManifest(), url: manifestUrl },
      factory, () => undefined)).rejects.toThrow('上限');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(factory).not.toHaveBeenCalled();
  });

  it('rejects a conflicting encoded Content-Length instead of using the legacy asset', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(asset(wasm, {
      'Content-Type': 'application/wasm', 'Content-Encoding': 'gzip',
      'Content-Length': '1',
    }, 200, streamUrl)));
    vi.stubGlobal('fetch', fetchMock);
    const factory = vi.fn(() => Promise.resolve(1));
    await expect(loadManifestOcct({ manifest: streamingManifest(), url: manifestUrl },
      factory, () => undefined)).rejects.toThrow('圧縮輸送長');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(factory).not.toHaveBeenCalled();
  });

  it('rejects redirects and an already aborted request without falling back', async () => {
    const redirected = asset(wasm, {
      'Content-Type': 'application/wasm', 'Content-Encoding': 'gzip',
    }, 200, streamUrl);
    Object.defineProperty(redirected, 'redirected', { value: true });
    const fetchMock = vi.fn(() => Promise.resolve(redirected));
    vi.stubGlobal('fetch', fetchMock);
    const factory = vi.fn(() => Promise.resolve(1));
    await expect(loadManifestOcct({ manifest: streamingManifest(), url: manifestUrl },
      factory, () => undefined)).rejects.toThrow('redirect');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const controller = new AbortController();
    controller.abort();
    await expect(loadManifestOcct({ manifest: streamingManifest(), url: manifestUrl },
      factory, () => undefined, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(factory).not.toHaveBeenCalled();
  });

  it('rejects a manifest URL with a query before requesting a stream asset', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(loadManifestOcct({
      manifest: streamingManifest(), url: `${manifestUrl}?other=1`,
    }, () => Promise.resolve(1), () => undefined)).rejects.toThrow('URL が不正');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never compiles or instantiates a hash mismatch, even with correct streaming headers', async () => {
    const changed = wasm.slice();
    changed[changed.length - 2] = 43;
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(asset(changed, {
      'Content-Type': 'application/wasm', 'Content-Encoding': 'gzip',
    }, 200, streamUrl))));
    const compile = vi.spyOn(WebAssembly, 'compileStreaming');
    const instantiate = vi.spyOn(WebAssembly, 'instantiate');
    const factory = vi.fn(() => Promise.resolve(1));
    await expect(loadManifestOcct(
      { manifest: streamingManifest(), url: manifestUrl }, factory, () => undefined,
    )).rejects.toThrow('SHA-256');
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    expect(compile).not.toHaveBeenCalled();
    expect(instantiate).not.toHaveBeenCalled();
    expect(factory).not.toHaveBeenCalled();
  });

  it('keeps download and compile failures distinct and does not call the glue factory', async () => {
    const factory = vi.fn(() => Promise.resolve(1));
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(asset(wasm, {}, 503))));
    await expect(loadManifestOcct(
      { manifest: streamingManifest(), url: manifestUrl }, factory, () => undefined,
    )).rejects.toThrow('HTTP 503');
    expect(factory).not.toHaveBeenCalled();

    const invalid = new Uint8Array([1, 2, 3, 4]);
    const compile = vi.spyOn(WebAssembly, 'compileStreaming');
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(asset(invalid, {
      'Content-Type': 'application/wasm', 'Content-Encoding': 'gzip',
    }, 200, `https://pointercad.example/occt/stream/opencascade.full-${sha256(invalid)}.wasm`))));
    await expect(loadManifestOcct(
      { manifest: streamingManifest(invalid), url: manifestUrl }, factory, () => undefined,
    )).rejects.toThrow();
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    expect(compile).toHaveBeenCalledTimes(1);
    expect(factory).not.toHaveBeenCalled();
  });

  it('propagates native instantiation failure through the Emscripten hook', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(asset(wasm, {
      'Content-Type': 'application/wasm', 'Content-Encoding': 'gzip',
    }, 200, streamUrl))));
    const instantiate = vi.spyOn(WebAssembly, 'instantiate')
      .mockRejectedValueOnce(new Error('native instantiate failed'));
    const stages: string[] = [];
    try {
      await expect(loadManifestOcct(
        { manifest: streamingManifest(), url: manifestUrl },
        (options) => {
          options.instantiateWasm?.({}, () => undefined);
          return Promise.resolve(1);
        },
        (name) => { stages.push(name); },
      )).rejects.toThrow('native instantiate failed');
      expect(stages).toContain('instantiate');
      expect(stages).not.toContain('instantiate-end');
    } finally {
      instantiate.mockRestore();
    }
  });

  it('retains the direct WASM URL path for desktop and manifest-free serving', async () => {
    const stages: string[] = [];
    const directUrl = 'app://pointercad/assets/opencascade.full.wasm';
    const actual = await loadLegacyOcct(directUrl, async (options) => {
      expect(options.wasmBinary).toBeUndefined();
      expect(options.instantiateWasm).toBeUndefined();
      const resolved = options.locateFile?.('opencascade.full.wasm');
      expect(resolved).toBe(directUrl);
      const module = await WebAssembly.compile(wasm);
      return result(await WebAssembly.instantiate(module));
    }, (name) => { stages.push(name); });
    expect(actual).toBe(42);
    expect(stages).toEqual(['instantiate-fallback']);
  });
});
