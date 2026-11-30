export type ProjectionInputReason = 'samplePrecision' | 'sampleLimit' | 'sectionPrecision';

const refusals = new WeakMap<Error, ProjectionInputReason>();

export function projectionInputError(reason: ProjectionInputReason, message: string): Error {
  const error = new Error(message);
  refusals.set(error, reason);
  return error;
}

export function projectionInputReason(error: unknown): ProjectionInputReason | undefined {
  return error instanceof Error ? refusals.get(error) : undefined;
}
