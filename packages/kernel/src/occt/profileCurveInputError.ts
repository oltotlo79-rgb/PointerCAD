import { tagSketchInputError, type ContinuousProfileReason } from './kernelStepError.js';
import { taggedSolidGeometryError } from './solidGeometryFailure.js';

export function curveProfileInputError(code: ContinuousProfileReason, message: string): Error {
  return tagSketchInputError(taggedSolidGeometryError(`geometry-profile-${code}`, message), { code });
}
