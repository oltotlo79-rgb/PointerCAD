import type { ArchiveReadSource } from '@pointercad/io';
import { drawingSourceInputHash, EMPTY_PART_LIBRARY, emptyEmbeddedPartAttachments,
  type DrawingSourceInput, type EmbeddedPartFile } from '@pointercad/model';
import type { AppState } from '../store/appState.js';
import type { FileGateway } from './fileGateway.js';

export type OriginUnavailableReason = 'permission' | 'location-changed' | 'linked-entry' | 'different-entry'
  | 'unsafe-path' | 'different-document';

export type ExternalOriginFailure =
  | { readonly status: 'missing' }
  | { readonly status: 'unavailable'; readonly reason?: OriginUnavailableReason };

export type ExternalOriginRead =
  | ExternalOriginFailure
  | { readonly status: 'readable'; readonly source: ArchiveReadSource;
      finish(): Promise<void>; close(): Promise<void> };

/** Authority comes from a picker. A stored provenance value is only a lookup key. */
export interface SelectedOrigin {
  read(signal: AbortSignal): Promise<ExternalOriginRead>;
  sameEntry?(other: SelectedOrigin): Promise<boolean>;
}

interface ReferenceMetadata {
  readonly fileName: string;
  readonly path: string;
  readonly importedAt: string;
  readonly contentHash: string;
  readonly attachmentsDigest?: string;
}

export interface OriginReference {
  readonly kind: 'part' | 'assembly';
  readonly documentId: string;
  readonly metadata: ReferenceMetadata;
}

interface OriginBinding {
  readonly baseline: ReferenceBaseline;
}

export interface ReferenceBaseline {
  readonly contentHash: string;
  readonly attachmentsDigest?: string;
}

interface GatewayOrigins {
  // These keys and digests carry no authority. Keep them until the gateway is released,
  // including after eviction, so a known selection still reports "unavailable".
  readonly references: Map<string, OriginBinding>;
  readonly grants: Map<OriginBinding, SelectedOrigin>;
}

// Local to this gateway/session. The archive supplies neither a capability nor a filesystem locator.
const origins = new WeakMap<FileGateway, GatewayOrigins>();
const MAX_REFERENCES = 512;

function originState(gateway: FileGateway): GatewayOrigins {
  const existing = origins.get(gateway);
  if (existing !== undefined) return existing;
  const created: GatewayOrigins = { references: new Map(), grants: new Map() };
  origins.set(gateway, created);
  return created;
}

function validPath(path: string): boolean {
  return path === '' || path.split(/[\\/]/u).every(segment =>
    segment !== '' && segment !== '.' && segment !== '..' && !/[:\p{Cc}]/u.test(segment));
}

function referenceKey(reference: OriginReference): string {
  const { metadata } = reference;
  return JSON.stringify([reference.kind, reference.documentId, metadata.fileName, metadata.path,
    metadata.contentHash, metadata.attachmentsDigest, metadata.importedAt]);
}

function grantOrigin(state: GatewayOrigins, binding: OriginBinding, origin: SelectedOrigin): void {
  state.grants.delete(binding);
  if (state.grants.size >= MAX_REFERENCES) {
    const oldest = state.grants.keys().next().value;
    if (oldest !== undefined) state.grants.delete(oldest);
  }
  state.grants.set(binding, origin);
}

export function rememberOrigin(gateway: FileGateway, reference: OriginReference, origin: SelectedOrigin | null,
  baseline: ReferenceBaseline = reference.metadata): void {
  if (!validPath(reference.metadata.path)) return;
  const state = originState(gateway), key = referenceKey(reference);
  const { contentHash, attachmentsDigest } = baseline;
  const binding = { baseline: { contentHash, ...(attachmentsDigest === undefined ? {} : { attachmentsDigest }) } };
  state.references.set(key, binding);
  if (origin !== null) grantOrigin(state, binding, origin);
}

/** Repeated placement may refresh a grant only when both picks prove the same entry. */
export async function reselectOrigin(gateway: FileGateway, reference: OriginReference, selected: SelectedOrigin,
  isCurrent: () => boolean): Promise<void> {
  const state = origins.get(gateway), key = referenceKey(reference);
  const binding = state?.references.get(key);
  if (state === undefined || binding === undefined) return;
  const previous = state.grants.get(binding);
  if (previous === undefined) return;
  const same = previous === selected || await previous.sameEntry?.(selected).catch(() => false);
  if (same === true && isCurrent() && state.references.get(key) === binding && state.grants.get(binding) === previous) {
    grantOrigin(state, binding, selected);
  }
}

/** Local edits create a new embedded digest, with the same selected entry and baseline. */
export function retainPartOrigin(gateway: FileGateway, documentId: string, previous: EmbeddedPartFile, next: EmbeddedPartFile): void {
  const references = origins.get(gateway)?.references;
  const binding = references?.get(referenceKey({ kind: 'part', documentId, metadata: previous }));
  if (binding !== undefined) references?.set(referenceKey({ kind: 'part', documentId, metadata: next }), binding);
}

/** undefined denotes a legacy/internal reference with no evidence that an external origin was selected. */
export function originForReference(gateway: FileGateway, reference: OriginReference):
  { readonly origin: SelectedOrigin; readonly baseline: ReferenceBaseline } | 'unsafe-path' | null | undefined {
  const { path } = reference.metadata;
  if (!validPath(path)) return 'unsafe-path';
  const state = origins.get(gateway), binding = state?.references.get(referenceKey(reference));
  if (binding === undefined) return path === '' ? undefined : null;
  const origin = state?.grants.get(binding);
  return origin === undefined ? null : { origin, baseline: binding.baseline };
}

/** Use the native document and attachments the reader returned. A drawing's flat view is local to the drawing. */
export function originDrawingHash(input: DrawingSourceInput): Promise<string> {
  return input.sourceKind === 'part'
    ? drawingSourceInputHash({ sourceKind: 'part', document: input.document,
        attachments: input.attachments ?? emptyEmbeddedPartAttachments() })
    : drawingSourceInputHash({ ...input, library: input.library ?? EMPTY_PART_LIBRARY });
}

interface OpenedOrigin {
  readonly documentId: string;
  readonly gateway: FileGateway;
  readonly origin: SelectedOrigin | null;
  baseline(): Promise<ReferenceBaseline>;
}

// The saved snapshot owns this entry. Undo and unsaved edits keep the saved snapshot;
// closing/replacing it lets the input and attachments be collected.
const openedOrigins = new WeakMap<DrawingSourceInput['document'], OpenedOrigin>();

export function rememberOpenedOrigin(state: AppState, saved: DrawingSourceInput['document'],
  origin: SelectedOrigin | null, input: DrawingSourceInput): void {
  let baseline: Promise<ReferenceBaseline> | undefined;
  openedOrigins.set(saved, {
    documentId: state.activeDocumentId, gateway: state.fileGateway, origin,
    baseline: () => baseline ??= originDrawingHash(input).then(contentHash => ({ contentHash })),
  });
}

export function openedOrigin(state: AppState): OpenedOrigin | undefined {
  const saved = state.assembly === null ? state.savedDocument : state.savedAssembly?.document;
  const opened = saved == null ? undefined : openedOrigins.get(saved);
  return opened?.documentId === state.activeDocumentId && opened.gateway === state.fileGateway ? opened : undefined;
}
