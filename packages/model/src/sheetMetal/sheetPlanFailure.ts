import type { FailureText } from '../failureText.js';

export interface SheetGeometryFailure {
  readonly ok: false;
  readonly message: string;
  readonly text?: FailureText;
}

export function sheetGeometryFailure(key: Extract<FailureText['key'], `sheetMetal.${string}`>): SheetGeometryFailure {
  return { ok: false, message: key, text: { key, parameters: {} } };
}

type SheetPlanFailureKey =
  | 'sheetMetal.flangeOuterWithHoles'
  | 'sheetMetal.flangeClosedProfile'
  | 'sheetMetal.flangeMissingProfile'
  | 'sheetMetal.flangeMissingHole'
  | 'sheetMetal.flangeNestedHole'
  | 'sheetMetal.flangeBaseline'
  | 'sheetMetal.flangeBaselineWidth'
  | 'sheetMetal.flangeCoordinateRange'
  | 'sheetMetal.baseMissingProfile'
  | 'sheetMetal.baseOuterWithHoles'
  | 'sheetMetal.baseClosedProfile'
  | 'sheetMetal.baseMissingHole'
  | 'sheetMetal.baseNestedHole'
  | 'sheetMetal.flangeBendAngle'
  | 'sheetMetal.flangeLegTooShort'
  | 'sheetMetal.flangeEdgesUnique'
  | 'sheetMetal.missingFlangePanel'
  | 'sheetMetal.flangeBoundaryOccupied'
  | 'sheetMetal.flatNonPlanar'
  | 'sheetMetal.flatMissingConnectedPanel'
  | 'sheetMetal.flatGraph.duplicateId'
  | 'sheetMetal.flatGraph.unknownPanel'
  | 'sheetMetal.flatGraph.invalidEdge'
  | 'sheetMetal.flatGraph.unknownSeam'
  | 'sheetMetal.flatGraph.cycle'
  | 'sheetMetal.flatGraph.disconnected'
  | 'sheetMetal.panelOpenOutline'
  | 'sheetMetal.panelOrientation'
  | 'sheetMetal.flangeStraightEdge'
  | 'sheetMetal.flangeWidthAfterOffsets'
  | 'sheetMetal.flangeEdgePlane'
  | 'sheetMetal.flangeBendInputs'
  | 'sheetMetal.flangeSize'
  | 'sheetMetal.fieldLengthUnit'
  | 'sheetMetal.ruleNotFinite'
  | 'sheetMetal.ruleMinimumThicknessAndRadius'
  | 'sheetMetal.ruleKFactorRange'
  | 'sheetMetal.boundaryMissingPanel'
  | 'sheetMetal.seamDuplicate'
  | 'sheetMetal.seamUnavailable'
  | 'sheetMetal.seamAliasOverlap'
  | 'sheetMetal.reliefCircleInputs'
  | 'sheetMetal.reliefCircleOverlap'
  | 'sheetMetal.reliefCurveUnsupported'
  | 'sheetMetal.reliefCurvePlane'
  | 'sheetMetal.clipPanelPlane'
  | 'sheetMetal.clipOpenProfile'
  | 'sheetMetal.clipAmbiguousBranch'
  | 'sheetMetal.clipCoincidentEnds'
  | 'sheetMetal.clipUnpairedEnds'
  | 'sheetMetal.clipOpposedLoops'
  | 'sheetMetal.lineBendMissingContact'
  | 'sheetMetal.lineBendDisconnectedMaterial'
  | 'sheetMetal.reliefPanelCoordinates'
  | 'sheetMetal.reliefBandCoordinates'
  | 'sheetMetal.reliefConnectionPanel'
  | 'sheetMetal.reliefSourcePanel'
  | 'sheetMetal.reliefMissesMaterial'
  | 'sheetMetal.reliefHoleOwner'
  | 'sheetMetal.lineBendInvalidConditions'
  | 'sheetMetal.lineBendInvalidAxis'
  | 'sheetMetal.lineBendAxisNotOnPanel'
  | 'sheetMetal.lineBendNoMaterialOnSide'
  | 'sheetMetal.lineBendNoStripMaterial'
  | 'sheetMetal.splitReferencePlane'
  | 'sheetMetal.splitSegmentCoordinates'
  | 'sheetMetal.splitConic'
  | 'sheetMetal.splitSpline'
  | 'sheetMetal.splitCoordinateRange'
  | 'sheetMetal.splitNonFiniteCurve';

export function sheetPlanFailure(key: SheetPlanFailureKey): SheetGeometryFailure {
  return sheetGeometryFailure(key);
}

type SheetTraversalReason = 'panelCoordinatesMissing' | 'bendMissing' | 'bendCoordinatesMissing' | 'seamBendMissing' | 'seamPanelMissing';

export function sheetTraversalFailure(reason: SheetTraversalReason, id: string): SheetGeometryFailure {
  console.error('PointerCAD sheet flat traversal', id, reason);
  return { ok: false, message: reason, text: { key: 'assembly.error.internal', parameters: {} } };
}
