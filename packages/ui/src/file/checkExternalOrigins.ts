import { attachmentsDigestOf, contentHashOf, drawingSourceInputOf, partLibraryOfBundle,
  type AssemblyDocument, type DrawingSourceInput, type PartLibrary } from '@pointercad/model';
import { messageText } from '../i18n/failureMessage.js';
import { t, type MessageKey } from '../i18n/t.js';
import type { AppState } from '../store/appState.js';
import { beginDocumentRequest } from '../store/documentRequest.js';
import { useAppStore } from '../store/useAppStore.js';
import type { ArchiveReadSource } from '@pointercad/io';
import { readPcadRangesInWorker, type PcadReadControl } from './pcadReadWorker.js';
import { originDrawingHash, originForReference, type ExternalOriginFailure, type OriginReference, type OriginUnavailableReason,
  type ReferenceBaseline, type SelectedOrigin } from './selectedOrigin.js';

type Outcome = 'same' | 'changed' | 'missing' | 'unavailable';
interface Finding {
  readonly outcome: Exclude<Outcome, 'same'>;
  readonly name: string;
  readonly reason?: OriginUnavailableReason;
}
interface ReferenceCheck extends OriginReference {
  readonly comparison: 'assembly' | 'drawing';
}
interface GrantedCheck {
  readonly check: ReferenceCheck;
  readonly baseline: ReferenceBaseline;
}

function reachableParts(document: AssemblyDocument, library: PartLibrary): ReadonlySet<string> {
  const refs = new Set<string>(), seen = new Set<AssemblyDocument>(), pending = [document];
  for (const assembly of pending) {
    if (seen.has(assembly)) continue;
    seen.add(assembly);
    for (const { source } of assembly.components) {
      if (source.kind === 'part') refs.add(source.partRef);
      if (source.kind !== 'subAssembly') continue;
      const nested = library.assemblies?.get(source.assemblyRef);
      if (nested !== undefined) pending.push(nested);
    }
  }
  return refs;
}

function assemblyChecks(document: AssemblyDocument, library: PartLibrary): ReferenceCheck[] {
  const refs = reachableParts(document, library);
  const checks: ReferenceCheck[] = [];
  for (const metadata of library.partFiles) {
    if (!refs.has(metadata.ref)) continue;
    const embedded = library.parts.get(metadata.ref);
    if (embedded === undefined || !library.attachments.has(metadata.ref)) continue;
    checks.push({ kind: 'part', documentId: embedded.id, metadata, comparison: 'assembly' });
  }
  return checks;
}

function drawingChecks(state: AppState): ReferenceCheck[] {
  const metadata = state.drawing?.source;
  if (metadata === undefined) return [];
  const source = state.drawingSources.sources.find(entry => entry.metadata.sourceRef === metadata.sourceRef);
  const embedded = source === undefined ? null : drawingSourceInputOf(source);
  if (embedded === null) return [];
  return [{ kind: embedded.sourceKind, documentId: embedded.document.id, metadata, comparison: 'drawing' }];
}

async function digestOriginal(input: DrawingSourceInput, comparison: ReferenceCheck['comparison']): Promise<ReferenceBaseline> {
  if (comparison === 'drawing') return { contentHash: await originDrawingHash(input) };
  if (input.sourceKind !== 'part' || input.attachments === undefined) throw new Error('Invalid assembly origin');
  return { contentHash: await contentHashOf(input.document), attachmentsDigest: await attachmentsDigestOf(input.attachments) };
}

async function readOriginal(kind: OriginReference['kind'], source: ArchiveReadSource, control: PcadReadControl): Promise<DrawingSourceInput | null> {
  if (kind === 'part') {
    const { result } = await readPcadRangesInWorker('part', source, false, control);
    return result.ok ? { sourceKind: 'part', document: result.document, attachments: result.attachments } : null;
  }
  const { result } = await readPcadRangesInWorker('assembly', source, false, control);
  if (!result.ok || result.bundle.kind !== 'assembly') return null;
  return { sourceKind: 'assembly', document: result.bundle.document, library: partLibraryOfBundle(result.bundle) };
}

async function readSelected(kind: OriginReference['kind'], origin: SelectedOrigin, signal: AbortSignal):
  Promise<DrawingSourceInput | ExternalOriginFailure> {
  try {
    const access = await origin.read(signal);
    if (access.status !== 'readable') return access;
    try {
      const input = await readOriginal(kind, access.source, { signal });
      await access.finish();
      return input ?? { status: 'unavailable' };
    } finally {
      await access.close();
    }
  } catch {
    return { status: 'unavailable' };
  }
}

type CheckedOrigin = { readonly documentId: string; readonly digest: ReferenceBaseline } | ExternalOriginFailure;

function findingOf({ check, baseline }: GrantedCheck, input: CheckedOrigin): Finding | null {
  const name = check.metadata.fileName;
  if ('status' in input) {
    return input.status === 'missing' ? { outcome: 'missing', name }
      : { outcome: 'unavailable', name, ...(input.reason === undefined ? {} : { reason: input.reason }) };
  }
  if (input.documentId !== check.documentId) return { outcome: 'unavailable', name, reason: 'different-document' };
  return input.digest.contentHash === baseline.contentHash && input.digest.attachmentsDigest === baseline.attachmentsDigest
    ? null : { outcome: 'changed', name };
}

function groupsOf(state: AppState, checks: readonly ReferenceCheck[], findings: Finding[]):
  Map<SelectedOrigin, GrantedCheck[]> {
  const groups = new Map<SelectedOrigin, GrantedCheck[]>();
  for (const check of checks) {
    const origin = originForReference(state.fileGateway, check);
    if (origin === undefined) continue;
    if (origin === null || origin === 'unsafe-path') {
      findings.push({ outcome: 'unavailable', name: check.metadata.fileName,
        ...(origin === 'unsafe-path' ? { reason: origin } : {}) });
    } else {
      let group = groups.get(origin.origin);
      if (group === undefined) { group = []; groups.set(origin.origin, group); }
      group.push({ check, baseline: origin.baseline });
    }
  }
  return groups;
}

async function checkSelected(check: ReferenceCheck, origin: SelectedOrigin, signal: AbortSignal): Promise<CheckedOrigin> {
  const read = await readSelected(check.kind, origin, signal);
  if ('status' in read) return read;
  signal.throwIfAborted();
  try { return { documentId: read.document.id, digest: await digestOriginal(read, check.comparison) }; }
  catch { return { status: 'unavailable' }; }
}

function grantStatus(state: AppState, origin: SelectedOrigin, granted: GrantedCheck): 'current' | 'unavailable' | 'replaced' {
  const current = originForReference(state.fileGateway, granted.check);
  if (current === null) return 'unavailable';
  return typeof current === 'object' && current.origin === origin && current.baseline === granted.baseline ? 'current' : 'replaced';
}

async function checkOrigins(state: AppState, checks: readonly ReferenceCheck[], signal: AbortSignal): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const [origin, group] of groupsOf(state, checks, findings)) {
    signal.throwIfAborted();
    const first = group.find(granted => grantStatus(state, origin, granted) === 'current');
    const input = first === undefined ? { status: 'unavailable' } as const : await checkSelected(first.check, origin, signal);
    const groupFindings = new Set<string>();
    for (const check of group) {
      signal.throwIfAborted();
      const status = grantStatus(state, origin, check);
      if (status === 'replaced') continue;
      const finding = findingOf(check, status === 'unavailable' ? { status } : input);
      if (finding === null) continue;
      const key = JSON.stringify([finding.outcome, finding.name, finding.reason]);
      if (groupFindings.has(key)) continue;
      groupFindings.add(key);
      findings.push(finding);
    }
  }
  return findings;
}

const warnings = {
  assembly: { changed: 'assemblyError.partFileUpdated', missing: 'assemblyError.partFileMissing',
    unavailable: 'file.origin.assemblyUnavailable' },
  drawing: { changed: 'drawing.error.sourceUpdated', missing: 'drawing.error.sourceMissing',
    unavailable: 'file.origin.drawingUnavailable' },
} as const satisfies Record<'assembly' | 'drawing', Record<Finding['outcome'], MessageKey>>;

const reasonKeys = {
  permission: 'file.origin.permission',
  'location-changed': 'file.origin.locationChanged',
  'linked-entry': 'file.origin.linkedEntry',
  'different-entry': 'file.origin.differentEntry',
  'unsafe-path': 'file.origin.unsafePath',
  'different-document': 'file.origin.differentDocument',
} as const satisfies Record<OriginUnavailableReason, MessageKey>;

function warningDetail(kind: 'assembly' | 'drawing', findings: readonly Finding[]): string {
  const labels = new Map<Finding['outcome'], string[]>();
  const reasons = new Set<OriginUnavailableReason>();
  for (const { outcome, name, reason } of findings) {
    if (reason !== undefined) reasons.add(reason);
    let names = labels.get(outcome);
    if (names === undefined) { names = []; labels.set(outcome, names); }
    names.push(name.replace(/[\p{Cc}\p{Bidi_Control}]/gu, '').slice(0, 80));
  }
  const summaries = [...labels].map(([outcome, names]) => messageText({ key: 'file.origin.references', parameters: {
    status: t(`file.origin.${outcome}`), names: [...new Set(names)].slice(0, 3).join('、'), count: String(names.length),
  } }));
  const action = t(kind === 'assembly' ? 'assembly.refresh.action' : 'drawing.sourceRefresh.title');
  const guidance = messageText({ key: kind === 'assembly' ? 'file.origin.assemblyRefresh' : 'file.origin.drawingRefresh',
    parameters: { action } });
  return [...summaries, ...[...reasons].map(reason => t(reasonKeys[reason])), guidance].join(' ');
}

let cancelActiveCheck: (() => void) | undefined;

export function cancelOriginCheck(): void {
  cancelActiveCheck?.();
}

export function checkOpenedOrigins(kind: 'assembly' | 'drawing', state: AppState): void {
  const checks = kind === 'assembly' && state.assembly !== null
    ? assemblyChecks(state.assembly, state.assemblyLibrary) : drawingChecks(state);
  cancelOriginCheck();
  if (checks.length === 0) return;
  const controller = new AbortController(), request = beginDocumentRequest('external-origin', state);
  const stop = useAppStore.subscribe(() => { if (!request.isCurrent()) cancel(); });
  const cancel = () => {
    controller.abort();
    stop();
    if (cancelActiveCheck !== cancel) return;
    cancelActiveCheck = undefined;
    if (useAppStore.getState().externalOriginMessage !== null) useAppStore.setState({ externalOriginMessage: null });
  };
  cancelActiveCheck = cancel;
  void checkOrigins(state, checks, controller.signal).then(findings => {
    if (controller.signal.aborted || !request.isCurrent() || findings.length === 0) { cancel(); return; }
    const first = findings.find(item => item.outcome === 'changed')
      ?? findings.find(item => item.outcome === 'missing') ?? findings[0];
    if (first === undefined) { cancel(); return; }
    useAppStore.setState({ externalOriginMessage: { key: 'file.origin.warning', failed: true, parameters: {
      warning: t(warnings[kind][first.outcome]), detail: warningDetail(kind, findings),
    } } });
  }).catch(cancel);
}
