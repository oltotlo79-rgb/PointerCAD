import { FailureTextError } from '@pointercad/model';
import { failureMessage } from '../i18n/failureMessage.js';
import { t } from '../i18n/t.js';

export class FunctionGeometryInputError extends Error {}

export function functionGeometryErrorText(operation: string, error: unknown): string {
  if (error instanceof FailureTextError) return failureMessage(error.text);
  if (error instanceof FunctionGeometryInputError) return error.message;
  console.error('PointerCAD function geometry', operation, error);
  return t('assembly.error.internal');
}
