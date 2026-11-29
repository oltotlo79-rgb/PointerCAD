import type { IpcMainInvokeEvent, WebFrameMain } from 'electron';
import type { NativeFileFailureReceipt } from '@pointercad/ui/save-errors';

const capableFrames = new WeakSet<WebFrameMain>();

export function enableNativeFileDiagnostics(event: IpcMainInvokeEvent): void {
  const frame = event.senderFrame;
  if (frame != null) capableFrames.add(frame);
}

const PERMISSION_CODES = new Set(['EACCES', 'EPERM', 'EROFS']);
const IO_CODES = new Set([
  'EIO', 'ENOSPC', 'EDQUOT', 'ENOENT', 'ENOTDIR', 'EISDIR', 'EEXIST', 'EBUSY',
  'EAGAIN', 'EMFILE', 'ENFILE', 'EFBIG', 'ETIMEDOUT', 'ENODEV', 'ENXIO', 'ESTALE', 'ENAMETOOLONG',
]);

export class NativeFileRejection extends Error {
  constructor(message: string, cause: unknown) {
    super(message, { cause });
  }
}

export async function nativeFileReply<T>(
  event: IpcMainInvokeEvent,
  operation: () => Promise<T>,
): Promise<T | NativeFileFailureReceipt> {
  try {
    return await operation();
  } catch (error) {
    const frame = event.senderFrame;
    if (frame == null || !capableFrames.has(frame) || !(error instanceof NativeFileRejection)) throw error;
    const cause: unknown = error.cause;
    const code = cause instanceof Error && 'code' in cause && typeof cause.code === 'string' ? cause.code : '';
    const reason = PERMISSION_CODES.has(code) ? 'permission' : IO_CODES.has(code) ? 'io' : 'internal';
    console.error('PointerCAD native file operation', error);
    return { kind: 'nativeFileFailure', reason };
  }
}
