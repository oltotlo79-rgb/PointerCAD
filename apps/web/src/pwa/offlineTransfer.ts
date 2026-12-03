import type { OfflineAssetRecord } from '@pointercad/ui/offline-protocol';
import { OFFLINE_MAX_FILE_BYTES, OFFLINE_MAX_STREAM_BYTES, isOfflineStreamAsset } from '@pointercad/ui/offline-protocol';
import { contentSecurityPolicyFor, isKernelWorkerAsset, isFemWorkerAsset } from '@pointercad/ui/security-policy';
import { OfflineTransferError, offlineAssetRequestUrl, readBoundedOfflineBody, requestOfflineResponse, type OfflineTransferOptions } from './offlineNetwork.js';
export { OfflineTransferError, type OfflineTransferOptions, type OfflineTransferReason } from './offlineNetwork.js';

function validateResponseHeaders(asset: OfflineAssetRecord, response: Response): void {
  const assetUrl = asset.url;
  const mime = (response.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
  const pathname = '/' + assetUrl;
  const path = pathname.toLowerCase();
  const javascript = ['text/javascript', 'application/javascript', 'text/ecmascript', 'application/ecmascript'];
  const expected = path.endsWith('.html') ? ['text/html'] : path.endsWith('.css') ? ['text/css']
    : /\.m?js$/u.test(path) ? javascript : path.endsWith('.wasm') ? ['application/wasm']
      : path.endsWith('.pdf') ? ['application/pdf'] : undefined;
  if (expected !== undefined && !expected.includes(mime)) throw new OfflineTransferError('response', assetUrl);
  if (asset.transport !== undefined) {
    const encoding = response.headers.get('Content-Encoding');
    const length = response.headers.get('Content-Length');
    if (mime !== 'application/wasm' || encoding?.trim().toLowerCase() !== 'gzip'
      || (length !== null && length !== String(asset.transport.byteLength))) {
      throw new OfflineTransferError('response', assetUrl);
    }
  }
  const html = path.endsWith('.html');
  if (html && (response.headers.get('Cross-Origin-Opener-Policy')?.trim() !== 'same-origin'
    || response.headers.get('Cross-Origin-Embedder-Policy')?.trim() !== 'require-corp')) {
    throw new OfflineTransferError('response', assetUrl);
  }
  if (html || isKernelWorkerAsset(pathname) || isFemWorkerAsset(pathname)) {
    const normalize = (policy: string) => policy.split(';').map(part => part.trim().replace(/\s+/gu, ' '))
      .filter(part => part !== '').sort().join(';');
    if (normalize(response.headers.get('Content-Security-Policy') ?? '') !== normalize(contentSecurityPolicyFor(pathname))) {
      throw new OfflineTransferError('response', assetUrl);
    }
  }
}

/** Verify the supplied body once; the caller decides whether it must keep the response. */
async function verifyResponse(response: Response, asset: OfflineAssetRecord, signal: AbortSignal,
  fetchedBytes: (bytes: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = await readBoundedOfflineBody(response, asset.byteLength, asset.url, signal, fetchedBytes, 'exact');
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  signal.throwIfAborted();
  const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  if (hash !== asset.sha256) throw new OfflineTransferError('hash', asset.url);
  return bytes;
}

function validateAssetRecord(asset: OfflineAssetRecord): void {
  const stream = isOfflineStreamAsset(asset);
  if (!Number.isSafeInteger(asset.byteLength) || asset.byteLength <= 0
    || asset.byteLength > (stream ? OFFLINE_MAX_STREAM_BYTES : OFFLINE_MAX_FILE_BYTES)
    || !/^[a-f0-9]{64}$/u.test(asset.sha256)
    || (asset.transport !== undefined && (!stream || asset.transport.encoding !== 'gzip'
      || !Number.isSafeInteger(asset.transport.byteLength) || asset.transport.byteLength <= 0
      || asset.transport.byteLength > OFFLINE_MAX_FILE_BYTES
      || !/^[a-f0-9]{64}$/u.test(asset.transport.sha256)))
    || (stream && asset.transport === undefined)) throw new OfflineTransferError('size', asset.url);
}

/** Cached responses are checked with exactly the same bytes, origin and response requirements. */
export async function verifyOfflineAssetResponse(baseUrl: URL, asset: OfflineAssetRecord, response: Response,
  signal: AbortSignal, fetchedBytes: (bytes: number) => void): Promise<Response> {
  validateOfflineAssetEnvelope(baseUrl, asset, response);
  await verifyResponse(response.clone(), asset, signal, fetchedBytes);
  return response;
}

/** Negotiate which reader authenticates the entire decoded OCCT body before compilation. */
export async function prepareOfflineOcctResponse(baseUrl: URL, asset: OfflineAssetRecord, response: Response,
  signal: AbortSignal, parentIdentity: string | null): Promise<Response> {
  validateOfflineAssetEnvelope(baseUrl, asset, response);
  signal.throwIfAborted();
  const headers = new Headers(response.headers);
  headers.delete('Content-Encoding');
  headers.delete('X-PointerCAD-OCCT-Identity');
  headers.set('Cache-Control', 'no-store');
  headers.set('X-PointerCAD-OCCT-Decoded', '1');
  if (parentIdentity !== null) {
    const transport = asset.transport;
    const identity = transport === undefined ? undefined
      : [asset.sha256, asset.byteLength, transport.sha256, transport.byteLength].join(':');
    if (parentIdentity !== identity || response.body === null) throw new OfflineTransferError('response', asset.url);
    // The router fixed the client to this edition and we checked the cache response envelope.
    // The parent bounds and digests this very body against the matching manifest before compile.
    // Leave the body unframed by Content-Length so the parent can detect trailing bytes as well.
    headers.delete('Content-Length');
    headers.delete('Transfer-Encoding');
    headers.set('X-PointerCAD-OCCT-Identity', parentIdentity);
    return new Response(response.body, { headers });
  }
  const bytes = await verifyResponse(response, asset, signal, () => undefined);
  signal.throwIfAborted();
  headers.set('Content-Length', String(bytes.byteLength));
  // The bounded reader already owns these bytes. Hand them to Fetch without a Response clone or a second buffer.
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(bytes); controller.close(); },
  });
  return new Response(body, { headers });
}

/** Consume an inspection-only response without buffering a second branch of its body. */
export async function verifyAndConsumeOfflineAsset(baseUrl: URL, asset: OfflineAssetRecord, response: Response,
  signal: AbortSignal): Promise<void> {
  validateOfflineAssetEnvelope(baseUrl, asset, response);
  await verifyResponse(response, asset, signal, () => undefined);
}

/** Check the canonical cached response metadata without consuming its body. */
export function validateOfflineAssetEnvelope(baseUrl: URL, asset: OfflineAssetRecord, response: Response): void {
  validateAssetRecord(asset);
  const expected = offlineAssetRequestUrl(baseUrl, asset.url);
  if (response.status !== 200 || response.redirected || response.url !== expected.href || response.type !== 'basic') {
    throw new OfflineTransferError('response', asset.url);
  }
  // Header policy follows the logical asset within the app, including deployments under a subdirectory.
  validateResponseHeaders(asset, response);
}

/** Download only the exact same-origin asset of a previously validated manifest. */
export async function fetchVerifiedOfflineAsset(baseUrl: URL, asset: OfflineAssetRecord,
  options: OfflineTransferOptions): Promise<Response> {
  validateAssetRecord(asset);
  return requestOfflineResponse(baseUrl, asset.url, options, (response, signal) =>
    verifyOfflineAssetResponse(baseUrl, asset, response, signal, options.fetchedBytes));
}
