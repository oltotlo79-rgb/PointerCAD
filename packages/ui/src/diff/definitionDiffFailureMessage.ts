import { openErrorMessage } from '../file/documentReadError.js';
import { messageText } from '../i18n/failureMessage.js';
import { t, type MessageKey } from '../i18n/t.js';
import type { DefinitionDiffFailure, UncomparedLinks } from './definitionDiffProtocol.js';

const failureKeys = {
  invalidRequest: 'documentDiff.failed',
  fileLimit: 'documentDiff.fileLimit',
  partRequired: 'documentDiff.partRequired',
  duplicateIdentifier: 'documentDiff.duplicateIdentifier',
  comparisonLimit: 'documentDiff.comparisonLimit',
  internal: 'assembly.error.internal',
} satisfies Record<Exclude<DefinitionDiffFailure['code'], 'documentRead'>, MessageKey>;

/** 読む時に外したので比べていない参照の数の知らせ。 */
export function uncomparedLinksMessage({ before, after }: UncomparedLinks): string {
  return messageText({ key: 'file.comparisonLinksDropped', parameters: { before: String(before), after: String(after) } });
}

export function definitionDiffFailureMessage(failure: DefinitionDiffFailure): string {
  if (failure.code !== 'documentRead') return t(failureKeys[failure.code]);
  // The archive code selects the open-file translation without carrying the legacy reader text.
  return messageText(openErrorMessage(failure.diagnostic === undefined ? failure.reason
    : { code: failure.reason, diagnostic: failure.diagnostic, message: '' }));
}
