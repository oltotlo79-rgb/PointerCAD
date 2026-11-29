import type { PcadSaveWorkerError } from './pcadSaveWorker.js';

export function saveEncodingFailureKey(error: PcadSaveWorkerError): 'file.saveEncodingFailed' | 'assembly.error.internal' {
  if (error.internal && import.meta.env.DEV) console.error('PointerCAD save encoding', error);
  return error.internal ? 'assembly.error.internal' : 'file.saveEncodingFailed';
}

/** Kept in the original exception text for callers that record the diagnostic. */
export const SAVE_RECOVERY_COPY_MARKER = 'PCAD_SAVE_RECOVERY_COPY:';

export class SaveRecoveryCopyError extends AggregateError {
  constructor(errors: readonly unknown[], options?: ErrorOptions) {
    super(errors, `${SAVE_RECOVERY_COPY_MARKER} 保存と復元に失敗しました。元の内容は同じフォルダーの .backup- を含む控えに残しています。`, options);
  }
}

/** Electron sends this receipt as plain data, without exception details or disk paths. */
export const SAVE_RECOVERY_COPY_RECEIPT = { kind: 'saveRecoveryCopyRetained' } as const;

/** Decode before cancellation handling so an existing recovery copy is still reported. */
export function unwrapSaveRecoveryCopyReceipt(value: unknown): unknown {
  if (typeof value === 'object' && value !== null && 'kind' in value && value.kind === SAVE_RECOVERY_COPY_RECEIPT.kind) {
    throw new SaveRecoveryCopyError([]);
  }
  return value;
}

export function hasSaveRecoveryCopy(error: unknown): boolean {
  return error instanceof SaveRecoveryCopyError;
}

/** A trusted native bridge returned an impossible reply. */
export class FileTransferProtocolError extends Error {}

export interface NativeFileFailureReceipt {
  readonly kind: 'nativeFileFailure';
  readonly reason: 'permission' | 'io' | 'internal';
}

type NativeFileFailureKey = 'file.error.permissionDenied' | 'file.openFailed' | 'file.saveFailed' | 'assembly.error.internal';

export class NativeFileFailure extends Error {
  constructor(readonly key: NativeFileFailureKey, message: string) {
    super(message);
  }
}

export function unwrapNativeFileFailure(
  value: unknown,
  operation: 'open' | 'save',
  messageOf: (key: NativeFileFailureKey) => string,
): unknown {
  if (typeof value !== 'object' || value === null || !('kind' in value) || value.kind !== 'nativeFileFailure'
    || !('reason' in value)) return value;
  const reason = value.reason;
  if (reason !== 'permission' && reason !== 'io' && reason !== 'internal') return value;
  const key = reason === 'permission' ? 'file.error.permissionDenied' : reason === 'internal' ? 'assembly.error.internal'
    : operation === 'open' ? 'file.openFailed' : 'file.saveFailed';
  throw new NativeFileFailure(key, messageOf(key));
}

export function openFailureMessageKey(error: unknown): NativeFileFailureKey {
  if (error instanceof NativeFileFailure) return error.key;
  return error instanceof FileTransferProtocolError ? 'assembly.error.internal' : 'file.openFailed';
}

export function saveFailureMessageKey(error: unknown):
  NativeFileFailureKey | 'file.saveRecoveryCopyRetained' {
  if (error instanceof NativeFileFailure) return error.key;
  if (error instanceof FileTransferProtocolError) return 'assembly.error.internal';
  return hasSaveRecoveryCopy(error) ? 'file.saveRecoveryCopyRetained' : 'file.saveFailed';
}
