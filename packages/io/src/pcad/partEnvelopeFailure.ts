import { parseFailure } from './codedFailure.js';
import type { ParseErrorCode } from './documentJson.js';

export type Version24ReadReason =
  | 'edgeDistanceHoleNeedsVersion24'
  | 'sweepShapeNeedsVersion24'
  | 'surfaceBlendNeedsVersion24'
  | 'thickenNeedsVersion24'
  | 'sheetConvertNeedsVersion24'
  | 'surfaceOffsetNeedsVersion24';

type PartEnvelopeDetail =
  | { readonly reason: 'malformedPartJson' | 'notPartEnvelope' | 'partRestorationMismatch' }
  | { readonly reason: 'duplicateConstraintId' | 'duplicateAppearanceId' | 'duplicateSelectionSetId' | 'duplicateCanvasId';
      readonly parameters: { readonly id: string } }
  | { readonly reason: Version24ReadReason | 'extendedSketchNeedsVersion22' | 'sketchFaceHolesNeedsVersion23' }
  | { readonly reason: 'wrongPartKind'; readonly parameters: { readonly kind: string } }
  | { readonly reason: 'partVersionTooOld' | 'partVersionTooNew'; readonly parameters: { readonly version: string } }
  | { readonly reason: 'partVersionMismatch'; readonly parameters: { readonly envelope: string; readonly document: string } };

export type PartEnvelopeReason = PartEnvelopeDetail['reason'];

const PART_ENVELOPE_CODES = {
  duplicateConstraintId: 'invalidField',
  duplicateAppearanceId: 'invalidField',
  duplicateSelectionSetId: 'invalidField',
  duplicateCanvasId: 'invalidField',
  malformedPartJson: 'invalidJson',
  notPartEnvelope: 'notPcad',
  partRestorationMismatch: 'invalidField',
  edgeDistanceHoleNeedsVersion24: 'notPcad',
  sweepShapeNeedsVersion24: 'notPcad',
  surfaceBlendNeedsVersion24: 'notPcad',
  thickenNeedsVersion24: 'notPcad',
  sheetConvertNeedsVersion24: 'notPcad',
  surfaceOffsetNeedsVersion24: 'notPcad',
  wrongPartKind: 'unsupportedKind',
  partVersionMismatch: 'versionMismatch',
  partVersionTooNew: 'unsupportedNewVersion',
  partVersionTooOld: 'unsupportedOldVersion',
  extendedSketchNeedsVersion22: 'notPcad',
  sketchFaceHolesNeedsVersion23: 'notPcad',
} as const satisfies Readonly<Record<PartEnvelopeReason, ParseErrorCode>>;

export function partEnvelopeFailure(detail: PartEnvelopeDetail): ReturnType<typeof parseFailure<PartEnvelopeReason>> {
  return parseFailure(PART_ENVELOPE_CODES[detail.reason], detail.reason, 'parameters' in detail ? detail.parameters : {});
}
