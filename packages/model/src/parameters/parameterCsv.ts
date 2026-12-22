import { collectMathCoefficients, decodeMathExpressionStorage, type StoredMathExpression } from '@pointercad/expression';

import { MathInputProblem } from '@pointercad/expression/math/contracts';
import type { FailureText } from '../failureText.js';
import { ParameterInputError } from './parameterInputError.js';
import { isParameterMathId } from './parameterMathIdentity.js';
import { PARAMETER_UNITS, type Parameter, type ParameterUnit } from './types.js';

export const PARAMETER_CSV_MAX_BYTES = 1_048_576;
export const PARAMETER_CSV_MAX_ROWS = 1_000;

const BASE_HEADER = ['name', 'expression', 'unit', 'description'] as const;
const MATH_HEADER = [...BASE_HEADER, 'mathDefinition', 'mathId'] as const;
const TEXT_ENCODING = 'pointercad-text-v1';
const TEXT_PREFIX = 'text:';

/** Only a complete finite decimal literal is exempt from the leading-minus rule.
 * No operators, spaces, separators, calls, identifiers or spreadsheet references.
 */
function standaloneNumber(value: string): boolean {
  return value.trim() === value && /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/u.test(value)
    && Number.isFinite(Number(value));
}

function needsTextEncoding(value: string): boolean {
  if (value.startsWith(TEXT_PREFIX)) return true;
  if (standaloneNumber(value)) return false;
  // Guard leading whitespace, control/format characters and width variants too.
  // Quoting a CSV field is not a spreadsheet text-type declaration.
  return /^[=+@'\-\p{White_Space}\p{Cc}\p{Cf}]/u.test(value)
    || [0xff1d, 0xff0b, 0xff0d, 0xff20, 0x2212].some(code => value.startsWith(String.fromCharCode(code)));
}

function encodeText(value: string): string {
  return needsTextEncoding(value) ? TEXT_PREFIX + value : value;
}

function isParameterUnit(value: string): value is ParameterUnit {
  return PARAMETER_UNITS.some(unit => unit === value);
}

export interface ParameterCsvRecord {
  readonly recordNumber: number;
  readonly name: string;
  readonly expression: string;
  readonly unit: ParameterUnit;
  readonly description: string;
  readonly mathDefinition?: StoredMathExpression;
  readonly mathId?: string;
}

export interface ParameterCsvDiagnostic {
  readonly recordNumber: number;
  readonly column: string;
  readonly reason: string;
  readonly text?: FailureText;
}

export type ParameterCsvParseResult =
  | { readonly ok: true; readonly records: readonly ParameterCsvRecord[] }
  | { readonly ok: false; readonly diagnostics: readonly ParameterCsvDiagnostic[] };

type CsvReasonKey =
  | 'parameter.csv.rowLimit'
  | 'parameter.csv.afterQuote'
  | 'parameter.csv.quotePosition'
  | 'parameter.csv.unclosedQuote'
  | 'parameter.csv.byteLimit'
  | 'parameter.csv.invalidUtf8'
  | 'parameter.csv.missingHeader'
  | 'parameter.csv.invalidHeader'
  | 'parameter.csv.empty'
  | 'parameter.csv.columnCount'
  | 'parameter.csv.invalidTextEncoding'
  | 'parameter.csv.emptyName'
  | 'parameter.csv.emptyExpression'
  | 'parameter.csv.unit'
  | 'parameter.csv.invalidMathId'
  | 'parameter.csv.duplicateIdInCsv'
  | 'parameter.csv.mathIdRequired'
  | 'parameter.csv.mathDefinitionInCsv'
  | 'parameter.csv.missingReferencedId'
  | 'parameter.csv.emptyExport'
  | 'parameter.csv.invalidOrDuplicateId'
  | 'parameter.csv.missingExportReference';

function csvDiagnostic(recordNumber: number, column: string, key: CsvReasonKey): ParameterCsvDiagnostic {
  return { recordNumber, column, reason: key, text: { key, parameters: {} } };
}

function csvExportError(key: CsvReasonKey): ParameterInputError {
  return new ParameterInputError(key, key);
}

/** Strict RFC-style fields; quoted line breaks remain data and only CRLF/LF outside quotes end records. */
function readRows(source: string): { rows: string[][]; diagnostics: ParameterCsvDiagnostic[] } {
  const rows: string[][] = [];
  const diagnostics: ParameterCsvDiagnostic[] = [];
  let row: string[] = [];
  let cell = '';
  let state: 'start' | 'plain' | 'quoted' | 'afterQuote' = 'start';
  let endedOnNewline = false;
  const finishCell = (): void => { row.push(cell); cell = ''; state = 'start'; };
  const finishRow = (): void => {
    finishCell();
    rows.push(row);
    row = [];
    if (rows.length > PARAMETER_CSV_MAX_ROWS + 1) {
      diagnostics.push(csvDiagnostic(rows.length, '*', 'parameter.csv.rowLimit'));
    }
  };
  for (let i = 0; i < source.length; i += 1) {
    if (diagnostics.length > 0) break;
    const ch = source[i];
    endedOnNewline = false;
    if (state === 'quoted') {
      if (ch === '"') {
        if (source[i + 1] === '"') { cell += '"'; i += 1; }
        else state = 'afterQuote';
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === ',') { finishCell(); continue; }
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && source[i + 1] === '\n') i += 1;
      finishRow();
      endedOnNewline = true;
      continue;
    }
    if (state === 'afterQuote') {
      diagnostics.push(csvDiagnostic(rows.length + 1, '*', 'parameter.csv.afterQuote'));
    } else if (ch === '"') {
      if (state === 'start') state = 'quoted';
      else diagnostics.push(csvDiagnostic(rows.length + 1, '*', 'parameter.csv.quotePosition'));
    } else {
      state = 'plain';
      cell += ch;
    }
  }
  if (state === 'quoted') diagnostics.push(csvDiagnostic(rows.length + 1, '*', 'parameter.csv.unclosedQuote'));
  if (diagnostics.length === 0 && !endedOnNewline) finishRow();
  return { rows, diagnostics };
}

export function parseParameterCsv(bytes: Uint8Array): ParameterCsvParseResult {
  if (bytes.byteLength > PARAMETER_CSV_MAX_BYTES) return {
    ok: false, diagnostics: [csvDiagnostic(0, '*', 'parameter.csv.byteLimit')],
  };
  let source: string;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try { source = decoder.decode(bytes); }
  catch (cause) {
    if (!(cause instanceof TypeError)) throw cause;
    return { ok: false, diagnostics: [csvDiagnostic(0, '*', 'parameter.csv.invalidUtf8')] };
  }
  if (source.startsWith('\uFEFF')) source = source.slice(1);
  const parsed = readRows(source);
  if (parsed.diagnostics.length > 0) return { ok: false, diagnostics: parsed.diagnostics };
  const [header, ...body] = parsed.rows;
  if (header === undefined) return { ok: false, diagnostics: [csvDiagnostic(1, '*', 'parameter.csv.missingHeader')] };
  const required = BASE_HEADER.every((name, i) => header[i] === name);
  const optional = header.slice(BASE_HEADER.length);
  if (!required || optional.length > 3 || new Set(optional).size !== optional.length
    || optional.some(name => name !== 'mathDefinition' && name !== 'mathId' && name !== 'textEncoding')) return { ok: false,
    diagnostics: [csvDiagnostic(1, '*', 'parameter.csv.invalidHeader')] };
  const mathColumn = header.indexOf('mathDefinition');
  const idColumn = header.indexOf('mathId');
  const encodingColumn = header.indexOf('textEncoding');
  const diagnostics: ParameterCsvDiagnostic[] = [];
  const records: ParameterCsvRecord[] = [];
  const ids = new Set<string>();
  if (body.length === 0 || (body.length === 1 && body[0]?.every(cell => cell === ''))) {
    diagnostics.push(csvDiagnostic(2, '*', 'parameter.csv.empty'));
  }
  for (let i = 0; i < body.length; i += 1) {
    const cells = body[i];
    const recordNumber = i + 2;
    if (cells === undefined) continue;
    if (cells.length !== header.length) {
      diagnostics.push(csvDiagnostic(recordNumber, '*', 'parameter.csv.columnCount'));
      continue;
    }
    // Only our explicit format decodes the prefix. Ordinary CSV remains literal,
    // including negative numbers, apostrophes and an existing "text:" prefix.
    const fields = [...cells];
    if (encodingColumn >= 0) {
      if (cells[encodingColumn] !== TEXT_ENCODING
        || [0, 1, 3].some(column => {
          const value = cells[column] ?? '';
          return !value.startsWith(TEXT_PREFIX) && needsTextEncoding(value);
        })) {
        diagnostics.push(csvDiagnostic(recordNumber, 'textEncoding', 'parameter.csv.invalidTextEncoding'));
        continue;
      }
      for (const column of [0, 1, 3]) {
        const value = cells[column] ?? '';
        fields[column] = value.startsWith(TEXT_PREFIX) ? value.slice(TEXT_PREFIX.length) : value;
      }
    }
    const [name = '', expression = '', rawUnit = '', description = ''] = fields;
    const rawMath = mathColumn < 0 ? '' : cells[mathColumn] ?? '';
    const rawId = idColumn < 0 ? '' : cells[idColumn] ?? '';
    if (name === '') diagnostics.push(csvDiagnostic(recordNumber, 'name', 'parameter.csv.emptyName'));
    if (expression === '') diagnostics.push(csvDiagnostic(recordNumber, 'expression', 'parameter.csv.emptyExpression'));
    if (!isParameterUnit(rawUnit)) diagnostics.push(csvDiagnostic(recordNumber, 'unit', 'parameter.csv.unit'));
    if (rawId !== '' && !isParameterMathId(rawId)) diagnostics.push(csvDiagnostic(recordNumber, 'mathId', 'parameter.csv.invalidMathId'));
    if (rawId !== '' && ids.has(rawId)) diagnostics.push(csvDiagnostic(recordNumber, 'mathId', 'parameter.csv.duplicateIdInCsv'));
    if (rawId !== '') ids.add(rawId);
    if (rawMath !== '' && rawId === '') diagnostics.push(csvDiagnostic(recordNumber, 'mathId', 'parameter.csv.mathIdRequired'));
    let mathDefinition: StoredMathExpression | undefined;
    if (rawMath !== '') {
      try { mathDefinition = decodeMathExpressionStorage(JSON.parse(rawMath) as unknown, expression); }
      catch (cause) {
        if (!(cause instanceof SyntaxError || cause instanceof MathInputProblem)) throw cause;
        diagnostics.push(csvDiagnostic(recordNumber, 'mathDefinition', 'parameter.csv.mathDefinitionInCsv'));
      }
    }
    if (mathDefinition !== undefined && collectMathCoefficients(mathDefinition.expression).some(reference =>
      !ids.has(reference.id) && !body.some(row => row?.[idColumn] === reference.id))) {
      diagnostics.push(csvDiagnostic(recordNumber, 'mathDefinition', 'parameter.csv.missingReferencedId'));
    }
    if (name !== '' && expression !== '' && isParameterUnit(rawUnit)) {
      records.push({ recordNumber, name, expression, unit: rawUnit, description,
        ...(mathDefinition === undefined ? {} : { mathDefinition }), ...(rawId === '' ? {} : { mathId: rawId }) });
    }
  }
  return diagnostics.length > 0 ? { ok: false, diagnostics } : { ok: true, records };
}

function quote(cell: string): string {
  return /[",\r\n]/u.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
}

/** Keeps original expressions and descriptions; evaluated numbers are never serialized. */
export function serializeParameterCsv(parameters: readonly Parameter[]): Uint8Array {
  if (parameters.length === 0) throw csvExportError('parameter.csv.emptyExport');
  if (parameters.length > PARAMETER_CSV_MAX_ROWS) throw csvExportError('parameter.csv.rowLimit');
  const ids = new Set<string>();
  for (const parameter of parameters) {
    if (parameter.value.mathDefinition !== undefined) {
      if (parameter.mathId === undefined) throw csvExportError('parameter.csv.mathIdRequired');
      try {
        decodeMathExpressionStorage(parameter.value.mathDefinition, parameter.value.source);
      } catch (cause) {
        if (!(cause instanceof MathInputProblem)) throw cause;
        throw new ParameterInputError('parameter.csv.invalidMathDefinition', 'parameter.csv.invalidMathDefinition');
      }
    }
    if (parameter.mathId !== undefined) {
      if (!isParameterMathId(parameter.mathId) || ids.has(parameter.mathId)) throw csvExportError('parameter.csv.invalidOrDuplicateId');
      ids.add(parameter.mathId);
    }
  }
  for (const parameter of parameters) {
    if (parameter.value.mathDefinition !== undefined && collectMathCoefficients(parameter.value.mathDefinition.expression)
      .some(reference => !ids.has(reference.id))) throw csvExportError('parameter.csv.missingExportReference');
  }
  const withMath = parameters.some(parameter => parameter.mathId !== undefined || parameter.value.mathDefinition !== undefined);
  const rows: string[][] = [[...(withMath ? MATH_HEADER : BASE_HEADER), 'textEncoding']];
  for (const parameter of parameters) {
    rows.push([encodeText(parameter.name), encodeText(parameter.value.source), parameter.unit, encodeText(parameter.description),
      ...(withMath ? [parameter.value.mathDefinition === undefined ? '' : JSON.stringify(parameter.value.mathDefinition),
        parameter.mathId ?? ''] : []), TEXT_ENCODING]);
  }
  // A visible alphabetic prefix protects unsafe text; ordinary text and complete
  // numeric literals stay readable. No reliance on apostrophe removal. BOM identifies UTF-8.
  const bytes = new TextEncoder().encode(String.fromCharCode(0xfeff)
    + rows.map(row => row.map(quote).join(',')).join('\r\n') + '\r\n');
  if (bytes.byteLength > PARAMETER_CSV_MAX_BYTES) throw csvExportError('parameter.csv.byteLimit');
  return bytes;
}
