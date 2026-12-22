import type { FailureText } from '../failureText.js';

/** The message keeps the reason key for callers of the original calculation API; `text` is what the screen shows. */
export interface StrengthInputFailure {
  readonly ok: false;
  readonly field: string;
  readonly message: string;
  readonly text?: FailureText;
}

type StrengthPlainKey =
  | 'strength.error.duplicate'
  | 'strength.error.tooLong'
  | 'strength.error.empty'
  | 'strength.error.lengthUnit'
  | 'strength.error.required'
  | 'strength.error.calculatedRange'
  | 'strength.error.nonnegative'
  | 'strength.error.positive'
  | 'strength.error.innerDiameter'
  | 'strength.error.wallThickness';
type StrengthNamedKey = 'strength.error.quantity' | 'strength.error.circular' | 'strength.error.reference';
type NamedParameters = Readonly<Record<'name', string>>;

export function strengthInputFailure(field: string, key: StrengthPlainKey): StrengthInputFailure;
export function strengthInputFailure(field: string, key: StrengthNamedKey, parameters: NamedParameters): StrengthInputFailure;
export function strengthInputFailure(
  field: string,
  ...reason: [key: StrengthPlainKey] | [key: StrengthNamedKey, parameters: NamedParameters]
): StrengthInputFailure {
  if (reason.length === 1) {
    const [key] = reason;
    return { ok: false, field, message: key, text: { key, parameters: {} } };
  }
  const [key, parameters] = reason;
  return { ok: false, field, message: key, text: { key, parameters } };
}
