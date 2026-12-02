import type { MateDiagnosisMessage, resolveMateTarget } from '@pointercad/model';

import { failureMessage } from '../i18n/failureMessage.js';
import { t, type MessageKey } from '../i18n/t.js';

type MateTargetFailure = Extract<ReturnType<typeof resolveMateTarget>, { ok: false }>;

const translatedKeys: Readonly<Partial<Record<MateTargetFailure['code'], MessageKey>>> = {
  unusableFace: 'assemblyError.curvedFace',
  missingAxis: 'assemblyError.noAxis',
};

/** 対象解決の理由から画面の文を引く。旧来の診断を読む他の型は今の文を保つ。 */
export function mateTargetMessage(failure: MateTargetFailure): string {
  const key = translatedKeys[failure.code];
  return key === undefined ? failure.message : t(key);
}

export function mateDiagnosisText(message: MateDiagnosisMessage): string {
  return message.translation === undefined ? message.text : failureMessage(message.translation);
}
