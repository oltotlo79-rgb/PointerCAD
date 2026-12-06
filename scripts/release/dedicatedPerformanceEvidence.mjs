import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { readFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, posix, relative, resolve, sep, win32 } from 'node:path';
import { sourceFileHash, sourceText } from './desktopFileInventory.mjs';
import { W21_DESKTOP_ENTRIES, W21_DESKTOP_FORMAT } from '../lib/w21DesktopBuild.mjs';
import { offlineAssetUrl } from '../vite/offlineProtocol.mjs';
import { checkDelegatedFreshBuild, FRESH_BUILD_SOURCE_ROLES, readFreshBuildConfig } from './freshBuildEvidence.mjs';

const CONFIG = 'e2e/playwright.config.ts';
const W21_BROWSER_SPEC = 'occt-compile-reuse-solid.spec.ts';
const W21_ELECTRON_SPEC = 'electron-occt-compile-reuse.spec.ts';
const W21_ELECTRON_SOURCE = `e2e/tests/${W21_ELECTRON_SPEC}`;
const HOSTS = ['functional', 'firefox', 'electron'];
const SCENARIOS = ['input', 'ADD-23', 'ADD-17', 'hemisphere'];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const requireValue = (condition, message) => { if (!condition) throw new Error(message); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Faithful run-local port of owned_job_cpu.py r4 (14e737b5...). No cross-run population predicate.
const finite = value => typeof value === 'number' && Number.isFinite(value);
const positive = value => finite(value) && value > 0;
const integer = value => Number.isInteger(value);
const unicodeOrder = (a, b) => {
  const left = Array.from(a, character => character.codePointAt(0)), right = Array.from(b, character => character.codePointAt(0));
  for (let index = 0; index < Math.min(left.length, right.length); index++) if (left[index] !== right[index]) return left[index] - right[index];
  return left.length - right.length;
};
const equalRaw = (a, b) => {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => equalRaw(v, b[i]));
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const keys = Object.keys(a).sort(), other = Object.keys(b).sort();
    return equalRaw(keys, other) && keys.every(key => equalRaw(a[key], b[key]));
  }
  return false;
};
function rawIdentity(row) {
  const value = row?.identity;
  return value && integer(row.serial) && typeof value.documentId === 'string' && integer(value.documentVersion)
    && typeof value.editorId === 'string' && integer(value.inputRevision)
    ? [row.serial, value.documentId, value.documentVersion, value.editorId, value.inputRevision] : null;
}
const sameIdentity = (a, b) => rawIdentity(a) !== null && equalRaw(rawIdentity(a), rawIdentity(b));
const nonterminal = kind => ['math-pace', 'math-phase', 'math-worker-retire'].includes(kind);
function pairRawOccurrences(transport, phases, clients, editors) {
  const hosts = new Map(), pairs = new Map();
  for (const row of transport) {
    requireValue(finite(row.timeOrigin) && finite(row.at) && integer(row.worker) && row.worker >= 1, 'Invalid transport clock/Worker');
    const key = JSON.stringify([row.timeOrigin, row.worker]);
    requireValue(hosts.has(key) || row.event === 'request', 'Orphan transport event');
    if (!hosts.has(key)) hosts.set(key, { all: [], pending: [], at: -Infinity, terminated: false });
    const host = hosts.get(key);
    requireValue(row.at >= host.at && (!host.terminated || row.event === 'reply'), 'Transport order after termination');
    host.at = row.at;
    if (row.event === 'request') {
      requireValue(rawIdentity(row) && integer(row.occurrence) && row.occurrence === host.all.length + 1, 'Invalid actual occurrence');
      const pair = { request: row, events: [], phases: [] };
      host.all.push(pair); host.pending.push(pair); pairs.set(row, pair);
    } else if (row.event === 'terminate') {
      requireValue(equalRaw(row.pendingOccurrences, host.pending.map(pair => pair.request.occurrence)), 'Unproven termination');
      for (const pair of host.pending) pair.events.push(row);
      host.terminated = true;
    } else if (row.event === 'reply') {
      requireValue(row.kind !== 'math-failed' && typeof row.kind === 'string', 'Failed or invalid reply');
      requireValue(host.pending.length > 0 && row.occurrence === host.pending[0].request.occurrence, 'Unmatched or stale delivery');
      const pair = host.pending[0];
      requireValue(['math-pace', 'math-worker-retire'].includes(row.kind) || sameIdentity(row, pair.request), 'Reply identity mismatch');
      pair.events.push(row);
      if (!nonterminal(row.kind)) host.pending.shift();
    } else throw new Error('Invalid or failed transport event');
  }
  requireValue(clients.every(row => rawIdentity(row) && integer(row.client) && row.client >= 1 && finite(row.timeOrigin) && finite(row.at)
    && ['dispatch', 'dispatched', 'complete', 'finished'].includes(row.event)
    && (!['complete', 'finished'].includes(row.event) || ['result', 'cancelled', 'disposed'].includes(row.status))), 'Invalid or failed client evidence');
  requireValue(editors.every(row => rawIdentity({ ...row, serial: 0 }) && integer(row.session) && row.session >= 1
    && finite(row.timeOrigin) && finite(row.at) && ['abort', 'discard', 'apply'].includes(row.event)), 'Invalid editor evidence');
  const usedClients = new Set();
  for (const pair of pairs.values()) {
    const request = pair.request;
    const matches = clients.filter(row => row.event === 'dispatch' && sameIdentity(row, request) && row.timeOrigin === request.timeOrigin
      && finite(row.at) && row.at <= request.at && clients.some(end => end.client === row.client && end.serial === row.serial
        && end.timeOrigin === row.timeOrigin && end.event === 'complete' && finite(end.at) && end.at >= request.at));
    requireValue(matches.length === 1, 'Missing or ambiguous actual client');
    const dispatch = matches[0], clientKey = JSON.stringify([dispatch.timeOrigin, dispatch.client, dispatch.serial]);
    requireValue(!usedClients.has(clientKey), 'Client occurrence reused'); usedClients.add(clientKey);
    const rows = clients.filter(row => JSON.stringify([row.timeOrigin, row.client, row.serial]) === clientKey);
    const boundaries = ['dispatch', 'dispatched', 'complete', 'finished'].map(name => rows.filter(row => row.event === name));
    requireValue(rows.length === 4 && boundaries.every(items => items.length === 1) && rows.every(row => sameIdentity(row, request) && finite(row.at)), 'Missing actual client boundary');
    const [posted, completion, finished] = boundaries.slice(1).map(items => items[0]);
    requireValue(dispatch.at <= posted.at && posted.at <= completion.at && completion.at <= finished.at
      && completion.status === finished.status && completion.replaceWorker === finished.replaceWorker, 'Client completion order');
    pair.completion = completion;
    if (completion.status === 'result') continue;
    requireValue(['cancelled', 'disposed'].includes(completion.status) && completion.replaceWorker === true, 'Failed actual client completion');
    const terminated = pair.events.filter(row => row.event === 'terminate' && completion.at <= row.at && row.at <= finished.at);
    const evidence = editors.filter(row => row.timeOrigin === request.timeOrigin && sameIdentity({ ...row, serial: request.serial }, request) && finite(row.at));
    const aborts = evidence.filter(row => row.event === 'abort' && dispatch.at <= row.at && row.at <= completion.at);
    const discards = evidence.filter(row => row.event === 'discard' && row.at >= finished.at);
    const documentMath = request.identity.editorId === 'document-math';
    requireValue(terminated.length === 1 && (documentMath || (aborts.length === 1 && discards.length === 1 && aborts[0].session === discards[0].session))
      && !evidence.some(row => row.event === 'apply' && row.at >= dispatch.at), 'Unproven cancellation/non-adoption');
    pair.cancellation = { client: completion.client, status: completion.status, completedAt: completion.at, finishedAt: finished.at,
      terminationAt: terminated[0].at, nonAdoption: documentMath ? 'document-math-non-result-branch' : 'editor-discard',
      editorSession: documentMath ? null : aborts[0].session, abortAt: documentMath ? null : aborts[0].at, discardAt: documentMath ? null : discards[0].at };
  }
  const groups = new Map();
  for (const row of phases) {
    requireValue(row.failed !== true, 'Failed Worker request');
    if (['module-ready', 'backend-ready'].includes(row.phase)) continue;
    requireValue(typeof row.worker === 'string' && row.worker && finite(row.timeOrigin) && finite(row.atMs), 'Invalid phase clock/Worker');
    if (!groups.has(row.worker)) groups.set(row.worker, []);
    const worker = groups.get(row.worker), previous = worker.at(-1)?.at(-1);
    requireValue(!previous || (row.timeOrigin === previous.timeOrigin && row.atMs >= previous.atMs), 'Phase clock order');
    // A terminated Worker may lose its opening row; only the narrow lost-opening form below may own such a group.
    const opening = worker.at(-1)?.[0];
    if (!opening || row.phase === 'request-received' || !equalRaw(rawIdentity(row), rawIdentity(opening))) worker.push([row]);
    else worker.at(-1).push(row);
  }
  const used = new Set();
  for (const host of hosts.values()) {
    const candidates = [];
    for (const [worker, rows] of groups) {
      if (rows.length > host.all.length) continue;
      const matches = rows.every((group, index) => {
        const pair = host.all[index], request = pair.request, received = group[0];
        return pair.events.length > 0 && group.every(row => sameIdentity(row, request))
          // Lost opening: one request-start (emitted right after request-received without an await), seen only after the proven terminate.
          && (received.phase === 'request-received' || (Boolean(pair.cancellation) && group.length === 1 && received.phase === 'request-start'
            && received.timeOrigin + received.atMs >= request.timeOrigin + pair.cancellation.terminationAt))
          && request.timeOrigin + request.at <= received.timeOrigin + received.atMs
          && (pair.cancellation || received.timeOrigin + received.atMs <= request.timeOrigin + pair.events.at(-1).at);
      });
      if (matches && host.all.slice(rows.length).every(pair => pair.events.some(row => row.event === 'terminate'))) candidates.push([worker, rows]);
    }
    if (!candidates.length && host.all.every(pair => pair.events.some(row => row.event === 'terminate'))) continue;
    requireValue(candidates.length === 1 && !used.has(candidates[0][0]), 'Missing or ambiguous Worker occurrence sequence');
    const [worker, rows] = candidates[0]; used.add(worker);
    rows.forEach((group, index) => { host.all[index].phases = group; });
  }
  requireValue(used.size === groups.size, 'Unmatched diagnostic Worker');
  for (const pair of pairs.values()) {
    const pace = pair.events.filter(row => row.kind === 'math-pace'), termination = pair.events.find(row => row.event === 'terminate');
    const terminal = pair.events.find(row => row.event === 'reply' && !nonterminal(row.kind));
    const cancelled = Boolean(pair.cancellation), starts = pair.phases.filter(row => row.phase === 'request-start');
    const engine = pair.phases.filter(row => String(row.phase).startsWith('engine-')), progress = pair.events.filter(row => row.kind === 'math-phase');
    requireValue(cancelled || (!(pace.length && !pair.phases.length) && engine.length === progress.length
      && engine.every((row, index) => row.phase === 'engine-' + String(progress[index].phase))), 'Missing actual request phase');
    requireValue(!cancelled || (progress.length <= engine.length && progress.every((row, index) => engine[index].phase === 'engine-' + String(row.phase))
      && ['request-received', 'request-start', 'reply-ready', 'request-end'].every(name => pair.phases.filter(row => row.phase === name).length <= 1)), 'Ambiguous cancelled phase');
    requireValue(pace.length <= 1 && (cancelled || pace.length === 1) && (!pace.length || (finite(pace[0].pace) && pace[0].pace >= 1 && pace[0].pace <= 4
      && (cancelled || starts.length === 1) && starts.length <= 1 && (!starts.length || pace[0].pace === starts[0].pace))), 'Ambiguous pace delivery');
    requireValue(cancelled || !termination || terminal, 'Unproven termination');
    requireValue(cancelled || (terminal && Object.hasOwn(pair, 'completion') && !pair.phases.some(row => row.phase === 'reply-ready'
      && row.timeOrigin + row.atMs > pair.request.timeOrigin + pair.completion.at)), 'Client/Worker result clock mismatch');
  }
  return pairs;
}
function requireRawCompleteStages(sample) {
  const transport = sample.transport ?? [], phases = sample.phases ?? [], stages = sample.stageIntervals ?? [];
  const pairs = pairRawOccurrences(transport, phases, sample.clients ?? [], sample.editors ?? []);
  const requests = transport.filter(row => row.event === 'request');
  requireValue(requests.length > 0 && stages.length === requests.length, 'Every actual request requires a stage classification');
  let completed = 0;
  const used = new Set(), workerOwners = new Map(), hostWorkers = new Map();
  for (const request of requests) {
    const host = [request.timeOrigin, request.worker, request.occurrence], hostKey = JSON.stringify(host), hostWorker = JSON.stringify(host.slice(0, 2));
    requireValue(rawIdentity(request) && integer(request.worker) && request.worker >= 1 && !used.has(hostKey), 'Invalid or duplicate actual request'); used.add(hostKey);
    const pair = pairs.get(request), terminal = pair.events.filter(row => row.event === 'reply' && !nonterminal(row.kind));
    const matching = stages.filter(row => equalRaw([row.hostTimeOrigin, row.hostWorker, row.occurrence], host) && sameIdentity(row, request));
    requireValue(matching.length === 1, 'Stage/request correspondence is not one-to-one'); const stage = matching[0];
    if (pair.cancellation) {
      requireValue(stage.classification === 'cancelled-before-adoption' && stage.complete === false && equalRaw(stage.cancellation, pair.cancellation)
        && equalRaw(stage.observedPhases, pair.phases) && stage.terminalObserved === Boolean(terminal.length)
        && stage.lostOpening === (pair.phases.length > 0 && pair.phases[0].phase !== 'request-received'), 'Missing raw cancellation classification'); continue;
    }
    requireValue(terminal.length === 1 && sameIdentity(terminal[0], request) && stage.classification === 'completed' && stage.complete === true, 'Incomplete completed request or unproven termination');
    const worker = stage.worker;
    requireValue(typeof worker === 'string' && worker && (!workerOwners.has(worker) || workerOwners.get(worker) === hostWorker)
      && (!hostWorkers.has(hostWorker) || hostWorkers.get(hostWorker) === worker), 'Ambiguous Worker correspondence');
    workerOwners.set(worker, hostWorker); hostWorkers.set(hostWorker, worker); completed++;
    const samePhases = pair.phases;
    requireValue(samePhases.every(row => row.worker === worker), 'Stage Worker differs from paired diagnostics');
    const names = ['request-received', 'request-start', 'reply-ready', 'request-end'];
    requireValue(names.every(name => samePhases.filter(row => row.phase === name).length === 1), 'Missing or ambiguous actual request boundary');
    const workerPhases = phases.filter(row => row.worker === worker);
    requireValue(['module-ready', 'backend-ready'].every(name => workerPhases.filter(row => row.phase === name).length === 1), 'Missing actual Worker preparation boundary');
    const engine = samePhases.filter(row => String(row.phase).startsWith('engine-'));
    const progress = pair.events.filter(row => row.event === 'reply' && row.kind === 'math-phase');
    requireValue(engine.length === progress.length && engine.every((row, index) => row.phase === 'engine-' + String(progress[index].phase) && sameIdentity(progress[index], request)), 'Actual engine/progress observations differ');
    const boundaries = names.map(name => samePhases.find(row => row.phase === name)), origin = boundaries[0].timeOrigin, values = boundaries.map(row => row.atMs);
    requireValue([origin, request.timeOrigin, request.at, terminal[0].at, ...values].every(finite)
      && values.every((value, index) => index === 0 || value >= values[index - 1]) && samePhases.every(row => row.timeOrigin === origin)
      && origin + values[0] >= request.timeOrigin + request.at && origin + values[2] <= request.timeOrigin + terminal[0].at, 'Inconsistent actual request clocks');
    const loaded = workerPhases.find(row => row.phase === 'module-ready'), ready = workerPhases.find(row => row.phase === 'backend-ready');
    requireValue(finite(loaded.atMs) && finite(ready.atMs) && loaded.atMs <= ready.atMs && ready.atMs <= values[0]
      && loaded.timeOrigin === origin && ready.timeOrigin === origin, 'Inconsistent actual preparation clocks');
    let exactPreparation = 0, preparationStart = null, previous = values[1];
    for (const row of engine) {
      requireValue(finite(row.atMs) && previous <= row.atMs && row.atMs <= values[2], 'Inconsistent engine phase clocks'); previous = row.atMs;
      if (['engine-runtime-loading', 'engine-symbolic-import'].includes(row.phase) && preparationStart === null) preparationStart = row.atMs;
      if (row.phase === 'engine-calculating' && preparationStart !== null) { exactPreparation += row.atMs - preparationStart; preparationStart = null; }
    }
    requireValue(preparationStart === null && stage.engineMatched === true && stage.exactEngineObserved === Boolean(engine.length), 'Incomplete engine preparation');
    const posted = request.timeOrigin + request.at, end = request.timeOrigin + terminal[0].at;
    const startup = Math.max(0, Math.min(end, origin + ready.atMs) - Math.max(posted, origin + loaded.atMs));
    const preparation = startup + values[1] - values[0] + exactPreparation, calculation = values[2] - values[1] - exactPreparation, total = terminal[0].at - request.at;
    const derived = [total, preparation, calculation, total - preparation - calculation];
    const actual = ['totalMs', 'preparationMs', 'calculationMs', 'waitingAndTransportMs'].map(name => stage[name]);
    const close = (a, b) => Math.abs(a - b) <= Math.max(1e-9 * Math.max(Math.abs(a), Math.abs(b)), 1e-6);
    requireValue(stage.worker && stage.key && actual.every(value => finite(value) && value >= 0)
      && close(actual[0], actual.slice(1).reduce((sum, value) => sum + value, 0)) && actual.every((value, index) => close(value, derived[index])), 'Invalid or overlapping stage partition');
  }
  requireValue(completed > 0, 'No complete request stage partition');
  return pairs;
}
function validateTypedPayload(node) {
  requireValue(Array.isArray(node) && node.length > 0 && typeof node[0] === 'string', 'Missing typed payload');
  const [tag, value] = node;
  if (['null', 'undefined', 'negative-zero'].includes(tag) && node.length === 1) return;
  requireValue(node.length === 2, 'Invalid payload arity');
  if ((tag === 'string' && typeof value === 'string') || (tag === 'boolean' && typeof value === 'boolean')
    || (tag === 'number' && finite(value) && !Object.is(value, -0))) return;
  if (tag === 'array' && Array.isArray(value)) { value.forEach(validateTypedPayload); return; }
  if (tag === 'record' && Array.isArray(value)) {
    const keys = [];
    for (const item of value) { requireValue(Array.isArray(item) && item.length === 2 && typeof item[0] === 'string', 'Invalid payload property'); keys.push(item[0]); validateTypedPayload(item[1]); }
    requireValue(equalRaw(keys, [...new Set(keys)].sort(unicodeOrder)), 'Duplicate or unordered payload property'); return;
  }
  throw new Error('Unsupported typed payload');
}
function typedFields(node) {
  validateTypedPayload(node); requireValue(node[0] === 'record', 'Expected payload record'); return Object.fromEntries(node[1]);
}
function validateRawWork(sample) {
  const pairs = requireRawCompleteStages(sample);
  for (const request of sample.transport) {
    if (request.event !== 'request') continue;
    const pair = pairs.get(request), envelope = typedFields(request.payload);
    requireValue(equalRaw(Object.keys(envelope).sort(), ['kind', 'request', 'serial']) && equalRaw(envelope.kind, ['string', request.kind])
      && equalRaw(envelope.serial, ['number', request.serial]), 'Actual envelope differs from transport');
    requireValue(['evaluate-math', 'sample-function-curve', 'sample-function-surface', 'sample-function-implicit-surface', 'sample-function-implicit-curve',
      'solve-function-points', 'solve-curve-points', 'solve-surface-points', 'continue-curve-point', 'continue-surface-point', 'continue-function-point'].includes(request.kind), 'Unsupported actual request kind');
    const fields = typedFields(envelope.request), observed = typedFields(fields.identity);
    const identityFields = Object.fromEntries(Object.entries(request.identity).map(([key, value]) => [key, [typeof value === 'string' ? 'string' : 'number', value]]));
    requireValue(equalRaw(observed, identityFields), 'Actual payload identity differs');
    for (const terminal of pair.events.filter(row => row.event === 'reply' && !nonterminal(row.kind))) {
      requireValue(Object.keys(typedFields(terminal.outcomePayload)).every(key => ['status', 'reason'].includes(key)), 'Invalid terminal outcome');
    }
  }
}

/** Flatten the actual Playwright JSON schema, retaining suite titles for network identity. */
export function readDedicatedPlaywrightTests(report) {
  requireValue(Array.isArray(report?.suites) && Array.isArray(report.errors) && report.errors.length === 0, 'Invalid/failed Playwright report');
  const rows = [];
  const visit = (suite, parents) => {
    const titles = [...parents, suite.title];
    for (const spec of suite.specs ?? []) for (const test of spec.tests ?? []) {
      requireValue(test.expectedStatus === 'passed' && test.timeout === 180_000 && test.results?.length === 1,
        'Unexpected status, deadline or retried test');
      const result = test.results[0];
      requireValue(result.status === 'passed' && result.retry === 0 && result.errors?.length === 0, 'Failed/partial/retried test');
      rows.push({ titles, title: spec.title, project: test.projectName, result });
    }
    for (const child of suite.suites ?? []) visit(child, titles);
  };
  for (const suite of report.suites) visit(suite, []);
  return rows;
}

function body(row, name) {
  const attachments = row.result.attachments.filter(item => item.name === name);
  requireValue(attachments.length === 1 && attachments[0].contentType === 'application/json'
    && typeof attachments[0].body === 'string', `Missing unique body attachment: ${name}`);
  return JSON.parse(Buffer.from(attachments[0].body, 'base64').toString('utf8'));
}

export function checkDesktopBuildObservation(value, binding, rows) {
  const { ready, observed } = value ?? {};
  requireValue(ready && observed, 'W21 desktop build timing evidence missing');
  const { checkedAt: readyAt, ...built } = ready;
  const { checkedAt: observedAt, ...measured } = observed;
  const readyTime = Date.parse(readyAt), observedTime = Date.parse(observedAt);
  requireValue(ready.format === W21_DESKTOP_FORMAT && ready.runId === binding.runId
    && ready.manifestSha256 === binding.manifestSha256 && ready.report === binding.report
    && equalRaw(built, measured) && Date.parse(binding.startedAt) <= readyTime
    && value.reportSha256 === binding.reportSha256
    && rows.every(({ result }) => {
      const started = Date.parse(result.startTime);
      return readyTime <= started && Number.isFinite(result.duration) && result.duration >= 0
        && started + result.duration <= observedTime;
    }),
  'W21 desktop build is stale, modified, or bound to a different run, source or report');
  requireValue(ready.outputs && !Array.isArray(ready.outputs)
    && W21_DESKTOP_ENTRIES.every(path => Object.hasOwn(ready.outputs, path))
    && Object.entries(ready.outputs).every(([path, sha256]) => {
      offlineAssetUrl(path);
      return /^(?:main|preload|renderer)\//u.test(path) && typeof sha256 === 'string' && /^[a-f0-9]{64}$/u.test(sha256);
    })
    && Number.isSafeInteger(ready.electron?.bytes) && ready.electron.bytes > 0
    && typeof ready.electron.sha256 === 'string' && /^[a-f0-9]{64}$/u.test(ready.electron.sha256),
  'W21 actual main, preload, renderer or Electron executable fingerprint missing');
}

export const W21_FINAL_VERSION = '1.0.4';

const measuredPath = checkout => win32.isAbsolute(checkout) && !posix.isAbsolute(checkout) ? win32 : posix;
const measuredRecordPath = (checkout, record) => record.checkoutRelativePath === undefined
  ? record.path : measuredPath(checkout).resolve(checkout, record.checkoutRelativePath);

function checkW21Command(command, spec, project, checkout, reportPath) {
  const { argv, environment } = command;
  requireValue(command.kind === 'e2e' && command.checkout === checkout && typeof command.cwd === 'string' && measuredPath(checkout).resolve(command.cwd) === measuredPath(checkout).resolve(checkout)
    && Array.isArray(argv) && Array.isArray(argv[0])
    && same(argv[0].filter(value => typeof value === 'string' && value.endsWith('.spec.ts'))
      .map(path => path.replaceAll('\\', '/').replace(/^e2e\/tests\//u, '')), [spec])
    && command.dedicated?.measurement === 'w21' && command.dedicated.project === project
    && environment?.PCAD_DEDICATED_MEASUREMENT === 'w21' && environment.PLAYWRIGHT_JSON_OUTPUT_FILE === reportPath,
  'W21 exclusive Playwright command, dedicated environment or report binding differs');
  requireValue(project === 'electron'
    ? environment.PCAD_OCCT_TRANSPORT_TRACE === '1' && environment.PCAD_W21_WEB_ROOT === null
    : typeof environment.PCAD_W21_WEB_ROOT === 'string' && /^dist\/[^/]+$/u.test(environment.PCAD_W21_WEB_ROOT),
  'W21 command does not use the actual distribution or native transport');
  return argv[0];
}

/** Descriptor is a caller's path/digest index, never a successful acceptance receipt. */
export async function loadDedicatedPerformanceEvidence(root, path, expectedSha256, sourceInputs) {
  const readInside = async name => {
    const target = resolve(root, name), actual = await realpath(target), rel = relative(root, actual);
    requireValue(actual === target && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel), 'Evidence leaves current root or is redirected');
    return readFile(target);
  };
  const bytes = await readInside(path);
  requireValue(/^[a-f0-9]{64}$/u.test(expectedSha256) && digest(bytes) === expectedSha256, 'Evidence index digest mismatch');
  const index = JSON.parse(bytes.toString('utf8')), records = {};
  requireValue(index && typeof index.records === 'object' && !Object.hasOwn(index, 'accepted'), 'Expected raw path/digest index');
  for (const [id, ref] of Object.entries(index.records)) {
    const value = await readInside(ref.path);
    requireValue(digest(value) === ref.sha256, `Raw digest mismatch: ${id}`);
    const file = resolve(root, ref.path);
    records[id] = { ...ref, path: file, checkoutRelativePath: relative(root, file).split(sep).join('/'), bytes: value };
  }
  const manifest = JSON.parse(records[index.manifest].bytes.toString('utf8')), currentInputs = {};
  requireValue(manifest.schema_version === 1 && Array.isArray(manifest.files), 'Expected actual QA input manifest');
  const relevant = new Set(['pnpm-lock.yaml', ...Object.keys(sourceInputs?.web ?? {}), ...Object.keys(sourceInputs?.desktop ?? {})]);
  for (const path of relevant) {
    requireValue(manifest.files.filter(row => row.path === path).length === 1, `Missing/duplicate relevant source path: ${path}`);
    // Read the same way as the release build inputs (webBuildSources.mjs, sourceFileHash: CRLF as LF), so a CRLF
    // checkout and inputs stored in Git with CRLF are compared on equal terms; differing content still differs.
    currentInputs[path] = sourceFileHash(await readInside(path));
  }
  const directory = dirname(resolve(root, path));
  const recordByPath = new Map(Object.entries(records).map(([id, ref]) => [ref.path, id]));
  const currentBuildSources = {};
  for (const source of [CONFIG, W21_ELECTRON_SOURCE, ...Object.values(FRESH_BUILD_SOURCE_ROLES)]) {
    if (!manifest.files.some(row => row.path === source)) continue;
    const snap = recordByPath.get(resolve(directory, 'sources', source));
    const local = sourceText((await readInside(source)).toString('utf8'));
    // Older indexes and the owned runner's trial index may lack these copies.
    // The unchanged checkout can supply bytes only through the same signed manifest.
    currentBuildSources[source] = { snap, local, sha256: digest(local) };
  }
  return { ...index, records, currentInputs, currentBuildSources, indexSha256: expectedSha256 };
}

const W21_RUN_FILES = Object.freeze({ command: 'bound-command.json', result: 'result.json',
  report: 'playwright.json', inputsAfter: 'inputs-after.json' });

function checkW21RunFiles({ cell, records, receipt, checkout }) {
  const path = measuredPath(checkout);
  const local = ref => path.resolve(checkout, ref.checkoutRelativePath ?? ref.path);
  const bindingPath = local(records[cell.runBinding]);
  const directory = path.dirname(bindingPath);
  requireValue(bindingPath === path.join(directory, 'plan-cell.json')
    && receipt.kind === 'w21' && receipt.project === cell.project, 'W21 runner plan cell identifies a different project');
  for (const [role, name] of Object.entries(W21_RUN_FILES)) {
    const ref = records[cell[role]];
    requireValue(ref && typeof receipt[role] === 'string' && path.resolve(checkout, receipt[role]) === local(ref)
      && local(ref) === path.join(directory, name) && receipt.sha256?.[role] === ref.sha256,
    'W21 runner plan cell path or raw digest differs: ' + role);
  }
  return { directory, reportPath: path.join(directory, W21_RUN_FILES.report) };
}

function w21RunWindow(command, result, report, rows) {
  // diag's local stamps have second precision. Interpret them in the offset emitted by the same runner,
  // and allow the last fractional second for the end of the Playwright report.
  const offset = /[+-]\d{2}:\d{2}$/u.exec(command.w21StartedAt)?.[0];
  const localSecond = stamp => typeof stamp === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/u.test(stamp)
    && offset ? Date.parse(stamp + offset) : NaN;
  const declared = Date.parse(command.w21StartedAt), commandStart = localSecond(command.startedAt);
  const start = localSecond(result.startedAt), end = localSecond(result.finishedAt);
  const stats = report.stats, reportStart = Date.parse(stats?.startTime), reportEnd = reportStart + stats?.duration;
  requireValue(declared <= commandStart && commandStart <= start && start < end
    && positive(result.durationSec) && Math.abs(end - start - result.durationSec * 1000) < 1000,
  'W21 command and terminal run timestamps or duration differ');
  requireValue(stats?.expected === 10 && stats.unexpected === 0 && stats.flaky === 0 && stats.skipped === 0
    && reportStart >= start && positive(stats.duration) && reportEnd < end + 1000
    && result.steps?.[0]?.name === 'playwright' && result.steps[0].exitCode === 0
    && positive(result.steps[0].durationSec) && stats.duration <= result.steps[0].durationSec * 1000,
  'W21 Playwright report time is outside its successful exclusive command');
  requireValue(rows.length === 10 && rows.every(({ result: row }) => {
    const testStart = Date.parse(row.startTime);
    return testStart >= reportStart && positive(row.duration) && testStart + row.duration <= reportEnd + 1;
  }), 'W21 report does not record ten first-attempt successes within its run');
  return { start, end };
}

/** Recheck the normal runner's completed cell at index assembly and at final release. */
export function checkW21RunBinding({ cell, records, checkout, manifestSha256, receipt, command, result, report, rows, runs }) {
  const { directory, reportPath } = checkW21RunFiles({ cell, records, receipt, checkout });
  const path = measuredPath(checkout), output = path.join(directory, 't');
  const { project } = cell, { runId } = receipt;
  const spec = project === 'electron' ? W21_ELECTRON_SPEC : W21_BROWSER_SPEC;
  const argv = checkW21Command(command, spec, project, checkout, reportPath);
  requireValue(typeof runId === 'string' && /^\d{8}-\d{6}-[a-zA-Z0-9_-]+-e2e(?:-\d+)?$/u.test(runId)
    && command.runId === runId && command.exclusive === true && command.exclusiveReason === '--exclusive'
    && command.manifestSha256 === manifestSha256 && result.exitCode === 0
    && typeof command.evidence === 'string' && path.resolve(checkout, command.evidence) === directory
    && command.output === output && same(argv.filter(arg => arg.startsWith('--output=')), ['--output=' + output])
    && same(argv.filter(arg => arg.startsWith('--project=')), ['--project=' + project])
    && path.normalize(report.config?.configFile ?? '') === path.join(checkout, CONFIG)
    && report.config?.projects?.some(row => row.name === project && path.normalize(row.outputDir) === output)
    && rows.every(row => row.project === project), 'W21 RUN ID, project, exclusive command or Playwright output differs');
  const { start, end } = w21RunWindow(command, result, report, rows);
  const { runnerSha256 } = command;
  requireValue(typeof runnerSha256 === 'string' && /^[a-f0-9]{64}$/u.test(runnerSha256)
    && runs.every(run => run.runnerSha256 === runnerSha256 && runId !== run.runId && (end <= run.start || start >= run.end)),
  'W21 dedicated runner differs, RUN ID is repeated or exclusive runs overlap');
  runs.push({ runId, start, end, runnerSha256 });
}

function completedOfflineRequests(route, observation, sample, chromiumCold) {
  const failed = route.failedRequests;
  if (!Array.isArray(failed)) return false;
  if (failed.length === 0) return true;
  if (!chromiumCold || failed.length !== 1) return false;
  // Chromium can report an aborted request alongside delivery and compilation of that decoded stream.
  // Keep the recorded event and require the successful service-worker response and source for that exact URL.
  const [{ url, error }] = failed;
  return typeof url === 'string' && error === 'net::ERR_ABORTED'
    && route.decodedCompiles?.some(compile => compile.url === url && compile.source === 'offline-forwarded')
    && route.requests?.some(request => request.url === url && request.mainFrame === true && request.redirected === false
      && request.headers?.['x-pointercad-occt-decoded'] === '1'
      && request.headers['x-pointercad-occt-identity']?.startsWith(`${sample.sha256}:${sample.byteLength}:`)
      && observation.network[request.responseIndex]?.serviceWorker === true
      && observation.network[request.responseIndex]?.status === 200
      && observation.network[request.responseIndex]?.url === url);
}

function checkFinalW21Observation(profile, measured, webOffline, chromiumCold) {
  const { observation, measured: sample, startedAtEpochMs, measuredThroughAtEpochMs } = measured;
  requireValue(profile.length > 0
    && /^[a-f0-9]{64}$/u.test(sample.sha256) && Number.isSafeInteger(sample.byteLength) && sample.byteLength > 0
    && sample.stages.workers.every(worker => positive(worker.startupMs))
    && positive(startedAtEpochMs) && positive(measuredThroughAtEpochMs)
    && sample.startupMs <= measuredThroughAtEpochMs - startedAtEpochMs,
  'W21 final measurement lacks a bounded successful observation or closed profile');
  if (!webOffline) return;
  const route = measured.offlineRoute;
  const jobs = route?.page?.jobs;
  requireValue(observation.initialWebNavigation?.status === 200
    && observation.initialWebNavigation.fromServiceWorker === true
    && route?.format === 'pointercad-w21-offline-route/2' && completedOfflineRequests(route, observation, sample, chromiumCold)
    && route.page?.controllerStable === true && route.page.incomplete === false
    && Array.isArray(jobs) && jobs.some(job => job.operation === 'box-recompute' && job.reply?.succeeded === true && job.reply.triangleCount > 0)
    && jobs.some(job => job.operation === 'material-diff' && job.reply?.succeeded === true),
  'W21 final offline navigation, box or material comparison did not succeed');
}

export function checkDedicatedPerformanceEvidence(kind, evidence, sourceInputs, finalW21) {
  if (!evidence) return { status: 'pending', summary: 'Dedicated raw evidence is missing; publication blocked' };
  try {
    requireValue(kind === 'w21-dedicated' || kind === 'w22-dedicated', 'Unknown dedicated condition');
    const get = id => {
      const ref = evidence.records?.[id];
      requireValue(ref?.bytes && digest(ref.bytes) === ref.sha256, `Missing/changed raw bytes: ${id}`);
      return JSON.parse(Buffer.from(ref.bytes).toString('utf8'));
    };
    const manifestRef = evidence.records[evidence.manifest], manifest = get(evidence.manifest);
    requireValue(manifest.schema_version === 1 && Array.isArray(manifest.files) && manifest.files.length > 0, 'Invalid actual Source manifest');
    requireValue(evidence.currentInputs?.['pnpm-lock.yaml'] && manifest.files.some(row => row.path === 'pnpm-lock.yaml'
      && row.copy_sha256 === evidence.currentInputs['pnpm-lock.yaml']), 'Current lock identity missing/different');
    requireValue(sourceInputs?.web && sourceInputs?.desktop, 'Current release build inputs missing');
    for (const inputs of [sourceInputs.web, sourceInputs.desktop]) for (const [path, hash] of Object.entries(inputs)) {
      requireValue(evidence.currentInputs[path] === hash && manifest.files.some(row => row.path === path && row.copy_sha256 === hash), `Release build/Source identity differs: ${path}`);
    }
    const terminal = cell => {
      requireValue(get(cell.result).exitCode === 0, 'Failed/missing terminal run');
      const command = get(cell.command);
      requireValue(command.exclusive === true && command.manifestSha256 === manifestRef.sha256, 'Run not bound to exclusive current inputs');
      return command;
    };
    const sourceRecord = (id, path) => {
      const ref = evidence.records[id];
      const rows = manifest.files.filter(row => row.path === path);
      requireValue(ref?.bytes && digest(ref.bytes) === ref.sha256
        && rows.length === 1 && rows[0].copy_sha256 === ref.sha256, `Unbound executed test source: ${path}`);
      return Buffer.from(ref.bytes).toString('utf8');
    };
    const buildSource = path => {
      const current = evidence.currentBuildSources?.[path];
      const rows = manifest.files.filter(row => row.path === path);
      requireValue(typeof current?.local === 'string' && rows.length === 1 && rows[0].copy_sha256 === current.sha256
        && digest(current.local) === current.sha256, `Current executed build source differs: ${path}`);
      if (current.snap) requireValue(sourceRecord(current.snap, path) === current.local, `Executed build source copy differs: ${path}`);
      return current.local;
    };
    const freshBuild = (config, argv, project) => {
      if (config.mode === 'legacy') return;
      return checkDelegatedFreshBuild(role => buildSource(FRESH_BUILD_SOURCE_ROLES[role]), config, argv, project, manifest.checkout);
    };
    const buildConfig = id => {
      const text = sourceRecord(id, CONFIG), config = readFreshBuildConfig(text);
      if (config.mode === 'delegated' || evidence.currentBuildSources) {
        requireValue(buildSource(CONFIG) === text, 'Executed Playwright config differs from current inputs');
      }
      return config;
    };
    if (kind === 'w21-dedicated') {
      const cells = evidence.w21 ?? [];
      if (cells.length !== 3) return { status: 'pending', summary: 'W21 requires all three hosts and original thirty pairs' };
      // The original twenty-percent condition is judged after every other W21 qualification, so that a ratio-only
      // shortfall can be reported with all six measured medians (an explicit release exception may only cover that).
      const seen = new Set(), ratios = [];
      const runs = [];
      if (finalW21) requireValue(evidence.trialOnly !== true, 'W21 trial evidence cannot certify a final release');
      let webBuildSha256, webDistribution;
      for (const cell of cells) {
        const command = terminal(cell);
        const report = get(cell.report);
        const rows = readDedicatedPlaywrightTests(report);
        requireValue(rows.length === 10 && HOSTS.includes(cell.project) && !seen.has(cell.project), 'W21 incomplete/duplicate host');
        seen.add(cell.project);
        const sharedFlow = sourceRecord(cell.flow, 'e2e/tests/occtCompileReuseFlow.ts');
        requireValue(sharedFlow.includes('await compareInSecondWorker(page, info, mode, app)')
          && sharedFlow.includes('.toBeCloseTo(expected, 6)'), 'W21 original real geometry assertion source missing');
        const configId = cell.config ?? evidence.currentBuildSources?.[CONFIG]?.snap
          ?? cells.find(item => item.project === 'electron')?.config;
        const config = buildConfig(configId);
        if (finalW21) {
          requireValue(config.mode === 'delegated', 'W21 final release requires the current dedicated builder');
          checkW21RunBinding({ cell, records: evidence.records, checkout: manifest.checkout, manifestSha256: manifestRef.sha256,
            receipt: get(cell.runBinding), command, result: get(cell.result), report, rows, runs });
          const after = get(cell.inputsAfter);
          requireValue(after.manifestSha256 === manifestRef.sha256 && after.allManifestInputsUnchanged === true && same(after.changed, [])
            && after.commandExitCode === 0 && after.playwrightExitCode === 0
            && after.playwrightJson === command.environment.PLAYWRIGHT_JSON_OUTPUT_FILE
            && after.playwrightJsonSha256 === evidence.records[cell.report].sha256,
          'W21 final input/report receipt differs from the exclusive run');
        }
        const reportPath = measuredRecordPath(manifest.checkout, evidence.records[cell.report]);
        let needsDesktopBuild = false;
        if (config.mode === 'delegated') {
          const spec = cell.project === 'electron' ? W21_ELECTRON_SPEC : W21_BROWSER_SPEC;
          const argv = checkW21Command(command, spec, cell.project, manifest.checkout, reportPath);
          needsDesktopBuild = freshBuild(config, argv, cell.project);
          const expectedSteps = needsDesktopBuild ? ['playwright', 'desktop-build-after'] : ['playwright'];
          const { steps } = get(cell.result);
          requireValue(same(command.stepNames, expectedSteps) && command.argv.length === expectedSteps.length
            && Array.isArray(steps) && same(steps.map(step => step.name), expectedSteps) && steps.every(step => step.exitCode === 0),
          'W21 exclusive Playwright or desktop build verification step did not finish successfully');
          if (needsDesktopBuild) {
            requireValue(Array.isArray(command.argv[1]), 'W21 post-run build check arguments are missing');
            const [node, script, ...extra] = command.argv[1], path = measuredPath(manifest.checkout);
            requireValue(node === argv[0] && typeof script === 'string'
              && path.resolve(script) === path.resolve(manifest.checkout, FRESH_BUILD_SOURCE_ROLES.desktopBuild) && extra.length === 0,
            'W21 post-run build check did not use the ordinary collector from the measured checkout');
          }
        }
        let build;
        if (cell.project === 'electron') {
          const launch = get(cell.launch), after = get(cell.inputsAfter);
          if (finalW21) requireValue(needsDesktopBuild, 'W21 final desktop build receipt is incomplete');
          if (config.mode === 'delegated') {
            requireValue(same(launch.argv, command.argv[0]) && equalRaw(launch.environment, command.environment)
              && /^[a-f0-9]{64}$/u.test(launch.runnerSha256) && launch.runnerSha256 === command.runnerSha256,
            'W21 actual Electron launch differs from the exclusive Playwright command');
          }
          requireValue(launch.cwd === manifest.checkout && launch.manifestSha256 === manifestRef.sha256
            && launch.argv.includes('test:e2e') && launch.argv.includes('electron-occt-compile-reuse.spec.ts')
            && launch.argv.includes('--project=electron') && launch.playwrightJson === reportPath
            && after.allManifestInputsUnchanged === true && after.manifestSha256 === manifestRef.sha256
            && after.commandExitCode === 0 && after.playwrightExitCode === 0
            && after.playwrightJson === launch.playwrightJson
            && after.playwrightJsonSha256 === evidence.records[cell.report].sha256,
          'W21 actual Electron launch/current build/report binding failed');
          if (needsDesktopBuild) {
            const { PCAD_W21_RUN_ID: runId, PCAD_W21_MANIFEST_SHA256: manifestSha256 } = command.environment;
            requireValue(typeof runId === 'string' && /^[a-zA-Z0-9_-]+$/u.test(runId) && launch.runId === runId
              && manifestSha256 === manifestRef.sha256, 'W21 desktop receipt run or manifest differs from the launch');
            const spec = sourceRecord(cell.spec, W21_ELECTRON_SOURCE);
            requireValue(spec === buildSource(W21_ELECTRON_SOURCE), 'Executed W21 Electron spec differs from current inputs');
            checkDesktopBuildObservation(after.desktopBuild, { runId, manifestSha256, report: launch.playwrightJson,
              reportSha256: after.playwrightJsonSha256, startedAt: command.w21StartedAt }, rows);
          }
          const helper = sourceRecord(cell.electronHelper, 'e2e/tests/electronAppFlow.ts');
          const flow = sourceRecord(cell.flow, 'e2e/tests/occtCompileReuseFlow.ts');
          sourceRecord(cell.spec, 'e2e/tests/electron-occt-compile-reuse.spec.ts');
          requireValue(helper.includes("join(root, 'apps/desktop/dist/main/main.cjs')")
            && flow.includes('await app?.close()') && flow.includes("const cold = await run('cold'), warm = await run('warm')"),
          'W21 actual freshly built Electron target/full restart connection missing');
        } else {
          sourceRecord(cell.spec, 'e2e/tests/occt-compile-reuse-solid.spec.ts');
          build = get(cell.build);
          const buildRef = evidence.records[cell.build];
          requireValue(build.format === 'pointercad-web-build/1' && same(build.inputs, sourceInputs.web), 'W21 executed Web build inputs differ');
          if (finalW21) requireValue(build.sourceCommit === finalW21.commit && build.dirtySources === false
            && (!finalW21.measuredWeb || buildRef.sha256 === finalW21.measuredWeb.webBuildSha256),
          'W21 Web build differs from the final commit or pinned measurement build');
          requireValue(webBuildSha256 === undefined || webBuildSha256 === buildRef.sha256, 'W21 browsers did not observe the same Web distribution');
          webBuildSha256 = buildRef.sha256;
          if (config.mode === 'delegated') {
            requireValue(typeof build.outputs?.['index.html'] === 'string' && /^[a-f0-9]{64}$/u.test(build.outputs['index.html']),
              'W21 Web build does not contain the real entry output');
            const served = measuredPath(manifest.checkout).resolve(manifest.checkout, command.environment.PCAD_W21_WEB_ROOT, 'web-build.json');
            requireValue(served === measuredRecordPath(manifest.checkout, buildRef), 'W21 Web probe and exclusive command name different distributions');
          }
        }
        for (const network of ['online', 'offline']) {
          const group = rows.filter(row => row.project === cell.project && row.titles.some(title => title === `W21 actual ${cell.project === 'electron' ? 'app:// ' : ''}OCCT ${network}`));
          requireValue(group.length === 5 && new Set(group.map(row => row.title)).size === 5, 'W21 original network/five pairs incomplete');
          const fifth = group.find(row => row.title.startsWith('cold/warm pair 5/5:'));
          requireValue(fifth, 'W21 fifth pair missing');
          const pairs = body(fifth, 'five-pair-raw-measurements'), medians = body(fifth, 'five-pair-medians');
          requireValue(Array.isArray(pairs) && pairs.length === 5 && new Set(pairs.map(pair => pair.profile)).size === 5
            && same(pairs.map(pair => pair.index).sort(), [1, 2, 3, 4, 5]), 'W21 restart/profile pair population differs');
          requireValue(pairs.every(pair => positive(pair.cold?.startupMs) && positive(pair.warm?.startupMs)),
            'W21 sample durations must be finite positive numbers');
          const median = mode => pairs.map(pair => pair[mode].startupMs).sort((a, b) => a - b)[2];
          requireValue(medians.requiredRatio === 0.8 && medians.cold === median('cold') && medians.warm === median('warm'),
            'W21 original median record differs from its raw pairs');
          if (finalW21) {
            const pairIndices = group.map(row => Number(/^cold\/warm pair ([1-5])\/5:/u.exec(row.title)?.[1]));
            requireValue(same(pairIndices.sort(), [1, 2, 3, 4, 5])
              && pairs.every(pair => typeof pair.profile === 'string' && pair.profile.length > 0),
            'W21 final titles or profiles differ');
          }
          const ratio = medians.warm / medians.cold, meetsOriginalCondition = medians.warm <= medians.cold * 0.8;
          requireValue(positive(ratio), 'W21 ratio must be a finite positive number');
          if (finalW21) requireValue(medians.referenceRatio === 0.8 && medians.ratio === ratio
            && medians.meetsTarget === (ratio <= medians.referenceRatio) && medians.decisionUse === 'observation',
          'W21 final attached ratio or target result differs from its raw pairs');
          ratios.push({ project: cell.project, network, coldMedianMs: medians.cold, warmMedianMs: medians.warm, ratio, meetsOriginalCondition });
          for (const row of group) for (const mode of ['cold', 'warm']) {
            if (cell.project !== 'electron') {
              const distribution = body(row, 'actual-distribution-identity');
              requireValue(distribution.buildSha256 === evidence.records[cell.build].sha256
                && Object.entries(build.outputs).every(([path, sha256]) => distribution.files.some(file => file.path === path && file.sha256 === sha256)), 'W21 served distribution differs from source-bound build');
              if (config.mode === 'delegated') {
                const { manifestSha256, buildId, files } = distribution;
                const identity = { manifestSha256, buildId, files };
                requireValue(/^[a-f0-9]{64}$/u.test(manifestSha256) && /^[a-f0-9]{64}$/u.test(buildId)
                  && files.some(file => file.path === 'offline-assets.json' && file.sha256 === manifestSha256)
                  && (!webDistribution || equalRaw(webDistribution, identity)), 'W21 browsers did not measure the same offline distribution bytes');
                webDistribution = identity;
              }
              if (finalW21?.measuredWeb) requireValue(distribution.manifestSha256 === finalW21.measuredWeb.offlineAssetsSha256
                && distribution.buildId === finalW21.measuredWeb.buildId, 'W21 offline distribution differs from the pinned measurement manifest');
            }
            const measured = body(row, `${mode}-occt-observation`), window = body(row, `${mode}-two-worker-window`);
            const index = Number(/^cold\/warm pair ([1-5])\/5:/u.exec(row.title)?.[1]);
            const recorded = pairs.find(pair => pair.index === index);
            requireValue(recorded?.offline === (network === 'offline') && recorded[mode].startupMs === measured.measured.startupMs
              && recorded[mode].sha256 === measured.measured.sha256 && recorded.cold.sha256 === recorded.warm.sha256,
            'W21 median population differs from individual actual measurements');
            const profile = body(row, `${mode}-closed-profile`);
            requireValue(Array.isArray(profile), 'W21 closed process profile evidence missing');
            requireValue(measured.offline === (network === 'offline') && measured.observation.errors.length === 0
              && measured.measured.stages.workers.length === 2 && measured.measured.sha256?.length === 64
              && window.overlap.end > window.overlap.start && window.twoWorkerResources.unavailable.length === 0
              && window.twoWorkerResources.frames > 1 && window.twoWorkerResources.cpuMilliseconds > 0
              && window.twoWorkerResources.peakWorkingSetBytes > 0 && window.twoWorkerResources.peakPrivateBytes > 0,
            'W21 original measured workers/geometry evidence incomplete');
            if (finalW21) checkFinalW21Observation(profile, measured, cell.project !== 'electron' && network === 'offline',
              cell.project === 'functional' && mode === 'cold');
          }
        }
      }
      const w21Ratios = Object.freeze(ratios.map(row => Object.freeze(row)));
      if (ratios.some(row => !row.meetsOriginalCondition)) {
        // Same refusal as before; ratioOnly tells the caller that every other W21 qualification was proven.
        return { status: 'fail', summary: 'Dedicated raw evidence refused', problems: ['W21 original twenty-percent condition failed'],
          w21Ratios, ratioOnly: true };
      }
      return { status: 'pass', summary: 'All thirty original W21 pairs match current inputs, the measured distributions, and the original median criterion', w21Ratios };
    }
    const pairs = evidence.w22 ?? [], seen = new Set(), lostOpenings = [];
    if (pairs.length !== 12) return { status: 'pending', summary: 'W22 requires all twelve normal/slow pairs' };
    for (const cell of pairs) {
      const command = terminal(cell);
      requireValue(command.cpuHelperSha256 === '14e737b5807bc61788855d489b3bd38622872aebdc5f84d86e1f7e9109165a72', 'W22 original physical-work qualifier differs');
      const pair = get(cell.pair), key = `${pair.project}/${pair.scenario}`;
      requireValue(HOSTS.includes(pair.project) && SCENARIOS.includes(pair.scenario) && !seen.has(key)
        && pair.manifestSha256 === manifestRef.sha256, 'W22 duplicate/foreign/incomplete cell');
      seen.add(key);
      const samples = [], config = buildConfig(cell.config);
      for (const condition of ['normal', 'slow']) {
        const refs = cell[condition], run = get(refs.run), launch = get(refs.launch), attachment = get(refs.attachment);
        const unchanged = get(refs.inputsAfter);
        freshBuild(config, launch.argv, pair.project);
        requireValue(unchanged.allManifestInputsUnchanged === true && launch.cwd === manifest.checkout
          && launch.argv.includes('test:e2e') && launch.argv.includes(`--project=${pair.project}`)
          && launch.environment.VITE_PCAD_E2E === '1', 'Executed generation/owned launch binding incomplete');
        const sampleRef = evidence.records[refs.sample], reportRef = evidence.records[refs.report], sample = get(refs.sample);
        const rows = readDedicatedPlaywrightTests(get(refs.report)), job = run.owned_job, flags = condition === 'normal' ? 0 : 5, rate = condition === 'normal' ? 0 : 600;
        requireValue(run.schema === 'pcad-w22-owned-run-v1' && run.exit_code === 0 && run.error === null
          && run.condition === condition && run.project === pair.project && run.scenario === pair.scenario
          && run.manifestSha256 === manifestRef.sha256 && launch.manifestSha256 === manifestRef.sha256
          && run.nonce === launch.nonce && run.cpu_rate === rate, 'W22 actual owned-run identity failed');
        requireValue(job.nonce === run.nonce && job.assigned_before_resume === true && job.cleanup_complete === true && job.forced_owned_cleanup === false
          && job.errors.length === 0 && job.qualification.descendant_identity_complete === true
          && job.cpu_control.flags === flags && job.cpu_control.rate === rate && job.cpu_control.readback_confirmed === true
          && job.cpu_control.policy_checked_before_create === true && job.cpu_control.set_before_create === (condition === 'slow'), 'W22 original owned CPU/cleanup failed');
        requireValue(rows.length === 1 && rows[0].project === pair.project && attachment.sha256 === sampleRef.sha256
          && attachment.reportSha256 === reportRef.sha256 && attachment.path === sampleRef.path, 'W22 attachment/raw digest mapping differs');
        const listed = rows[0].result.attachments.filter(item => item.name === 'w22-measurement');
        requireValue(listed.length === 1 && listed[0].path === attachment.path, 'W22 reporter does not reference actual sample');
        requireValue(sample.schema === 'pcad-w22-measurement-v1' && sample.nonce === run.nonce && sample.condition === condition
          && sample.project === pair.project && sample.scenario === pair.scenario && sample.scenarioPassed === true
          && sample.scenarioTimeoutMs === 180_000 && sample.recomputeTimeoutMs === 150_000 && sample.overflow === false
          && sample.malformed === false && sample.errors.length === 0, 'W22 original scenario/nonce/deadline failed');
        requireValue(sample.files && Object.keys(sample.files).length > 0 && Object.entries(sample.files).every(([path, sha256]) => manifest.files.some(row => row.path === (path.includes('/') ? path : `e2e/tests/${path}`)
          && row.copy_sha256 === sha256)), 'W22 measured source fingerprints differ');
        requireValue(Array.isArray(sample.referenceMs) && sample.referenceMs.length > 0 && sample.referenceMs.every(value => Number.isFinite(value) && value > 0)
          && sample.paceMessageCount > 0 && sample.phaseMessageCount > 0
          && sample.transport.some(row => row.kind === 'math-pace')
          && sample.transport.filter(row => row.kind === 'math-pace').every(row => Number.isFinite(row.pace) && row.pace >= 1 && row.pace <= 4)
          && sample.phases.some(row => row.phase === 'backend-ready' && Number.isFinite(row.elapsedMs))
          && sample.phases.some(row => row.phase === 'request-start')
          && sample.phases.some(row => row.phase === 'request-end' && Number.isFinite(row.elapsedMs))
          && sample.requestIntervals.some(row => Number.isFinite(row.waitingBeforePaceMs) && Number.isFinite(row.calculationAndTransportMs)),
        'W22 original actual preparation/calculation/pace observations missing');
        const requests = sample.transport.filter(row => row.event === 'request');
        requireValue(requests.length > 0 && requests.length === sample.stageIntervals.length
          && sample.stageIntervals.some(stage => stage.complete === true)
          && requests.every(request => sample.stageIntervals.filter(stage => stage.hostTimeOrigin === request.timeOrigin
            && stage.hostWorker === request.worker && stage.occurrence === request.occurrence && same(stage.identity, request.identity)).length === 1),
        'W22 actual request/stage population is incomplete or ambiguous');
        requireValue(sample.stageIntervals.length > 0 && sample.stageIntervals.every(stage => stage.complete === true
          || stage.classification === 'cancelled-before-adoption'), 'W22 physical stage evidence incomplete');
        validateRawWork(sample);
        samples.push(sample);
        for (const stage of sample.stageIntervals.filter(row => row.lostOpening === true)) {
          lostOpenings.push(`${pair.project}/${pair.scenario}/${condition} serial ${stage.serial} ${JSON.stringify(stage.identity)}`);
        }
      }
      requireValue(samples[0].inputSha256 && samples[0].inputSha256 === samples[1].inputSha256
        && samples[0].nonce !== samples[1].nonce, 'W22 original input/independent-run correspondence differs');
      requireValue(pair.originalR26CellConfirmed === true && pair.slowConditionConfirmed === true, 'W22 original owned pair qualification failed');
    }
    const accepted = lostOpenings.length === 0 ? ''
      : `; accepted ${lostOpenings.length} cancelled request(s) whose terminated Worker lost request-received: ${lostOpenings.join(', ')}`;
    return { status: 'pass', summary: `All twelve original W22 owned normal/slow cells match current product inputs and canonical fresh build${accepted}` };
  } catch (error) {
    return { status: 'fail', summary: 'Dedicated raw evidence refused', problems: [String(error?.message ?? error)] };
  }
}
