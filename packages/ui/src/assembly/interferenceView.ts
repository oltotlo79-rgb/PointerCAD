/** 干渉解析の結果を表示専用の一覧へ写す純関数。 */
import type { AssemblyInterferencePair, AssemblyInterferenceReport, AssemblyInterferenceResult } from '@pointercad/model';

import type { MessageKey } from '../i18n/t.js';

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
  if (result.pairs.length > 0) return null;
  if (result.cancelled) return 'assembly.interference.cancelled';
  if (result.kind === 'failed') return null;
  return result.failures.length > 0 || result.pendingPairCount > 0
    ? 'assembly.interference.incomplete' : 'assembly.interference.none';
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

/** 兄弟の行で衝突せず、入力順にも左右されない安定したキー。 */
export function interferencePairKey(aComponentId: string, bComponentId: string): string {
  const [a, b] = aComponentId.localeCompare(bComponentId) <= 0
    ? [aComponentId, bComponentId] : [bComponentId, aComponentId];
  return `interference:${a}:${b}`;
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
