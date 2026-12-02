import { net } from 'electron';
import type { Session } from 'electron';
import { createServer } from 'node:http';
import type { Server, IncomingMessage, ServerResponse } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzip, gunzipSync } from 'node:zlib';
import { DESKTOP_OCCT_TRANSPORT_ORIGIN, desktopOcctTransportOrigin, desktopOcctTransportUrl,
  type DesktopOcctTransportReply } from '@pointercad/ui/desktop-occt-transport';

const TIMEOUT_MS = 25000;
const MAX_BYTES = 256 * 1024 * 1024;
const APP_ORIGIN = 'app://pointercad';

type TransportMark = (phase: string, byteLength?: number) => void;
const ignoreTransportMark: TransportMark = () => undefined;

/** 診断を明示した起動だけ、待ちを含む壁時間とmain全体のCPU時間を記録する。 */
function createTransportTrace(): { mark: TransportMark; flush: () => void } {
  if (process.env['PCAD_OCCT_TRANSPORT_TRACE'] !== '1') {
    return { mark: ignoreTransportMark, flush: () => undefined };
  }
  const started = performance.now();
  const startedAtEpochMs = performance.timeOrigin + started;
  const cpu = process.cpuUsage();
  const events: {
    phase: string;
    elapsedMs: number;
    userCpuUs: number;
    systemCpuUs: number;
    byteLength?: number;
  }[] = [];
  return {
    mark: (phase, byteLength) => {
      try {
        const elapsedMs = performance.now() - started;
        const used = process.cpuUsage(cpu);
        events.push({ phase, elapsedMs, userCpuUs: used.user, systemCpuUs: used.system,
          ...(byteLength === undefined ? {} : { byteLength }) });
      } catch { /* 診断の失敗で検証結果を変えない。 */ }
    },
    flush: () => {
      try {
        console.info('[pcad:occt-http-phases] ' + JSON.stringify({
          version: 1, pid: process.pid, startedAtEpochMs, events,
        }));
      } catch { /* 診断の出力失敗で取得の成否を変えない。 */ }
    },
  };
}

const endpoint = new URL(DESKTOP_OCCT_TRANSPORT_ORIGIN);
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
function header(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? (value.length === 1 ? value[0] : undefined) : value;
}
function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('Invalid OCCT metadata');
  return Object.fromEntries(Object.entries(value));
}
function hash(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new Error('Invalid OCCT hash');
  return value;
}
function length(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0 || value > MAX_BYTES) {
    throw new Error('Invalid OCCT byte length');
  }
  return value;
}
export interface OcctHttpAsset { sha256: string; byteLength: number; gzip: Buffer; transportSha256: string }

/** The validated manifest: the fixed bundled file name and the identities both later checks compare against. */
interface OcctManifestFacts {
  readonly sha256: string;
  readonly byteLength: number;
  readonly file: string;
  readonly transportSha256: string;
  readonly transportLength: number;
}

/** Only build-produced fixed names are accepted; metadata cannot choose arbitrary paths. */
export async function readOcctHttpAsset(rendererRoot: string): Promise<OcctHttpAsset> {
  const facts = await readOcctManifest(rendererRoot, ignoreTransportMark);
  const asset = await readBundledGzip(rendererRoot, facts, ignoreTransportMark);
  const decoded = gunzipSync(asset.gzip, { maxOutputLength: asset.byteLength });
  if (decoded.length !== asset.byteLength || sha(decoded) !== asset.sha256) throw new Error('Corrupt decoded OCCT asset');
  return asset;
}

/** 名簿の形だけを確かめる。読むファイルの名前は組み立ての固定の名前に限る。 */
async function readOcctManifest(rendererRoot: string, mark: TransportMark): Promise<OcctManifestFacts> {
  mark('manifest-start');
  const manifest = record(JSON.parse(await readFile(join(rendererRoot, 'occt/manifest.json'), 'utf8')));
  const stream = record(manifest['stream']);
  const sha256 = hash(manifest['sha256']);
  const byteLength = length(manifest['byteLength']);
  const transportSha256 = hash(stream['transportSha256']);
  const transportLength = length(stream['transportByteLength']);
  const parts = manifest['parts'];
  if (!Array.isArray(parts) || parts.length !== 1) throw new Error('Invalid OCCT gzip parts');
  const part = record(parts[0]);
  if (part['order'] !== 0 || part['file'] !== `opencascade.full-${sha256.slice(0, 16)}.bin`
      || part['byteLength'] !== transportLength) throw new Error('OCCT gzip part metadata mismatch');
  const file = `stream/opencascade.full-${sha256}.wasm`;
  if (manifest['compression'] !== 'gzip' || stream['compression'] !== 'gzip' || stream['file'] !== file
      || stream['decodedSha256'] !== sha256 || stream['decodedByteLength'] !== byteLength) {
    throw new Error('OCCT transport metadata differs from decoded asset');
  }
  mark('manifest-validated');
  return { sha256, byteLength, file, transportSha256, transportLength };
}

/** 同梱 gzip を読み、名簿の長さと SHA に照らす(復号の照合は別)。 */
async function readBundledGzip(rendererRoot: string, facts: OcctManifestFacts, mark: TransportMark): Promise<OcctHttpAsset> {
  const gzip = await readFile(join(rendererRoot, 'occt', facts.file));
  mark('gzip-read', gzip.length);
  if (gzip.length !== facts.transportLength || sha(gzip) !== facts.transportSha256) throw new Error('Corrupt OCCT gzip asset');
  mark('transport-verified', gzip.length);
  return { sha256: facts.sha256, byteLength: facts.byteLength, gzip, transportSha256: facts.transportSha256 };
}

/** The cache is not evidence about bundled gzip. Both independent checks must finish. */
function verifyBundledDecodedAsset(asset: OcctHttpAsset, mark: TransportMark, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      if (error === undefined) resolve(); else reject(error);
    };
    const onAbort = (): void => { finish(new Error('OCCT decode aborted')); };
    const timer = setTimeout(() => { finish(new Error('OCCT decode timeout')); }, TIMEOUT_MS);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) { onAbort(); return; }
    try {
      // 検証済みの長さ+1を出力容量にして、正常時の分割往復と連結コピーを避ける。
      // 上限超過は従来どおりmaxOutputLengthで拒否し、余分な1byteを許容しない。
      gunzip(asset.gzip, {
        maxOutputLength: asset.byteLength, chunkSize: Math.max(64, asset.byteLength + 1),
      }, (error, decoded) => {
        if (settled) return;
        if (error !== null) { finish(error); return; }
        mark('decoded-inflated', decoded.length);
        if (decoded.length !== asset.byteLength || sha(decoded) !== asset.sha256) {
          finish(new Error('Corrupt decoded OCCT asset')); return;
        }
        mark('decoded-verified', decoded.length);
        finish();
      });
    } catch (error: unknown) {
      finish(error instanceof Error ? error : new Error('OCCT decode failed', { cause: error }));
    }
  });
}

export function serveOcctHttpAsset(
  asset: OcctHttpAsset, request: IncomingMessage, response: ServerResponse, transportOrigin = DESKTOP_OCCT_TRANSPORT_ORIGIN,
): void {
  const origin = request.headers.origin;
  const target = new URL(desktopOcctTransportUrl(asset.sha256, transportOrigin));
  const expectedPath = target.pathname;
  const count = (name: string): number => request.rawHeaders.filter((_, index) =>
    index % 2 === 0 && request.rawHeaders[index]?.toLowerCase() === name).length;
  if (request.method !== 'GET' || request.url !== expectedPath || request.headers.host !== target.host
      || request.headers['transfer-encoding'] !== undefined
      || (request.headers['content-length'] !== undefined && request.headers['content-length'] !== '0')
      || count('host') !== 1 || count('origin') > 1 || (origin !== undefined && origin !== APP_ORIGIN)) {
    response.writeHead(403, { 'Cache-Control': 'no-store' });
    response.end();
    return;
  }
  response.writeHead(200, {
    'Content-Type': 'application/wasm', 'Content-Encoding': 'gzip',
    'Content-Length': asset.gzip.length, 'Cache-Control': 'public, max-age=31536000, immutable',
    'Access-Control-Allow-Origin': APP_ORIGIN, 'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Expose-Headers': 'Content-Encoding',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'X-Content-Type-Options': 'nosniff', ETag: `"${asset.transportSha256}"`,
  });
  response.end(asset.gzip);
}

/** request.close is diagnostic only. Only response.end plus full decoded integrity accepts. */
export function readSessionOcctCache(targetSession: Session, url: string, asset: OcctHttpAsset): Promise<'hit' | 'miss'> {
  return readObservedSessionOcctCache(targetSession, url, asset, ignoreTransportMark);
}

/** 本文終端までの照合とmiss・破損の区別を保って記録する。 */
function readObservedSessionOcctCache(
  targetSession: Session, url: string, asset: OcctHttpAsset, mark: TransportMark, signal?: AbortSignal,
): Promise<'hit' | 'miss'> {
  mark('cache-start');
  return new Promise((resolve, reject) => {
    const request = net.request({ session: targetSession, url, method: 'GET', credentials: 'include',
      cache: 'only-if-cached', redirect: 'error' });
    let settled = false;
    let ended = false;
    let receivedResponse = false;
    const finish = (error?: Error, result?: 'hit' | 'miss'): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (error !== undefined) {
        mark('cache-rejected');
        reject(error);
      } else if (result !== undefined) {
        mark(result === 'hit' ? 'cache-hit' : 'cache-miss');
        resolve(result);
      }
    };
    const onAbort = (): void => { finish(new Error('OCCT cache-only aborted')); request.abort(); };
    const timer = setTimeout(() => { finish(new Error('OCCT cache-only timeout')); request.abort(); }, TIMEOUT_MS);
    request.on('error', error => {
      if (!receivedResponse && /(?:^|\s|:)net::ERR_CACHE_MISS(?:\s|$)/.test(error.message)) finish(undefined, 'miss');
      else finish(error);
    });
    request.on('abort', () => { finish(new Error('OCCT cache-only aborted')); });
    request.on('close', () => { console.info('[pcad:occt-http] cache-only request closed'); });
    request.on('response', response => {
      receivedResponse = true;
      mark('cache-headers');
      const digest = createHash('sha256');
      let bytes = 0;
      response.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > asset.byteLength) { finish(new Error('Oversized cached OCCT body')); request.abort(); return; }
        digest.update(chunk);
      });
      response.on('error', error => { finish(error); });
      response.on('aborted', () => { finish(new Error('Cached OCCT response aborted')); });
      // Electron narrows on/addListener overloads; its declared Node EventEmitter base retains close.
      const responseEvents: NodeJS.EventEmitter = response;
      responseEvents.addListener('close', () => { if (!ended) finish(new Error('Cached OCCT response incomplete')); });
      response.on('end', () => {
        ended = true;
        mark('cache-body-end', bytes);
        if (response.statusCode !== 200 || header(response.headers['content-type']) !== 'application/wasm'
            || header(response.headers['content-encoding']) !== 'gzip'
            || header(response.headers['content-length']) !== String(asset.gzip.length)
            || bytes !== asset.byteLength || digest.digest('hex') !== asset.sha256) {
          finish(new Error('Cached OCCT response integrity mismatch'));
        } else finish(undefined, 'hit');
      });
    });
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort(); else request.end();
  });
}

/**
 * `ephemeralPort` is for unpackaged automated launches only (occtHttpPolicy.ts): this server binds port 0 itself
 * and keeps it, so no other process chooses or reserves the number. The product passes false and owns the fixed port.
 */
export function createOcctHttpTransport(rendererRoot: string, targetSession: Session, ephemeralPort = false): {
  prepare: () => Promise<DesktopOcctTransportReply>; close: () => Promise<void>;
} {
  let owned: Server | undefined;
  let closing: Promise<void> | undefined;
  let pending: Promise<DesktopOcctTransportReply> | undefined;
  let closed = false;
  const preparationAbort = new AbortController();
  /** Resolves true once this server owns the port (recorded at once), false when another owner or the OS denies it. */
  function listen(server: Server, mark: TransportMark): Promise<boolean> {
    const listenerAbort = new AbortController();
    const signal = preparationAbort.signal;
    return new Promise<boolean>((resolve, reject) => {
      const finish = (): void => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
      };
      const stop = (error: Error): void => {
        finish();
        reject(error);
        listenerAbort.abort();
      };
      const onAbort = (): void => { stop(new Error('OCCT transport closed')); };
      const timer = setTimeout(() => { stop(new Error('OCCT listener timeout')); }, TIMEOUT_MS);
      signal.addEventListener('abort', onAbort, { once: true });
      server.once('error', error => {
        finish();
        if (listenerAbort.signal.aborted) return;
        // Both codes mean this process cannot own the fixed port. Windows can report
        // a reserved or exclusively bound port as EACCES. Other listener errors still reject.
        const code = 'code' in error ? error.code : undefined;
        if (code === 'EACCES') mark('listener-denied');
        if (code === 'EADDRINUSE' || code === 'EACCES') resolve(false);
        else reject(error);
      });
      try {
        server.listen({ port: ephemeralPort ? 0 : Number(endpoint.port), host: endpoint.hostname, signal: listenerAbort.signal },
          () => {
            finish();
            server.unref();
            if (listenerAbort.signal.aborted) {
              // This callback owns any late socket. Preparation and close do not wait for a pending bind.
              if (server.listening) void closeListener(server).catch(error => {
                console.error('OCCT late listener close failed', error);
              });
              return;
            }
            mark('listener-ready');
            owned = server;
            resolve(true);
          });
      } catch (error: unknown) {
        finish();
        throw error;
      }
    });
  }
  async function prepare(mark: TransportMark): Promise<DesktopOcctTransportReply> {
    mark('prepare-start');
    if (closed) throw new Error('OCCT transport closed');
    const facts = await readOcctManifest(rendererRoot, mark);
    if (closed) throw new Error('OCCT transport closed');
    // Binding is ownership only. It runs beside the bundled read; the session cache is read only after the port is
    // owned and the bundled gzip is verified, and nothing is served until both full-body verifications succeed.
    let served: OcctHttpAsset | undefined = undefined;
    let transportOrigin = DESKTOP_OCCT_TRANSPORT_ORIGIN;
    const server = createServer((request, response) => {
      if (served === undefined || closed) { response.writeHead(503, { 'Cache-Control': 'no-store' }); response.end(); return; }
      serveOcctHttpAsset(served, request, response, transportOrigin);
    });
    server.requestTimeout = TIMEOUT_MS;
    server.headersTimeout = TIMEOUT_MS;
    server.setTimeout(TIMEOUT_MS, socket => { socket.destroy(); });
    mark('listener-start');
    const binding = listen(server, mark);
    // Observe an early bind rejection while the bundled read retains priority.
    void binding.catch(() => undefined);
    const bundled = readBundledGzip(rendererRoot, facts, mark);
    // The bundled decode check starts as soon as the gzip is verified; every successful path awaits it below.
    const decoded = bundled.then(asset => verifyBundledDecodedAsset(asset, mark, preparationAbort.signal));
    void decoded.catch(() => undefined);
    // A gzip failure must reach the caller even if bind has not completed.
    const asset = await bundled;
    if (!(await binding)) {
      await decoded;
      if (closed) throw new Error('OCCT transport closed');
      mark('prepare-direct-port-unavailable');
      return { kind: 'direct', reason: 'port-unavailable' };
    }
    if (closed) throw new Error('OCCT transport closed');
    if (ephemeralPort) {
      // The number this server already owns; Host, cache, fill and the reply all use this one origin.
      const address = server.address();
      if (address === null || typeof address === 'string' || address.address !== endpoint.hostname) {
        throw new Error('OCCT listener address mismatch');
      }
      transportOrigin = desktopOcctTransportOrigin(address.port);
    }
    const url = desktopOcctTransportUrl(asset.sha256, transportOrigin);
    const [, cache] = await Promise.all([
      decoded,
      readObservedSessionOcctCache(targetSession, url, asset, mark, preparationAbort.signal),
    ]);
    if (closed) throw new Error('OCCT transport closed');
    served = asset;
    if (cache === 'miss') {
      mark('fill-start');
      const response = await targetSession.fetch(url, { credentials: 'include', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
      mark('fill-headers');
      // Electron session.fetch wraps the response; its URL is empty even on success.
      // The requested URL is fixed above and redirects are forbidden.
      if (!response.ok || response.headers.get('content-type') !== 'application/wasm'
          || response.headers.get('content-encoding') !== 'gzip'
          || response.headers.get('content-length') !== String(asset.gzip.length)) {
        throw new Error('OCCT HTTP response metadata mismatch');
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      mark('fill-body-end', bytes.length);
      if (bytes.length !== asset.byteLength || sha(bytes) !== asset.sha256) throw new Error('OCCT HTTP body mismatch');
      mark('fill-verified', bytes.length);
    }
    if (closed) throw new Error('OCCT transport closed');
    mark('prepare-http');
    return { kind: 'http', url, sha256: asset.sha256, byteLength: asset.byteLength };
  }
  function closeListener(server: Server): Promise<void> {
    server.closeAllConnections();
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error('OCCT listener close timeout')); }, TIMEOUT_MS);
      server.close(error => { clearTimeout(timer); if (error) reject(error); else resolve(); });
    });
  }
  function close(): Promise<void> {
    closed = true;
    preparationAbort.abort();
    if (owned !== undefined) {
      const server = owned;
      owned = undefined;
      closing = closeListener(server);
    }
    return closing ?? Promise.resolve();
  }
  return { prepare: () => {
    if (closed) return Promise.reject(new Error('OCCT transport closed'));
    if (pending === undefined) {
      const trace = createTransportTrace();
      pending = prepare(trace.mark).catch(async (error: unknown) => {
        trace.mark('prepare-rejected');
        await close();
        throw error;
      }).finally(() => {
        trace.mark('prepare-settled');
        trace.flush();
      });
    }
    return pending;
  }, close };
}
