import { t, type MessageKey } from '../i18n/t.js';

type DrawingOutputReason = 'font' | 'dimension' | 'table' | 'manufacturing' | 'render' | 'rasterLimit';

const failureKeys = {
  font: 'drawing.error.fontFailed',
  dimension: 'drawing.error.dimensionUnsupported',
  table: 'drawing.table.unresolved',
  manufacturing: 'drawing.manufacturing.outputUnresolved',
  render: 'drawing.error.outputFailed',
  rasterLimit: 'drawing.error.rasterTooLarge',
} as const satisfies Readonly<Record<DrawingOutputReason, MessageKey>>;

type DrawingOutputDiagnostic =
  | { readonly reason: DrawingOutputReason; readonly lines: readonly string[] }
  | { readonly reason: 'dxf'; readonly message: string };

const diagnostics = new WeakMap<Error, DrawingOutputDiagnostic>();

function message(diagnostic: DrawingOutputDiagnostic): string {
  if (diagnostic.reason === 'dxf') return diagnostic.message;
  return [t(failureKeys[diagnostic.reason]), ...diagnostic.lines].join('\n');
}

function attachDiagnostic(diagnostic: DrawingOutputDiagnostic, options?: ErrorOptions): Error {
  const error = new Error(message(diagnostic), options);
  diagnostics.set(error, diagnostic);
  return error;
}

export function drawingOutputFailure(reason: DrawingOutputReason, lines: readonly string[] = []): Error {
  return attachDiagnostic({ reason, lines });
}

/** The existing DXF classifier has already handled its developer log. */
export function drawingDxfOutputFailure(text: string, cause: unknown): Error {
  return attachDiagnostic({ reason: 'dxf', message: text }, { cause });
}

export function drawingOutputFailureText(error: unknown): string {
  const diagnostic = error instanceof Error ? diagnostics.get(error) : undefined;
  if (diagnostic !== undefined) return message(diagnostic);
  console.error('PointerCAD drawing output', error);
  return t('assembly.error.internal');
}

export function isDrawingOutputCancelled(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}
