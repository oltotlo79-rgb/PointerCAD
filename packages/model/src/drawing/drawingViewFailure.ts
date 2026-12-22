import type { validateDrawingPolygon } from '@pointercad/drawing';

/** 作成条件や投影の失敗を、画面の辞書にある鍵で返す。 */
export interface DrawingViewFailureText {
  readonly key:
    'assembly.error.internal'
    | 'drawing.error.auxiliaryDirection'
    | 'drawing.error.auxiliaryParentDirection'
    | 'drawing.error.autoDimensionsRebuild'
    | 'drawing.error.rebuildDiscardsManualDimensions'
    | 'drawing.error.invalidViewLine'
    | 'drawing.error.invalidOffset'
    | 'drawing.error.missingFace'
    | 'drawing.error.unorientedFace'
    | 'drawing.error.breakOutside'
    | 'drawing.error.cyclicParentView'
    | 'drawing.error.detailConstructionValues'
    | 'drawing.error.duplicateViewId'
    | 'drawing.error.missingParentView'
    | 'drawing.error.noSolid'
    | 'drawing.error.parentViewDirection'
    | 'drawing.error.partialCircleValues'
    | 'drawing.error.polygonPointCount'
    | 'drawing.error.polygonCoordinates'
    | 'drawing.error.polygonExtent'
    | 'drawing.error.polygonAdjacentPoints'
    | 'drawing.error.polygonFoldedEdge'
    | 'drawing.error.polygonCrossingEdges'
    | 'drawing.error.polygonArea'
    | 'drawing.error.projectionDirection'
    | 'drawing.error.projectionScale'
    | 'drawing.error.sectionAdjacent'
    | 'drawing.error.sectionBounds'
    | 'drawing.error.sectionDirection'
    | 'drawing.error.sectionHatchBudget'
    | 'drawing.error.sectionHatchCoordinates'
    | 'drawing.error.sectionLabel'
    | 'drawing.error.sectionOpenOutline'
    | 'drawing.error.sectionPosition'
    | 'drawing.error.sectionSteppedOrder'
    | 'drawing.error.sectionSteppedWidth'
    | 'drawing.error.viewConstructionKind';
  readonly parameters: Readonly<Record<string, never>>;
}

export interface DrawingViewFailure {
  readonly ok: false;
  readonly message: string;
  readonly text: DrawingViewFailureText;
}

/** message は理由の鍵の名。画面の文は text の鍵が持つ。 */
export function drawingViewFailure(key: DrawingViewFailureText['key'], message: string): DrawingViewFailure {
  return { ok: false, message, text: { key, parameters: {} } };
}

const POLYGON_FAILURE_KEYS = {
  invalidPointCount: 'drawing.error.polygonPointCount',
  nonFiniteCoordinate: 'drawing.error.polygonCoordinates',
  noExtent: 'drawing.error.polygonExtent',
  adjacentPoints: 'drawing.error.polygonAdjacentPoints',
  foldedEdge: 'drawing.error.polygonFoldedEdge',
  crossingEdges: 'drawing.error.polygonCrossingEdges',
  noArea: 'drawing.error.polygonArea',
} as const satisfies Record<NonNullable<ReturnType<typeof validateDrawingPolygon>>, DrawingViewFailureText['key']>;

/** 閉輪郭を断る理由を、図の失敗にする。 */
export function drawingPolygonFailure(issue: keyof typeof POLYGON_FAILURE_KEYS): DrawingViewFailure {
  const key = POLYGON_FAILURE_KEYS[issue];
  return drawingViewFailure(key, key);
}
