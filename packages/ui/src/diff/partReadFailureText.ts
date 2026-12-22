import type { readPcadFile } from '@pointercad/io';

import { failureMessage } from '../i18n/failureMessage.js';
import type { MessageKey } from '../i18n/t.js';

type PartReadError = Extract<ReturnType<typeof readPcadFile>, { readonly ok: false }>['error'];

/** 部品の読み込みを断る理由ごとの文。理由が増えた時は、型検査がこの表の抜けを知らせる。 */
const PART_READ_KEYS = {
  duplicateConstraintId: 'file.partRead.duplicateConstraintId',
  duplicateAppearanceId: 'file.partRead.duplicateAppearanceId',
  duplicateSelectionSetId: 'file.partRead.duplicateSelectionSetId',
  duplicateCanvasId: 'file.partRead.duplicateCanvasId',
  malformedPartJson: 'file.partRead.malformedPartJson',
  notPartEnvelope: 'file.partRead.notPartEnvelope',
  partRestorationMismatch: 'file.partRead.partRestorationMismatch',
  edgeDistanceHoleNeedsVersion24: 'file.partRead.edgeDistanceHoleNeedsVersion24',
  sweepShapeNeedsVersion24: 'file.partRead.sweepShapeNeedsVersion24',
  surfaceBlendNeedsVersion24: 'file.partRead.surfaceBlendNeedsVersion24',
  thickenNeedsVersion24: 'file.partRead.thickenNeedsVersion24',
  sheetConvertNeedsVersion24: 'file.partRead.sheetConvertNeedsVersion24',
  surfaceOffsetNeedsVersion24: 'file.partRead.surfaceOffsetNeedsVersion24',
  wrongPartKind: 'file.partRead.wrongPartKind',
  partVersionMismatch: 'file.partRead.partVersionMismatch',
  partVersionTooNew: 'file.partRead.partVersionTooNew',
  partVersionTooOld: 'file.partRead.partVersionTooOld',
  extendedSketchNeedsVersion22: 'file.partRead.extendedSketchNeedsVersion22',
  sketchFaceHolesNeedsVersion23: 'file.partRead.sketchFaceHolesNeedsVersion23',
  missingField: 'file.partRead.missingField',
  invalidField: 'file.partRead.invalidField',
  selectionMarksNeedVersion30: 'file.partRead.selectionMarksNeedVersion30',
  archiveTooLarge: 'exchangeError.import.archiveTooLarge',
  archiveUnreadable: 'file.partRead.archiveUnreadable',
  documentEntryMissing: 'file.partRead.documentEntryMissing',
} as const satisfies Readonly<Record<PartReadError['reason'], MessageKey>>;

/** 比較する部品を読めない理由を、場所・版・id を差し込んだ文にする。 */
export function partReadFailureMessage(error: Pick<PartReadError, 'reason' | 'parameters'>): string {
  return failureMessage({ key: PART_READ_KEYS[error.reason], parameters: error.parameters });
}
