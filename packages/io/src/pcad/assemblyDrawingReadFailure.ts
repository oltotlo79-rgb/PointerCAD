import { parseFailure } from './codedFailure.js';
import { readDiagnosticMessage } from './readDiagnostics.js';

const FIXED_ENVELOPE_MESSAGES = {
  notAssembly: ['notPcad', 'PointerCAD のアセンブリファイルではないようです。'],
  notDrawing: ['notPcad', 'この形式の図面ではありません。'],
  wrongDrawingKind: ['unsupportedKind', 'この形式の図面ではありません。'],
  invalidAssemblyJson: ['invalidJson', 'ファイルの中身を読み取れませんでした。PointerCAD のファイルか確かめてください。'],
  invalidDrawingJson: ['invalidJson', '図面ファイルの中身を読み取れませんでした。'],
  drawingFeatureVersion: ['invalidField', 'Drawing schema32 requires a supported new drawing feature'],
  drawingThreadReferenceVersion: ['invalidField', 'Drawing schema33 must match its external thread references'],
  drawingThreadBaseVersion: ['invalidField', 'Drawing schema33 requires a supported base schema'],
  drawingThreadEnvelopeVersion: ['versionMismatch', 'Drawing schema33 must match its document schema'],
  mateOrientationVersion: ['notPcad', '同心拘束の向きの記録を読むには保存形式の版25が必要です。'],
  orthogonalJointVersion: ['notPcad', 'Manual orthogonal joints require schema version 27'],
  frameConnectionsVersion: ['notPcad', 'フレームの接続の記録を読むには保存形式の版23が必要です。'],
  accessorySetsVersion: ['notPcad', '付属の組の記録を読むには保存形式の版23が必要です。'],
} as const;

interface FixedIssue { readonly reason: keyof typeof FIXED_ENVELOPE_MESSAGES }

type AssemblyDrawingIssue = FixedIssue
  | { readonly reason: 'drawingBody' }
  | { readonly reason: 'wrongAssemblyKind'; readonly kind: string }
  | { readonly reason: 'assemblyDuplicateId'; readonly label: string; readonly id: string }
  | { readonly reason: 'assemblyReferenceMissing'; readonly path: string }
  | { readonly reason: 'versionMismatch'; readonly envelope: unknown; readonly document: number }
  | { readonly reason: 'unsupportedOldVersion' | 'newAssemblyVersion' | 'newDrawingVersion'
      | 'assemblyWorkersVersion' | 'assemblyDriveVersion'; readonly version: number };

/** Stable parse codes and the legacy message shape are part of the reader contract. */
export function assemblyDrawingReadFailure(issue: AssemblyDrawingIssue): ReturnType<typeof parseFailure> {
  switch (issue.reason) {
    case 'drawingBody':
      return parseFailure('invalidField', readDiagnosticMessage('invalidField', 'document'));
    /**
     * 断りの文言は**部品の読み手(`documentJson.ts`)とそろえてある。**
     * 「PointerCAD のファイルではあるが、この種類ではない」だけは中身が違うので書き分ける
     * (部品の読み手は「まだ対応していません」と言うが、アセンブリは実装済みで、
     * 断る理由は「これはアセンブリではない」であるため)。
     */
    case 'wrongAssemblyKind':
      return parseFailure('unsupportedKind', `このファイルはアセンブリではありません(種類 ${issue.kind})。`);
    case 'assemblyDuplicateId':
      return parseFailure('invalidField', `${issue.label}の id が重なっています(${issue.id})。ファイルが壊れている可能性があります。`);
    case 'assemblyReferenceMissing':
      return parseFailure('invalidField', `ファイルの中身が壊れています(${issue.path} の参照先が見つかりません)。`);
    case 'versionMismatch':
      return parseFailure('versionMismatch', `ファイルの版の記録が食い違っています(封筒 ${String(issue.envelope)} / 文書 ${String(issue.document)})。`);
    case 'unsupportedOldVersion':
      return parseFailure('unsupportedOldVersion', `対応していない古い版です(版 ${String(issue.version)})。`);
    case 'newAssemblyVersion':
      return parseFailure('unsupportedNewVersion', `このファイルは新しい版の PointerCAD で保存されています(版 ${String(issue.version)})。アプリを更新してください。`);
    case 'newDrawingVersion':
      return parseFailure('unsupportedNewVersion', `この図面は新しい版の PointerCAD で保存されています(版 ${String(issue.version)})。`);
    case 'assemblyWorkersVersion':
      return parseFailure('notPcad', `作業員を読むには保存形式の版${String(issue.version)}が必要です。`);
    case 'assemblyDriveVersion':
      return parseFailure('notPcad', `ベルト・チェーンの記録を読むには保存形式の版${String(issue.version)}が必要です。`);
    default: {
      const [code, message] = FIXED_ENVELOPE_MESSAGES[issue.reason];
      return parseFailure(code, message);
    }
  }
}
