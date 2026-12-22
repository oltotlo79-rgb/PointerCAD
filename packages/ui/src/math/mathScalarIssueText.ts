import { inspectMathScalarExpression, type MathScalarIssue } from '@pointercad/expression';
import { failureMessage } from '../i18n/failureMessage.js';
import { t, type MessageKey } from '../i18n/t.js';
import type { MathEditorOutput } from './mathEditorSession.js';

const SCALAR_ISSUE_KEYS = {
  notUniqueReal: 'mathScalar.notUniqueReal',
  inexactCoordinate: 'mathScalar.inexactCoordinate',
  outOfRange: 'mathScalar.outOfRange',
  sourceUnavailable: 'mathScalar.sourceUnavailable',
  internal: 'assembly.error.internal',
} satisfies Record<Exclude<MathScalarIssue['code'], 'invalidEvaluation' | 'stopped'>, MessageKey>;

export function mathScalarIssueText(issue: MathScalarIssue): string {
  if (issue.code === 'invalidEvaluation') {
    return issue.evaluation.diagnostic === undefined ? issue.evaluation.detail : failureMessage(issue.evaluation.diagnostic);
  }
  if (issue.code === 'stopped') {
    return issue.evaluation.diagnostic === undefined ? t(`math.${issue.evaluation.reason}`) : failureMessage(issue.evaluation.diagnostic);
  }
  return t(SCALAR_ISSUE_KEYS[issue.code]);
}

/** A calculation that never started asks for another try; `started` is the text for every other end without a result. */
export function mathCompletionFailureText(completion: { readonly status: string; readonly unstarted?: true },
  started: MessageKey = 'math.workerFailed'): string {
  return t(completion.unstarted === true ? 'math.notStarted' : started);
}

/** Accept a scalar for a function form and translate a structured refusal only at the UI boundary. */
export function readFunctionFormScalar(output: Parameters<typeof inspectMathScalarExpression>[0],
  stage: 'point' | 'direction' | 'section'):
  Extract<ReturnType<typeof inspectMathScalarExpression>, { readonly ok: true }>
  | { readonly ok: false; readonly message: string } {
  const scalar = inspectMathScalarExpression(output);
  if (scalar.ok) return scalar;
  if (scalar.issue.code === 'internal') {
    console.error('PointerCAD function form scalar', stage, scalar.issue.reason, scalar.issue.cause);
  }
  return { ok: false, message: mathScalarIssueText(scalar.issue) } as const;
}

export function canApplyMathScalar(output: MathEditorOutput): boolean {
  const scalar = inspectMathScalarExpression(output);
  if (!scalar.ok && scalar.issue.code === 'internal' && import.meta.env.DEV) {
    console.error('PointerCAD math scalar acceptance', scalar.issue.reason, scalar.issue.cause);
  }
  return scalar.ok;
}
