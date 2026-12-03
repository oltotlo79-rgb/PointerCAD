import { sha256Hex } from './sha256.js';
import { createRegistrationImportProbe } from './occtRegistrationImportProbe.js';

/** A response whose decoded bytes passed the manifest length and SHA-256 checks. */
export interface VerifiedOcctResponse {
  readonly response: Response;
  readonly bytes: ArrayBuffer;
  readonly sha256: string;
  readonly byteLength: number;
}

interface OcctWasmExpectation {
  readonly url: string;
  readonly sha256: string;
  readonly byteLength: number;
}

/** Header mismatch is a compatibility decision; bad bytes are never one. */
export class OcctStreamingUnavailableError extends Error {}

const verifiedResponses = new WeakSet<VerifiedOcctResponse>();
const ownedDecodedBytes = new WeakMap<VerifiedOcctResponse, ArrayBuffer>();
type OfflineDecodedSource = 'offline' | 'offline-forwarded' | 'offline-slot';
const offlineSources = import.meta.env?.VITE_PCAD_E2E === '1'
  ? new WeakMap<VerifiedOcctResponse, { readonly source: OfflineDecodedSource; readonly url: string }>() : undefined;
const MAX_OCCT_WASM_BYTES = 64 * 1024 * 1024;

function abortError(): Error {
  return new DOMException('OCCT 初期化が取り消されました。', 'AbortError');
}

function requireNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

function mediaType(header: string | null): string {
  return (header ?? '').split(';', 1)[0]?.trim().toLowerCase() ?? '';
}

/**
 * Copies each decoded chunk straight into one buffer of the trusted manifest length, so neither
 * a chunk list nor a second joined copy is retained. expectedLength comes from the pinned manifest and is
 * bounded here again (never from response headers) before it may size an allocation.
 */
async function readDecodedBytes(response: Response, expectedLength: number,
  preserveResponse: boolean, signal?: AbortSignal,
): Promise<{ bytes: ArrayBuffer; byteLength: number }> {
  if (!Number.isSafeInteger(expectedLength) || expectedLength <= 0 || expectedLength > MAX_OCCT_WASM_BYTES) {
    throw new Error('OCCT streaming の期待する長さが不正です。');
  }
  const bytes = new Uint8Array(expectedLength);
  const body = (preserveResponse ? response.clone() : response).body;
  if (body === null) throw new Error('OCCT streaming 資産の本文がありません。');
  const reader = body.getReader();
  let length = 0;
  let completed = false;
  const cancelBoth = async (): Promise<void> => {
    await Promise.all([
      reader.cancel().catch(() => undefined),
      preserveResponse ? response.body?.cancel().catch(() => undefined) : undefined,
    ]);
  };
  const onAbort = (): void => { void cancelBoth(); };
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) onAbort();
  try {
    while (true) {
      const next = await reader.read();
      requireNotAborted(signal);
      if (next.done) {
        completed = true;
        break;
      }
      if (next.value.byteLength > expectedLength - length) {
        throw new Error(`OCCT streaming 資産の byteLength が上限を超えました(expected ${expectedLength})。`);
      }
      bytes.set(next.value, length);
      length += next.value.byteLength;
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    if (!completed) await cancelBoth();
    reader.releaseLock();
  }
  if (length !== expectedLength) {
    throw new Error(`OCCT streaming 資産の byteLength が一致しません(expected ${expectedLength}, actual ${length})。`);
  }
  return { bytes: bytes.buffer, byteLength: length };
}

export async function verifyOcctStreamingResponse(
  response: Response,
  expected: OcctWasmExpectation,
  signal?: AbortSignal,
  observe?: (phase: string) => void,
): Promise<VerifiedOcctResponse> {
  return verifyOcctResponse(response, expected, 'gzip', 'http', signal, observe);
}

/** Direct desktop assets are uncompressed; retain the fetched response for native code caching. */
export async function verifyOcctDirectResponse(
  response: Response,
  expected: OcctWasmExpectation,
  signal?: AbortSignal,
  observe?: (phase: string) => void,
): Promise<VerifiedOcctResponse> {
  return verifyOcctResponse(response, expected, 'identity', 'http', signal, observe);
}

/** Consume a decoded response and compile the exact private buffer whose length and SHA-256 were checked. */
export async function verifyOcctDecodedResponse(
  response: Response,
  expected: OcctWasmExpectation,
  source: 'storage' | OfflineDecodedSource,
  signal?: AbortSignal,
  observe?: (phase: string) => void,
): Promise<VerifiedOcctResponse> {
  return verifyOcctResponse(response, expected, 'identity', source, signal, observe);
}

async function verifyOcctResponse(
  response: Response,
  expected: OcctWasmExpectation,
  encoding: 'gzip' | 'identity',
  source: 'http' | 'storage' | OfflineDecodedSource,
  signal?: AbortSignal,
  observe?: (phase: string) => void,
): Promise<VerifiedOcctResponse> {
  requireNotAborted(signal);
  if (!/^[a-f0-9]{64}$/.test(expected.sha256) ||
      !Number.isSafeInteger(expected.byteLength) ||
      expected.byteLength <= 0 ||
      expected.byteLength > MAX_OCCT_WASM_BYTES) {
    throw new Error('OCCT streaming の期待する長さまたは SHA-256 が不正です。');
  }
  if (response.status !== 200) {
    throw new Error(`OCCT streaming 資産を取得できませんでした(HTTP ${response.status})。`);
  }
  if (response.redirected) throw new Error('OCCT streaming 資産が redirect されました。');
  // CacheStorage's synthetic response has no HTTP URL. Its caller already matched the exact named slot.
  if (source !== 'storage' && source !== 'offline-slot' && response.url !== expected.url) {
    throw new Error('OCCT streaming 資産の URL が一致しません。');
  }
  const preserveResponse = source === 'http';
  // The matched offline hand-off has no HTTP framing length. The same bounded reader below
  // checks the exact manifest length at end of stream, including excess bytes.
  if (!preserveResponse && response.headers.get('Content-Length') !==
      (source === 'offline-forwarded' ? null : String(expected.byteLength))) {
    throw new Error('展開済み OCCT 資産の Content-Length が一致しません。');
  }
  if (mediaType(response.headers.get('Content-Type')) !== 'application/wasm') {
    throw new OcctStreamingUnavailableError('OCCT streaming の MIME が application/wasm ではありません。');
  }
  const actualEncoding = response.headers.get('Content-Encoding')?.trim().toLowerCase();
  if (encoding === 'gzip' && actualEncoding !== 'gzip') {
    throw new OcctStreamingUnavailableError('OCCT streaming の Content-Encoding が gzip ではありません。');
  }
  if (encoding === 'identity' && actualEncoding !== undefined && actualEncoding !== 'identity') {
    throw new Error('Direct OCCT asset unexpectedly has a content encoding.');
  }
  const notify = (phase: string): void => { try { observe?.(phase); } catch { /* Observation is not ownership. */ } };

  // The genuine HTTP response retains browser code-cache metadata. For decoded inputs the
  // verifier consumes the body and keeps the buffer private for native compilation.
  const { bytes, byteLength } = await readDecodedBytes(response, expected.byteLength, preserveResponse, signal);
  notify('downloaded');
  requireNotAborted(signal);
  notify('verify-start');
  const sha256 = await sha256Hex(bytes);
  requireNotAborted(signal);
  if (sha256 !== expected.sha256) {
    throw new Error(`OCCT streaming 資産の SHA-256 が一致しません(expected ${expected.sha256}, actual ${sha256})。`);
  }
  notify('verified');
  const verified: VerifiedOcctResponse = preserveResponse
    ? Object.freeze({ response, bytes, sha256, byteLength })
    : Object.freeze({ response, get bytes() { return bytes.slice(0); }, sha256, byteLength });
  verifiedResponses.add(verified);
  if (!preserveResponse) ownedDecodedBytes.set(verified, bytes);
  if (source !== 'http' && source !== 'storage') offlineSources?.set(verified, { source, url: expected.url });
  return verified;
}

/** Snapshot the same private decoded buffer that was verified, without exposing it to a writer. */
export function createDecodedOcctSlotResponse(verified: VerifiedOcctResponse, headers: HeadersInit): Response {
  const bytes = ownedDecodedBytes.get(verified);
  if (bytes === undefined) throw new Error('Only verified decoded OCCT can populate the offline slot.');
  return new Response(bytes, { headers });
}

export async function compileVerifiedOcctResponse(
  verified: VerifiedOcctResponse,
): Promise<WebAssembly.Module> {
  assertVerifiedOcctResponse(verified);
  const decoded = ownedDecodedBytes.get(verified);
  if (decoded !== undefined) {
    // The broker already records the actual digest and length. This binds the private
    // buffer passed to compile to its fetch response and the loader's selected source.
    const source = offlineSources?.get(verified);
    if (source !== undefined) {
      try {
        console.debug('[pcad:occt-decoded-compile]', JSON.stringify(source));
      } catch { /* Diagnostics cannot change the compilation outcome. */ }
    }
    return WebAssembly.compile(decoded);
  }
  if (typeof WebAssembly.compileStreaming !== 'function') {
    // A caller can mutate an ArrayBuffer after verification. Compile a stable
    // copy only if its digest still matches the verified HTTP response.
    const bytes = verified.bytes.slice(0);
    const sha256 = await sha256Hex(bytes);
    if (sha256 !== verified.sha256) {
      throw new Error('OCCT streaming fallback の SHA-256 が一致しません。');
    }
    return WebAssembly.compile(bytes);
  }
  return WebAssembly.compileStreaming(verified.response);
}

export function assertVerifiedOcctResponse(verified: VerifiedOcctResponse): void {
  if (!verifiedResponses.has(verified)) {
    throw new Error('未検証の OCCT response を利用できません。');
  }
}

export interface OcctInstantiationHook {
  readonly instantiateWasm: (
    imports: WebAssembly.Imports,
    receiveInstance: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void,
  ) => Record<string, never>;
  readonly completion: Promise<void>;
  close(): void;
}

export function createOcctInstantiationHook(
  module: WebAssembly.Module,
  signal?: AbortSignal,
  observeStage?: (name: string) => void,
): OcctInstantiationHook {
  const observe = (name: string): void => {
    try { observeStage?.(name); } catch { /* Diagnostics cannot change native loading outcomes. */ }
  };
  let resolveCompletion: () => void = () => undefined;
  let rejectCompletion: (error: Error) => void = () => undefined;
  let registrationProbe: ReturnType<typeof createRegistrationImportProbe> | undefined;
  let finished = false;
  let called = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const completion = new Promise<void>((resolve, reject) => {
    resolveCompletion = resolve;
    rejectCompletion = reject;
  });
  // A synchronously throwing glue factory can close the hook before it attaches
  // its own completion observer. Keep the rejection observable without leaking it.
  void completion.catch(() => undefined);
  const finish = (error?: Error): void => {
    if (finished) return;
    finished = true;
    registrationProbe?.finish(error === undefined);
    signal?.removeEventListener('abort', onAbort);
    if (timer !== undefined) clearTimeout(timer);
    if (error === undefined) resolveCompletion();
    else rejectCompletion(error);
  };
  const onAbort = (): void => { finish(abortError()); };
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) finish(abortError());

  return {
    instantiateWasm(imports, receiveInstance): Record<string, never> {
      if (called) {
        finish(new Error('OCCT instantiateWasm が重複して呼ばれました。'));
        return {};
      }
      called = true;
      if (finished) return {};
      const probe = createRegistrationImportProbe(imports,
        import.meta.env?.VITE_PCAD_E2E === '1' && import.meta.env?.VITE_PCAD_OCCT_REGISTRATION_PROBE === '1', observe);
      registrationProbe = probe;
      // The model bridge has a finite Worker deadline. Bound this local hook too.
      timer = setTimeout(() => { finish(new Error('OCCT instantiateWasm が期限切れです。')); }, 150_000);
      void Promise.resolve().then(async () => {
        if (finished) return;
        observe('native-instantiate-start');
        const instance = await WebAssembly.instantiate(module, probe.imports);
        observe('native-instantiate-end');
        if (finished) return;
        probe.begin();
        observe('receive-instance-start');
        receiveInstance(instance, module);
        observe('receive-instance-end');
        finish();
      }).catch((error: unknown) => {
        finish(error instanceof Error ? error : new Error(String(error)));
      });
      return {};
    },
    completion,
    close(): void {
      if (!finished) finish(abortError());
    },
  };
}
