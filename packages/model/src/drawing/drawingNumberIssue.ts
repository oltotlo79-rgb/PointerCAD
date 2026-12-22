/** 既知欄の型を確認した後、数値の意味だけを検証する。 */
import { drawingViewBasis, type DrawingDocument, type DrawingElementStyle } from '@pointercad/drawing';

type NumberReason = 'drawingReadDirection' | 'drawingReadDetailRadius' | 'drawingReadDetailScale'
  | 'drawingReadTextHeight' | 'drawingReadLineWidth';
/** 読めない数値の場所と理由の符号。文は画面の側が持つ。 */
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

/** 未解決の形状参照や式を削除・修復しない。ゼロ座標・符号付き偏差は正常値として残す。 */
export function drawingNumberIssue(document: DrawingDocument): DrawingNumberDiagnostic | null {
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
