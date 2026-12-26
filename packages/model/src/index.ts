export { expandedMetalOpeningSample, type RaisedExpandedMetalSpec } from '@pointercad/kernel';
/** 数の大きさを許容差と比べる共通の口(許容差の比較を手書きで足さずここへ集める。ui の面と押し出しの判定が使う)。 */
export { belowMagnitude, exceedsMagnitude, magnitudeAtLeast, withinMagnitude } from './numericTolerance.js';
export {
  FUNCTION_PLOT_AXES,
  FunctionPlotBounds,
  type FunctionPlotAxis,
} from './functionGeometry/functionPlotBounds.js';
export {
  FUNCTION_DEFINITION_FORMAT,
  type FunctionDefinition,
} from './functionGeometry/functionDefinitionTypes.js';
export {
  readFunctionDefinition,
  FunctionDefinitionProblem,
} from './functionGeometry/readFunctionDefinition.js';
export {
  resolveFunctionRanges,
} from './functionGeometry/resolveFunctionRanges.js';
export { functionCurveRequest } from './functionGeometry/functionCurveRequest.js';
export { createFunctionSurface, type FunctionSurfaceFeature } from './functionGeometry/functionSurfaceFeature.js';
export { functionSurfaceRequest } from './functionGeometry/functionSurfaceRequest.js';
export { allocatePatternPointSlots, isPatternPointSlot, isPatternPointSlotError, patternSlotHighWater, retainPatternSlotHighWater, readPatternSlotHighWater } from './part/patternPointSlots.js';
export type { PatternPointSlot } from './part/patternPointSlots.js';
export { isCurvePatternAttachmentId, isCurveStationRole } from './geometry/subShapeOriginValidation.js';
export { curvePatternPathFeature, curvePatternWorkPlaneIds, isPlanarCurvePatternFeature, retainUnavailableCurvePatternPaths } from './part/curvePatternPath.js';
export type { FunctionRequestContext } from './functionGeometry/functionRequestInputs.js';
export { mapFunctionDefinition } from './functionGeometry/mapFunctionDefinition.js';
export { createFunctionCurve } from './functionGeometry/createFunctionCurve.js';
export { mapDocumentFunctionExpressions, functionExpressionScope } from './part/documentFunctions.js';
export type { FunctionRecomputeContext } from './functionGeometry/recomputeFunctionCurves.js';
export { FunctionSurfacePlanCache } from './functionGeometry/functionSurfacePlanCache.js';
export type { FunctionKernelBridge, FunctionCurveGeometryOutcome } from './functionGeometry/functionCurveGeometry.js';
export { drawingNumberIssue } from './drawing/drawingNumberIssue.js';
export { defaultSheetMetalRule, createSheetBaseFeature, createSheetFlangeFeature, createSheetBendFeature, createSheetReliefFeature,
  createSheetConvertFeature } from './sheetMetal/createSheetFeature.js';
export { sheetBoundaryEdges, sheetTangentFrame } from './sheetMetal/panelGeometry.js';
export type { ResolvedSheetBody } from './sheetMetal/resolveSheetGeometry.js';
export type { SheetMetalRule, SheetBaseFeature, SheetPanelBoundaryRef, SheetBendRuleOverride, SheetFlangeFeature, SheetFlangeProfile,
  SheetBendFeature, SheetReliefFeature, SheetConvertFeature, SheetUnfoldDefinition, SheetMetalFeature } from './sheetMetal/types.js';
export {
  evaluateSheetField,
  resolveSheetRule,
  mapSheetMetalExpressions,
  sheetFeatureDependencies,
  sheetPanelId,
} from './sheetMetal/featureInputs.js';
export { resolveGdtFeature, type ResolvedGdtFeature } from './drawing/gdt.js';
export { createSubShapeReference, resolveCurrentOrigin } from './kernelBridge/createSubShapeReference.js';
export {
  analysisRegionTriangles,
  requestAnalysisBoundary,
  type AnalysisBoundary,
  type AnalysisBoundaryMesh,
  type AnalysisBoundaryOptions,
  type AnalysisBoundaryReply,
  type AnalysisBoundarySource,
} from './geometry/analysisMesh.js';
export { compatibleGdtSizeDimensions } from './drawing/gdtAttachment.js';
export { drawingMedianPlaneFeature } from './drawing/gdtMedianPlane.js';
export { dimensionAngleDirections } from './drawing/dimensionAngle.js';
export { drawingDimensionPaperEnds } from './drawing/dimensionTarget.js';
export {
  GDT_RULES,
  defaultGdtToleranceZone,
  datumMembers,
  resolveDrawingDatums,
  resolveGdtFrame,
  gdtFrameDisplayRows,
  resolveDrawingGdt,
  type DrawingGdtResolution,
} from './drawing/gdtValidation.js';
export { drawingManufacturingIds, nextDatumLabel, putDrawingDatum, putDrawingGdtFrame, moveDrawingManufacturing,
  type DrawingGdtEditResult } from './drawing/gdtEdit.js';
export { duplicateDrawingGdt } from './drawing/gdtCopy.js';
export { resolveWeldSymbol, resolveDrawingWelds, putDrawingWeld, type ResolvedWeldSymbol } from './drawing/welding.js';
export { weldDisplaySides } from './drawing/weldDisplay.js';
export {
  linkableWeldIds,
  linkedWeldIssues,
  linkedWeldOf,
  linkedWeldSymbolValues,
  resolveLinkedWeld,
  type LinkedWeldData,
} from './drawing/linkedWeld.js';
export type {
  DatumDefinition,
  DatumId,
  DatumReference,
  GdtFrameSegment,
  GdtFeature,
  GeometricToleranceFrame,
  ToleranceCharacteristic,
  ToleranceZone,
} from './drawing/gdt.js';
export type { GdtShapeTarget, GdtToleranceValue, WeldSymbol } from '@pointercad/drawing';
export {
  createDirectKernelBridge,
  createDirectInterferenceKernelBridge,
  createDirectMaterialComparisonBridge,
  type MaterialComparisonResult,
  type MaterialComparisonGeometry,
  type MaterialDifferenceRegion,
  type InterferenceKernelBridge,
  type AssemblyInterferenceInput,
  type AssemblyInterferenceOptions,
  type AssemblyInterferencePair,
  type AssemblyInterferenceProgress,
  type AssemblyInterferenceReport,
  type AssemblyInterferenceResult,
  createKernelBridge,
  createKernelHealth,
  noteWebOcctGeometryApplied,
  webOcctSolidVisit,
  resolveSubShapeReference,
  resolveReplacementSubShapeReference,
  createSubShapeReferenceResolver,
  SUB_SHAPE_AMBIGUITY_MARGIN,
  type SubShapeReferenceResolution,
  sketchChamferGeometry,
  sketchFilletGeometry,
  type ExportColor,
  type ExportFaceRange,
  type ImportedBody,
  type ImportedBrepInspection,
  type KernelBridge,
  type DrawingKernelBridge,
  type KernelHealth,
  type MateSubShapeGeometry,
  type PartCancelToken,
  type PartProgress,
  type PartProgressCallback,
  type SketchCornerPlane,
  type SketchTessellationOutcome,
  type ShapeExportBody,
  type ShapeExportOptions,
  type ShapeExportOutcome,
  type ShapeImportOptions,
  type ShapeImportOutcome,
  type SolidBody,
  type SolidBodyFailure,
  type SolidBodyMeshData,
  type SolidEdgeEntry,
  type SolidFaceEntry,
  type SolidRecomputeOptions,
  type SolidRecomputeOutcome,
  type SolidVertexEntry,
  type ThreadMarkEntry,
} from './kernelBridge.js';
export type { Vec3 } from './sketch/vec3.js';
export {
  addVec3, cleanZeroVec3, crossVec3, distanceVec3, dotVec3, isSamePoint, lengthVec3,
  lerpVec3, mirrorVec3, normalizeVec3, ORIGIN, rotateAboutAxis, rotateDirection, scaleVec3,
  SKETCH_TOLERANCE_MM, subVec3,
} from './sketch/vec3.js';
export { crossVec2 } from './sketch/vec2.js';
export { curvesTouch as sketchCurvesTouch } from './sketch/faceHoles.js';
export type { BaseWorkPlaneId, WorkPlane, WorkPlaneId } from './sketch/planeMath.js';
export {
  baseWorkPlane, DEFAULT_WORK_PLANE_ID, degreesToRadians, directionInPlane, distanceToPlane,
  FREE_WORK_PLANE_ID, isBaseWorkPlaneId, isFreeWorkPlaneId, planeAxesFor, planeToWorld,
  polarOffset, projectOntoPlane, radiansToDegrees, tiltedDirection, WORK_PLANE_IDS, WORK_PLANES,
  WORLD_AXIS_DIRECTIONS, worldToPlane,
} from './sketch/planeMath.js';
export type {
  AxisFrame,
  AxisSpec,
  PlaneErrorKey,
  PlaneOutcome,
  PlaneResolveContext,
  PlaneSpec,
  ResolvedPlane,
} from './geometry/planeSpec.js';
export {
  planeFromNormal, planeSpecKeyText, resolvePlaneSpec, subShapeFromFingerprint,
} from './geometry/planeSpec.js';
/** 3D スケッチの 3 点(始点・終点・通過点)の円弧(FR-330)。 */
export type { ArcThroughPointsResult } from './geometry/arcThroughPoints.js';
export { arcThroughPoints } from './geometry/arcThroughPoints.js';
export type {
  CoordinateInput,
  CopyPlacement,
  FreeArcOrientation,
  MirrorBasis,
  OffsetCornerKind,
  OffsetSide,
  PointArrayLayout,
  PointReference,
  ProjectionSource,
  ResolvedArc,
  ResolvedCurve,
  ResolvedEllipse,
  ResolvedFace,
  ResolvedPoint,
  ResolvedSegment,
  ResolvedSketch,
  ResolvedSpline,
  SketchArcFeature,
  SketchCopyFeature,
  SketchDocument,
  SketchElementRef,
  SketchEllipseFeature,
  SketchError,
  SketchErrorCode,
  SketchFaceFeature,
  SketchFaceMesh,
  SketchFeature,
  SketchFeatureKind,
  SketchLineFeature,
  SketchMesh,
  SketchOffsetFeature,
  SketchPointArrayFeature,
  SketchPointFeature,
  SketchPlaneSectionFeature,
  SketchPolygonFeature,
  SketchProjectedCurveFeature,
  SketchRectangleFeature,
  SketchSlotFeature,
  SketchSplineFeature,
  SketchFunctionCurveFeature,
} from './sketch/types.js';
export { projectionBodyFeatureId } from './sketch/types.js';
/** 拘束(FR-313)。型と、変数の切り出し・自由度の数え方。 */
export type {
  ConstraintTarget, SketchConstraint, SketchConstraintKind,
} from './sketch/constraints/types.js';
export {
  CONSTRAINT_EQUATION_COUNTS, constraintEquationCount, constraintTargets,
  SKETCH_CONSTRAINT_KINDS, sketchConstraints, usesExtendedSketchConstraint,
} from './sketch/constraints/types.js';
export type {
  ConstraintVariable,
  FrozenReason,
  VariableSet,
} from './sketch/constraints/variables.js';
export {
  canonicalPointKey, collectVariables, constraintPointKey, countDegreesOfFreedom,
  curveEndpointKeys, featureIdOfPointKey, MAX_CONSTRAINT_VARIABLES, pointComponentKey,
  pointValueAt, radiusComponentKey, radiusValueAt, variableComponentKey,
} from './sketch/constraints/variables.js';
/** 拘束の残差とヤコビアン(FR-313)。 */
export type {
  ResidualRow,
} from './sketch/constraints/residuals.js';
export {
  buildResidualReport, buildResiduals, IMPLICIT_CONSTRAINT_ID_PREFIX, implicitEquationId,
  isImplicitConstraintId,
} from './sketch/constraints/residuals.js';
/** 連立の解き方(FR-313、NFR-PF-2)。行列の道具と Levenberg–Marquardt。 */
export type {
  LinearizedRow,
  SolveOutcome,
} from './sketch/constraints/solve.js';
export {
  CONSTRAINT_INITIAL_DAMPING, CONSTRAINT_MAX_ITERATIONS, CONSTRAINT_TOLERANCE, matrixRank,
  qrDecomposition, solveLeastSquares, solveLevenbergMarquardt, solveLinearSystem,
} from './sketch/constraints/solve.js';
/** 拘束の診断(足りない・足しすぎ・矛盾。FR-313、NFR-UX-5)。 */
export type {
  ConstraintDiagnosis,
} from './sketch/constraints/diagnose.js';
export {
  CONFLICT_REPORT_LIMIT, CONSTRAINT_TOO_MANY_MESSAGE, diagnoseConstraints, remainingMessage,
} from './sketch/constraints/diagnose.js';
/** 3 段の解決への差し込み(FR-313、FR-504)。拘束を解いてから解決し直す。 */
export type {
  ConstrainedSketch,
  ConstrainedSketchJob,
} from './sketch/constraints/solveSketch.js';
export {
  createConstrainedSketchJob, DRAG_PIN_WEIGHT,
  resolveConstrainedSketch,
} from './sketch/constraints/solveSketch.js';
export {
  absoluteCoordinate, appendFeature, createEmptySketchDocument, createPointFeature,
  DEFAULT_FACE_COLOR, findFeature, nextFeatureId, nextFeatureName, removeFeature, replaceFeature,
} from './sketch/createSketchDocument.js';
export type { ResolveContext, ResolveOutcome } from './sketch/resolveCoordinate.js';
export {
  resolveCoordinate, resolvePointReference, vertexKey,
} from './sketch/resolveCoordinate.js';
/** 球面上の点(FR-431)。 */
export type { ResolvedSphere } from './sketch/resolveCoordinate.js';
export {
  sphereGridPosition,
} from './sketch/resolveCoordinate.js';
export type { SketchResolveOptions } from './sketch/resolveSketch.js';
export {
  arcPointAt, azimuthToEllipseParameter, curveEnd, curveStart, ellipsePointAt, fitPlaneNormal,
  isFullCircle, isFullEllipse, isPlanar, MAX_POINT_ARRAY_COUNT, resolveSketch,
} from './sketch/resolveSketch.js';
export { curveSamplePoints } from './sketch/curvePlaneSamples.js';
export type {
  CurveChain,
} from './sketch/intersectionMath.js';
export {
  curveEvaluator, curveIntersections, curveParameterNear, curvePointAt, FULL_TURN, FULL_TURN_EPSILON,
  INTERSECTION_TOLERANCE_MM, isClosedCurve, segmentSegmentIntersection, traceCurveChain,
} from './sketch/intersectionMath.js';
export type { TrimErrorKey } from './sketch/trimExtend.js';
export { splitLineIntersections } from './sketch/splitLineIntersections.js';
export { findSketchRegions, regionAtPoint } from './sketch/sketchRegions.js';
export { calculateStrength, strengthCalculationFields } from './measure/strengthCalculation.js';
export type { StrengthCalculationValue, StrengthCalculationOutcome, StrengthFieldName } from './measure/strengthCalculation.js';
export { readStrengthInputs } from './measure/strengthInputs.js';
export type { StrengthQuantityKind } from './measure/strengthInputs.js';
export { strengthFormulas } from './measure/strengthExact.js';
export type { StrengthCalculation, BeamSectionKind, StrengthResultName } from './measure/strengthExact.js';
export { STRENGTH_MATERIALS, STRENGTH_SOURCES, findStrengthMaterial } from './measure/strengthMaterials.js';
export { checkStrengthMaterialCondition, strengthMaterialSources } from './measure/strengthMaterialTypes.js';
export type { StrengthMaterialPreset, StrengthSource } from './measure/strengthMaterialTypes.js';
export { BOLT_TENSILE_AREAS, findBoltStressArea } from './measure/boltStressAreas.js';
export { tensileStressArea } from './measure/tensileStressArea.js';
export type { TensileAreaMethod, TensileAreaOutcome } from './measure/tensileStressArea.js';
export { hasConnectedSegmentEnd } from './sketch/connectedSegment.js';
export type { SplitLineFailure } from './sketch/splitLineIntersections.js';
export {
  cutRatios, explodeCompoundFeature, extendCurve, nearestCurveEnd, nearestCurveIndex, parseElementId,
  probeLength, probeSegment, trimCurve,
} from './sketch/trimExtend.js';
export type {
  SketchCornerErrorKey,
  SketchCornerOutcome,
} from './sketch/cornerCommands.js';
export { chamferCorner, filletCorner } from './sketch/cornerCommands.js';
export type { CopyOutcome } from './sketch/copyMath.js';
export {
  checkCopyCount, circularArrayTransforms, collectCopySource, linearArrayTransforms,
  MAX_COPY_COUNT, MIN_COPY_COUNT, mirrorTransform, resolveCopyFeature, resolveCopyTransforms,
  transformCurve, transformDirection, transformPoint, translateTransform,
} from './sketch/copyMath.js';
export type { SplineCurveData } from './sketch/splineMath.js';
export {
  hasDuplicateSplinePoint, MAX_SPLINE_POINTS, MIN_CLOSED_SPLINE_POINTS, MIN_SPLINE_POINTS,
  sampleSpline, sampleSplineCurve, splineCurveData, splineDegree, splinePointAt,
  SPLINE_SEGMENTS_PER_SPAN,
} from './sketch/splineMath.js';
export type {
  OriginShift,
} from './sketch/shiftCoordinate.js';
export {
  normalShiftAxis, originShiftFromPosition, planeShiftAxes, shiftCoordinateInput,
  shiftExpression, shiftSketchDocument, shiftSketchFeature, worldShiftAxes,
} from './sketch/shiftCoordinate.js';
export type { OriginTarget } from './part/shiftOrigin.js';
export { originShiftFor, shiftOrigin } from './part/shiftOrigin.js';
export type { SketchRecomputeResult } from './sketch/recomputeSketch.js';
export { recomputeSketch, reevaluateDocument } from './sketch/recomputeSketch.js';
export type { OffsetCache } from './sketch/offsetMath.js';
export {
  closedOffsetDistance, createOffsetCache, offsetCacheKey, offsetDisplacement, offsetSideOf,
  OFFSET_CACHE_CAPACITY,
} from './sketch/offsetMath.js';
export type { ProjectionCache } from './sketch/projectionMath.js';
export {
  createProjectionCache, projectionCacheKey, PROJECTION_CACHE_CAPACITY,
} from './sketch/projectionMath.js';
export type { SubShapeCache } from './part/subShapeCache.js';
export { createSubShapeCache } from './part/subShapeCache.js';
// 立体を板金へ変える行(M-08)の認識の覚え書き(再計算・測定・書き出し・画面の確かめで持ち回る)と、断る理由の符号。
export { createSheetRecognitionPass, type SheetRecognitionPass } from './part/sheetRecognitionPass.js';
export type { SheetConvertLookup, SheetConvertReason } from './sheetMetal/planSheetConvert.js';
export type { MetricThreadSize, ThreadSeries } from './thread/metricThread.js';
export {
  DEFAULT_THREAD_DESIGNATION, findMetricThread, METRIC_THREAD_DESIGNATIONS, METRIC_THREADS,
  metricThreadPitch, threadMinorDiameter, threadPitchDiameter, threadTriangleHeight,
} from './thread/metricThread.js';
export type {
  BooleanFeature,
  BooleanOperation,
  ChamferFeature,
  ChamferSize,
  ExtrudeFeature,
  FilletFeature,
  HoleDepth,
  HoleFeature,
  PartDocument,
  PatternDirection,
  PatternFeature,
  PatternPlacement,
  CurvePatternPlacement,
  ReferenceAxisDefinition,
  ReferenceFeature,
  ReferenceFeatureKind,
  ReferencePlaneFeature,
  ReferencePointDefinition,
  ReferencePointFeature,
  RevolveAxis,
  RevolveFeature,
  SewFeature,
  SketchFaceRef,
  SketchLineRef,
  SketchPointRef,
  SolidFeature,
  SolidFeatureKind,
  SpringDerived,
  SpringFeature,
  SpringHandedness,
  ThreadHoleFeature,
  ThreadRepresentation,
} from './part/types.js';
/** パラメータ表(名前を付けた数値。FR-207)。 */
export type {
  Parameter,
  ParameterAnalysis,
  ParameterUnit,
} from './parameters/types.js';
export { PARAMETER_UNITS } from './parameters/types.js';
export { ParameterInputError } from './parameters/parameterInputError.js';
export { ensureParameterMathIds, allocateParameterMathIds, isParameterMathId } from './parameters/parameterMathIdentity.js';
export { prepareDocumentMathIdentity } from './part/documentMathIdentity.js';
export { activateMathConfiguration, createMathConfiguration, deleteMathConfiguration } from './part/mathConfigurations.js';
export { renameDocumentMathParameter } from './part/renameDocumentMathParameter.js';
export { expressionParameterNames } from './parameters/expressionReferences.js';
export { decodeMathExpressionStorage } from '@pointercad/expression';
export { evaluateDocumentMath, evaluatedDocumentMathValue, hasDocumentMath, type DocumentMathContext } from './part/evaluateDocumentMath.js';
export {
  addParameter, analyzeParameters, nextParameterName, PARAMETER_LABEL, parameterDependencies,
  parameterEvaluationOrder, referencesTo, removeParameter, renameParameter, reorderParameters,
  replaceParameter,
} from './parameters/parameterTable.js';
/** 図面文書の生成・採番・参照元・レイヤー編集。 */
export type {
  Annotation,
  Balloon,
  Dimension,
  DimensionTarget,
  DrawingPlaneDefinition,
  DrawingClipDefinition,
  DrawingViewConstruction,
  DrawingDocument,
  DrawingElementStyle,
  DrawingLayer,
  DrawingParameter,
  DrawingSheet,
  DrawingSource,
  DrawingSheetFlatReference,
  DrawingSubShapeFingerprint,
  DrawingSubShapeRef,
  DrawingTable,
  DrawingView,
} from '@pointercad/drawing';
export { DRAWING_FEATURE_SCHEMA, FIRST_ANGLE_DRAWING_SCHEMA, drawingUsesSchema32,
  isPriorDrawingSchemaVersion, withDrawingFeatureSchema } from '@pointercad/drawing';
export {
  DRAWING_SCHEMA_VERSION,
  appendDrawingView,
  createDrawingDocument,
  nextDrawingAnnotationId,
  nextDrawingBalloonId,
  nextDrawingDimensionId,
  nextDrawingLayerId,
  nextDrawingTableId,
  nextDrawingViewId,
} from './drawing/createDrawingDocument.js';
export type {
  DrawingSourceInput,
  DrawingSourceLibrary,
  EmbeddedDrawingSource,
} from './drawing/sourceLibrary.js';
export {
  canonicalDrawingSourceText,
  drawingSourceContentHash,
  drawingSourceInputHash,
  drawingSourceInputOf,
  drawingSourceDocumentOf,
  embedDrawingSource,
  emptyDrawingSourceLibrary,
  replaceDrawingSource,
} from './drawing/sourceLibrary.js';
export type {
  DrawingLayerEditResult,
} from './drawing/layerEdit.js';
export {
  addDrawingLayer,
  removeDrawingLayer,
  reorderDrawingLayer,
  replaceDrawingLayer,
} from './drawing/layerEdit.js';
export type {
  SectionSpec,
} from './drawing/sectionSpec.js';
export {
  createCuttingLine,
  sectionLetter,
  validateSectionSpec,
} from './drawing/sectionSpec.js';
export type {
  AuxiliaryDirectionOutcome,
} from './drawing/viewDirection.js';
export {
  auxiliaryDirectionFromPlane,
  auxiliaryPlacementDirection,
  createPartialProjection,
  resolveAuxiliaryDirection,
} from './drawing/viewDirection.js';
export type {
  DrawingProjectionCurve,
  DrawingProjectionResult,
  DrawingSourceResolution,
  ResolvedDrawing,
  ResolvedDrawingCurve,
  ResolvedDrawingView,
} from './drawing/resolveDrawing.js';
export {
  createDrawingResolveKernel,
  resolveDrawing,
} from './drawing/resolveDrawing.js';
export type {
  EdgeCurveKind, FaceSurfaceKind, SubShapeFingerprint, SubShapeKind, SubShapeRef,
} from './geometry/subShapeRef.js';
export {
  dedupeSubShapeRefs, fingerprintKeyText, isSameSubShape, subShapeKindOf,
} from './geometry/subShapeRef.js';
export type { SolidLabelKey } from './part/createPartDocument.js';
export {
  addSketch, appendReference, appendSolid, consumedBodyIds, consumedTargetsOf,
  createEmptyPartDocument, createSketchFor,
  DEFAULT_CHAMFER_ANGLE_DEGREES, DEFAULT_CHAMFER_DISTANCE_MM, DEFAULT_CIRCULAR_PATTERN_COUNT,
  DEFAULT_FILLET_RADIUS_MM, DEFAULT_HOLE_DEPTH_MM, DEFAULT_HOLE_DIAMETER_MM, DEFAULT_PATTERN_COUNT,
  DEFAULT_PATTERN_SPACING_MM, DEFAULT_SEW_TOLERANCE_MM, DEFAULT_SPRING_COIL_DIAMETER_MM,
  DEFAULT_SPRING_PITCH_MM, DEFAULT_SPRING_TURNS, DEFAULT_SPRING_WIRE_DIAMETER_MM, findReference,
  findSketch,
  findSolid, isMachiningFeature, isPatternSource, liveBodyIds, MAX_PATTERN_COUNT, MAX_SPRING_TURNS,
  nextReferenceId, nextReferenceName, nextSketchId, nextSketchName, nextSolidId, nextSolidName,
  PART_SCHEMA_VERSION,
  REFERENCE_LABELS, removeReference, removeSketch, removeSolid, replaceReference, replaceSketch,
  replaceSolid,
  setActiveSketch, SKETCH_LABEL, SOLID_LABELS,
} from './part/createPartDocument.js';
/*
 * ひな形(FR-814)。**画面(`packages/ui`)から呼ぶので
 * ここへ並べる。** 中身は文書だけを見る純関数で、ファイルの読み書きにも画面にも触れない。
 */
export type {
  PartTemplate,
  TemplateNotice,
  TemplateRefusal,
  ToolDefaults,
} from './part/templates.js';
export {
  createEmptyPartTemplate, DEFAULT_CIRCLE_RADIUS_MM, DEFAULT_EXTRUDE_DISTANCE_MM,
  DEFAULT_TEMPLATE_LENGTH_UNIT, DEFAULT_TOOL_DEFAULTS, documentFromTemplate, openTemplate,
  templateFromDocument, TOOL_DEFAULT_KEYS,
} from './part/templates.js';
export type {
  ReferenceError,
  ReferenceResolver,
  ResolvedReferenceAxis,
  ResolvedReferenceCoordinateSystem,
  ResolvedReferencePoint,
  ResolvedReferences,
} from './part/resolveReferences.js';
export {
  createReferenceResolver, workPlaneFromResolved,
} from './part/resolveReferences.js';
export type {
  BooleanKeyMaterial,
  ChamferKeyMaterial,
  ExtrudeKeyMaterial,
  FilletKeyMaterial,
  HoleKeyMaterial,
  KeyCurve,
  KeySubShape,
  KeyTransform,
  KeyVec3,
  RevolveKeyMaterial,
  SewKeyMaterial,
  SolidStepKeyMaterial,
  SpringKeyMaterial,
  ThreadKeyMaterial,
} from './part/cacheKey.js';
export { cacheKeyFor, hash64, KEY_DECIMALS } from './part/cacheKey.js';
export type {
  PartError,
  PartErrorCode,
  ResolvedPart,
  ResolvedPartSketch,
  ResolvedSolidStep,
  ResolvePartOptions,
  RevolveAxisFrame,
  RigidTransform,
  SolidStepPlan,
  SubShapeQueryPlan,
} from './part/resolvePart.js';
export {
  curvePatternPathWouldReferenceSelf, referencedSketchIds,
  resolveHoleCenters, resolveMachiningTarget, resolvePart, resolvePatternTransforms,
  resolveRevolveAxis, resolveSpringLength, resolveSpringOrigin, resolveTiltedDirection,
  translateCurve,
} from './part/resolvePart.js';
/** 10 巻を超えるらせんを分けて作るのに伴う、前の版の参照の選び直しの印(io が付け、ui が数を知らせる)。 */
export { countHelixSplitMarks, helixSplitBodies } from './part/helixSplitReselect.js';
/**
 * タイムライン(FR-507)と途中までの文書(FR-506、ロールバック)。
 * 帯の並び・依存グラフ・並べ替えの可否・つまみの位置での差し込み。
 */
export type {
  ReorderOutcome,
  TimelineEntry,
} from './part/timelineOrder.js';
export {
  buildTimeline, canMoveHistoryItem, dependenciesOf, documentUpTo, historyDependencies,
  insertPositionAt, moveHistoryItem, reorderTimeline, timelineIndexOf,
} from './part/timelineOrder.js';
export type {
  PartRecomputeError, PartRecomputeOptions, PartRecomputeResult, PartSketchResult,
} from './part/recomputePart.js';
export { recomputePart } from './part/recomputePart.js';
export type {
  MathGeometryPoint,
  MathGeometryCurve,
  MathGeometryBody,
  MathGeometryFace,
  MathGeometryShape,
  MathGeometryQuantity,
  MathGeometryDefinition,
  MathGeometryOutcome,
  MathGeometryTolerance,
  MathSubShapeReference,
} from './measure/mathGeometryTypes.js';
export type { MathGeometryFrame } from './measure/mathGeometryTypes.js';
/** 図形参照の名前・定義・係数・依存関係・関数作図・改名。 */
export type {
  MathGeometryTarget,
} from './measure/mathGeometryIdentity.js';
export {
  MATH_GEOMETRY_COEFFICIENT_PREFIX, mathGeometryCoefficientId, mathGeometryDefinitionIdOf,
  DEFAULT_MATH_GEOMETRY_TOLERANCE, MATH_GEOMETRY_NAME_MAX_LENGTH, checkMathGeometryName,
  mathGeometryReferencesOf, EMPTY_MATH_GEOMETRY_USAGE, mathGeometryUsage, mathGeometryTargetsOf,
} from './measure/mathGeometryIdentity.js';
export type {
  MathGeometryDefinitionReason,
  MathGeometryDefinitionResult,
  MathGeometryToleranceField,
} from './measure/mathGeometryDefinitions.js';
export {
  validateMathGeometryTolerance, addMathGeometryDefinition, replaceMathGeometryQuantity,
  setMathGeometryAngleUnit, setMathGeometryTolerance, removeMathGeometryDefinition,
  mathGeometryAngleUnitOf, isMathGeometryAngleQuantity,
} from './measure/mathGeometryDefinitions.js';
export type {
  MathGeometryValueUnit,
} from './measure/mathGeometryParameterCreation.js';
export { mathGeometryParameterDraft } from './measure/mathGeometryParameterCreation.js';
export type {
  GeometryDerivedOperationIssue,
} from './measure/mathGeometryCoefficients.js';
export {
  GEOMETRY_DERIVED_OPERATIONS, checkGeometryDerivedOperations, mathGeometryDerivedParameters,
  resolvableMathGeometryDefinitions, mathGeometryCoefficientValue,
  mathGeometryReferenceMismatchMessage, mathGeometryUnresolvedMessage, mathGeometryBooleanMessage,
  mathGeometryOperationMessage, mathGeometryPendingMessage, mathGeometryOutsideCoefficientMessage,
} from './measure/mathGeometryCoefficients.js';
export type {
  MathGeometryCycle,
} from './measure/mathGeometryDependencies.js';
export {
  MATH_GEOMETRY_MAX_STAGES, mathGeometryCycleMessage, mathGeometryOrderMessage,
  mathGeometryTooDeepMessage, analyzeMathGeometryDependencies, mathGeometryHistoryEdges,
} from './measure/mathGeometryDependencies.js';
export type { GeometryDerivedFunctionOperationIssue } from './measure/mathGeometryFunctionOperations.js';
export {
  functionFormulaExpressions, mathGeometryDerivedCoefficientIds, checkGeometryDerivedFunctionOperations,
} from './measure/mathGeometryFunctionOperations.js';
export type { MathGeometryRenameReason } from './part/renameDocumentMathGeometry.js';
export { renameDocumentMathGeometry } from './part/renameDocumentMathGeometry.js';
export { createBodyMateTargetOptions, createBodyMateTargetResolver, resolveConstrainedAssembly } from './assembly/resolveConstrainedAssembly.js';
export { drawingSourceCenter } from './drawing/sourceCenter.js';
/**
 * 部品文書の全式の評価し直し(FR-207、FR-502)。
 * パラメータ表の値を 1 か所変えると、参照している全ての欄が追従する仕組みの入口。
 */
export type {
  ReevaluationFailure,
} from './part/reevaluatePart.js';
export {
  applyParameters, collectExpressionOwners, collectExpressionSources, collectParameterUsages,
  reevaluatePartDocument, renameVariableInPartDocument,
} from './part/reevaluatePart.js';
export {
  parseParameterCsv, serializeParameterCsv, PARAMETER_CSV_MAX_BYTES, PARAMETER_CSV_MAX_ROWS,
} from './parameters/parameterCsv.js';
export type {
  ParameterCsvRecord,
} from './parameters/parameterCsv.js';
export type { PushUndoOptions, UndoStack } from './history/undoStack.js';
export {
  canRedo, canUndo, createUndoStack, pushUndo, redo, undo, UNDO_COALESCE_MS, UNDO_LIMIT,
} from './history/undoStack.js';
/** 外観(FR-1106〜1110)。 */
export { affectsShape } from './part/documentChange.js';
export type {
  AppearanceEntry, AppearancePattern, AppearancePresetId, AppearanceSpec, AppearanceTable,
  AppearanceTarget, WoodSpecies,
} from './appearance/types.js';
export {
  assignAppearance, bodyAppearanceOf, clearAppearance, emptyAppearanceTable,
  isSameAppearanceTarget, nextAppearanceId, pruneAppearance, removeAppearance,
} from './appearance/appearanceTable.js';
export type { MaterialPreset, WoodSpeciesInfo } from './appearance/materialPresets.js';
export {
  appearanceFromPreset, DEFAULT_APPEARANCE, densityMaterialFor, findMaterialPreset,
  MATERIAL_PRESETS, WOOD_SPECIES,
} from './appearance/materialPresets.js';
export type { DensityMaterial } from './appearance/densityMaterials.js';
export {
  DEFAULT_DENSITY_MATERIAL_ID, DENSITY_MATERIALS, findDensityMaterial,
} from './appearance/densityMaterials.js';
export {
  appearanceOf, assignBodyAppearance, assignFaceAppearance, clearDocumentAppearance,
  pruneDocumentAppearance, removeDocumentAppearance, resolveAppearanceFor,
} from './appearance/documentAppearance.js';
/** 外観の橋渡し。 */
export type {
  AppearanceMatchEntry,
  SolidBodyKind,
} from './kernelBridge.js';
/** 基本形状(FR-429)。 */
export type {
  PrimitiveFeature, PrimitiveShape, PrimitiveShapeKind, SolidOrigin,
} from './part/types.js';
export type {
  PrimitiveKeyMaterial,
} from './part/cacheKey.js';
export {
  createPrimitiveFeature, defaultPrimitiveOrigin, defaultPrimitiveShape,
  DEFAULT_BOX_SIZE_MM, DEFAULT_CONE_BOTTOM_RADIUS_MM, DEFAULT_CONE_HEIGHT_MM,
  DEFAULT_CONE_TOP_RADIUS_MM, DEFAULT_CYLINDER_HEIGHT_MM, DEFAULT_CYLINDER_RADIUS_MM,
  DEFAULT_PRIMITIVE_AXIS, DEFAULT_SPHERE_RADIUS_MM, DEFAULT_TORUS_MAJOR_RADIUS_MM,
  DEFAULT_TORUS_MINOR_RADIUS_MM,
} from './part/createPartDocument.js';
/** 測定(FR-1101、FR-1102)。 */
export type { MeasureOutcome, MeasureTarget } from './kernelBridge.js';
/**
 * 3D プリント向けの点検(FR-815)。
 *
 * **ui は kernel を輸入できない**(依存の向きは `ui → model → kernel`)ので、点検の依頼と
 * 結果の言葉をここで受け渡す。三角形ごとの真偽は 1 ビットずつ詰まっており、読み出しの
 * `readPrintabilityFlag` は**カーネルの純関数をそのまま輸出し直す**(同じビットの並べ方を
 * 2 か所に持たない。`sketchFilletGeometry` と同じ扱い)。しきい値の既定も同じ理由で
 * カーネルの値をそのまま出す。
 */
export type {
  PrintabilityOutcome,
  PrintabilityReport,
  PrintabilitySummary,
} from './kernelBridge.js';
export {
  DEFAULT_MIN_THICKNESS_MM, DEFAULT_OVERHANG_ANGLE_DEG,
  readPrintabilityFlag,
} from './kernelBridge.js';
/**
 * 読み込んだ三角形の頂点法線と体積。式の正本は kernel の
 * `occt/exchangeShared.ts` の 1 か所で、io(3MF の読み込み)は kernel を輸入できないので、
 * model が同じ関数をそのまま出し直す(`kernelBridge/meshMath.ts`)。
 */
export { computeVertexNormals, computeVolume } from './kernelBridge/meshMath.js';
export {
  formatLength, formatMass, GRAM_PER_CM3_TO_GRAM_PER_MM3, inertiaWithDensity, massFromVolume,
} from './measure/massProperties.js';
/**
 * 面をつなぐ(罫線面 FR-430)・ロフト(FR-410)。
 * 段は 1 種類(`thruSections`)で、フィーチャーだけが 2 種類に分かれる。
 */
export type {
  LoftFeature, RuledFeature, RuledSection, RuledSphereSegments,
} from './part/types.js';
export type {
  ThruSectionKeyMaterial,
} from './part/cacheKey.js';
export type { ThruSectionPlan } from './part/resolvePart.js';
export {
  DEFAULT_RULED_SPHERE_SEGMENTS, DEFAULT_RULED_TWIST, RULED_SPHERE_SEGMENT_CHOICES,
} from './part/createPartDocument.js';
/**
 * Should 群(FR-401、FR-409、FR-415、FR-417、FR-419〜425、FR-427、FR-428)。
 * **型と既定値だけ**で、解決は `resolvePart.ts`、鍵の材料は `cacheKey.ts`。
 *
 * 押し出しの終端・傾き・薄板(FR-415・FR-401・FR-416)と穴の入口(FR-422)は
 * 既存のフィーチャーの省略できる欄なので、読む側は必ず `extrudeShapingOf` /
 * `holeEntryOf` を通す(既定値をここ以外へ写さない)。
 */
export type {
  DraftFeature, EmbossFeature, ExtrudeEnd, HoleEntry, MirrorFeature, MirrorPlane,
  RibFeature, RibSide, ScaleFactor, ScaleFeature, SketchCurveRef, SurfaceFeature,
  SurfaceOperation, SweepFeature, ThicknessSide, ThreadShaftFeature, TransformFeature,
} from './part/types.js';
export type { ExtrudeShaping } from './part/createPartDocument.js';
export {
  DEFAULT_COUNTERBORE_DEPTH_MM, DEFAULT_COUNTERBORE_DIAMETER_MM,
  DEFAULT_COUNTERSINK_ANGLE_DEGREES, DEFAULT_COUNTERSINK_DIAMETER_MM,
  DEFAULT_DRAFT_ANGLE_DEGREES, DEFAULT_EMBOSS_HEIGHT_MM, DEFAULT_EMBOSS_RAISED,
  DEFAULT_EXTRUDE_END, DEFAULT_EXTRUDE_THICKNESS_MM, DEFAULT_HOLE_ENTRY,
  DEFAULT_MIRROR_PLANE_ID, DEFAULT_RIB_EXTEND_TO_BODY, DEFAULT_RIB_SIDE,
  DEFAULT_RIB_THICKNESS_MM, DEFAULT_SCALE_FACTOR, DEFAULT_SURFACE_ANGLE_DEGREES,
  DEFAULT_SURFACE_DISTANCE_MM, DEFAULT_SWEEP_END_SCALE, DEFAULT_SWEEP_FRENET, DEFAULT_SWEEP_TWIST_DEGREES,
  DEFAULT_SWEEP_WALL_THICKNESS_MM, DEFAULT_TAPER_ANGLE_DEGREES,
  DEFAULT_THICKNESS_SIDE, DEFAULT_THREAD_SHAFT_FROM_END, DEFAULT_THREAD_SHAFT_LENGTH_MM,
  DEFAULT_THREAD_SHAFT_MODELED, DEFAULT_TRANSFORM_ROTATION_DEGREES, DEFAULT_TRANSLATION_MM,
  extrudeShapingOf, extrudeSpanRange, holeEntryOf, PART_EXTRUDE_SPAN_SCHEMA, usesExtrudeSpan,
  MAX_DRAFT_ANGLE_DEGREES, MAX_SCALE, MAX_SWEEP_END_SCALE, MAX_SWEEP_TWIST_DEGREES, MAX_TAPER_ANGLE_DEGREES, MIN_SCALE,
} from './part/createPartDocument.js';
/**
 * Should 群の鍵の材料と段(FR-401、FR-415〜FR-419、FR-424、FR-428、FR-432)。
 *
 * 鍵の材料 16 件は**`cacheKey.ts` にあるもの**で、ここで輸出する。
 * ui とその場入力が
 * 「同じ形なら同じ鍵」を確かめられるように、`SolidStepKeyMaterial` の枝をすべて出す。
 *
 * 段の側は、解決する 4 種(抜き勾配・ミラー・移動/回転・拡大縮小)と、
 * 押し出しに足した終端・薄板の型を出す。段の union(`SolidStepPlan`)そのものは
 * 以前から輸出していないので、ここでも出さない(kernelBridge が唯一の読み手)。
 */
export type {
  CutKeyMaterial,
  ExtrudeEndKeyMaterial,
} from './part/cacheKey.js';
export type { ExtrudeEndPlan } from './part/resolvePart.js';
/** 平らな面の移動(限られた一段。平面・隣が直角)。保存形・検査・作成・寸法の差し替え。 */
export {
  checkFaceOffset,
  createFaceOffsetFeature,
  DEFAULT_FACE_OFFSET_MM,
  FACE_OFFSET_KIND,
  MIN_FACE_OFFSET_MM,
  withFaceOffsetDistance,
  withFaceOffsetFace,
} from './part/directFaceEdit.js';
/**
 * スイープ・リブ・エンボス・ざぐり/皿もみ・外ねじ・点集合パターン・曲面
 * (FR-409、FR-420〜423、FR-425、FR-428)と、Could 群から前倒しした
 * くり抜き(FR-418)・可変半径フィレット(FR-426)。
 *
 * **`ShellFeature` は新しい保存形**なので型を出す。可変半径は `FilletFeature` に
 * 省略できる欄 `radiusEnd` を足しただけなので、読む側のための口
 * (`filletRadiusOf` / `FilletRadius`)と既定値だけを出す(既定を各所へ写さない。
 * `extrudeShapingOf` / `holeEntryOf` とまったく同じ約束)。
 *
 * 段の型(`SolidStepPlan`)は以前から輸出していないので、ここでも出さない。
 * ただし**段の欄の型**(入口の形・丸める半径・曲面の作り方)は、ui とその場入力が
 * 「同じ形なら同じ段」を確かめられるように出す(`ExtrudeEndPlan` と同じ扱い)。
 */
export type { ShellFeature, ThickenFeature } from './part/types.js';
export type { FilletRadius } from './part/createPartDocument.js';
export {
  DEFAULT_FILLET_RADIUS_END_MM, DEFAULT_SHELL_OUTWARD, DEFAULT_SHELL_THICKNESS_MM,
  DEFAULT_SURFACE_OFFSET_MM, filletRadiusOf,
} from './part/createPartDocument.js';
export type {
  FilletRadiusPlan,
} from './part/resolvePart.js';
/**
 * 点の参照(`PointReference`)が指すスケッチの id(FR-325 の順序の制約)。
 * 拡大縮小の中心と点集合パターンの点だけは参照からスケッチを読めないので、
 * 全スケッチを id で探すこの口を通す(`referencedSketchIds` の第 2 引数も同じ材料)。
 */
export { sketchIdOfPointReference } from './part/resolvePart.js';
/**
 * 平面による切断(FR-432)。
 * 分割(FR-424)もこれで満たす。
 *
 * **`CutFeature` は新しい保存形**なので型を出す(`ShellFeature` と同じ扱い)。
 * 切断面の型 `PlaneSpec` と解決 `resolvePlaneSpec` は**任意の作業平面(FR-328)と
 * 共有するもの**で、以前からここで輸出済みである(切断のために
 * 新しく足す平面の型は無い)。残す側の既定はコマンドとプロパティ
 * が写さずに読めるよう、既定値の正本をここから出す。
 *
 * 鍵の材料 `CutKeyMaterial` は輸出済み。段の型
 * (`SolidStepPlan`)は以前から輸出していないので、切断でも出さない。
 */
export type { CutFeature } from './part/types.js';
export type { SurfaceCutFeature, SurfaceCutBlade } from './part/types.js';
export type { SurfaceCutBladePlan } from './part/resolvePart.js';
export type { SurfaceCutKeyMaterial } from './part/cacheKey.js';
export { DEFAULT_CUT_KEEP } from './part/createPartDocument.js';
/**
 * `SolidFeatureKind` の実行時の一覧。
 * `packages/io` の妥当性検査はこれを輸入する。
 * `packages/ui` の自前の一覧の置き換えは ui の側で行う。
 */
export { SOLID_FEATURE_KINDS } from './part/createPartDocument.js';
/**
 * 読み込んだ形のベースボディ 2 種(FR-802)。
 *
 * 文書の型(`ImportedSolidFeature` / `ImportedMeshFeature` / `ImportedSource`)は
 * `packages/io` が `.pcad` へ読み書きし、`packages/ui` がツリーとプロパティへ
 * 出す。**形そのもの(B-rep / 三角形)は ZIP の別エントリ**にあり、
 * ここから出る型には 1 バイトも入らない。
 *
 * `ImportedShapeBytes` は再計算へバイト列を渡す口、`ResolvedMeshBody` は
 * 「段にならないボディ」の解決結果である。「三角形の形は加工できない」の断りの文は ui の文言の表
 * (partError.importedMesh.notMachinable)が持つ。
 */
export type {
  ImportedMeshFeature, ImportedSolidFeature, ImportedSource, ImportedSourceFormat,
} from './part/types.js';
export type { ImportedShapeBytes } from './part/resolvePart.js';
export type { ImportedSolidKeyMaterial } from './part/cacheKey.js';
/**
 * 表示と入力の長さの単位(FR-811、FR-814)。**内部は mm 固定**(NFR-RE-3)で、
 * ここにあるのは表示と入力の境目で使う純関数だけ。文書には単位を保存しない。
 *
 * `parseDisplayInput` が返すのは**式の文字列**(値ではない)。表示が inch のとき、単位を
 * 書かない入力を `(…)in` で包む。包むかどうかの判定は
 * `@pointercad/expression` の字句に任せてあり、単位の綴りはあちらの 1 か所だけにある。
 *
 * `nonLengthVariables` は `evaluateExpression` の同名の選択肢へ渡す集合を作る。
 * **文書全体の評価(`applyParameters`)へは配線していない**ので、ここでは
 * 純関数を出すだけにしてある。
 */
export type { LengthUnit } from './units/length.js';
export {
  DEFAULT_INCH_DENOMINATOR, formatDisplayLength, fromDisplayLength, INCH_DISPLAY_DIGITS,
  LENGTH_UNITS, MM_PER_INCH, nonLengthVariables, normalizeInchQuotes, parseDisplayInput,
  toDisplayLength, toFractionalInch,
} from './units/length.js';
/**
 * 新しく付けるパラメータ名の検査。長さの単位の綴り
 * (`mm` / `in` / `"`)を**これから打つ名前としてだけ**断る。既存の文書に同じ名前が
 * あっても読み込みは通す(`checkVariableName` は変えていない)。
 */
export type { NewParameterNameIssue } from './parameters/parameterTable.js';
export {
  checkNewParameterName, isLengthUnitName,
} from './parameters/parameterTable.js';
/**
 * 書き出し・読み込みの型と、書き出す対象の決め方(FR-803、FR-804、FR-427)。
 *
 * **`ExportFormat` / `ImportFormat` / `EXPORT_FORMATS` / `IMPORT_FORMATS` / `canRoundTrip` の
 * 正本はここ**である。以前 `packages/io` に置いた同じ 5 つは、この再輸出に置き換えた
 * (二重定義にしない。io は model に依存しているので依存方向に反しない)。
 *
 * 断りと警告は**文字列のキー**(`ExportNoticeKey`)で返し、日本語の文言は持たない
 * (NFR-MA-5。文言は `packages/ui` の `ja.json`)。エラーコードの体系は増やしていない。
 *
 * **DXF は `ExportFormat` に入っていない。** DXF へ書き出すのは平らなスケッチの線であって
 * 立体ではないため、依頼の形が別になる。ただし「なめらかさが効くか」だけは
 * 形式の性質なので、`usesTriangles` / `exportDeviationMm` は `FileKind` で受けて DXF も答える。
 */
export type {
  ExportFormat,
  ExportMeshQuality,
  ExportNoticeKey,
  ExportOutcome,
  ExportQuality,
  ExportRequest,
  ExportScope,
  ExportSelection,
  FileKind,
  ImportFormat,
} from './exchange/types.js';
export {
  createExportRequest, DEFAULT_EXPORT_ASCII, DEFAULT_EXPORT_QUALITY, DEFAULT_EXPORT_SCOPE,
  DEFAULT_EXPORT_WITH_COLORS, EXPORT_DEVIATION_MM, EXPORT_FORMATS, EXPORT_MESH_QUALITY,
  EXPORT_QUALITIES, FILE_KINDS, IMPORT_FORMATS,
} from './exchange/types.js';
export {
  acceptsMeshBody, acceptsShellBody, canRoundTrip, carriesColor, checkExportBodyKind,
  exportDeviationMm, exportMeshQuality, selectExportBodies, usesTriangles,
} from './exchange/exportPart.js';

/**
 * 外観 → 書き出しの色の写し(FR-1106、要件§12)。
 *
 * **色だけ**を写す(柄・透過率・光沢・粗さは書き出さない)。色は **sRGB の
 * 0〜1** で出し、glTF の `baseColorFactor` が要る線形への変換は kernel が持つ。
 *
 * 立体ごと(`bodyColorsFor`)と面ごと(`faceColorsFor`)を**別々の表**で返す。XCAF は
 * 形そのものと面のラベルへ別々に色を付けるためで、**面の割り当てが立体より
 * 優先する**という外観の順は、配線が「面の表を先に見て、無ければ立体の表」と読むことで
 * 成り立つ。面の通し番号は `appearanceMatches` から取り、照合をやり直さない。
 */
export type { RgbColor } from './exchange/exportColors.js';
export {
  bodyColorsFor, DEFAULT_EXPORT_COLOR, faceColorsFor, parseHexColor, rgbTupleOf,
} from './exchange/exportColors.js';

/**
 * DXF ↔ スケッチの写し
 * (FR-813、FR-301〜318、FR-202)。
 *
 * **新しい `SketchFeature` の種類を 1 つも作らない。** DXF の 5 種は既にある
 * `point` / `line` / `arc` / `ellipse` / `spline` へ写る(円は「開始 0 度・終了 360 度の
 * 円弧」、多角形と `INSERT` は `packages/io` の段で線分・円弧へ開かれている)。
 *
 * `SketchDxfEntity` は **`packages/io` の `DxfEntity` と欄が 1 対 1 に同じ**型で、
 * 構造的部分型でそのまま受け渡せる。**`model` は `io` へ依存できない**(依存の向きは
 * `model → kernel / expression` の一方向。`io` のほうが `model` に依存している)ので、
 * 同じ形の型をこちらにも置いてある(`exchange/dxfTypes.ts` の注釈)。**両者がずれて
 * いないことの検査は `io` 側**(あちらは両方の型を輸入できる)。
 *
 * 座標の式は既存の `expressionValueFromNumber`(有効数字 12 桁)で作り、吸い付いた座標を
 * 保存するときと同じ書式にそろえてある。案内の文言
 * (平面から外れた・取り込めなかった件数・次数の高い曲線)の**正本はこの層**で、
 * `ja.json` には持たない(「文言の正本の層」)。
 *
 * `dxfToSketch` は単位の換算(inch は 25.4 倍)と案内の組み立てまでを行い、`sketchToDxf` は
 * **構築線を書き出さず、平らでない形を理由の符号 `notPlanar` で断る**(文は画面の側)。どちらも
 * 画面を持たない純関数で、作図面の選ばせ方・単位の訊き方・案内の出し方は
 * `packages/ui`の仕事。
 */
export type {
  SketchDxfEntity,
} from './exchange/dxfTypes.js';
export type { DxfToSketchOptions } from './exchange/dxfToSketch.js';
export {
  DXF_SPLINE_DEGREE_REDUCED_MESSAGE, dxfDroppedEntitiesMessage, dxfOffPlaneMessage, dxfSketchNoticeText, dxfToSketch,
  MAX_SUPPORTED_SPLINE_DEGREE,
} from './exchange/dxfToSketch.js';
export type { SketchToDxfInput, SketchToDxfRefusal } from './exchange/sketchToDxf.js';
export {
  ellipseParameterToAzimuth, sketchToDxf,
} from './exchange/sketchToDxf.js';

/**
 * 選択セット(FR-112)。
 *
 * `PartDocument.selectionSets` に持つ「名前を付けた選んだ組」で、要素の型
 * `SelectionMember` は**立体・面・辺・頂点の独自の型**である(外観の `AppearanceTarget`
 * とは別。2026-09-06 の利用者の決定でセットに面以外も入れられるようにした)。
 * 判定 `isSameSelectionMember` も独自。
 *
 * **形に影響しない**(`affectsShape` が偽)ので、セットを足しても消しても再計算は走らない。
 */
export type { SelectionMember, SelectionSet } from './part/types.js';
export type {
  SelectionSetRefusal,
} from './part/selectionSets.js';
export {
  addSelectionSetMembers, createSelectionSet, findSelectionSet, isSameSelectionMember,
  nextSelectionSetId, pruneSelectionSets, removeSelectionSet, removeSelectionSetMembers,
  renameSelectionSet,
} from './part/selectionSets.js';

/**
 * 下絵の画像(FR-332)。
 *
 * `PartDocument.canvases` に持つ「作図面に貼った画像」で、バイト列は `.pcad` の ZIP の
 * 別エントリ(`canvases/<imageId>.png`)へ入る。**画像を保存するのは `rules/04` の
 * 承認済みの例外**(導出できないため。例外③)。
 *
 * 受け付けは PNG / JPEG だけ・1 枚 8MB まで(`checkCanvasImage`)。断る時は理由の符号を返す。
 * 寸法合わせ(`scaleFromTwoPoints`)は 2 点の画素の距離と実寸から mm/画素を出す純関数。
 */
export type { SketchCanvas } from './part/types.js';
export type {
  CanvasImageFormat,
  CanvasPixelPoint,
  ScaleFromTwoPointsResult,
} from './sketch/canvas.js';
export {
  canvasSizeFromScale, checkCanvasImage, detectImageFormat,
  MAX_CANVAS_IMAGE_BYTES, nextCanvasId, removeCanvas, scaleFromTwoPoints, setCanvasVisible,
} from './sketch/canvas.js';
export type {
  CanvasNormalizedPoint,
  CanvasSourceQuad,
  CanvasRectification,
  CanvasHomography,
} from './sketch/canvasHomography.js';
export { solveCanvasHomography, projectCanvasHomography } from './sketch/canvasHomography.js';

/**
 * 拘束の自動推定(FR-333、FR-313)。
 *
 * 線を引いている最中に「水平・垂直・一致・接線・平行」を推定して予告するための純関数で、
 * 画面の縮尺は引数(`pixelsPerMillimetre`)で受け取るので DOM にも three.js にも触れない。
 *
 * **しきい値の正本はここ**(`inferConstraints.ts` の 2 つの定数)。とくに
 * `INFER_COINCIDENT_RADIUS_PIXELS` は ui の `PICK_RADIUS_PIXELS`(= 6)と同じ値だが、
 * 依存方向(`apps → ui → model`)の都合で ui から借りられないため model 側を正本にし、
 * **ui はこの輸出を読む**(同じ数を 2 か所に書かない。`rules/04-設計の規律.md`)。
 *
 * 印を描くのと、確定して拘束を足す配線は ui の役目。
 */
export type {
  DraftSegment,
  InferenceElements,
  InferredConstraint,
} from './sketch/inferConstraints.js';
export {
  constraintFromInference, INFER_ANGLE_TOLERANCE_DEGREES, INFER_COINCIDENT_RADIUS_PIXELS,
  inferConstraints, INFERENCE_PRIORITY, inferredConstraintTargets, MAX_INFERRED_CONSTRAINTS,
} from './sketch/inferConstraints.js';

/**
 * アセンブリの配置の数学(FR-601)。
 *
 * 置いた部品 1 つの「どこに・どちら向きに」を位置 3 数 + 四元数 4 数で持ち、点・向きへ
 * 掛ける・入れ子で合成する・既存の `RigidTransform`(軸+角)へ写す、までの純関数。
 * **符号を `w >= 0` へ揃える正規化は `normalizeQuaternion` の 1 か所だけ**(決定性の
 * 決定性)。OCCT にも three にも触れないので、Node の Vitest だけで検査できる。
 */
export type { Quaternion, RigidPlacement } from './assembly/placementMath.js';
export {
  applyPlacementToDirection, applyPlacementToPoint, composePlacement, exponentialMap,
  IDENTITY_PLACEMENT, IDENTITY_QUATERNION, multiplyQuaternion, normalizeQuaternion,
  placementToRigidTransform, QUATERNION_TOLERANCE, quaternionFromAxisAngle, quaternionFromBasis, quaternionToAxisAngle,
  rotateVector,
} from './assembly/placementMath.js';

/**
 * アセンブリ文書
 * (FR-601、FR-602、FR-605、FR-606、FR-611、FR-613)。
 *
 * 部品文書(`PartDocument`)と並ぶもう 1 つの保存の単位で、**部品を参照して置いたもの**
 * (`AssemblyComponent`)・合致(`Mate`)・ジョイント(`Joint`)・分解のステップ
 * (`PresentationStep`)・パラメータ・部品表の設定を持つ。**部品の形も合致の解も保存しない**
 * ので、開くたびに部品ごとに 1 回だけ作り、解き直す。
 *
 * 版は部品と同じ系列にする(`ASSEMBLY_SCHEMA_VERSION` = `PART_SCHEMA_VERSION`)。
 * 置く・消す・固定・表示の履歴操作は `assembly/assemblyEdit.ts`が足す。
 */
export type {
  AssemblyComponent, AssemblyDocument, BomColumnId, BomSettings, BomSortKey, ComponentSource,
  Joint, JointKind, MechanismCamCoupling, MechanismCoupling, MechanismGearCoupling, Mate, MateKind, MateTarget, OriginElement, Placement, PresentationStep,
  StandardCatalogId,
} from './assembly/types.js';
export { MECHANISM_COUPLING_KINDS, ORIENTED_MATE_SCHEMA_VERSION, ORIENTED_PLANE_MATE_SCHEMA_VERSION } from './assembly/types.js';
/** 3D の寸法記入(N-30)の保存の形と、記入を使った組立の文書が名乗る版。 */
export type { AssemblyDimension, AssemblyJointDatum } from './assembly/types.js';
export { ASSEMBLY_EXTENSION_SCHEMAS, ASSEMBLY_FEATURE_SCHEMA, ASSEMBLY_ANGLE_RADIUS_SCHEMA, ASSEMBLY_DIMENSION_KINDS, ASSEMBLY_DIMENSIONS_SCHEMA, assemblyDimensionRequiredSchema, DRIVE_RECORDS_SCHEMA, WORKER_POSES_SCHEMA } from './assembly/types.js';
export * from './assembly/joints/mechanismCoupling.js';
export { planSupportedSpurGearMesh, type SpurGearMeshIssue } from './assembly/joints/supportedSpurGearMesh.js';
export * from './assembly/joints/camFollower.js';
export * from './assembly/joints/camCouplingDocument.js';
export {
  ASSEMBLY_SCHEMA_VERSION, BOM_COLUMN_IDS, BOM_SORT_KEYS, createAssemblyDocument,
  DEFAULT_ASSEMBLY_NAME, DEFAULT_BOM_SETTINGS, DEFAULT_COMPONENT_PLACEMENT, JOINT_KINDS,
  MATE_KINDS, nextComponentId, nextJointId, nextMateId, nextPresentationStepId,
  STANDARD_CATALOG_IDS,
} from './assembly/createAssemblyDocument.js';

/**
 * 抱き込んだ部品文書の出し入れと内容ハッシュ(FR-601、要件§8)。
 *
 * アセンブリ文書と**対で持ち回る**入れ物(`PartLibrary`)で、「どのファイルから・いつ・
 * どの中身を取り込んだか」に加え、再導出できない読み込み形・メッシュ・下絵を持つ。
 * 内容ハッシュは**文書だけ**を決定的に文字列にして SHA-256 を取るので、保存し直しただけでは
 * 変わらない(封筒の `savedAt` を含まない)。**同じ文書と添付を 2 回抱き込まない**(`embedPart` が
 * 既存の `partRef` を返す)。元のファイルを追いかけた結果の文言は上の層が持つ。
 */
export type {
  EmbeddedPartAttachments,
  EmbeddedPartFile,
  EmbeddedPartMesh,
  EmbedPartResult,
  PartLibrary,
} from './assembly/partLibrary.js';
export {
  assemblyOf, attachmentsDigestOf, ownedAttachmentsDigestOf, canonicalPartDocumentText, CONTENT_HASH_ALGORITHM, contentHashOf,
  embedPart, emptyEmbeddedPartAttachments, EMPTY_PART_LIBRARY, nextPartRef, PART_REF_PREFIX,
  partAttachmentReferences, partAttachmentsOf, partFileOf, partOf, replacePartDocument, staleParts,
} from './assembly/partLibrary.js';
export { hasPartLineageId, isSameComponent } from './assembly/componentIdentity.js';

/**
 * アセンブリの解決(FR-601、FR-606、NFR-PF-3)。
 *
 * アセンブリ文書を「部品ごとの再計算の依頼(`ResolvedPart`)」と「インスタンスごとの配置
 * (数に直した `RigidPlacement`)」へ直す**カーネルを呼ばない純関数**。**同じ部品は 1 回だけ**
 * 解決し、全インスタンスで形を使い回す(インスタンスごとに作り直すと
 * 上限 5 秒を割る)。部品が引けない・位置が数にならないは投げずに `errors` へ積む(FR-504)。
 */
export type {
  AssemblyError,
  ResolveAssemblyOptions,
  ResolvedAssembly,
  StandardPartSource,
} from './assembly/resolveAssembly.js';
/** 画面に出す失敗の文の鍵と差し込む値(文は ui の文言の表が持つ。D4)。 */
export type { FailureText } from './failureText.js';
export { failureDisplayText, FailureTextError, plainText, plainTextValue, withFailureDisplayText } from './failureText.js';
export {
  assemblyVariables, assemblyExpressionContext,
  MAX_SUB_ASSEMBLY_DEPTH, partKeyOf, resolveAssembly,
  SUB_ASSEMBLY_CYCLE_TEXT, SUB_ASSEMBLY_DEPTH_TEXT,
} from './assembly/resolveAssembly.js';

export type { SubAssemblyProblem } from './assembly/subAssembly.js';
export { detectCycle, detectSubAssemblyProblem, resolveSubAssembly } from './assembly/subAssembly.js';

export type {
  ReplacementPlan,
} from './assembly/replaceComponent.js';
export {
  applyReplacement, planReplacement, rematchReplacedOccurrence, resolveUnchangedAssemblyDimensionReference,
} from './assembly/replaceComponent.js';
/** 部分組立の中の部品を指す合致・寸法の相手(X-07)。 */
export {
  mateTargetForOccurrence, mateTargetOccurrencePath, nestedMateTargetRoots, occurrenceReferences, sameMateTargetOccurrence,
  usesNestedMateTarget, usesNestedOccurrence, type OccurrenceReferenceKind,
} from './assembly/nestedMateTargets.js';
export {
  ensureCatalogVariantReplacementInputs, hasCatalogVariantReplacement, planCatalogVariantReplacement, type CatalogVariantReplacement,
} from './assembly/catalogVariantReplacement.js';
export {
  componentRepresentation, keptFastenerRepresentation, planRepresentationChange, representationChanges, splitRepresentationChanges,
  withKeptFastenerRepresentations,
  type RepresentationReferenceKind,
} from './assembly/representationChange.js';
export { placedPartName, type ReplacementPartNames } from './assembly/componentNames.js';

export type {
  AssemblyMassBody,
} from './assembly/massProperties.js';
export {
  assemblyMassProperties, materialOf, PARTIAL_ASSEMBLY_MASS_MESSAGE,
} from './assembly/massProperties.js';

/** 部品表の純粋な集計(FR-611)。 */
export type {
  BomBody,
  BomResolvedData,
  BomRow,
} from './assembly/bom.js';
export { buildBom, bomPartName } from './assembly/bom.js';

/** JIS規格部品の寸法表・出典・普通の部品文書を組む台本。 */
export type {
  FastenerDimensionSeries,
  HexBoltRow,
} from './assembly/standard/types.js';
export {
  HEX_BOLT_LENGTH_THREAD_GENERATOR_REVISION, STANDARD_CATALOG_REVISION, STANDARD_PART_GENERATOR_REVISION,
} from './assembly/standard/types.js';
export {
  findHexBolt, findHexNut, findPanHeadScrew, findPlainWasher, findSocketHeadCapScrew,
  findSpringWasher,
  HEX_BOLT_NOMINAL_LENGTHS, HEX_BOLT_TABLE, HEX_NUT_TABLE,
  PAN_HEAD_SCREW_TABLE, PLAIN_WASHER_TABLE,
  SOCKET_HEAD_CAP_SCREW_TABLE, SPRING_WASHER_TABLE,
} from './assembly/standard/fasteners.js';
export {
  ALL_DEEP_GROOVE_BALL_BEARINGS, bearingBoreFromDesignation, bearingSizes, DEEP_GROOVE_BALL_BEARINGS,
  findDeepGrooveBallBearing,
} from './assembly/standard/bearings.js';
export { LEGACY_DEEP_GROOVE_PICKER_ROWS } from './assembly/catalog/registry/p09.js';
export {
  CHANNEL_TABLE, EQUAL_ANGLE_TABLE, findChannel, findEqualAngle, findHBeam, H_BEAM_TABLE,
  sectionMassFromArea,
} from './assembly/standard/sections.js';
export {
  buildStandardPart, buildStandardPartFromSource, changeStandardSize, createStandardPartSource,
  DEFAULT_STANDARD_FASTENER_LENGTH, DEFAULT_STANDARD_SECTION_LENGTH,
  standardPartNominalVolume,
} from './assembly/standard/buildStandardPart.js';
/** 族の部品(保存の catalog が `catalogItem`)を組めない理由の符号の一覧。画面の文は ui の `catalog.rejection.*`(D4)。 */
export { CATALOG_ITEM_REJECTION_CODES } from './assembly/catalog/rejection.js';
/** 規格部品の族の登録口(族の表は必要な時だけ読む)。ui の文書を開く道・図面・選ぶ画面が ensure を待つ。 */
export { CatalogDefinitionError, PRODUCT_CATALOG_REGISTRY } from './assembly/catalog/registry.js';
export type { CatalogRegistry } from './assembly/catalog/registry.js';
export { CATALOG_FAMILY_ID, STANDARD_CATALOG_ID } from './assembly/catalog/familyIds.js';
/**
 * 形の表し方の欄(X-15): io の書き出しが保存の版を決め、ui の選ぶ窓が置く時の設定を入れる欄を見分け、選んだ形で当たる簡略の所を
 * 出す(X-15f)。
 */
export { hasRepresentationSource, isRepresentationOption, simplifiedPartsOf } from './assembly/catalog/lengthOption.js';
/**
 * 読み込んだ族と行から、置く族の部品の保存の形を作る(ui の選ぶ画面が使う。版の書き忘れを起こさない)。
 * catalogItemNominalMass は族が持つ 1 個の質量(持つ部品は材質の密度が質量に効かないので、ui は材質の欄から外す)。
 */
export { CATALOG_STRUCTURED_TEXT_LIMIT, catalogItemNominalMass, catalogItemRejection, createCatalogItemSource }
  from './assembly/catalog/source.js';
/** 前の行の鍵・選択値・呼び・名前の読み替え: io の読み書きと、ui のお気に入りの引き当てが使う。 */
export { currentCatalogItemKey, currentCatalogItemName, currentCatalogItemSource } from './assembly/catalog/formerCatalogItems.js';
/** フレームの一括配置(J-01): 線の列から、長さを持つ部材 1 本ごとの長さと配置を出す(ui の店の動作が使う)。 */
export { frameMemberSharedEnds, planFrameMembers } from './assembly/frame/frameMembers.js';
/** 芯・内側・外側の寸法(配置の補助 P-B): 閉じた形の角の点を、部材の断面に合わせて芯の点へ換える(ui の一括配置の窓が使う)。 */
export { frameCenterPoints } from './assembly/frame/frameDimensionBasis.js';
/** 置いた部品のまっすぐな辺(部品の指紋)を世界の座標の線にする(J-01 包み 4a。ui の辺の一覧が使う)。 */
export { frameLineFromEdge } from './assembly/frame/frameEdges.js';
/** 置いた部材の一括の書き換え(J-01 包み 8): 同じ族か同じ鋼材の製品の部品の行・長さを替えた次の保存の形(ui の選ぶ窓が使う)。 */
export { planMemberBulkEdit, type MemberBulkChange } from './assembly/frame/memberBulkEdit.js';
export {
  componentReferenceCount, planMemberMerge, planMemberSplit, type MemberSplitMergeResult,
} from './assembly/frame/memberSplitMerge.js';
export { applyFrameSlotFastening, loadSlotNutRecords, type FrameSlotFasteningResult, type FrameSlotHoleFailure } from './assembly/fastening/frameSlotFastening.js';
export {
  frameSlotBoltNominals, frameSlotCandidates, planFrameSlotHoles, profileClearanceHole, profileHoleSpan, type FrameSlotPlanInputs,
  type ProfileHoleRejection,
} from './assembly/fastening/frameSlotRequest.js';
export {
  classifyFrameJoints, placedFrameMembers, recordedFrameJoint, splitCrossJoints, type FrameJoint, type FrameJointKind,
} from './assembly/frame/frameJoints.js';
/** 置いた規格の鋼材の直線の部材(N-27。接合チェックが族の部材と並べて調べる)。 */
export { placedSteelMembers } from './assembly/frame/steelMembers.js';
export { detachFrameJointRecord, frameJointBracketReplacementBase, swapFrameJointBracket } from './assembly/frame/frameJointSwap.js';
export { planMemberStretch, type MemberStretchDirection, type MemberStretchPlan } from './assembly/frame/memberStretch.js';
/**
 * 寸法で動かす(配置の補助 P-A): 選んだ部品を、世界の軸か斜めの向きに、基準からの寸法が打った数になるように 1 回動かす
 * (ui の窓が使う。範囲は ui が表示の形の頂点で向きに沿って測って渡す。拘束は残さない)。
 */
export {
  dimensionMeasureErrorMm, dimensionMoveUnitVector, measureComponentDimension, planDimensionMove, type DimensionMoveAxis,
  type DimensionMoveBasis, type DimensionMoveDirection, type DimensionMoveExtent, type DimensionMovePlan,
} from './assembly/dimensionMove.js';
/** 画面の網の弦の最大のずれ(mm。カーネルの既定)。寸法で動かすが、網で測った値の誤差の上限として予告に出す。 */
export { DISPLAY_MESH_DEVIATION_MM } from './kernelBridge/displayMeshDeviation.js';
export { frameScribeMarks, type FrameScribeMember } from './assembly/frame/frameScribeMarks.js';
export { planSafetyFence, type SafetyFenceResult } from './assembly/frame/safetyFence.js';
export { framePanelOpening, type FramePanelOpeningResult } from './assembly/frame/framePanelOpening.js';
export { planFramePanelFittings } from './assembly/frame/framePanelFittings.js';
export { canMachinePanelBoard, panelBoardHole } from './assembly/catalog/profiles/panelBoardMachining.js';
export { planFrameDoor, type FrameDoorResult } from './assembly/frame/frameDoor.js';
export {
  checkFrameJoints, slotFastenerParts, type FrameJointCheckResult, type FrameJointFastening, type PartBox,
} from './assembly/frame/frameJointCheck.js';
export {
  applyJointBracket, jointBracketChoices, loadJointBracketRecords, type JointBracketChoice, type JointBracketChoices,
  type JointBracketInputs, type JointBracketRecords,
} from './assembly/frame/frameJointBrackets.js';
export type { FrameJointRecord } from './assembly/frame/frameJointRecord.js';
export {
  MANUAL_ORTHOGONAL_JOINT_SCHEMA, planManualOrthogonalJoint, registerManualOrthogonalJoint,
  swapManualOrthogonalJoint, type ManualOrthogonalEnd, type ManualOrthogonalJoint, type ManualOrthogonalJointPlan,
} from './assembly/frame/manualOrthogonalJoint.js';
export {
  ACCESSORY_SET_IDS, accessoryCandidates, accessoryCandidatesForPart, accessoryCandidatesForSource, applyAccessorySet,
  type AccessoryCandidate, type AccessoryChoices, type AccessoryRefusal,
} from './assembly/accessories/accessorySets.js';
export { applyBoltAccessorySet, defaultBoltGrip, planBoltAccessories, type BoltAccessoryRefusal } from './assembly/accessories/boltAccessorySet.js';
export { BEARING_RING_FAMILY_IDS, bearingRingCandidates } from './assembly/accessories/bearingRingSet.js';
export { PIPE_END_FITTING_FAMILY_IDS } from './assembly/accessories/pipeEndFittings.js';
export { accessoryIdsOf, accessoryIssues, mergeAccessorySets, splitAccessorySets, syncAccessorySets } from './assembly/accessories/accessorySync.js';
export type { AccessoryEndReference, AccessoryEnds, AccessoryRole, AccessorySetId, AccessorySetRecord } from './assembly/accessories/accessoryRecord.js';
export { DRIVE_RECORD_KINDS, type DriveDesignation, type DriveRecord, type DriveRecordMember } from './assembly/drive/driveRecord.js';
/** ベルト・チェーンを掛ける命令(Q-04)。画面が読む名前だけを出す(計算 Q-01・形 Q-03 は命令の中で使う)。 */
export type { DriveNoticeCode, DriveWheelSize } from './assembly/drive/driveTypes.js';
export { driveRowPitch, PRODUCT_DRIVE_CATALOG, type DriveCatalog, type DriveProfile } from './assembly/drive/driveCatalog.js';
export {
  planDriveCommand, type DriveCommandFailureCode, type DriveCommandRequest, type DriveCommandResult,
} from './assembly/drive/applyDrive.js';
/** 掛けたベルト・チェーンの追従と、接合チェックの窓に出す理由・知らせ(Q-05)。 */
export { driveChecks, syncDrives, type DriveCheck, type DriveSyncIssueCode } from './assembly/drive/syncDrives.js';
export { driveTransmission, type DriveTransmissionInput } from './assembly/drive/driveTransmission.js';
export type { DriveSubAssemblies } from './assembly/drive/driveWheels.js';
export { drivePartsLeftBehind, nestedDriveRecords, placeNestedDriveParts } from './assembly/drive/nestedDrivePlacements.js';
export type { FrameCornerRule, FrameLine, FrameMembersResult } from './assembly/frame/frameMembers.js';
export type { FrameDimensionBasis } from './assembly/frame/frameDimensionBasis.js';
export type {
  SteelEvidence,
  SteelMaterialGrade,
  SteelProduct,
  SteelSectionCatalog,
} from './assembly/standard/steelCatalog.js';
export {
  findSteelProduct, hasSteelOptions, STEEL_CATALOG_REVISION, STEEL_EVIDENCE,
  STEEL_GENERATOR_REVISION, STEEL_LENGTH_LIMITS_MM, STEEL_MATERIAL_GRADES, STEEL_PRODUCTS,
  steelLength, steelProductFromSource, steelProductOptions, steelProducts, steelSectionCatalogs, steelSectionGrades,
} from './assembly/standard/steelCatalog.js';
/** 材質別の鋼材の表 r2（角形鋼管・一般構造用炭素鋼鋼管・不等辺山形鋼・I 形鋼）を含む全ての行と、r2 の鋼種。 */
export { ALL_STEEL_PRODUCTS, STEEL_R2_MATERIAL_GRADES } from './assembly/standard/steelCatalog.js';
/** 鋼材の断面の外形(線に沿って並べる時に外形の中心を線に乗せる。J-01)。 */
export { steelSectionBounds } from './assembly/standard/steelSectionBounds.js';
/** 定尺の棒への切り出しの割り付けと歩留まり(J-01 包み 7。ui の切断の一覧が使う)。 */
export { planStockCutting } from './assembly/standard/stockCutting.js';
export type { StockCut, StockCuttingResult } from './assembly/standard/stockCutting.js';
export type { SteelStockList } from './assembly/standard/steelStockList.js';
export { buildSteelStockList } from './assembly/standard/steelStockList.js';
export { createSteelBend, steelBendInputState } from './assembly/standard/steelBend.js';
export type { SteelBendResult } from './assembly/standard/steelBend.js';
export { planSteelBend, steelBendSection } from './assembly/standard/steelBendGeometry.js';
export { STEEL_SEAT_TOLERANCE_MM, steelEndFootprint, steelInnerFaceClear, steelInnerSection,
  type SteelInnerFace, type SteelInnerSection } from './assembly/standard/steelInnerSeating.js';
export type { SteelBendDimensions } from './assembly/standard/steelBendGeometry.js';

/**
 * 部品を置く・消す・固定・表示の履歴操作
 * (FR-601、FR-602、FR-505、FR-605、FR-606)。
 *
 * **すべて新しい文書を返す純関数**なので、Undo / Redo は `history/undoStack.ts` が
 * そのまま効く(1 回の操作 = 1 段)。**最初に置いた部品は自動で固定**、
 * 名前の既定は `<部品名>:<n>`。**部品を消すと、その部品を指していた合致・
 * ジョイント・分解のステップも一緒に消える**(指し先の無い合致を残さないため)。
 */
export type { CreateComponentOptions } from './assembly/assemblyEdit.js';
export {
  addComponent, COMPONENT_NAME_SEPARATOR, createComponentFor, DEFAULT_COMPONENT_LABEL,
  findComponent, moveComponent, nextComponentName, removeComponent, renameComponent,
  replaceComponent, setComponentAppearance, setComponentSuppressed, setFixed, setVisible,
} from './assembly/assemblyEdit.js';

/**
 * 合致の対象の解決(FR-603、FR-609、FR-329)。
 *
 * 合致とジョイントが指している「どのインスタンスの、どの部分形状か」を、残差が要る
 * **世界座標の点と向き**(と円筒の半径)へ直す**カーネルを呼ばない純関数**。位置・軸・半径は
 * 保存された指紋(`SubShapeRef`)から取り、部品の配置を掛けて世界座標へ直す。
 * **曲面(球面など)・軸の取れない形・見つからない部品は、対象を消さずに理由を返す**
 * (投げない。FR-504。文言は決めたとおり)。
 */
export type {
  MateTargetKind,
  ResolveMateTargetOptions,
} from './assembly/constraints/mateTargets.js';
export {
  resolveMatePair, resolveMateTarget,
} from './assembly/constraints/mateTargets.js';

/**
 * 合致の変数と自由度・連結成分(FR-603、FR-602、FR-604)。
 *
 * ソルバーが動かしてよい数を、**動かせる部品 1 つにつき 6 つ**(平行移動の増分 3 + いまの
 * 向きからの小さな回転 3)、`components` の順で並べる**純関数**。固定(FR-602)と抑制は
 * 変数を持たず、非表示は持つ(見えなくても組み立ての一部)。変数が上限 600(動かせる部品
 * 100 個)を超えたら印を立て、解く側が断る。合致とジョイントでつながった部品を
 * **連結成分ごとに分ける**(固定へつながる辺は無視する)ので、塊ごとに別々の連立を解ける。
 * 合致の距離・角度は**アセンブリのパラメータ表**(`assemblyVariables`)で数にする。
 */
export type {
  CountMateDegreesOfFreedomOptions,
} from './assembly/constraints/mateVariables.js';
export {
  coincidentEquationCount, collectMateVariables, countMateDegreesOfFreedom, jointEquationCount,
  MATE_VARIABLE_AXES, MATE_VARIABLES_PER_COMPONENT, mateComponentGroups, mateEquationCount,
  mateValueOf, MAX_ASSEMBLY_VARIABLES, MAX_MOVABLE_COMPONENTS, TOO_MANY_COMPONENTS_MESSAGE,
} from './assembly/constraints/mateVariables.js';
export { importedShapeOf, type ImportedShape } from './part/types.js';
export { Sha256Digest, sha256HexChunksSync, sha256HexSync } from './sha256.js';
export type { SolidFailureReason, SurfaceBodyFailureReason } from './part/surfaceBodyPlan.js';
export type {
  MonitoredKernelBridge,
  AssemblyKernelBridge,
} from './kernelBridge.js';
export {
  createPartDocumentBundle,
  createAssemblyDocumentBundle,
  partLibraryOfBundle,
  type DocumentBundle,
  type PartDocumentBundle,
  type AssemblyDocumentBundle,
} from './assembly/documentBundle.js';
export * from './assembly/constraints/mateResiduals.js';
export * from './assembly/constraints/solveRigid.js';
export { runCooperative, type CooperativeResult, type CooperativeRun, type CooperativeSchedule } from './assembly/constraints/cooperativeRigid.js';
export * from './assembly/constraints/solveMates.js';
export { finiteDragVector, validDragPlacement } from './assembly/constraints/mateDrag.js';

export * from './assembly/joints/jointFrames.js';
export { drivenJointFrames } from './assembly/joints/drivenJointFrames.js';
export * from './assembly/joints/jointResiduals.js';
export * from './assembly/joints/driveJoint.js';
export * from './assembly/joints/subAssemblyJointDrive.js';
export * from './assembly/joints/crossLevelGear.js';
export * from './assembly/joints/crossLevelGearDocument.js';
export * from './assembly/joints/crossLevelGearFollow.js';
export * from './assembly/joints/crossLevelCam.js';
export * from './assembly/joints/crossLevelCamLifecycle.js';
export * from './assembly/presentation.js';

export { drawingDimensionContext, drawingModelPointToPaper, resolvedDimensionView, drawingTargetFromProjection, drawingShapeTarget, drawingShapeInstance, resolveDimensionTarget, resolveDrawingDimensions,
  resolveDrawingAnnotationTarget, type ResolvedDimensionTarget, type DrawingDimensionInstance, type DimensionResolveContext, type ResolvedDrawingDimension } from './drawing/dimensionTarget.js';
export { suggestDimensionKind, type SuggestedDimensionKind } from './drawing/dimensionKind.js';
export { machiningSymbols, type MachiningNote } from './drawing/machiningSymbols.js';
export { refreshDrawing, replaceSource, drawingSourceChangedExternally, type DrawingRefreshResult } from './drawing/refreshDrawing.js';
export { resolveViewConstructions } from './drawing/viewConstruction.js';
export { resolveDrawingPlane } from './drawing/resolveDrawingPlane.js';
export { unfoldDrawingPick, drawingSectionRetainsPoint } from './drawing/viewPickFrame.js';

export { textFeature, type TextFeatureInput } from './sketch/textFeature.js';

export { drawingToDxf, DrawingDxfInputError } from './exchange/drawingToDxf.js';
export type { DrawingDxfEntity, DrawingDxfLayer, DrawingDxfLineType, DrawingDxfOptions } from './exchange/drawingDxfTypes.js';

export * from './part/namedViews.js';
export * from './part/configurations.js';
export * from './part/configurationDefaults.js';

export * from './drawing/drawingTemplate.js';
export * from './drawing/holeSchedule.js';
export * from './drawing/resolveHoleSchedule.js';
export { availableSheetBoundaryEdges } from './sheetMetal/availableBoundaryEdges.js';
export { pickSheetBoundary } from './sheetMetal/pickSheetBoundary.js';
export { createSheetFlatSteps } from './sheetMetal/flatSteps.js';
export { sheetFlangeProfileEdges } from './sheetMetal/profileFlange.js';
export { unfoldSheetBody, type SheetFlatGeometry } from './sheetMetal/unfoldSheetBody.js';
export { setSheetUnfoldDefinition } from './sheetMetal/sheetUnfoldDefinition.js';
export { resolveSheetSeams } from './sheetMetal/seamConnections.js';
export { sheetBendMetrics, sheetStraightLength } from './sheetMetal/bendAllowance.js';
export { recomputeSheetFlat, type SheetFlatResult } from './sheetMetal/recomputeSheetFlat.js';
export { resolveSheetFlatOutline, classifySheetOutline, SHEET_OUTLINE_TOLERANCE_MM } from './sheetMetal/flatOutline.js';
export { sheetFlatBendLines } from './sheetMetal/flatBendLines.js';
export { sheetFlatDxfEntities } from './sheetMetal/flatDxf.js';

export { sheetFlatReferenceDiagnostic, sheetFlatReferenceIssue } from './sheetMetal/flatSheetReference.js';

export { buildSheetFlatHoleSchedule } from './sheetMetal/flatHoleSchedule.js';
export { readFunctionPointChoice, functionPointReferenceKey, type FunctionPointReference, type FunctionPointParent } from './functionGeometry/functionPointReference.js';
export {functionPointRequest} from './functionGeometry/functionPointRequest.js';

export { FEATURE_NOTE_MAX_LENGTH, featureNoteTargetKey, featureNoteTargetExists, featureNoteOf, featureNoteInputIssue, featureNoteTextTooLong, setFeatureNote, pruneRemovedFeatureNotes } from './history/featureNotes.js';
export type { FeatureNoteTarget, FeatureNote } from './history/featureNotes.js';

export { checkFeatureFolders, featureFolderMemberKey, createFeatureFolder, moveFeatureFolderMember, renameFeatureFolder, removeFeatureFolder, pruneRemovedFolderMembers, FEATURE_FOLDER_MAX_COUNT, FEATURE_FOLDER_MAX_DEPTH, FEATURE_FOLDER_NAME_MAX_LENGTH, FeatureFolderError } from './history/featureFolders.js';
export type { FeatureFolder, FeatureFolderMember, FeatureFolderProblem } from './history/featureFolders.js';

export { compareDocuments, DocumentComparisonLimit, type DocumentRelationship, type DocumentDefinitionComparison, type DocumentDefinitionChange } from './diff/compareDocuments.js';
export { compareAssemblyDocuments, compareDrawingDocuments, type AssemblyLibraryDigest } from './diff/compareAssemblyDrawing.js';
export type { DefinitionDifference } from './diff/definitionValues.js';
export { UnresolvedMathProblemInputError, readUnresolvedMathProblems, setUnresolvedMathProblem, removeUnresolvedMathProblem,
  UNRESOLVED_MATH_PROBLEM_LIMIT, type UnresolvedMathProblem } from './part/unresolvedMathProblems.js';
export type {
  SubShapeOrigin,
  CurrentOriginIndex,
  OriginBinding,
  ProfileLineAnchor,
  ProfileRegionAnchor,
} from './geometry/subShapeOrigin.js';

export type { PointProducerAnchor, PointPlacementSourceAnchor, CopyPointPlacementRole, HolePlacementRole, HoleFaceOrigin } from './geometry/subShapeOrigin.js';

// 互いに固定した部品の組とボルト締結(追加要件6)。
export {
  collapseRigidGroups,
  expandRigidGroupPlacements,
  joinRigidGroup,
  nextRigidGroupId,
  relativePlacement,
  releaseRigidGroup,
  rigidGroupMemberIds,
  rigidGroupsOf,
  RIGID_GROUP_ID_PREFIX,
} from './assembly/rigidGroups.js';
export {
  placeAttachedComponents, pruneAttachedComponents, releaseAttachedComponent, settleAttachedPlacements,
} from './assembly/attachedComponents.js';
export {
  bindHoleSelection,
  faceResolverFromBodies,
  type FaceResolution,
  type FasteningGeometryContext,
  type FasteningHolePick,
  modeledThreadGroupPickAt,
  modeledThreadResolverFromBodies,
  type ModeledThreadGroupPick,
} from './assembly/fastening/bindHoleSelection.js';
export { commitBoltedJoint, previewBoltedJoint, type BoltedJointChoices } from './assembly/fastening/boltedJointCommand.js';
export { applyBoltedJoint, type ApplyBoltedJointResult } from './assembly/fastening/applyBoltedJoint.js';
export {
  boltedJointRecordForComponent,
  boltedJointRecords,
  boltedJointUserChoices,
  commitBoltedJointEdit,
  findBoltedJointRecord,
  previewBoltedJointEdit,
  withBoltedJointRecord,
  type BoltedJointCatalogChoices,
  type BoltedJointEditFailure,
  type BoltedJointRecord,
  type BoltedJointRecordedPick,
  type BoltedJointUserChoices,
} from './assembly/fastening/boltedJointEdit.js';
// J-02: 穴の入口(ざぐり・皿もみ)に合う頭の締結と、複数の穴をまとめる締結の口(画面の締結の窓が使う)。
export { previewEntryBoltedJoint, commitEntryBoltedJoint, type CommitEntryBoltedJointResult } from './assembly/fastening/entryBoltedJointCommand.js';
export { previewBoltedJointSet, commitBoltedJointSet } from './assembly/fastening/boltedJointSetCommand.js';
export { arrangeBoltedJointSetPicks } from './assembly/fastening/pairBoltedJointHoles.js';
export { fastenerHeadForEntry } from './assembly/fastening/holeEntry.js';
export { entryLengthAvailability } from './assembly/fastening/entryBoltLength.js';
export type {
  FastenerHeadKind, FasteningHoleEntry, EntryHoleSelection, EntryBoltedJointPlan,
  EntryBoltedJointResult, FasteningExtensionCode, FasteningExtensionRejection,
} from './assembly/fastening/holeEntryTypes.js';
export type {
  BoltedJointSetPicks, BoltedJointSetPlan, BoltedJointSetResult,
  BoltedJointHoleFailure, ApplyBoltedJointSetResult,
} from './assembly/fastening/boltedJointSetTypes.js';
export { globalUnverifiedLengthAvailability } from './assembly/fastening/selectFastener.js';
// P-11: 締結で選べるナット・座金の種類(族との対応は model が持ち、画面と保存は名前だけを使う)。
export {
  documentUsesFastenerKinds, fastenerKindChoices, fasteningWasherKindOf, isFastenerSource, usesFastenerKinds,
} from './assembly/fastening/fastenerFamilies.js';
export { FASTENING_NUT_KINDS, FASTENING_WASHER_VARIANTS } from './assembly/fastening/types.js';
export type {
  BoltedJointPlan,
  BoltedJointPlanResult,
  BoltedJointRejection,
  BoltedJointRejectionCode,
  FasteningNutKind,
  FasteningWasherKind,
  FasteningWasherVariant,
} from './assembly/fastening/types.js';
export {
  CLEARANCE_EVIDENCE, CLEARANCE_EVIDENCE_SOURCE, CLEARANCE_GRADES,
} from './assembly/fastening/clearanceEvidence.js';
export { holeFeatureForSelection, holeWallOriginAt, sameHoleFeatureWalls } from './assembly/fastening/bindHoleSelection.js';
export {
  applyContextReference,
  commitContextReference,
  contextPointResolverFromBodies,
  contextLinksLostBy, contextTargetsOccurrence, openableContextLinks, pruneContextPlaneLinks, pruneLibraryContextLinks,
  withContextPlaneLink,
  type ContextPlaneBinding, type ContextPlanePoints,
  type ContextReferenceLink,
  type ContextReferenceRejection,
  type ContextReferenceRejectionCode,
} from './assembly/contextReference.js';
export { boltThreadLength, verifiedMainLengthAvailability } from './assembly/fastening/selectFastener.js';

// アセンブリのすみ肉溶接のビード(直線の当たり、連続・断続)。強度・溶加材の性質は持たない。
export {
  nextWeldId, planFilletWeld, planFilletWeldEdit, weldSegmentsOf, type FilletWeldEditRequest, type WeldBodyLookup,
} from './assembly/welding/planFilletWeld.js';
export {
  applyFilletWeld, removeFilletWeld, weldSegmentPlacement, type ApplyFilletWeldResult,
} from './assembly/welding/applyFilletWeld.js';
export {
  intermittentSegments, MAX_WELD_SEGMENTS, occupiedLength, segmentsFromLengthsAndGaps, segmentWithinContact, stationRejections,
} from './assembly/welding/stationing.js';
export {
  COVERED_RATIO,
  footprintContact,
  UNCOVERED_RATIO,
} from './assembly/welding/weldContact.js';
export {
  buildFilletWeldPart,
  createFilletWeldSource,
  filletWeldLegs,
  filletWeldNominalVolume,
  filletWeldOptionAngle,
  filletWeldSegmentOptions,
} from './assembly/welding/filletWeldPart.js';
export {
  bindFilletWeldSelection,
  type WeldGeometryResolver,
} from './assembly/welding/bindWeldSelection.js';
export {
  FILLET_WELD_CATALOG_REVISION, FILLET_WELD_GENERATOR_REVISION, FILLET_WELD_OBLIQUE_GENERATOR_REVISION,
  FILLET_WELD_REJECTION_CODES, WELD_DIRECTION_TOLERANCE, WELD_ID_PREFIX, WELD_LENGTH_TOLERANCE_MM,
  weldAngleConditioned, weldAngleRangeDegrees, weldAngleSinFloor, weldCrossSection, weldCrossSectionIssue, weldInteriorAngle,
} from './assembly/welding/types.js';
export type {
  FilletWeldPlan,
  FilletWeldPlanResult,
  FilletWeldRejection,
  FilletWeldRequest,
  WeldSegmentSpec,
} from './assembly/welding/types.js';
export {
  hexBoltMainEvidence,
  hexBoltMainThreadLength,
  HEX_BOLT_MAIN_EVIDENCE,
  HEX_BOLT_SOURCE,
} from './assembly/standard/hexBoltEvidence.js';
export { standardMembersToBeamAnalysis, supportsStandardBeamMember, BEAM_CONNECTION_TOLERANCE_MM } from './analysis/standardBeamAdapter.js';
export type { StandardBeamAdapterContext } from './analysis/standardBeamAdapter.js';
export { catalogStrengthMaterials } from './analysis/catalogStrengthMaterials.js';
export { catalogBeamSection } from './analysis/catalogBeamSection.js';
export { prepareCadAxialBolts } from './analysis/cadAxialBolt.js';

export { prepareCadWeldLayers } from './analysis/cadWeldLayer.js';
export { readCadWeldLayerInputs } from './analysis/weldLayerInput.js';
export { readCadWeldSpanInputs, readSavedCadWeldInputs } from './analysis/weldSpanInput.js';

export { placementFingerprint as weldPlacementFingerprint } from './assembly/fastening/frames.js';

export { jointOccurrencePath, resolveJointOccurrence, resolveJointOccurrenceLeaf } from './assembly/jointOccurrence.js';
export { occurrenceEditScope } from './assembly/welding/isolatedWeldScope.js';
export { nestedComponentEditScope, type NestedComponentEditScope } from './assembly/welding/scopedAssemblyCommit.js';
export type {
  JointOccurrenceInputs,
  JointOccurrencePath,
  JointOccurrenceResult,
  ResolvedJointOccurrence,
} from './assembly/jointOccurrence.js';
export { ASSEMBLY_BODY_WELD_SCHEMA, bodyWeldTargetsAreDistinct } from './assembly/types.js';
export type { JointOccurrenceConnection, OccurrenceBodyWeld } from './assembly/types.js';
export { bodyWeldOccurrenceScope } from './assembly/welding/isolatedWeldScope.js';
export { hasReachableWeldTargets, sameWeldOccurrence } from './assembly/welding/occurrenceBodyWeld.js';
export {
  applyWeldConstraintSuspension, planWeldConstraintSuspension, preservesWeldConstraints, resumeWeldConstraint, suspendedWeldConstraints,
  type WeldConstraintKind, type WeldConstraintRef, type WeldConstraintConflict, type WeldConstraintSuspensionChoice,
  type WeldConstraintSuspensionPlan,
} from './assembly/welding/weldConstraintSuspension.js';
export type {
  CommitJointOccurrenceResult,
  JointOccurrenceCommandContext,
} from './assembly/jointOccurrenceSelection.js';
export {
  commitOccurrenceBoltedJoint, previewOccurrenceBoltedJoint,
  type OccurrenceBoltedJointPreview, type OccurrenceHolePick,
} from './assembly/fastening/boltedJointCommand.js';
export {
  commitOccurrenceFilletWeld, previewOccurrenceFilletWeld,
  type OccurrenceWeldChoices, type OccurrenceWeldPick, type OccurrenceWeldPicks, type OccurrenceWeldPreview,
} from './assembly/welding/bindWeldSelection.js';

export {
  previewOccurrenceFilletWeldEdit,
  commitOccurrenceFilletWeldEdit, straightWeldPickOwnerMatches, straightWeldReselectionOwners,
  type StraightWeldPickOwner,
  type OccurrenceWeldEditPreview,
  type CommitOccurrenceWeldEditResult,
} from './assembly/welding/bindWeldSelection.js';

export { STEEL_STANDARDS } from './assembly/standard/steelStandards.js';
export type {
  SteelProductStandardReferences,
} from './assembly/standard/steelStandards.js';
export { STEEL_GRADE_RULES, STEEL_SECTION_CATALOGS, steelGradeRule } from './assembly/standard/steelGradeRules.js';
export type { SteelGradeRejectionCode } from './assembly/standard/steelGradeRules.js';

export { createHoleTranslateFeature, createFaceRotateFeature, directEditPlan } from './part/directEditOperations.js';
export type { HoleTranslateFeature, FaceRotateFeature } from './part/directEditOperations.js';

export { prepareCadWeldSpanLayers } from './analysis/cadWeldLayer.js';

export { resolveCircularWeldSelection } from './assembly/welding/circularWeldSelection.js';
export type { CircularWeldSelectionContext } from './assembly/welding/circularWeldSelection.js';
export type { CircularWeldPathEvidence } from './assembly/welding/curvedWeldPath.js';
export { readCircularFilletWeldSource } from './assembly/welding/circularFilletWeldSource.js';
export { planCircularFilletWeld } from './assembly/welding/planCircularFilletWeld.js';
export type { CircularFilletWeldRequest, CircularFilletWeldFailure, CircularFilletWeldPlan } from './assembly/welding/planCircularFilletWeld.js';
export { applyCircularFilletWeld } from './assembly/welding/applyCircularFilletWeld.js';
export type { ApplyCircularFilletWeldResult } from './assembly/welding/applyCircularFilletWeld.js';

export { PART_EXAMPLES } from './examples/partExamples.js';
export { DRIVE_CURVE_SPECS } from './examples/driveCurveExamples.js';
export type { PartExample, PartExampleId } from './examples/partExample.js';
export { ASSEMBLY_EXAMPLES } from './examples/assemblyExamples.js';
export type { AssemblyExample } from './examples/assemblyExample.js';
export { DRAWING_EXAMPLES } from './examples/drawingExamples.js';
export type { DrawingExample } from './examples/drawingExample.js';
export { neutralWorkerPose, validWorkerPose, workerSegmentPlacements, WORKER_HEIGHTS_MM, WORKER_JOINTS } from './assembly/workerPose.js';
export type { WorkerJoint, WorkerPose, WorkerPoseRecord, WorkerSegment } from './assembly/workerPose.js';
export { WORKER_COLORS, workerMeshes } from './assembly/workerGeometry.js';
export { assemblySchemaWithoutWorkerPoses } from './assembly/workerPoseDocument.js';
export { analysisBoundaryFailureText } from './geometry/analysisBoundaryFailure.js';
