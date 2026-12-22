import type { FailureText } from '../failureText.js';
import type { MeasureOutcome } from '../kernelBridge/analysisContracts.js';

type MeasureFailure = Extract<MeasureOutcome, { kind: 'failed' }>;

const KEYS = {
  missingBody: 'mathGeometry.error.missingReference',
  missingSubShape: 'measureError.missingSubShape',
  needsTwo: 'measureError.needTwo',
  needsOne: 'measureError.needOneSolid',
  distanceUnavailable: 'measureError.distanceUnavailable',
  massUnavailable: 'measureError.massUnavailable',
  volumeAccuracy: 'measureError.volumeAccuracy',
  internal: 'assembly.error.internal',
} satisfies Record<NonNullable<MeasureFailure['diagnostic']>, FailureText['key']>;

/** The older replies have no diagnostic. Their readers still decide the fallback. */
export function measurementFailureText(failure: MeasureFailure): FailureText | undefined {
  if (failure.code === 'workerBroken') return { key: 'partError.sketchKernel.workerBroken', parameters: {} };
  const code = failure.diagnostic;
  return code === undefined ? undefined : { key: KEYS[code], parameters: {} };
}
