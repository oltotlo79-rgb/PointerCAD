import { describe, expect, expectTypeOf, it } from 'vitest';
import { fileFailure, parseFailure } from './codedFailure.js';
import type { ParseDocumentResult, ParseErrorCode } from './documentJson.js';
import type { PartReadReason, ReadFailureDetail, ReadFailureReason } from './readDiagnostics.js';
import type { ReadAssemblyDocumentResult } from './assemblyJson.js';
import type { ParseDrawingResult } from './drawingJson.js';
import type {
  ReadPcadFileErrorCode, ReadPcadFileResult, ReadPcadaFileResult, ReadPcaddFileResult,
} from './pcadFile.js';

type MakeFailure = (code: ParseErrorCode, reason: ReadFailureReason, parameters?: ReadFailureDetail['parameters']) =>
  ReturnType<typeof parseFailure> | ReturnType<typeof fileFailure>;
const constructors: readonly { readonly name: string; readonly make: MakeFailure }[] = [
  { name: 'parse', make: parseFailure },
  { name: 'archive', make: fileFailure },
];

for (const { name, make } of constructors) {
  describe(name, () => {
    it('preserves exact data properties, enumeration order and parameter bytes', () => {
      const parameters = { path: '破損\n(document.名前)\u0000', id: '2' };
      const message = 'invalidField(破損\n(document.名前)\u0000, 2)';
      const result = make('invalidJson', 'invalidField', parameters);
      expect(result).toStrictEqual({ ok: false, error: { code: 'invalidJson', message, reason: 'invalidField', parameters } });
      expect(Object.keys(result)).toEqual(['ok', 'error']);
      expect(Object.keys(result.error)).toEqual(['code', 'message', 'reason', 'parameters']);
      expect(Object.getOwnPropertyDescriptors(result.error)).toEqual({
        code: { value: 'invalidJson', writable: true, enumerable: true, configurable: true },
        message: { value: message, writable: true, enumerable: true, configurable: true },
        reason: { value: 'invalidField', writable: true, enumerable: true, configurable: true },
        parameters: { value: parameters, writable: true, enumerable: true, configurable: true },
      });
      expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
      expect(Object.getPrototypeOf(result.error)).toBe(Object.prototype);
    });

    it('allocates both result and error afresh', () => {
      const first = make('missingField', 'missingField');
      const second = make('missingField', 'missingField');
      expect(first).not.toBe(second);
      expect(first.error).not.toBe(second.error);
      expect(first).toStrictEqual(second);
    });

    it('evaluates arguments once in order and preserves a thrown accessor object', () => {
      const trace: string[] = [];
      const values = {
        get code(): ParseErrorCode { trace.push('code'); return 'invalidField'; },
        get reason(): ReadFailureReason { trace.push('reason'); return 'invalidField'; },
      };
      expect(make(values.code, values.reason).error)
        .toEqual({ code: 'invalidField', message: 'invalidField', reason: 'invalidField', parameters: {} });
      expect(trace).toEqual(['code', 'reason']);
      trace.length = 0;
      const thrown = new Error('caller failure');
      const broken = { get code(): ParseErrorCode { trace.push('throw'); throw thrown; } };
      let caught: unknown;
      try { make(broken.code, values.reason); } catch (error: unknown) { caught = error; }
      expect(caught).toBe(thrown);
      expect(trace).toEqual(['throw']);
    });
  });
}

it('retains the six existing failure branches and separate accepted code sets', () => {
  expectTypeOf(parseFailure).parameter(0).toEqualTypeOf<ParseErrorCode>();
  expectTypeOf(fileFailure).parameter(0).toEqualTypeOf<ReadPcadFileErrorCode>();
  expectTypeOf<ReturnType<typeof parseFailure<PartReadReason>>>().toEqualTypeOf<Extract<ParseDocumentResult, { readonly ok: false }>>();
  expectTypeOf<ReturnType<typeof parseFailure>>().toEqualTypeOf<Extract<ReadAssemblyDocumentResult, { readonly ok: false }>>();
  expectTypeOf<ReturnType<typeof parseFailure>>().toEqualTypeOf<Extract<ParseDrawingResult, { readonly ok: false }>>();
  expectTypeOf<ReturnType<typeof fileFailure<PartReadReason>>>().toEqualTypeOf<Extract<ReadPcadFileResult, { readonly ok: false }>>();
  expectTypeOf<ReturnType<typeof fileFailure>>().toEqualTypeOf<Extract<ReadPcadaFileResult, { readonly ok: false }>>();
  expectTypeOf<ReturnType<typeof fileFailure>>().toEqualTypeOf<Extract<ReadPcaddFileResult, { readonly ok: false }>>();
  expect(fileFailure('notZip', 'archiveUnreadable')).toStrictEqual({ ok: false,
    error: { code: 'notZip', message: 'archiveUnreadable', reason: 'archiveUnreadable', parameters: {} } });
  expect(fileFailure('missingDocument', 'documentEntryMissing')).toStrictEqual({ ok: false,
    error: { code: 'missingDocument', message: 'documentEntryMissing', reason: 'documentEntryMissing', parameters: {} } });
});
