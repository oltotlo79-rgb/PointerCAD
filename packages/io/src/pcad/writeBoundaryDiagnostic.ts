/** 断る理由ごとの例外の種類。message は理由の名で、画面の文は画面の側の表が持つ。 */
const WRITE_FAILURE_TYPES = {
  meshChunkLength: Error,
  storedPrefix: Error,
  entryNameLength: Error,
  drawingParameterTableVersion: RangeError,
} as const;

type WriteBoundaryReason = keyof typeof WRITE_FAILURE_TYPES;

export interface PcadWriteBoundaryDiagnostic {
  readonly code: 'writeBoundary';
  readonly reason: WriteBoundaryReason;
}

const reasons = new WeakMap<Error, PcadWriteBoundaryDiagnostic>();

export function writeBoundaryError(reason: WriteBoundaryReason, message?: string): Error {
  const ErrorType = WRITE_FAILURE_TYPES[reason];
  const error = new ErrorType(message ?? reason);
  reasons.set(error, { code: 'writeBoundary', reason });
  return error;
}

export function writeBoundaryDiagnosticOf(error: Error): PcadWriteBoundaryDiagnostic | undefined {
  return reasons.get(error);
}

export function isPcadWriteBoundaryDiagnostic(value: object): value is PcadWriteBoundaryDiagnostic {
  return 'code' in value && value.code === 'writeBoundary' && Object.hasOwn(value, 'code')
    && 'reason' in value && typeof value.reason === 'string' && Object.hasOwn(value, 'reason')
    && Object.hasOwn(WRITE_FAILURE_TYPES, value.reason) && Object.keys(value).length === 2;
}
