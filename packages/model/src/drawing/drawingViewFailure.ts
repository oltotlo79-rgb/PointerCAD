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

/** 以前から結果の message を読む呼び出し元にも、従来の案内文を返す。 */
export function drawingViewFailure(key: DrawingViewFailureText['key'], message: string): DrawingViewFailure {
  return { ok: false, message, text: { key, parameters: {} } };
}
