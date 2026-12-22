import { FailureTextError, ParameterInputError } from '@pointercad/model';

import { failureMessage } from './failureMessage.js';
import { t, type MessageKey } from './t.js';

/** 投げられた失敗を画面の文にする。鍵と値を運ぶ例外は文言の表から、ほかの例外は例外の文のまま、例外でない値は fallback の文。 */
export function thrownFailureMessage(error: unknown, fallback: MessageKey): string {
  if (error instanceof FailureTextError || error instanceof ParameterInputError) return failureMessage(error.text);
  return error instanceof Error ? error.message : t(fallback);
}
