import { parseFailure } from './codedFailure.js';
import type { ParseErrorCode } from './documentJson.js';

const READ_CODES = {
  notAssembly: 'notPcad',
  notDrawing: 'notPcad',
  wrongDrawingKind: 'unsupportedKind',
  invalidAssemblyJson: 'invalidJson',
  invalidDrawingJson: 'invalidJson',
  drawingFeatureVersion: 'invalidField',
  drawingThreadReferenceVersion: 'invalidField',
  drawingThreadBaseVersion: 'invalidField',
  drawingThreadEnvelopeVersion: 'versionMismatch',
  mateOrientationVersion: 'notPcad',
  orthogonalJointVersion: 'notPcad',
  frameConnectionsVersion: 'notPcad',
  accessorySetsVersion: 'notPcad',
  /**
   * 断りの分け方は**部品の読み手(`documentJson.ts`)とそろえてある。**
   * 「PointerCAD のファイルではあるが、この種類ではない」だけは中身が違うので書き分ける
   * (部品の読み手は「まだ対応していない」と断るが、アセンブリは実装済みで、
   * 断る理由は「これはアセンブリではない」であるため)。
   */
  wrongAssemblyKind: 'unsupportedKind',
  assemblyDuplicateId: 'invalidField',
  assemblyReferenceMissing: 'invalidField',
  versionMismatch: 'versionMismatch',
  unsupportedOldVersion: 'unsupportedOldVersion',
  newAssemblyVersion: 'unsupportedNewVersion',
  newDrawingVersion: 'unsupportedNewVersion',
  assemblyWorkersVersion: 'notPcad',
  assemblyDriveVersion: 'notPcad',
} as const satisfies Readonly<Record<string, ParseErrorCode>>;

export type AssemblyDrawingReadReason = keyof typeof READ_CODES;

type VersionReason = 'unsupportedOldVersion' | 'newAssemblyVersion' | 'newDrawingVersion'
  | 'assemblyWorkersVersion' | 'assemblyDriveVersion';
/** 重なった id がどの一覧の物か。 */
export type AssemblyIdList = 'component' | 'mate' | 'joint' | 'presentationStep' | 'partFile';

type AssemblyDrawingIssue =
  | { readonly reason: Exclude<AssemblyDrawingReadReason,
      VersionReason | 'wrongAssemblyKind' | 'assemblyDuplicateId' | 'assemblyReferenceMissing' | 'versionMismatch'> }
  | { readonly reason: 'drawingBody' }
  | { readonly reason: 'wrongAssemblyKind'; readonly kind: string }
  | { readonly reason: 'assemblyDuplicateId'; readonly list: AssemblyIdList; readonly id: string }
  | { readonly reason: 'assemblyReferenceMissing'; readonly path: string }
  | { readonly reason: 'versionMismatch'; readonly envelope: unknown; readonly document: number }
  | { readonly reason: VersionReason; readonly version: number };

/** Stable parse codes are part of the reader contract. */
export function assemblyDrawingReadFailure(issue: AssemblyDrawingIssue):
  ReturnType<typeof parseFailure<AssemblyDrawingReadReason | 'invalidField'>> {
  switch (issue.reason) {
    case 'drawingBody':
      return parseFailure('invalidField', 'invalidField', { path: 'document' });
    case 'wrongAssemblyKind':
      return parseFailure(READ_CODES[issue.reason], issue.reason, { kind: issue.kind });
    case 'assemblyDuplicateId':
      return parseFailure(READ_CODES[issue.reason], issue.reason, { list: issue.list, id: issue.id });
    case 'assemblyReferenceMissing':
      return parseFailure(READ_CODES[issue.reason], issue.reason, { path: issue.path });
    case 'versionMismatch':
      return parseFailure(READ_CODES[issue.reason], issue.reason,
        { envelope: String(issue.envelope), document: String(issue.document) });
    case 'unsupportedOldVersion':
    case 'newAssemblyVersion':
    case 'newDrawingVersion':
    case 'assemblyWorkersVersion':
    case 'assemblyDriveVersion':
      return parseFailure(READ_CODES[issue.reason], issue.reason, { version: String(issue.version) });
    default:
      return parseFailure(READ_CODES[issue.reason], issue.reason);
  }
}
