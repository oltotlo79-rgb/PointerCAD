import { ASSEMBLY_ANGLE_RADIUS_SCHEMA, ASSEMBLY_DIMENSIONS_SCHEMA, DRIVE_RECORDS_SCHEMA } from '@pointercad/model';

import { isPcadWriteBoundaryDiagnostic, writeBoundaryDiagnosticOf, writeBoundaryError, type PcadWriteBoundaryDiagnostic } from './writeBoundaryDiagnostic.js';

/** Reasons for refusing to write data under an older .pcad schema. */
const REQUIRED_VERSION = {
  unresolvedMath: 16,
  mathGeometry: 17,
  referenceOrigin: 18,
  canvasRectification: 18,
  patternSlots: 18,
  steelStock: 19,
  beamInputs: 20,
  cylindricalHole: 20,
  jointOccurrence: 21,
  steelBend: 22,
  extendedConstraints: 22,
  planarHole: 22,
  sketchFaceHoles: 23,
  frameJoints: 23,
  accessorySets: 23,
  edgeDistanceHole: 24,
  sweepShape: 24,
  surfaceBlend: 24,
  thicken: 24,
  sheetConvert: 24,
  surfaceOffset: 24,
  orientedMate: 25,
  orientedPlaneMate: 26,
  manualOrthogonalJoints: 27,
  assemblyDimensions: ASSEMBLY_DIMENSIONS_SCHEMA,
  assemblyAngleRadius: ASSEMBLY_ANGLE_RADIUS_SCHEMA,
  drives: DRIVE_RECORDS_SCHEMA,
} as const;

export type PcadVersionField = keyof typeof REQUIRED_VERSION;
export type PcadDrawingWriteCode = 'drawingNonFinite' | 'drawingTemplateInvalid' | 'archiveTooLarge';
interface PcadDrawingWriteDiagnostic { readonly code: PcadDrawingWriteCode }

const INVALID_INPUT_FIELDS = [
  'featureFolders', 'featureNotes', 'mathValue', 'functionPoint', 'mathGeometry', 'workerPoses',
] as const;
type PcadWriteInputField = typeof INVALID_INPUT_FIELDS[number];
interface PcadWriteInputDiagnostic { readonly code: 'invalidInput'; readonly field: PcadWriteInputField }

/** 展開図の元が合わない時の、文の表の鍵。 */
const FLAT_REFERENCE_KEYS = [
  'sheetMetal.flatReferencePart', 'sheetMetal.flatReferenceFeature', 'sheetMetal.flatReferencePlacement',
] as const;
interface PcadFlatReferenceDiagnostic { readonly code: 'flatReference'; readonly key: typeof FLAT_REFERENCE_KEYS[number] }

/** 係数を変えた後の値などで、開いている文書の関数の定義が保存の境界に合わなくなる時の理由。 */
const FUNCTION_DEFINITION_REASONS = ['nonFiniteScalar', 'invalidRange', 'invalidTolerance', 'invalidSurfaceFormula'] as const;
interface PcadFunctionDefinitionDiagnostic {
  readonly code: 'functionDefinition';
  readonly reason: typeof FUNCTION_DEFINITION_REASONS[number];
}

export type PcadWriteDiagnostic =
  | PcadDrawingWriteDiagnostic
  | PcadFlatReferenceDiagnostic
  | PcadFunctionDefinitionDiagnostic
  | PcadWriteBoundaryDiagnostic
  | PcadWriteInputDiagnostic
  | { readonly code: 'requiresVersion'; readonly field: PcadVersionField; readonly requiredVersion: number;
      readonly actualVersion: number; readonly documentName: string }
  | { readonly code: 'internal'; readonly field: string; readonly location?: string };

/** The original RangeError message remains available to callers and diagnostics. */
export class PcadWriteError extends RangeError {
  declare readonly diagnostic: PcadWriteDiagnostic;

  constructor(diagnostic: PcadWriteDiagnostic, message: string) {
    super(message);
    // Keep the RangeError's enumerable shape for callers comparing the original error.
    Object.defineProperty(this, 'diagnostic', {
      value: diagnostic,
      enumerable: false,
      configurable: true,
      writable: true,
    });
  }
}

const writeReasons = new WeakMap<Error,
  PcadDrawingWriteDiagnostic | PcadFlatReferenceDiagnostic | PcadFunctionDefinitionDiagnostic | PcadWriteInputDiagnostic>();

/** Drawing writers historically throw plain Errors. Keep their prototype and own properties. */
export function pcadWriteErrorFromDiagnostic(diagnostic: PcadWriteDiagnostic, message: string): Error {
  if (diagnostic.code === 'writeBoundary') return writeBoundaryError(diagnostic.reason, message);
  if (diagnostic.code === 'requiresVersion' || diagnostic.code === 'internal') return new PcadWriteError(diagnostic, message);
  const error = new Error(message);
  writeReasons.set(error, diagnostic);
  return error;
}

export function pcadWriteInputError(field: PcadWriteInputField, error: Error): Error {
  writeReasons.set(error, { code: 'invalidInput', field });
  return error;
}

/** 関数の定義の断りは、理由の名を message に持つ。画面が文を選べるよう、同じ例外に符号を結ぶ。 */
export function recordFunctionDefinitionWriteFailure(error: Error): void {
  const reason = FUNCTION_DEFINITION_REASONS.find(name => name === error.message);
  if (reason !== undefined) writeReasons.set(error, { code: 'functionDefinition', reason });
}

export function pcadWriteDiagnosticOf(error: unknown): PcadWriteDiagnostic | undefined {
  if (error instanceof PcadWriteError) return error.diagnostic;
  return error instanceof Error ? writeReasons.get(error) ?? writeBoundaryDiagnosticOf(error) : undefined;
}

export function pcadVersionError(field: PcadVersionField,
  document: { readonly schemaVersion: number; readonly name: string | null }, message: string): PcadWriteError {
  return new PcadWriteError({ code: 'requiresVersion', field, requiredVersion: REQUIRED_VERSION[field],
    actualVersion: document.schemaVersion, documentName: document.name ?? '' }, message);
}

function isVersionField(value: unknown): value is PcadVersionField {
  return typeof value === 'string' && Object.hasOwn(REQUIRED_VERSION, value);
}

/** Validate plain data received from the save Worker, before using it to select a message. */
export function isPcadWriteDiagnostic(value: unknown): value is PcadWriteDiagnostic {
  if (typeof value !== 'object' || value === null || !('code' in value)) return false;
  if (value.code === 'writeBoundary') return isPcadWriteBoundaryDiagnostic(value);
  if (value.code === 'drawingNonFinite' || value.code === 'drawingTemplateInvalid' || value.code === 'archiveTooLarge') {
    return Object.hasOwn(value, 'code') && Object.keys(value).length === 1;
  }
  if (value.code === 'flatReference') return 'key' in value && Object.hasOwn(value, 'code') && Object.hasOwn(value, 'key')
    && Object.keys(value).length === 2 && FLAT_REFERENCE_KEYS.some(key => key === value.key);
  if (value.code === 'functionDefinition') return 'reason' in value && Object.hasOwn(value, 'code') && Object.hasOwn(value, 'reason')
    && Object.keys(value).length === 2 && FUNCTION_DEFINITION_REASONS.some(reason => reason === value.reason);
  if (!('field' in value)) return false;
  if (value.code === 'invalidInput') return Object.hasOwn(value, 'code') && Object.hasOwn(value, 'field')
    && Object.keys(value).length === 2 && INVALID_INPUT_FIELDS.some(field => field === value.field);
  if (value.code === 'internal') return typeof value.field === 'string'
    && (!('location' in value) || typeof value.location === 'string');
  return value.code === 'requiresVersion' && isVersionField(value.field)
    && 'requiredVersion' in value && value.requiredVersion === REQUIRED_VERSION[value.field]
    && 'actualVersion' in value && typeof value.actualVersion === 'number'
    && 'documentName' in value && typeof value.documentName === 'string';
}
