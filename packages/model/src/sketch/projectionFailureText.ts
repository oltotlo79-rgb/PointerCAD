import type { FailureText } from '../failureText.js';
import type { SketchProjectionFailure } from '../kernelBridge/sketchContracts.js';

const keys = {
  samplePrecision: 'partError.sketchKernel.projection.samplePrecision',
  sampleLimit: 'partError.sketchKernel.projection.sampleLimit',
  sectionPrecision: 'partError.sketchKernel.projection.sectionPrecision',
} satisfies Record<NonNullable<SketchProjectionFailure['reason']>, FailureText['key']>;

export function projectionFailureText(reason: SketchProjectionFailure['reason']): FailureText | undefined {
  return reason === undefined || !Object.hasOwn(keys, reason) ? undefined : { key: keys[reason], parameters: {} };
}
