import { assemblyDrawingReadFailure } from './assemblyDrawingReadFailure.js';
import { writeBoundaryError } from './writeBoundaryDiagnostic.js';
import { pcadWriteErrorFromDiagnostic } from './writeDiagnostic.js';
import { parseFailure as failure } from './codedFailure.js';
import type { DrawingContentDiagnostic } from './readDiagnostics.js';
/** 図面文書と `.pcadd` の `document.json` の相互変換。 */

import type {
  Annotation,
  Balloon,
  Dimension,
  DrawingDocument,
  DrawingElementStyle,
  DrawingLayer,
  DrawingParameter,
  DrawingSheet,
  DrawingSource,
  DrawingSubShapeFingerprint,
  DrawingSubShapeRef,
  DrawingTable,
  DrawingView,
} from '@pointercad/model';

import { DRAWING_FEATURE_SCHEMA, drawingNumberIssue, drawingSheetExpressionMatches, drawingUsesSchema32,
  isPriorDrawingSchemaVersion } from '@pointercad/model';
import { isSubShapeOrigin, serializeSubShapeOrigin } from './codecs/subShapeOrigin.js';
import { cleanDrawingFlatReference, isDrawingFlatReference } from './drawingFlatJson.js';
import { isFiniteNumber, isRecord, isUnknownArray } from './guards.js';
import { cleanDrawingConstruction, isDrawingConstruction } from './drawingConstructionJson.js';
import { cleanDatum, cleanGdtFrame, cleanWeldSymbol, isDatumDefinition, isGdtFrame, isWeldSymbol } from './gdtJson.js';
import { hasOnlyFiniteJsonNumbers, preserveDrawingJsonFields } from './drawingJsonCompatibility.js';
import { assertReferenceOriginVersion } from './referenceOriginVersion.js';
import { migrateToCurrentSchema, type ParseError } from './documentJson.js';
import {
  PCAD_APP_NAME,
  PCAD_DRAWING_KIND,
  PCAD_DRAWING_KINDS,
  PCAD_DRAWING_TEMPLATE_KIND,
  PCAD_SCHEMA_VERSION,
  PCAD_MAX_SCHEMA_VERSION,
  type PcadDrawingEnvelope,
  type PcadDrawingKind,
} from './schema.js';

export interface SerializeDrawingOptions {
  readonly savedAt?: string;
  readonly kind?: PcadDrawingKind;
}

export type ParseDrawingResult =
  | {
      readonly ok: true;
      readonly document: DrawingDocument;
      readonly savedAt: string;
      readonly kind: PcadDrawingKind;
    }
  | { readonly ok: false; readonly error: ParseError };


function cleanStyle(style: DrawingElementStyle | null | undefined): DrawingElementStyle | null | undefined {
  if (style === undefined || style === null) return style;
  return {
    ...(style.color === undefined ? {} : { color: style.color }),
    ...(style.lineType === undefined ? {} : { lineType: style.lineType }),
    ...(style.lineWidth === undefined ? {} : { lineWidth: style.lineWidth }),
  };
}

function cleanFingerprint(fingerprint: DrawingSubShapeFingerprint): DrawingSubShapeFingerprint {
  if (fingerprint.kind === 'vertex') {
    return { kind: 'vertex', position: [...fingerprint.position] };
  }
  if (fingerprint.kind === 'face') {
    return {
      kind: 'face',
      surfaceKind: fingerprint.surfaceKind,
      area: fingerprint.area,
      position: [...fingerprint.position],
      axis: fingerprint.axis === null ? null : [...fingerprint.axis],
      radius: fingerprint.radius,
    };
  }
  return {
    kind: 'edge',
    curveKind: fingerprint.curveKind,
    length: fingerprint.length,
    position: [...fingerprint.position],
    axis: fingerprint.axis === null ? null : [...fingerprint.axis],
    radius: fingerprint.radius,
  };
}

function cleanSubShapeRef(ref: DrawingSubShapeRef): DrawingSubShapeRef {
  if (ref.origin !== undefined && ref.origin.shapeKind !== ref.fingerprint.kind) {
    throw new RangeError('Drawing subshape origin kind differs from its fingerprint');
  }
  return {
    bodyFeatureId: ref.bodyFeatureId,
    index: ref.index,
    fingerprint: cleanFingerprint(ref.fingerprint),
    ...(ref.origin === undefined ? {} : { origin: serializeSubShapeOrigin(ref.origin) }),
    ...(ref.reselect === undefined ? {} : { reselect: ref.reselect }),
  };
}

function cleanSource(source: DrawingSource): DrawingSource {
  return {
    sourceRef: source.sourceRef,
    sourceKind: source.sourceKind,
    fileName: source.fileName,
    path: source.path,
    contentHash: source.contentHash,
    importedAt: source.importedAt,
    ...(source.flatSheet === undefined ? {} : { flatSheet: cleanDrawingFlatReference(source.flatSheet) }),
  };
}

export function cleanSheet(sheet: DrawingSheet): DrawingSheet {
  return {
    paperSizeId: sheet.paperSizeId,
    orientation: sheet.orientation,
    scale: sheet.scale,
    ...(sheet.scaleExpression === undefined ? {} : { scaleExpression: sheet.scaleExpression }),
    projectionMethod: sheet.projectionMethod,
    frame: { visible: sheet.frame.visible },
    titleBlock: {
      title: sheet.titleBlock.title,
      drawingNumber: sheet.titleBlock.drawingNumber,
      revision: sheet.titleBlock.revision,
      author: sheet.titleBlock.author,
      date: sheet.titleBlock.date,
      material: sheet.titleBlock.material,
    },
    ...(sheet.generalTolerance === undefined ? {} : { generalTolerance: sheet.generalTolerance }),
    ...(sheet.textHeight === undefined ? {} : { textHeight: sheet.textHeight }),
    ...(sheet.textHeightExpression === undefined ? {} : { textHeightExpression: sheet.textHeightExpression }),
    ...(sheet.scaleOptions === undefined ? {} : { scaleOptions: [...sheet.scaleOptions] }),
    ...(sheet.scaleOptionExpressions === undefined ? {} : { scaleOptionExpressions: [...sheet.scaleOptionExpressions] }),
    ...(sheet.titleBlockFields === undefined ? {} : { titleBlockFields: sheet.titleBlockFields.map((field) => ({ ...field })) }),
  };
}

function cleanView(view: DrawingView): DrawingView {
  return {
    id: view.id,
    name: view.name,
    kind: view.kind,
    position: [...view.position],
    scale: view.scale,
    direction: [...view.direction],
    xDir: [...view.xDir],
    showHidden: view.showHidden,
    showCenterLines: view.showCenterLines,
    ...(view.hiddenCenterMarkIds === undefined ? {} : { hiddenCenterMarkIds: [...view.hiddenCenterMarkIds] }),
    ...(view.construction === undefined ? {} : { construction: cleanDrawingConstruction(view.construction, cleanDimensionTarget) }),
    ...(view.section === undefined ? {} : { section: { ...view.section } }),
    ...(view.detail === undefined
      ? {}
      : { detail: { center: [...view.detail.center], radius: view.detail.radius, scale: view.detail.scale } }),
    ...(view.breakOut === undefined
      ? {}
      : { breakOut: { boundary: view.breakOut.boundary.map((point) => [...point]), depth: view.breakOut.depth } }),
    layerId: view.layerId,
    ...(view.style === undefined ? {} : { style: cleanStyle(view.style) }),
  };
}

type ToleranceValue = number | DrawingParameter['value'];

function cleanExpressionValue(value: DrawingParameter['value']): DrawingParameter['value'] {
  return { source: value.source, value: value.value, display: value.display };
}

function cleanToleranceValue(value: ToleranceValue): ToleranceValue {
  return typeof value === 'number' ? value : cleanExpressionValue(value);
}

function cleanDimensionTarget(target: Dimension['targets'][number]): Dimension['targets'][number] {
  return target.kind === 'point'
    ? { kind: 'point', viewId: target.viewId, paperPoint: [...target.paperPoint],
      ...(target.modelPoint === undefined ? {} : { modelPoint: [...target.modelPoint] }) }
    : { kind: 'subShape', viewId: target.viewId, sourceRef: target.sourceRef,
      ...(target.componentId === undefined ? {} : { componentId: target.componentId }),
      ...(target.threadRepresentation === undefined ? {} : { threadRepresentation: target.threadRepresentation }),
      ref: cleanSubShapeRef(target.ref) };
}

function cleanDimension(dimension: Dimension): Dimension {
  return {
    id: dimension.id,
    kind: dimension.kind,
    measurement: dimension.measurement,
    targets: dimension.targets.map(cleanDimensionTarget),
    ...(dimension.series === undefined ? {} : { series: { kind: dimension.series.kind, baseIndex: dimension.series.baseIndex } }),
    placement: {
      commonNormalCoordinate: dimension.placement.commonNormalCoordinate,
      textPosition: dimension.placement.textPosition === null
        ? null
        : [...dimension.placement.textPosition],
    },
    ...(dimension.tolerance === undefined ? {} : { tolerance: dimension.tolerance.kind === 'symmetric'
      ? { kind: 'symmetric' as const, value: cleanToleranceValue(dimension.tolerance.value) }
      : { kind: 'deviation' as const, upper: cleanToleranceValue(dimension.tolerance.upper), lower: cleanToleranceValue(dimension.tolerance.lower) } }),
    ...(dimension.prefix === undefined ? {} : { prefix: dimension.prefix }),
    ...(dimension.suffix === undefined ? {} : { suffix: dimension.suffix }),
    ...(dimension.fit === undefined ? {} : { fit: { symbol: dimension.fit.symbol, showDeviation: dimension.fit.showDeviation } }),
    reference: dimension.reference,
    ...(dimension.basic === undefined ? {} : { basic: dimension.basic }),
    origin: dimension.origin,
    layerId: dimension.layerId,
    ...(dimension.style === undefined ? {} : { style: cleanStyle(dimension.style) }),
  };
}

function cleanAnnotation(annotation: Annotation): Annotation {
  return {
    id: annotation.id,
    kind: annotation.kind,
    text: annotation.text,
    position: [...annotation.position],
    ...(annotation.leader === undefined
      ? {}
      : { leader: annotation.leader.map((point) => [...point]) }),
    ...(annotation.leaderEnd === undefined ? {} : { leaderEnd: annotation.leaderEnd }),
    ...(annotation.target === undefined ? {} : { target: cleanSubShapeRef(annotation.target) }),
    ...(annotation.sourceTarget === undefined ? {} : { sourceTarget: cleanDimensionTarget(annotation.sourceTarget) }),
    ...(annotation.surfaceFinish === undefined ? {} : { surfaceFinish: { process: annotation.surfaceFinish.process,
      parameter: annotation.surfaceFinish.parameter, value: cleanExpressionValue(annotation.surfaceFinish.value) } }),
    ...(annotation.machiningFeatureId === undefined ? {} : { machiningFeatureId: annotation.machiningFeatureId }),
    ...(annotation.machiningNoteKind === undefined ? {} : { machiningNoteKind: annotation.machiningNoteKind }),
    height: annotation.height,
    layerId: annotation.layerId,
    ...(annotation.style === undefined ? {} : { style: cleanStyle(annotation.style) }),
  };
}

function cleanOptions(
  options: Readonly<Record<string, string | number | boolean>>,
): Readonly<Record<string, string | number | boolean>> {
  const result: Record<string, string | number | boolean> = {};
  for (const key of Object.keys(options).sort()) {
    const value = options[key];
    if (value !== undefined) result[key] = value;
  }
  return result;
}

function cleanTable(table: DrawingTable): DrawingTable {
  return {
    id: table.id,
    kind: table.kind,
    position: [...table.position],
    columns: [...table.columns],
    ...(table.rows === undefined ? {} : { rows: table.rows.map((row) => [...row]) }),
    options: cleanOptions(table.options),
    layerId: table.layerId,
    ...(table.style === undefined ? {} : { style: cleanStyle(table.style) }),
  };
}

function cleanBalloon(balloon: Balloon): Balloon {
  return {
    ...(balloon.sourceTarget === undefined ? {} : { sourceTarget: cleanDimensionTarget(balloon.sourceTarget) }),
    ...(balloon.targetKind === undefined ? {} : { targetKind: balloon.targetKind }),
    id: balloon.id,
    itemNumber: balloon.itemNumber,
    componentIds: [...balloon.componentIds],
    position: [...balloon.position],
    leader: balloon.leader.map((point) => [...point]),
    layerId: balloon.layerId,
    ...(balloon.style === undefined ? {} : { style: cleanStyle(balloon.style) }),
  };
}

function cleanLayer(layer: DrawingLayer): DrawingLayer {
  return {
    id: layer.id,
    name: layer.name,
    visible: layer.visible,
    printable: layer.printable,
    color: layer.color,
    lineType: layer.lineType,
    lineWidth: layer.lineWidth,
  };
}

function cleanParameter(parameter: DrawingParameter): DrawingParameter {
  return {
    name: parameter.name,
    value: {
      source: parameter.value.source,
      value: parameter.value.value,
      display: parameter.value.display,
    },
    unit: parameter.unit,
    description: parameter.description,
  };
}

function cleanDrawingDocument(document: DrawingDocument): DrawingDocument {
  const clean: DrawingDocument = {
    id: document.id,
    name: document.name,
    schemaVersion: document.schemaVersion,
    ...(document.priorDrawingSchemaVersion === undefined ? {} : { priorDrawingSchemaVersion: document.priorDrawingSchemaVersion }),
    source: cleanSource(document.source),
    sheet: cleanSheet(document.sheet),
    views: document.views.map(cleanView),
    dimensions: document.dimensions.map(cleanDimension),
    annotations: document.annotations.map(cleanAnnotation),
    tables: document.tables.map(cleanTable),
    balloons: document.balloons.map(cleanBalloon),
    datums: document.datums.map((datum) => cleanDatum(datum, { ref: cleanSubShapeRef, style: cleanStyle })),
    gdtFrames: document.gdtFrames.map((frame) => cleanGdtFrame(frame, { ref: cleanSubShapeRef, style: cleanStyle })),
    weldSymbols: document.weldSymbols.map((symbol) => cleanWeldSymbol(symbol, { ref: cleanSubShapeRef, style: cleanStyle }, cleanDimensionTarget)),
    layers: document.layers.map(cleanLayer),
    parameters: document.parameters.map(cleanParameter),
  };
  return preserveDrawingJsonFields(document, clean);
}

// 図面の版33では、従来の図面形式に外ねじ参照の表し方だけを足す。
const DRAWING_THREAD_REFERENCE_SCHEMA = 33;
function validDrawingThreadBase(base: unknown): base is number {
  return typeof base === 'number' && Number.isInteger(base) && base >= PCAD_SCHEMA_VERSION
    && (base <= PCAD_MAX_SCHEMA_VERSION || base === DRAWING_FEATURE_SCHEMA);
}

const threadTarget = (target: Dimension['targets'][number] | undefined): boolean =>
  target?.kind === 'subShape' && target.threadRepresentation !== undefined;

function drawingUsesThreadReferences(document: DrawingDocument): boolean {
  return document.dimensions.some(item => item.targets.some(threadTarget))
    || document.annotations.some(item => threadTarget(item.sourceTarget))
    || document.balloons.some(item => threadTarget(item.sourceTarget))
    || document.weldSymbols.some(item => threadTarget(item.target))
    || [...document.datums, ...document.gdtFrames].some(({ feature }) => feature.kind === 'medianPlane'
      ? feature.targets.some(threadTarget) : threadTarget(feature.target))
    || document.views.some(({ construction }) => {
      if (construction?.kind !== 'section' && construction?.kind !== 'auxiliary') return false;
      const { plane } = construction;
      return plane.kind === 'face' ? threadTarget(plane.target)
        : plane.kind === 'threePoints' && plane.points.some(threadTarget);
    });
}

/** 未知の指定を保ち、投影線などの導出値を除いて図面の封筒を書く。 */
export function serializeDrawing(
  document: DrawingDocument,
  options: SerializeDrawingOptions = {},
): string {
  const kind = options.kind ?? PCAD_DRAWING_KIND;
  if (!drawingFeatureSchemaMatches(document, kind) || !document.annotations.every(hasValidMachiningNoteKind)) {
    throw new RangeError('Drawing schema32 features or machining note fields are inconsistent');
  }
  assertReferenceOriginVersion(document, document.schemaVersion);
  if (document.schemaVersion < 19 && document.tables.some((table) => table.options.stockList === true)) {
    throw new RangeError('Steel stock drawing tables require schema19');
  }
  if (document.schemaVersion < 24 && document.tables.some((table) => table.kind === 'parameter')) {
    throw writeBoundaryError('drawingParameterTableVersion');
  }
  if (!hasOnlyFiniteJsonNumbers(document)) {
    throw pcadWriteErrorFromDiagnostic({ code: 'drawingNonFinite' }, 'drawingNonFinite');
  }
  const cleaned = cleanDrawingDocument(document);
  const threadReferences = drawingUsesThreadReferences(cleaned);
  if (threadReferences && (kind !== PCAD_DRAWING_KIND || document.source.sourceKind !== 'assembly'
    || !validDrawingThreadBase(document.schemaVersion))) {
    throw new RangeError('External-thread references require a supported assembly drawing');
  }
  const envelope: PcadDrawingEnvelope & { readonly drawingThreadBaseSchema?: number } = {
    schema: threadReferences ? DRAWING_THREAD_REFERENCE_SCHEMA : document.schemaVersion,
    kind,
    app: PCAD_APP_NAME,
    savedAt: options.savedAt ?? new Date().toISOString(),
    ...(threadReferences ? { drawingThreadBaseSchema: document.schemaVersion } : {}),
    document: threadReferences ? { ...cleaned, schemaVersion: DRAWING_THREAD_REFERENCE_SCHEMA } : cleaned,
  };
  return `${JSON.stringify(envelope, null, 2)}\n`;
}

function hasString(record: Record<string, unknown>, key: string): boolean {
  return typeof record[key] === 'string';
}

function hasNumber(record: Record<string, unknown>, key: string): boolean {
  return isFiniteNumber(record[key]);
}

function hasBoolean(record: Record<string, unknown>, key: string): boolean {
  return typeof record[key] === 'boolean';
}

function isLiteral<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  if (typeof value !== 'string') return false;
  for (const candidate of allowed) {
    if (candidate === value) return true;
  }
  return false;
}

function isPoint2(value: unknown): value is readonly [number, number] {
  return isUnknownArray(value)
    && value.length === 2
    && isFiniteNumber(value[0])
    && isFiniteNumber(value[1]);
}

function isVector3(value: unknown): value is readonly [number, number, number] {
  return isUnknownArray(value)
    && value.length === 3
    && value.every((item) => isFiniteNumber(item));
}

const LINE_TYPES = ['solid', 'dashed', 'chain', 'chain2', 'zigzag'] as const;

function isStyle(value: unknown): value is DrawingElementStyle | null {
  if (value === null) return true;
  if (!isRecord(value)) return false;
  return (value['color'] === undefined || typeof value['color'] === 'string')
    && (value['lineType'] === undefined || isLiteral(value['lineType'], LINE_TYPES))
    && (value['lineWidth'] === undefined || isFiniteNumber(value['lineWidth']));
}

function hasOptionalStyle(record: Record<string, unknown>): boolean {
  return record['style'] === undefined || isStyle(record['style']);
}

function isFingerprint(value: unknown): value is DrawingSubShapeFingerprint {
  if (!isRecord(value) || !isLiteral(value['kind'], ['face', 'edge', 'vertex'])) return false;
  if (!isVector3(value['position'])) return false;
  if (value['kind'] === 'vertex') return true;
  const common = (value['axis'] === null || isVector3(value['axis']))
    && (value['radius'] === null || isFiniteNumber(value['radius']));
  if (!common) return false;
  return value['kind'] === 'face'
    ? isLiteral(value['surfaceKind'], ['plane', 'cylinder', 'cone', 'sphere', 'torus', 'other'])
      && isFiniteNumber(value['area'])
    : isLiteral(value['curveKind'], ['line', 'circle', 'ellipse', 'other'])
      && isFiniteNumber(value['length']);
}

function isSubShapeRef(value: unknown): value is DrawingSubShapeRef {
  return isRecord(value)
    && hasString(value, 'bodyFeatureId')
    && hasNumber(value, 'index')
    && isFingerprint(value['fingerprint'])
    && (!Object.hasOwn(value, 'origin') || (isSubShapeOrigin(value['origin'])
      && value['origin'].shapeKind === value['fingerprint'].kind))
    // 選び直しの印(drawingHelixSplit.ts)は 1 つの値だけ。版 30 未満の保存に在る印は、図面の束の読み手が断る。
    && (!Object.hasOwn(value, 'reselect') || value['reselect'] === 'helixSplit');
}

function isSource(value: unknown): value is DrawingSource {
  return isRecord(value)
    && hasString(value, 'sourceRef')
    && isLiteral(value['sourceKind'], ['part', 'assembly'])
    && hasString(value, 'fileName')
    && hasString(value, 'path')
    && hasString(value, 'contentHash')
    && hasString(value, 'importedAt')
    && (value['flatSheet'] === undefined || (value['sourceKind'] === 'part' && isDrawingFlatReference(value['flatSheet'])));
}

function isTitleBlockField(value: unknown): boolean {
  return isRecord(value) && hasString(value, 'key') && hasString(value, 'label')
    && (value['fixedText'] === undefined || typeof value['fixedText'] === 'string')
    && (value['widthWeight'] === undefined || (isFiniteNumber(value['widthWeight']) && value['widthWeight'] > 0))
    && isSheetExpression(value['widthExpression'], value['widthWeight'], 'ratio');
}

function isSheetExpression(source: unknown, value: unknown, quantity: 'length' | 'ratio'): boolean {
  return source === undefined || (typeof source === 'string' && isFiniteNumber(value)
    && drawingSheetExpressionMatches(source, value, quantity));
}

export function isSheet(value: unknown): value is DrawingSheet {
  if (!isRecord(value)
    || !hasString(value, 'paperSizeId')
    || !isLiteral(value['orientation'], ['landscape', 'portrait'])
    || !isFiniteNumber(value['scale']) || value['scale'] <= 0
    || !isLiteral(value['projectionMethod'], ['first', 'third'] as const)
    || !isRecord(value['frame'])
    || !hasBoolean(value['frame'], 'visible')
    || !isRecord(value['titleBlock'])) return false;
  const title = value['titleBlock'];
  return ['title', 'drawingNumber', 'revision', 'author', 'date', 'material'].every(
    (key) => hasString(title, key),
  ) && (value['generalTolerance'] === undefined || typeof value['generalTolerance'] === 'string')
    && isSheetExpression(value['scaleExpression'], value['scale'], 'ratio')
    && (value['textHeight'] === undefined || (isFiniteNumber(value['textHeight']) && value['textHeight'] > 0))
    && isSheetExpression(value['textHeightExpression'], value['textHeight'], 'length')
    && (value['scaleOptions'] === undefined || (isUnknownArray(value['scaleOptions']) && value['scaleOptions'].length > 0
      && value['scaleOptions'].every((scale) => isFiniteNumber(scale) && scale > 0)))
    && (value['scaleOptionExpressions'] === undefined || (isUnknownArray(value['scaleOptionExpressions'])
      && isUnknownArray(value['scaleOptions']) && value['scaleOptionExpressions'].length === value['scaleOptions'].length
      && value['scaleOptionExpressions'].every((source, index) => isUnknownArray(value['scaleOptions'])
        && isSheetExpression(source, value['scaleOptions'][index], 'ratio'))))
    && (value['titleBlockFields'] === undefined || (isUnknownArray(value['titleBlockFields']) && value['titleBlockFields'].length > 0
      && value['titleBlockFields'].every(isTitleBlockField)));
}

function isView(value: unknown): value is DrawingView {
  if (!isRecord(value)
    || !hasString(value, 'id')
    || !hasString(value, 'name')
    || !isLiteral(value['kind'], [
      'front', 'top', 'right', 'left', 'rear', 'bottom', 'isometric', 'section', 'detail',
      'auxiliary', 'partial', 'broken',
    ])
    || !isPoint2(value['position'])
    || !(value['scale'] === null || (isFiniteNumber(value['scale']) && value['scale'] > 0))
    || !isVector3(value['direction'])
    || !isVector3(value['xDir'])
    || !hasBoolean(value, 'showHidden')
    || !hasBoolean(value, 'showCenterLines')
    || (value['hiddenCenterMarkIds'] !== undefined && !isStringArray(value['hiddenCenterMarkIds']))
    || !hasString(value, 'layerId')
    || !hasOptionalStyle(value)) return false;
  if (value['explodedStepId'] !== undefined && (typeof value['explodedStepId'] !== 'string'
    || value['explodedStepId'].trim() === '' || value['construction'] !== undefined)) return false;
  const section = value['section'];
  if (value['construction'] !== undefined && (!isDrawingConstruction(value['construction'], isDimensionTarget)
    || value['construction'].kind !== value['kind'])) return false;
  if (section !== undefined && (!isRecord(section)
    || !hasString(section, 'cuttingLineId')
    || !isLiteral(section['direction'], ['forward', 'backward'])
    || !hasString(section, 'label'))) return false;
  const detail = value['detail'];
  if (detail !== undefined && (!isRecord(detail)
    || !isPoint2(detail['center'])
    || !hasNumber(detail, 'radius')
    || !hasNumber(detail, 'scale'))) return false;
  const breakOut = value['breakOut'];
  return breakOut === undefined || (isRecord(breakOut)
    && isUnknownArray(breakOut['boundary'])
    && breakOut['boundary'].every(isPoint2)
    && hasNumber(breakOut, 'depth'));
}

function isDimensionTarget(value: unknown): boolean {
  if (!isRecord(value) || !isLiteral(value['kind'], ['point', 'subShape']) || !hasString(value, 'viewId')) {
    return false;
  }
  if (value['kind'] === 'point') {
    return isPoint2(value['paperPoint'])
      && value['threadRepresentation'] === undefined
      && (value['modelPoint'] === undefined || isVector3(value['modelPoint']));
  }
  return hasString(value, 'sourceRef')
    && (value['componentId'] === undefined || typeof value['componentId'] === 'string')
    && (value['threadRepresentation'] === undefined || (typeof value['componentId'] === 'string'
      && value['componentId'].length > 0 && isLiteral(value['threadRepresentation'], ['simplified', 'modeled'])))
    && isSubShapeRef(value['ref']);
}

function isToleranceValue(value: unknown): value is ToleranceValue {
  return (typeof value === 'number' && Number.isFinite(value)) ||
    (isRecord(value) && hasString(value, 'source') && hasString(value, 'display')
      && typeof value['value'] === 'number' && Number.isFinite(value['value']));
}

function isDimension(value: unknown): value is Dimension {
  if (!isRecord(value)
    || !hasString(value, 'id')
    || !isLiteral(value['kind'], [
      'length', 'diameter', 'radius', 'angle', 'sphereDiameter', 'sphereRadius', 'arcLength',
      'thickness', 'coordinate', 'chordLength', 'slope', 'taper', 'symmetricHalf', 'keyway', 'keywayDepth',
    ])
    || !isLiteral(value['measurement'], [
      'horizontal', 'vertical', 'trueDistance', 'angle', 'radius', 'coordinate',
    ])
    || !isUnknownArray(value['targets'])
    || !value['targets'].every(isDimensionTarget)
    || ((value['kind'] === 'slope' || value['kind'] === 'taper' || value['kind'] === 'keyway' || value['kind'] === 'keywayDepth')
      && (value['measurement'] !== (value['kind'] === 'keyway' || value['kind'] === 'keywayDepth' ? 'trueDistance' : 'angle')
        || value['targets'].length !== 2 || !value['targets'].every((entry) => isRecord(entry)
          && entry['kind'] === 'subShape' && isRecord(entry['ref']) && isRecord(entry['ref']['fingerprint'])
          && entry['ref']['fingerprint']['kind'] === 'edge' && entry['ref']['fingerprint']['curveKind'] === 'line')))
    || (value['kind'] === 'symmetricHalf' && (value['targets'].length !== 2 || value['measurement'] !== 'trueDistance'
      || !value['targets'].every((entry) => isRecord(entry) && (entry['kind'] === 'point'
        || (isRecord(entry['ref']) && isRecord(entry['ref']['fingerprint'])
          && entry['ref']['fingerprint']['kind'] === 'vertex')))))
    || (value['kind'] === 'chordLength' && (value['measurement'] !== 'trueDistance'
      || value['targets'].length !== 1 || !isRecord(value['targets'][0])
      || value['targets'][0]['kind'] !== 'subShape' || !isRecord(value['targets'][0]['ref'])
      || !isRecord(value['targets'][0]['ref']['fingerprint'])
      || value['targets'][0]['ref']['fingerprint']['kind'] !== 'edge'
      || value['targets'][0]['ref']['fingerprint']['curveKind'] !== 'circle'))
    || !isRecord(value['placement'])
    || !hasNumber(value['placement'], 'commonNormalCoordinate')
    || !(value['placement']['textPosition'] === null || isPoint2(value['placement']['textPosition']))
    || (value['prefix'] !== undefined && typeof value['prefix'] !== 'string')
    || (value['suffix'] !== undefined && typeof value['suffix'] !== 'string')
    || (value['fit'] !== undefined && (!isRecord(value['fit']) || !hasString(value['fit'], 'symbol')
      || !hasBoolean(value['fit'], 'showDeviation') || value['tolerance'] !== undefined))
    || !hasBoolean(value, 'reference')
    || (value['basic'] !== undefined && typeof value['basic'] !== 'boolean')
    || !isLiteral(value['origin'], ['auto', 'manual'])
    || !hasString(value, 'layerId')
    || !hasOptionalStyle(value)) return false;
  const series = value['series'];
  if (series !== undefined && (!isRecord(series) || series['kind'] !== 'progressive' || value['kind'] !== 'length'
    || !isLiteral(value['measurement'], ['horizontal', 'vertical']) || !hasNumber(series, 'baseIndex')
    || !Number.isInteger(series['baseIndex']) || typeof series['baseIndex'] !== 'number' || series['baseIndex'] < 0
    || series['baseIndex'] >= value['targets'].length || value['targets'].length < 2)) return false;
  const tolerance = value['tolerance'];
  if (tolerance === undefined) return true;
  if (!isRecord(tolerance) || !isLiteral(tolerance['kind'], ['symmetric', 'deviation'])) return false;
  return tolerance['kind'] === 'symmetric'
    ? isToleranceValue(tolerance['value'])
    : isToleranceValue(tolerance['upper']) && isToleranceValue(tolerance['lower']);
}

function hasValidMachiningNoteKind(annotation: Record<string, unknown> | Annotation): boolean {
  const value: unknown = annotation['machiningNoteKind'];
  const target = annotation['sourceTarget'];
  return value === undefined || (isLiteral(value, ['chamfer', 'hole'] as const)
    && annotation['kind'] === 'leaderNote' && typeof annotation['machiningFeatureId'] === 'string'
    && annotation['machiningFeatureId'].length > 0 && isRecord(target) && target['kind'] === 'subShape'
    && isRecord(target['ref']) && isRecord(target['ref']['fingerprint'])
    && isLiteral(target['ref']['fingerprint']['kind'], ['face', 'edge'] as const));
}

export function drawingTemplateSchemaMatches(sheet: DrawingSheet, schemaVersion: number): boolean {
  return (sheet.projectionMethod === 'first') === (schemaVersion === DRAWING_FEATURE_SCHEMA);
}

function drawingFeatureSchemaMatches(document: DrawingDocument, kind: PcadDrawingKind): boolean {
  if (kind === PCAD_DRAWING_TEMPLATE_KIND && !drawingTemplateSchemaMatches(document.sheet, document.schemaVersion)) return false;
  const usesSchema32 = drawingUsesSchema32(document);
  return usesSchema32 === (document.schemaVersion === DRAWING_FEATURE_SCHEMA)
    && (document.priorDrawingSchemaVersion === undefined
      || (usesSchema32 && isPriorDrawingSchemaVersion(document.priorDrawingSchemaVersion)
        && document.priorDrawingSchemaVersion <= PCAD_MAX_SCHEMA_VERSION));
}

function isAnnotation(value: unknown): value is Annotation {
  return isRecord(value)
    && hasString(value, 'id')
    && isLiteral(value['kind'], ['note', 'leaderNote', 'surfaceFinish', 'generalTolerance'])
    && hasString(value, 'text')
    && isPoint2(value['position'])
    && (value['leader'] === undefined
      || (isUnknownArray(value['leader']) && value['leader'].every(isPoint2)))
    && (value['target'] === undefined || isSubShapeRef(value['target']))
    && (value['sourceTarget'] === undefined || isDimensionTarget(value['sourceTarget']))
    && (value['leaderEnd'] === undefined || (value['kind'] === 'leaderNote' && isLiteral(value['leaderEnd'], ['arrow', 'dot'])))
    && (value['machiningFeatureId'] === undefined || (typeof value['machiningFeatureId'] === 'string' && value['kind'] === 'leaderNote'))
    && (value['surfaceFinish'] === undefined || (value['kind'] === 'surfaceFinish' && isRecord(value['surfaceFinish'])
      && isLiteral(value['surfaceFinish']['process'], ['basic', 'removal', 'noRemoval'])
      && isLiteral(value['surfaceFinish']['parameter'], ['Ra', 'Rz'])
      && isRecord(value['surfaceFinish']['value']) && isToleranceValue(value['surfaceFinish']['value'])))
    && hasValidMachiningNoteKind(value)
    && hasNumber(value, 'height')
    && hasString(value, 'layerId')
    && hasOptionalStyle(value);
}

function isStringArray(value: unknown): value is readonly string[] {
  return isUnknownArray(value) && value.every((item) => typeof item === 'string');
}

function isTable(value: unknown): value is DrawingTable {
  if (!isRecord(value)
    || !hasString(value, 'id')
    || !isLiteral(value['kind'], ['bom', 'hole', 'revision', 'parameter'])
    || !isPoint2(value['position'])
    || !isStringArray(value['columns'])
    || (value['rows'] !== undefined
      && (!isUnknownArray(value['rows']) || !value['rows'].every(isStringArray)))
    || !isRecord(value['options'])
    || (value['options']['stockList'] !== undefined
      && (typeof value['options']['stockList'] !== 'boolean' || value['kind'] !== 'bom'))
    || !hasString(value, 'layerId')
    || !hasOptionalStyle(value)) return false;
  return Object.values(value['options']).every(
    (item) => typeof item === 'string' || isFiniteNumber(item) || typeof item === 'boolean',
  );
}

function isBalloon(value: unknown): value is Balloon {
  return isRecord(value)
    && (value['sourceTarget'] === undefined || isDimensionTarget(value['sourceTarget']))
    && (value['targetKind'] === undefined || value['targetKind'] === 'face' || value['targetKind'] === 'edge')
    && hasString(value, 'id')
    && hasNumber(value, 'itemNumber')
    && isStringArray(value['componentIds'])
    && isPoint2(value['position'])
    && isUnknownArray(value['leader'])
    && value['leader'].every(isPoint2)
    && hasString(value, 'layerId')
    && hasOptionalStyle(value);
}

export function isLayer(value: unknown): value is DrawingLayer {
  return isRecord(value)
    && hasString(value, 'id')
    && hasString(value, 'name')
    && hasBoolean(value, 'visible')
    && hasBoolean(value, 'printable')
    && hasString(value, 'color')
    && isLiteral(value['lineType'], LINE_TYPES)
    && hasNumber(value, 'lineWidth');
}

function isParameter(value: unknown): value is DrawingParameter {
  return isRecord(value)
    && hasString(value, 'name')
    && isRecord(value['value'])
    && hasString(value['value'], 'source')
    && hasNumber(value['value'], 'value')
    && hasString(value['value'], 'display')
    && isLiteral(value['unit'], ['mm', 'degree', 'none'])
    && hasString(value, 'description');
}

function isDrawingDocument(value: unknown): value is DrawingDocument {
  return isRecord(value)
    && hasString(value, 'id')
    && hasString(value, 'name')
    && hasNumber(value, 'schemaVersion')
    && isSource(value['source'])
    && isSheet(value['sheet'])
    && isUnknownArray(value['views']) && value['views'].every(isView)
    && (value['source'].sourceKind === 'assembly' || value['views'].every((view) => view.explodedStepId === undefined))
    && isUnknownArray(value['dimensions']) && value['dimensions'].every(isDimension)
    && isUnknownArray(value['annotations']) && value['annotations'].every(isAnnotation)
    && isUnknownArray(value['tables']) && value['tables'].every(isTable)
    && isUnknownArray(value['balloons']) && value['balloons'].every(isBalloon)
    && isUnknownArray(value['datums']) && value['datums'].length <= 10000 && value['datums'].every((datum) => isDatumDefinition(datum, { target: isDimensionTarget, style: isStyle }))
    && isUnknownArray(value['gdtFrames']) && value['gdtFrames'].length <= 10000 && value['gdtFrames'].every((frame) => isGdtFrame(frame, { target: isDimensionTarget, style: isStyle }))
    && isUnknownArray(value['weldSymbols']) && value['weldSymbols'].length <= 10000 && value['weldSymbols'].every((symbol) => isWeldSymbol(symbol, { target: isDimensionTarget, style: isStyle }))
    && isUnknownArray(value['layers']) && value['layers'].every(isLayer)
    && isUnknownArray(value['parameters']) && value['parameters'].every(isParameter);
}

type DrawingReadResult = Extract<ParseDrawingResult, { readonly ok: true }>
  | { readonly ok: false; readonly error: ParseError & { readonly diagnostic?: DrawingContentDiagnostic; readonly drawingField?: string } };

/** 画面が符号(diagnostic)で文を選ぶ、図面の中身の断り。 */
function contentFailure(code: ParseError['code'], diagnostic: DrawingContentDiagnostic): DrawingReadResult {
  return { ok: false, error: { ...failure(code, diagnostic).error, diagnostic } };
}

function readCurrentEnvelope(raw: Record<string, unknown>, expectThreadReferences = false): DrawingReadResult {
  if (raw['app'] !== PCAD_APP_NAME || typeof raw['savedAt'] !== 'string') {
    return assemblyDrawingReadFailure({ reason: 'notDrawing' });
  }
  if (!isLiteral(raw['kind'], PCAD_DRAWING_KINDS)) {
    return assemblyDrawingReadFailure({ reason: 'wrongDrawingKind' });
  }
  if (!isDrawingDocument(raw['document'])) {
    return assemblyDrawingReadFailure({ reason: 'drawingBody' });
  }
  if (raw['document'].schemaVersion !== raw['schema']) {
    return assemblyDrawingReadFailure({ reason: 'versionMismatch', envelope: raw['schema'], document: raw['document'].schemaVersion });
  }
  if (drawingUsesThreadReferences(raw['document']) !== expectThreadReferences
    || (expectThreadReferences && raw['document'].source.sourceKind !== 'assembly')) {
    return assemblyDrawingReadFailure({ reason: 'drawingThreadReferenceVersion' });
  }
  if (!drawingFeatureSchemaMatches(raw['document'], raw['kind'])) {
    return assemblyDrawingReadFailure({ reason: 'drawingFeatureVersion' });
  }
  const numberIssue = drawingNumberIssue(raw['document']);
  if (numberIssue !== null) {
    const { diagnostic, path } = numberIssue;
    return { ok: false, error: { ...failure('invalidField', diagnostic, { path }).error, diagnostic, drawingField: path } };
  }
  return {
    ok: true,
    document: cleanDrawingDocument(raw['document']),
    savedAt: raw['savedAt'],
    kind: raw['kind'],
  };
}

/** 壊れた入力でも例外を外へ出さず、部品・アセンブリと共通のエラー形を返す。 */
export function parseDrawing(text: string): ParseDrawingResult {
  const result = parseDrawingWithDiagnostic(text);
  return result.ok || result.error.diagnostic === undefined ? result : failure(result.error.code, result.error.reason, result.error.parameters);
}

/** Archive/Worker path. Keep the existing public JSON-only failure shape above. */
export function parseDrawingWithDiagnostic(text: string): DrawingReadResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return assemblyDrawingReadFailure({ reason: 'invalidDrawingJson' });
  }
  if (!hasOnlyFiniteJsonNumbers(parsed)) {
    return contentFailure('invalidField', 'drawingReadNonFinite');
  }
  if (!isRecord(parsed) || typeof parsed['schema'] !== 'number') {
    return assemblyDrawingReadFailure({ reason: 'notDrawing' });
  }
  const schema = parsed['schema'];
  const base = parsed['drawingThreadBaseSchema'];
  if (schema === DRAWING_THREAD_REFERENCE_SCHEMA && parsed['kind'] === PCAD_DRAWING_KIND && base !== undefined) {
    if (!validDrawingThreadBase(base)) {
      return assemblyDrawingReadFailure({ reason: 'drawingThreadBaseVersion' });
    }
    const document = parsed['document'];
    if (!isRecord(document) || document['schemaVersion'] !== schema) {
      return assemblyDrawingReadFailure({ reason: 'drawingThreadEnvelopeVersion' });
    }
    // 既存の図面機能・由来・長いらせんの計算は元の版で読み、参照を全て外せば次は元の版で書く。
    return readCurrentEnvelope({ ...parsed, schema: base, document: { ...document, schemaVersion: base } }, true);
  }
  if (schema > PCAD_MAX_SCHEMA_VERSION && schema !== DRAWING_FEATURE_SCHEMA) {
    return assemblyDrawingReadFailure({ reason: 'newDrawingVersion', version: schema });
  }
  if (isRecord(parsed['document'])
    && typeof parsed['document']['schemaVersion'] === 'number'
    && parsed['document']['schemaVersion'] !== schema) {
    return assemblyDrawingReadFailure({ reason: 'versionMismatch', envelope: schema, document: parsed['document']['schemaVersion'] });
  }
  if (schema < 19 && isRecord(parsed['document']) && isUnknownArray(parsed['document']['tables'])
    && parsed['document']['tables'].some((table) => isRecord(table) && isRecord(table['options']) && table['options']['stockList'] === true)) {
    return contentFailure('invalidField', 'drawingReadStockVersion');
  }
  if (schema < 24 && isRecord(parsed['document']) && isUnknownArray(parsed['document']['tables'])
    && parsed['document']['tables'].some((table) => isRecord(table) && table['kind'] === 'parameter')) {
    return contentFailure('notPcad', 'drawingReadParameterVersion');
  }
  if (schema < PCAD_SCHEMA_VERSION) {
    const migrated = migrateToCurrentSchema(parsed, schema);
    if (migrated === null) {
      return assemblyDrawingReadFailure({ reason: 'unsupportedOldVersion', version: schema });
    }
    return readCurrentEnvelope(migrated);
  }
  return readCurrentEnvelope(parsed);
}
