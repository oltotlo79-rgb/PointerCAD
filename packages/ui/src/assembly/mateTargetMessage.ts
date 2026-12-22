import type { MateDiagnosisMessage, resolveMateTarget } from '@pointercad/model';

import { failureMessage } from '../i18n/failureMessage.js';
import { t, type MessageKey } from '../i18n/t.js';

type MateTargetFailure = Extract<ReturnType<typeof resolveMateTarget>, { ok: false }>;

const TARGET_FAILURE_KEYS = {
  missingComponent: 'assembly.error.missingPart',
  unusableFace: 'assemblyError.curvedFace',
  missingAxis: 'assemblyError.noAxis',
  missingSubShape: 'assembly.failure.missingMateTarget',
} as const satisfies Record<MateTargetFailure['code'], MessageKey>;

/** 対象解決の理由から画面の文を引く。画面の側が自分の文の鍵を付けた断りは、その文を出す。 */
export function mateTargetMessage(failure: MateTargetFailure): string {
  return failure.text === undefined ? t(TARGET_FAILURE_KEYS[failure.code]) : failureMessage(failure.text);
}

export function mateDiagnosisText(message: MateDiagnosisMessage): string {
  return message.translation === undefined ? message.text : failureMessage(message.translation);
}
