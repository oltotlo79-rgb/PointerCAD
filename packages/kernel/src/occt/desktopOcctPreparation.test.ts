import { createHash } from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { compileVerifiedOcctResponse } from './compiledOcctModule.js';
import { startDesktopOcctPreparation } from './desktopOcctPreparation.js';
import { desktopOcctTransportUrl } from './desktopOcctTransportContract.js';
import { fetchVerifiedOcctForBroker } from './loadOcct.browser.js';

// Native WASM: answer() = 42.
const wasm = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 127,
  3, 2, 1, 0, 7, 10, 1, 6, 97, 110, 115, 119, 101, 114, 0, 0,
  10, 6, 1, 4, 0, 65, 42, 11,
]);
const identity = { sha256: createHash('sha256').update(wasm).digest('hex'), byteLength: wasm.byteLength };
const transportUrl = desktopOcctTransportUrl(identity.sha256);
const httpReply = { kind: 'http', url: transportUrl, ...identity };

function decodedResponse(): Response {
  const response = new Response(Uint8Array.from(wasm).buffer, {
    status: 200, headers: { 'Content-Type': 'application/wasm', 'Content-Encoding': 'gzip' },
  });
  Object.defineProperty(response, 'url', { value: transportUrl });
  return response;
}

async function answer(module: WebAssembly.Module): Promise<unknown> {
  const exported = (await WebAssembly.instantiate(module)).exports.answer;
  if (typeof exported !== 'function') throw new Error('native fixture lost answer');
  return Reflect.apply(exported, undefined, []);
}

function desktopPage(prepare: () => unknown): void {
  vi.stubGlobal('location', new URL('app://pointercad/index.html'));
  vi.stubGlobal('__PCAD_DESKTOP_OCCT_IDENTITY__', identity);
  vi.stubGlobal('window', { pointercadDesktop: { prepareOcctTransport: prepare } });
}

function field(line: unknown, name: string): unknown {
  return typeof line === 'object' && line !== null && name in line ? Reflect.get(line, name) : undefined;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('最初の OCCT の依頼と同時に送る Desktop の準備の依頼', () => {
  it('前提が揃えば同じ処理の中で引数なしの依頼を 1 回送り、後の取得はその依頼の返事を照らして使う', async () => {
    const order: string[] = [];
    const prepare = vi.fn(() => { order.push('prepare'); return Promise.resolve(httpReply); });
    desktopPage(prepare);
    const fetchMock = vi.fn(() => { order.push('fetch'); return Promise.resolve(decodedResponse()); });
    vi.stubGlobal('fetch', fetchMock);
    const started = startDesktopOcctPreparation();
    expect(started).toBeDefined();
    expect(prepare).toHaveBeenCalledExactlyOnceWith();
    const verified = await fetchVerifiedOcctForBroker(undefined, undefined, started);
    if (verified === undefined) throw new Error('missing desktop HTTP verification');
    expect(await answer(await compileVerifiedOcctResponse(verified))).toBe(42);
    expect(order).toEqual(['prepare', 'fetch']);
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it('親の取得の段は前と同じ名前を 1 回ずつ、1 つの記録の主で出す(fetch-start は依頼を送った時)', async () => {
    vi.stubEnv('VITE_PCAD_E2E', '1');
    const lines: unknown[] = [];
    vi.spyOn(console, 'debug').mockImplementation((prefix: unknown, body: unknown) => {
      if (prefix === '[pcad:kernel-startup]' && typeof body === 'string') lines.push(JSON.parse(body));
    });
    desktopPage(() => Promise.resolve(httpReply));
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(decodedResponse())));
    const started = startDesktopOcctPreparation();
    expect(lines.map(line => field(line, 'phase'))).toEqual(['fetch-start']);
    await fetchVerifiedOcctForBroker(undefined, undefined, started);
    expect(lines.map(line => field(line, 'phase')))
      .toEqual(['fetch-start', 'transport-http', 'response-headers', 'downloaded', 'verify-start', 'verified']);
    expect([...new Set(lines.map(line => field(line, 'owner')))]).toEqual(['parent-fetch']);
    expect(new Set(lines.map(line => field(line, 'instanceId'))).size).toBe(1);
  });

  it.each([
    ['画面の無い Worker', { page: false, desktop: true, identity: true, bridge: true }],
    ['Web の文書', { page: true, desktop: false, identity: true, bridge: true }],
    ['組み立ての識別が無い', { page: true, desktop: true, identity: false, bridge: true }],
    ['preload の口が無い', { page: true, desktop: true, identity: true, bridge: false }],
  ] as const)('%s の時は何も送らない', (_name, setting) => {
    const prepare = vi.fn(() => Promise.resolve(httpReply));
    vi.stubGlobal('location', new URL(setting.desktop ? 'app://pointercad/index.html' : 'https://pointercad.example/app/'));
    if (setting.identity) vi.stubGlobal('__PCAD_DESKTOP_OCCT_IDENTITY__', identity);
    if (setting.page) vi.stubGlobal('window', setting.bridge ? { pointercadDesktop: { prepareOcctTransport: prepare } } : {});
    expect(startDesktopOcctPreparation()).toBeUndefined();
    expect(prepare).not.toHaveBeenCalled();
  });

  it('取り消し済みなら送らない', () => {
    const prepare = vi.fn(() => Promise.resolve(httpReply));
    desktopPage(prepare);
    const controller = new AbortController();
    controller.abort();
    expect(startDesktopOcctPreparation(controller.signal)).toBeUndefined();
    expect(prepare).not.toHaveBeenCalled();
  });

  it('送らなかった時は、後の取得が前と同じ誤りを出し、取りに行かない', async () => {
    const prepare = vi.fn(() => Promise.resolve(httpReply));
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('location', new URL('app://pointercad/index.html'));
    vi.stubGlobal('window', { pointercadDesktop: { prepareOcctTransport: prepare } });
    expect(startDesktopOcctPreparation()).toBeUndefined();
    await expect(fetchVerifiedOcctForBroker(undefined, undefined, undefined)).rejects.toThrow('identity is missing');
    vi.stubGlobal('__PCAD_DESKTOP_OCCT_IDENTITY__', { sha256: 'x', byteLength: 1 });
    expect(startDesktopOcctPreparation()).toBeUndefined();
    await expect(fetchVerifiedOcctForBroker(undefined, undefined, undefined)).rejects.toThrow('identity is invalid');
    vi.stubGlobal('__PCAD_DESKTOP_OCCT_IDENTITY__', identity);
    vi.stubGlobal('window', {});
    expect(startDesktopOcctPreparation()).toBeUndefined();
    await expect(fetchVerifiedOcctForBroker(undefined, undefined, undefined)).rejects.toThrow('bridge is missing');
    expect(prepare).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('口の同期の失敗は、後の取得の拒否として同じ誤りで届き、取りに行かない', async () => {
    const failure = new Error('preload bridge failed');
    desktopPage(() => { throw failure; });
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock);
    const started = startDesktopOcctPreparation();
    if (started === undefined) throw new Error('preparation was not started');
    await expect(fetchVerifiedOcctForBroker(undefined, undefined, started)).rejects.toBe(failure);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('送った後に取り消されたら、遅い返事の後も取りに行かない', async () => {
    let release: (value: unknown) => void = () => undefined;
    const pending = new Promise<unknown>(resolve => { release = resolve; });
    desktopPage(() => pending);
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();
    const loading = fetchVerifiedOcctForBroker(controller.signal, undefined, startDesktopOcctPreparation(controller.signal));
    controller.abort();
    await expect(loading).rejects.toMatchObject({ name: 'AbortError' });
    release(httpReply);
    await pending;
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('送った依頼の返事も前と同じ照合を通り、direct の理由の誤りを direct へ変えずに拒む', async () => {
    desktopPage(() => Promise.resolve({ kind: 'direct', reason: 'permission-denied' }));
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock);
    await expect(fetchVerifiedOcctForBroker(undefined, undefined, startDesktopOcctPreparation())).rejects.toThrow('build identity');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
