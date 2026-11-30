import { functionWorkRecord } from './functionWorkData.js';
import type { MathInputProblem } from './mathInputContract.js';
import { decodeMathInputDiagnostic, type MathInputDiagnostic } from './mathInputDiagnostics.js';

export interface PointWorkInvalid {
  readonly status: 'invalid';
  readonly message: string;
  readonly diagnostic?: MathInputDiagnostic;
}

/** Keep the original result and provide an optional translation to the UI. */
export function pointWorkInvalid(error: MathInputProblem): PointWorkInvalid {
  return {
    status: 'invalid', message: error.message,
    ...(error.diagnostic === undefined ? {} : { diagnostic: error.diagnostic }),
  };
}

export function decodePointWorkInvalid(value: object, invalid: () => never): PointWorkInvalid {
  const hasDiagnostic = Object.hasOwn(value, 'diagnostic');
  const raw = functionWorkRecord(value, hasDiagnostic ? ['status', 'message', 'diagnostic'] : ['status', 'message']);
  if (typeof raw.message !== 'string' || raw.message.length < 1 || raw.message.length > 2048) return invalid();
  const diagnostic = hasDiagnostic ? decodeMathInputDiagnostic(raw.diagnostic, (parameter) => {
    if (typeof parameter !== 'string' || parameter.length > 2048) return invalid();
    return parameter;
  }) : undefined;
  return Object.freeze({ status: 'invalid', message: raw.message, ...(diagnostic === undefined ? {} : { diagnostic }) });
}
