/** 干渉解析の結果を表示専用の一覧へ写す純関数。 */
import type { AssemblyInterferencePair, AssemblyInterferenceReport, AssemblyInterferenceResult } from '@pointercad/model';

import { t, type MessageKey } from '../i18n/t.js';
import type { InterferenceTarget } from './assemblyInterferenceInput.js';

type InterferenceRootCode = NonNullable<AssemblyInterferenceResult['failure']>['code'];

const ROOT_FAILURE_KEYS: Readonly<Record<InterferenceRootCode, MessageKey>> = {
  invalidRequest: 'assembly.interference.invalidRequest',
  noComponents: 'assembly.interference.noComponents',
  workerBroken: 'partError.sketchKernel.workerBroken',
  kernelUnavailable: 'assembly.error.internal',
  callbackFailed: 'assembly.error.internal',
  cleanupFailed: 'assembly.error.internal',
  unexpectedFailure: 'assembly.error.internal',
  rpcFailed: 'assembly.error.internal',
};

export function interferenceRootFailureKey(code: InterferenceRootCode): MessageKey {
  return ROOT_FAILURE_KEYS[code];
}

/** Empty successful, incomplete and cancelled results have different meanings. */
export function emptyInterferenceMessageKey(result: AssemblyInterferenceResult): MessageKey | null {
  if (result.cancelled) return 'assembly.interference.cancelled';
  if (result.kind === 'failed') return null;
  // 掛けたベルトとその輪だけを選んだ時など、無視した組しか無い。測れなかった組とは別の文にする。
  if (result.totalPairCount > 0 && result.skips.length === result.totalPairCount
    && result.skips.every(({ reason }) => reason === 'ignored')) return 'assembly.interference.onlyIgnored';
  const incomplete = result.failures.length > 0 || result.pendingPairCount > 0 || result.checkedPairCount === 0;
  if (result.pairs.length > 0) return incomplete ? 'assembly.interference.partial' : null;
  return incomplete ? 'assembly.interference.incomplete' : 'assembly.interference.none';
}

export function interferenceScopeText(target: InterferenceTarget): string {
  if (target.pair === null) return t('assembly.interference.scopeAll');
  const pair = target.pair.map((id) => target.names.get(id) ?? id).join(' × ');
  return t('assembly.interference.scopeSelection').replace('{pair}', () => pair);
}

type PairFailure = AssemblyInterferenceReport['failures'][number];
const PAIR_FAILURE_STAGE_KEYS: Readonly<Record<PairFailure['stage'], MessageKey>> = {
  input: 'assembly.interference.failureGeometry',
  bounds: 'assembly.interference.failureGeometry',
  union: 'assembly.interference.failureGeometry',
  placement: 'assembly.interference.failureGeometry',
  common: 'assembly.interference.failureCommon',
  mesh: 'assembly.interference.failureMesh',
  release: 'assembly.interference.failureRelease',
};

/** 橋が入力を断った理由の名(failure.message)ごとの文。表に無い物は kernel が作った文なので、そのまま見せる。 */
const INPUT_REFUSAL_KEYS = {
  unresolvedPart: 'assembly.interference.input.unresolvedPart',
  invalidPlacement: 'assembly.interference.input.invalidPlacement',
  bodyPending: 'assembly.interference.input.bodyPending',
  unsupportedBody: 'assembly.interference.input.unsupportedBody',
  solidUnavailable: 'assembly.interference.input.solidUnavailable',
} as const satisfies Readonly<Record<string, MessageKey>>;

function isInputRefusal(reason: string): reason is keyof typeof INPUT_REFUSAL_KEYS {
  return Object.hasOwn(INPUT_REFUSAL_KEYS, reason);
}

export function interferencePairFailureText(failure: PairFailure): string {
  if (failure.stage === 'input' && failure.message !== '') {
    return isInputRefusal(failure.message) ? t(INPUT_REFUSAL_KEYS[failure.message]) : failure.message;
  }
  return t(PAIR_FAILURE_STAGE_KEYS[failure.stage]);
}

export function hasInternalInterferencePairFailure(result: Pick<AssemblyInterferenceReport, 'failures'>): boolean {
  return result.failures.some(failure => failure.diagnostic?.code === 'geometry-internal');
}

export interface InterferenceRow {
  readonly key: string;
  readonly pair: AssemblyInterferencePair;
  readonly aName: string;
  readonly bName: string;
  readonly volumeText: string;
}

/** 兄弟の行で衝突せず、入力順にも左右されない安定したキー。
 * `%` を先に符号化すると、元からある `%3A` と `:` を区別できる。
 * 符号化後の各IDに `:` は残らないため、区切りから元の2要素を一意に復元できる。
 */
export function interferencePairKey(aComponentId: string, bComponentId: string): string {
  const [a, b] = aComponentId <= bComponentId ? [aComponentId, bComponentId] : [bComponentId, aComponentId];
  const escape = (id: string): string => id.replaceAll('%', '%25').replaceAll(':', '%3A');
  return `interference:${escape(a)}:${escape(b)}`;
}

export function formatInterferenceVolume(volumeMm3: number): string {
  const finite = Number.isFinite(volumeMm3) ? Math.max(0, volumeMm3) : 0;
  return `${Object.is(finite, -0) ? '0.000' : finite.toFixed(3)} mm³`;
}

export function interferenceRows(
  report: Pick<AssemblyInterferenceReport, 'pairs'>,
  nameOf: (componentId: string) => string = (componentId) => componentId,
): readonly InterferenceRow[] {
  return report.pairs.map((pair): InterferenceRow => ({
    key: interferencePairKey(pair.aComponentId, pair.bComponentId),
    pair,
    aName: nameOf(pair.aComponentId),
    bName: nameOf(pair.bComponentId),
    volumeText: formatInterferenceVolume(pair.volume),
  })).sort((a, b) => b.pair.volume - a.pair.volume || a.key.localeCompare(b.key));
}
