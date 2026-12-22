import { pcadWriteDiagnosticOf, type PcadDrawingWriteCode, type PcadWriteDiagnostic, type PcadVersionField } from '@pointercad/io';
import { messageText } from '../i18n/failureMessage.js';
import { t, type MessageKey } from '../i18n/t.js';
import type { FileMessage } from '../store/fileSlice.js';
import { hasSaveRecoveryCopy, saveEncodingFailureKey, saveFailureMessageKey } from './saveFailure.js';
import { PcadSaveWorkerError } from './pcadSaveWorker.js';

const FEATURE_KEYS = {
  unresolvedMath: 'file.saveFeature.unresolvedMath',
  mathGeometry: 'file.saveFeature.mathGeometry',
  referenceOrigin: 'file.saveFeature.referenceOrigin',
  canvasRectification: 'file.saveFeature.canvasRectification',
  patternSlots: 'file.saveFeature.patternSlots',
  steelStock: 'file.saveFeature.steelStock',
  beamInputs: 'file.saveFeature.beamInputs',
  cylindricalHole: 'file.saveFeature.cylindricalHole',
  jointOccurrence: 'file.saveFeature.jointOccurrence',
  steelBend: 'file.saveFeature.steelBend',
  extendedConstraints: 'file.saveFeature.extendedConstraints',
  planarHole: 'file.saveFeature.planarHole',
  sketchFaceHoles: 'file.saveFeature.sketchFaceHoles',
  frameJoints: 'file.saveFeature.frameJoints',
  accessorySets: 'file.saveFeature.accessorySets',
  edgeDistanceHole: 'file.saveFeature.edgeDistanceHole',
  sweepShape: 'file.saveFeature.sweepShape',
  surfaceBlend: 'file.saveFeature.surfaceBlend',
  thicken: 'file.saveFeature.thicken',
  sheetConvert: 'file.saveFeature.sheetConvert',
  surfaceOffset: 'file.saveFeature.surfaceOffset',
  orientedMate: 'file.saveFeature.orientedMate',
  orientedPlaneMate: 'file.saveFeature.orientedPlaneMate',
  manualOrthogonalJoints: 'file.saveFeature.manualOrthogonalJoints',
  assemblyDimensions: 'file.saveFeature.assemblyDimensions',
  assemblyAngleRadius: 'file.saveFeature.assemblyAngleRadius',
  drives: 'file.saveFeature.drives',
} as const satisfies Record<PcadVersionField, MessageKey>;

/** 自動保存の詳しい文。保存形式の版が足りない時に、欄ごとに出す。 */
const AUTO_SAVE_VERSION_KEYS = {
  unresolvedMath: 'autoSave.detail.unresolvedMath',
  mathGeometry: 'autoSave.detail.mathGeometry',
  referenceOrigin: 'autoSave.detail.referenceOrigin',
  canvasRectification: 'autoSave.detail.canvasRectification',
  patternSlots: 'autoSave.detail.patternSlots',
  steelStock: 'autoSave.detail.steelStock',
  beamInputs: 'autoSave.detail.beamInputs',
  cylindricalHole: 'autoSave.detail.cylindricalHole',
  jointOccurrence: 'autoSave.detail.jointOccurrence',
  steelBend: 'autoSave.detail.steelBend',
  extendedConstraints: 'autoSave.detail.extendedConstraints',
  planarHole: 'autoSave.detail.planarHole',
  sketchFaceHoles: 'autoSave.detail.sketchFaceHoles',
  frameJoints: 'autoSave.detail.frameJoints',
  accessorySets: 'autoSave.detail.accessorySets',
  edgeDistanceHole: 'autoSave.detail.edgeDistanceHole',
  sweepShape: 'autoSave.detail.sweepShape',
  surfaceBlend: 'autoSave.detail.surfaceBlend',
  thicken: 'autoSave.detail.thicken',
  sheetConvert: 'autoSave.detail.sheetConvert',
  surfaceOffset: 'autoSave.detail.surfaceOffset',
  orientedMate: 'autoSave.detail.orientedMate',
  orientedPlaneMate: 'autoSave.detail.orientedPlaneMate',
  manualOrthogonalJoints: 'autoSave.detail.manualOrthogonalJoints',
  assemblyDimensions: 'autoSave.detail.assemblyDimensions',
  assemblyAngleRadius: 'autoSave.detail.assemblyAngleRadius',
  drives: 'autoSave.detail.drives',
} as const satisfies Record<PcadVersionField, MessageKey>;

/** 版が足りない時に、詳しい文の後へ続ける「次にできる事」。 */
const AUTO_SAVE_VERSION_ACTION_KEYS = {
  unresolvedMath: 'autoSave.action.unresolvedMath',
  mathGeometry: 'autoSave.action.mathGeometry',
  referenceOrigin: 'autoSave.action.referenceOrigin',
  canvasRectification: 'autoSave.action.canvasRectification',
  patternSlots: 'autoSave.action.patternSlots',
  steelStock: 'autoSave.action.steelStock',
  beamInputs: 'autoSave.action.beamInputs',
  cylindricalHole: 'autoSave.action.cylindricalHole',
  jointOccurrence: 'autoSave.action.jointOccurrence',
  steelBend: 'autoSave.action.steelBend',
  extendedConstraints: 'autoSave.action.extendedConstraints',
  planarHole: 'autoSave.action.planarHole',
  sketchFaceHoles: 'autoSave.action.sketchFaceHoles',
  frameJoints: 'autoSave.action.frameJoints',
  accessorySets: 'autoSave.action.accessorySets',
  edgeDistanceHole: 'autoSave.action.edgeDistanceHole',
  sweepShape: 'autoSave.action.sweepShape',
  surfaceBlend: 'autoSave.action.surfaceBlend',
  thicken: 'autoSave.action.thicken',
  sheetConvert: 'autoSave.action.sheetConvert',
  surfaceOffset: 'autoSave.action.surfaceOffset',
  orientedMate: 'autoSave.action.orientedMate',
  orientedPlaneMate: 'autoSave.action.orientedPlaneMate',
  manualOrthogonalJoints: 'autoSave.action.manualOrthogonalJoints',
  assemblyDimensions: 'autoSave.action.assemblyDimensions',
  assemblyAngleRadius: 'autoSave.action.assemblyAngleRadius',
  drives: 'autoSave.action.drives',
} as const satisfies Record<PcadVersionField, MessageKey>;

/** 自動保存の詳しい文。内部の断りは、欄の名を message に持つ時だけ出す。 */
const AUTO_SAVE_INTERNAL_KEYS: Readonly<Partial<Record<string, MessageKey>>> = {
  historyTarget: 'autoSave.detail.historyTarget',
  mathParameterSerial: 'autoSave.detail.mathParameterSerial',
};

const DRAWING_INPUT_KEYS = {
  drawingNonFinite: 'file.saveDrawingNonFinite',
  drawingTemplateInvalid: 'drawing.template.invalid',
  archiveTooLarge: 'file.saveArchiveTooLarge',
} as const satisfies Record<PcadDrawingWriteCode, MessageKey>;

const DOCUMENT_INPUT_KEYS = {
  featureFolders: 'file.saveInvalid.featureFolders',
  featureNotes: 'file.saveInvalid.featureNotes',
  mathValue: 'file.saveInvalid.mathValue',
  functionPoint: 'file.saveInvalid.functionPoint',
  mathGeometry: 'file.saveInvalid.mathGeometry',
  workerPoses: 'file.saveInvalid.workerPoses',
} as const satisfies Record<Extract<PcadWriteDiagnostic, { code: 'invalidInput' }>['field'], MessageKey>;

/** 書き手の境界で断る理由の文。見出しは今までどおりで、詳細にこの文を出す。 */
const WRITE_BOUNDARY_KEYS = {
  meshChunkLength: 'file.saveDetail.meshChunkLength',
  storedPrefix: 'file.saveDetail.storedPrefix',
  entryNameLength: 'file.saveDetail.entryNameLength',
  drawingParameterTableVersion: 'file.saveDetail.drawingParameterTableVersion',
} as const satisfies Record<Extract<PcadWriteDiagnostic, { code: 'writeBoundary' }>['reason'], MessageKey>;

const FUNCTION_DEFINITION_KEYS = {
  nonFiniteScalar: 'functionPlot.range.finiteReal',
  invalidRange: 'file.saveDetail.functionRange',
  invalidTolerance: 'functionPlot.range.positiveTolerance',
  invalidSurfaceFormula: 'functionPlot.failure.input.surfaceKind',
} as const satisfies Record<Extract<PcadWriteDiagnostic, { code: 'functionDefinition' }>['reason'], MessageKey>;

function writeCause(error: unknown): unknown {
  return error instanceof PcadSaveWorkerError ? error.cause : error;
}

export function drawingSaveInputFailure(error: unknown): FileMessage | undefined {
  const code = pcadWriteDiagnosticOf(writeCause(error))?.code;
  if (code === 'drawingNonFinite' || code === 'drawingTemplateInvalid' || code === 'archiveTooLarge') return { key: DRAWING_INPUT_KEYS[code], failed: true };
  return undefined;
}

function writeFailure(diagnostic: Extract<PcadWriteDiagnostic, { code: 'internal' | 'requiresVersion' }>, error: unknown): FileMessage {
  if (diagnostic.code === 'internal') {
    if (import.meta.env.DEV) console.error('PointerCAD save encoding', error);
    return { key: 'assembly.error.internal', failed: true };
  }
  const { field, requiredVersion, actualVersion, documentName } = diagnostic;
  const actual = String(actualVersion);
  const document = documentName === ''
    ? messageText({ key: 'file.saveVersionUnnamedDocument', parameters: { actual } })
    : messageText({ key: 'file.saveVersionDocument', parameters: { actual, name: documentName } });
  return { key: 'file.saveRequiresVersion', failed: true,
    parameters: { feature: t(FEATURE_KEYS[field]), required: String(requiredVersion), document } };
}

/** Map the common document encoder reasons to the shared save messages. */
export function documentSaveDiagnosticFailure(error: unknown): FileMessage | undefined {
  const cause = writeCause(error);
  const diagnostic = pcadWriteDiagnosticOf(cause);
  if (diagnostic?.code === 'internal' || diagnostic?.code === 'requiresVersion') return writeFailure(diagnostic, cause);
  if (diagnostic?.code === 'invalidInput') return { key: DOCUMENT_INPUT_KEYS[diagnostic.field], failed: true };
  return undefined;
}

/** 保存の例外が運ぶ符号の文。符号の無い例外は undefined(呼ぶ側が例外の message を出す)。 */
export function saveFailureDetail(error: unknown): string | undefined {
  const diagnostic = pcadWriteDiagnosticOf(writeCause(error));
  if (diagnostic?.code === 'flatReference') return t(diagnostic.key);
  if (diagnostic?.code === 'archiveTooLarge') return t('exchangeError.import.archiveTooLarge');
  if (diagnostic?.code === 'writeBoundary') return t(WRITE_BOUNDARY_KEYS[diagnostic.reason]);
  if (diagnostic?.code === 'functionDefinition') return t(FUNCTION_DEFINITION_KEYS[diagnostic.reason]);
  const failure = documentSaveDiagnosticFailure(error);
  return failure === undefined ? undefined : messageText(failure);
}

/** 版 22 より前の文書では、辺からの距離の穴も面内の穴として断る。 */
function versionField(diagnostic: Extract<PcadWriteDiagnostic, { code: 'requiresVersion' }>): PcadVersionField {
  return diagnostic.field === 'edgeDistanceHole' && diagnostic.actualVersion < 22 ? 'planarHole' : diagnostic.field;
}

/**
 * 自動保存で版が足りない時に、利用者が次にできる事。ほかの失敗では空の文字列。
 * 図面は元の部品・組立を抱えて保存する。図面の画面では元の中身を消せないので、元を取り込み直す操作を案内する。
 */
export function autoSaveVersionAction(error: Error, kind?: 'drawing'): string {
  const diagnostic = pcadWriteDiagnosticOf(writeCause(error));
  if (diagnostic?.code !== 'requiresVersion') return '';
  const field = versionField(diagnostic);
  if (kind !== 'drawing') return t(AUTO_SAVE_VERSION_ACTION_KEYS[field]);
  return t(field === 'referenceOrigin' ? 'autoSave.action.drawingReference' : 'autoSave.action.drawingSource');
}

/** 自動保存の失敗の詳しい文。符号の無い例外は、元の message のまま。 */
export function autoSaveFailureDetail(error: Error): string {
  const diagnostic = pcadWriteDiagnosticOf(writeCause(error));
  if (diagnostic?.code === 'flatReference' || diagnostic?.code === 'archiveTooLarge') return saveFailureDetail(error) ?? error.message;
  if (diagnostic?.code === 'writeBoundary' || diagnostic?.code === 'functionDefinition') {
    return error.message === diagnostic.reason ? saveFailureDetail(error) ?? error.message : error.message;
  }
  if (diagnostic?.code === 'invalidInput') return error.message === diagnostic.field ? t(DOCUMENT_INPUT_KEYS[diagnostic.field]) : error.message;
  if (diagnostic?.code === 'requiresVersion') {
    return t(AUTO_SAVE_VERSION_KEYS[versionField(diagnostic)]);
  }
  if (diagnostic?.code !== 'internal' || error.message !== diagnostic.field) return error.message;
  const key = AUTO_SAVE_INTERNAL_KEYS[diagnostic.field];
  return key === undefined ? error.message : t(key);
}

/** Report one message for either preparation or writing. The Worker can also carry the old message-only reply. */
export function documentSaveFailure(error: unknown, kind?: 'drawing'): FileMessage {
  const diagnosticFailure = documentSaveDiagnosticFailure(error) ?? drawingSaveInputFailure(error);
  if (diagnosticFailure !== undefined) return diagnosticFailure;
  if (kind === 'drawing' && !hasSaveRecoveryCopy(error) && !(error instanceof PcadSaveWorkerError && error.internal)
    && import.meta.env.DEV) console.error('PointerCAD drawing save', error);
  if (!(error instanceof PcadSaveWorkerError)) return { key: saveFailureMessageKey(error), failed: true };
  const key = saveEncodingFailureKey(error);
  return { key, failed: true, ...(error.internal ? {} : { detail: saveFailureDetail(error) ?? error.message }) };
}
