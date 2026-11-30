/** 既知欄の型を確認した後、数値の意味だけを検証する。 */
import { drawingViewBasis, type DrawingDocument, type DrawingElementStyle } from '@pointercad/drawing';

export interface DrawingNumberIssue {
  readonly path: string;
  readonly message: string;
}

const NUMBER_REASONS = {
  drawingReadDirection: '図の向きと横方向は、ゼロでなく平行でない組が必要です。',
  drawingReadDetailRadius: '詳細図の半径には0より大きい値が必要です。',
  drawingReadDetailScale: '詳細図の縮尺には0より大きい値が必要です。',
  drawingReadTextHeight: '文字の高さには0より大きい値が必要です。',
  drawingReadLineWidth: '線の太さには0以上の値が必要です。',
} as const;

type NumberReason = keyof typeof NUMBER_REASONS;
interface DrawingNumberDiagnostic {
  readonly path: string;
  readonly diagnostic: NumberReason;
}

function issue(path: string, diagnostic: NumberReason): DrawingNumberDiagnostic { return { path, diagnostic }; }
function positive(value: number): boolean { return Number.isFinite(value) && value > 0; }
function nonnegative(value: number): boolean { return Number.isFinite(value) && value >= 0; }
function styleIssue(style: DrawingElementStyle | null | undefined, path: string): DrawingNumberDiagnostic | null {
  return style?.lineWidth !== undefined && !nonnegative(style.lineWidth)
    ? issue(`${path}.lineWidth`, 'drawingReadLineWidth') : null;
}

export function drawingNumberIssue(document: DrawingDocument, structured: true): (DrawingNumberIssue & DrawingNumberDiagnostic) | null;
export function drawingNumberIssue(document: DrawingDocument): DrawingNumberIssue | null;
export function drawingNumberIssue(document: DrawingDocument, structured?: true): DrawingNumberIssue | DrawingNumberDiagnostic | null {
  const found = findDrawingNumberIssue(document);
  if (found === null) return null;
  const value = { path: found.path, message: `図面の${found.path}を読み込めません。${NUMBER_REASONS[found.diagnostic]}` };
  return structured === true ? { ...value, diagnostic: found.diagnostic } : value;
}

/** 未解決の形状参照や式を削除・修復しない。ゼロ座標・符号付き偏差は正常値として残す。 */
function findDrawingNumberIssue(document: DrawingDocument): DrawingNumberDiagnostic | null {
  for (const [index, view] of document.views.entries()) {
    const path = `views[${String(index)}]`;
    if (drawingViewBasis({ normal: view.direction, xDir: view.xDir }) === null) {
      return issue(`${path}.direction/xDir`, 'drawingReadDirection');
    }
    if (view.detail !== undefined) {
      if (!positive(view.detail.radius)) return issue(`${path}.detail.radius`, 'drawingReadDetailRadius');
      if (!positive(view.detail.scale)) return issue(`${path}.detail.scale`, 'drawingReadDetailScale');
    }
  }
  for (const [index, annotation] of document.annotations.entries()) {
    if (!positive(annotation.height)) return issue(`annotations[${String(index)}].height`, 'drawingReadTextHeight');
  }
  for (const [index, layer] of document.layers.entries()) {
    if (!nonnegative(layer.lineWidth)) return issue(`layers[${String(index)}].lineWidth`, 'drawingReadLineWidth');
  }
  for (const [name, elements] of [
    ['views', document.views], ['dimensions', document.dimensions], ['annotations', document.annotations],
    ['tables', document.tables], ['balloons', document.balloons], ['datums', document.datums],
    ['gdtFrames', document.gdtFrames], ['weldSymbols', document.weldSymbols],
  ] as const) {
    for (const [index, element] of elements.entries()) {
      const invalid = styleIssue(element.style, `${name}[${String(index)}].style`);
      if (invalid !== null) return invalid;
    }
  }
  return null;
}
