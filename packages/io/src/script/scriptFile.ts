import { SCRIPT_FILE_LIMITS, readScriptFileValue, type ScriptFile, type ScriptFileRead } from '@pointercad/model/scripting';

/** Check bytes before decoding or allocating a JSON tree. Invalid UTF-8 is not silently repaired. */
export async function decodeScriptFile(bytes: Uint8Array): Promise<ScriptFileRead> {
  if (bytes.byteLength > SCRIPT_FILE_LIMITS.bytes) return { ok: false, reason: 'bytes' };
  try { const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); return await readScriptFileValue(value); }
  catch { return { ok: false, reason: 'format' }; }
}
export class ScriptFileWriteError extends Error {
  constructor(readonly code: 'invalidData' | 'byteLimit', message: string) {
    super(message);
  }
}

export async function encodeScriptFile(file: ScriptFile): Promise<Uint8Array> {
  const checked = await readScriptFileValue(file);
  if (!checked.ok) throw new ScriptFileWriteError('invalidData', 'script.saveRefused.invalidData');
  const bytes = new TextEncoder().encode(JSON.stringify(checked.file));
  if (bytes.byteLength > SCRIPT_FILE_LIMITS.bytes) throw new ScriptFileWriteError('byteLimit', 'script.saveRefused.byteLimit');
  return bytes;
}
