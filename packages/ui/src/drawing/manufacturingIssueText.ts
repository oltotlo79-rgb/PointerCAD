import type { FailureText } from '@pointercad/model';

import { failureMessage } from '../i18n/failureMessage.js';
import { t } from '../i18n/t.js';

interface DrawingManufacturingIssueText {
  readonly message: string;
  readonly diagnostic?: FailureText;
}

export function drawingManufacturingIssueText(issue: DrawingManufacturingIssueText): string {
  return issue.diagnostic === undefined ? issue.message : failureMessage(issue.diagnostic);
}

export function resolveManufacturingEdit<T>(edit: () => T, report: (message: string) => void): T | null {
  try {
    return edit();
  } catch (error) {
    console.error('PointerCAD drawing manufacturing edit', error);
    report(t('assembly.error.internal'));
    return null;
  }
}
