import { constants, promises as fs } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export interface DesktopOrigin {
  readonly path: string;
  readonly parent: string;
  readonly fileIdentity: FileIdentity;
  readonly parentIdentity: FileIdentity;
}

interface FileIdentity {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly birthtimeNs: bigint;
}

function sameIdentity(expected: FileIdentity, current: FileIdentity): boolean {
  return expected.ino > 0n && expected.ino === current.ino && expected.dev === current.dev
    && expected.birthtimeNs === current.birthtimeNs;
}

export function sameDesktopOrigin(left: DesktopOrigin, right: DesktopOrigin): boolean {
  return samePath(left.path, right.path) && sameIdentity(left.fileIdentity, right.fileIdentity)
    && sameIdentity(left.parentIdentity, right.parentIdentity);
}

function samePath(left: string, right: string): boolean {
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

function fileStat(path: string): Promise<BigIntStats> {
  return fs.lstat(path, { bigint: true });
}

/** Capture only an entry already selected in the dialog and opened for the caller. */
export async function captureDesktopOrigin(path: string, handle: FileHandle): Promise<DesktopOrigin | undefined> {
  const absolute = resolve(path), parent = dirname(absolute);
  try {
    const canonical = await fs.realpath(absolute);
    if (!samePath(canonical, absolute)) return undefined;
    const opened = await handle.stat({ bigint: true });
    const [directory, entry] = await Promise.all([fileStat(parent), fileStat(absolute)]);
    if (!directory.isDirectory() || directory.ino <= 0n
      || !entry.isFile() || !sameIdentity(entry, opened)) return undefined;
    return { path: absolute, parent, fileIdentity: { dev: entry.dev, ino: entry.ino, birthtimeNs: entry.birthtimeNs },
      parentIdentity: { dev: directory.dev, ino: directory.ino, birthtimeNs: directory.birthtimeNs } };
  } catch {
    // The interactive selection still works on filesystems that cannot prove durable entry identity.
    return undefined;
  }
}

async function sameSelectedParent(origin: DesktopOrigin): Promise<boolean> {
  const parent = await fileStat(origin.parent);
  return parent.isDirectory() && sameIdentity(origin.parentIdentity, parent)
    && samePath(await fs.realpath(origin.parent), origin.parent);
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

type OriginReadFailure = 'missing' | 'unavailable' | 'location-changed' | 'linked-entry' | 'different-entry' | 'permission';

async function selectedEntry(origin: DesktopOrigin): Promise<BigIntStats | OriginReadFailure> {
  if (!(await sameSelectedParent(origin))) return 'location-changed';
  try {
    const entry = await fileStat(origin.path);
    if (entry.isSymbolicLink()) return 'linked-entry';
    return entry.isFile() && sameIdentity(origin.fileIdentity, entry) ? entry : 'different-entry';
  } catch (error) {
    if (!isMissing(error)) throw error;
    return await sameSelectedParent(origin) ? 'missing' : 'location-changed';
  }
}

type OpenedOrigin = {
  readonly status: 'readable';
  readonly handle: FileHandle;
  readonly size: number;
  readonly modifiedAt: number;
} | { readonly status: OriginReadFailure };

/** An exact prior selection only. Never return a handle before fstat proves its identity. */
export async function openDesktopOrigin(origin: DesktopOrigin): Promise<OpenedOrigin> {
  let handle: FileHandle | undefined;
  try {
    const entry = await selectedEntry(origin);
    if (typeof entry === 'string') return { status: entry };
    handle = await fs.open(origin.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const opened = await handle.stat({ bigint: true });
    const { size, mtimeMs: modifiedAt } = await handle.stat();
    if (!opened.isFile() || !sameIdentity(origin.fileIdentity, opened)
      || !Number.isSafeInteger(size) || size < 0 || !await desktopOriginStillSelected(origin)) {
      return { status: 'unavailable' };
    }
    const readable = handle;
    handle = undefined;
    return { status: 'readable', handle: readable, size, modifiedAt };
  } catch (error) {
    if (isMissing(error)) return { status: 'location-changed' };
    if (error instanceof Error && 'code' in error && (error.code === 'EACCES' || error.code === 'EPERM')) {
      return { status: 'permission' };
    }
    return { status: 'unavailable' };
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

export async function desktopOriginStillSelected(origin: DesktopOrigin): Promise<boolean> {
  try { return typeof await selectedEntry(origin) !== 'string'; }
  catch { return false; }
}

/** Check the prior selection and the synced temporary file before replacing the entry. */
export async function canReplaceDesktopOrigin(origin: DesktopOrigin, temporary: DesktopOrigin): Promise<boolean> {
  const volume = temporary.fileIdentity.dev;
  if (volume === 0n || volume !== origin.fileIdentity.dev || volume !== origin.parentIdentity.dev) return false;
  return samePath(origin.parent, temporary.parent) && sameIdentity(origin.parentIdentity, temporary.parentIdentity)
    && await desktopOriginStillSelected(temporary) && await desktopOriginStillSelected(origin);
}

/** The same open temporary file crosses rename. NTFS may give it the old name's creation time. */
export async function captureDesktopOriginReplacement(origin: DesktopOrigin, temporary: DesktopOrigin,
  handle: FileHandle): Promise<DesktopOrigin | undefined> {
  const committed = await captureDesktopOrigin(origin.path, handle);
  if (committed === undefined || committed.fileIdentity.dev !== temporary.fileIdentity.dev
    || committed.fileIdentity.ino !== temporary.fileIdentity.ino
    || !sameIdentity(origin.parentIdentity, committed.parentIdentity)
    || !await sameSelectedParent(origin).catch(() => false)) return undefined;
  return committed;
}
