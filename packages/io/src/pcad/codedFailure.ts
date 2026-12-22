import type { ParseError, ParseErrorCode } from './documentJson.js';
import type { ReadPcadFileError, ReadPcadFileErrorCode } from './pcadFile.js';
import type { ReadFailureDetail, ReadFailureReason } from './readDiagnostics.js';

/** 開発者の記録用の一行。理由の名と差し込む値だけで、画面には出さない。 */
export function readFailureRecord(reason: ReadFailureReason, parameters: ReadFailureDetail['parameters']): string {
  const values = Object.values(parameters);
  return values.length === 0 ? reason : `${reason}(${values.join(', ')})`;
}

function codedFailure<Code extends ReadPcadFileErrorCode, Reason extends ReadFailureReason>(
  code: Code, reason: Reason, parameters: ReadFailureDetail['parameters'] = {},
): {
  readonly ok: false;
  readonly error: ReadFailureDetail<Reason> & { readonly code: Code; readonly message: string };
} {
  return { ok: false, error: { code, message: readFailureRecord(reason, parameters), reason, parameters } };
}

/** JSON readers accept only their existing parse codes. */
export const parseFailure: <Reason extends ReadFailureReason>(
  code: ParseErrorCode, reason: Reason, parameters?: ReadFailureDetail['parameters'],
) => { readonly ok: false; readonly error: ParseError<Reason> } = codedFailure;

/** Archive readers also accept notZip and missingDocument. */
export const fileFailure: <Reason extends ReadFailureReason>(
  code: ReadPcadFileErrorCode, reason: Reason, parameters?: ReadFailureDetail['parameters'],
) => { readonly ok: false; readonly error: ReadPcadFileError<Reason> } = codedFailure;
