import type { addDrawingLayer, removeDrawingLayer } from '@pointercad/model';
import { t, type MessageKey } from '../i18n/t.js';

type DrawingLayerFailureReason =
  | Extract<ReturnType<typeof addDrawingLayer>, { ok: false }>['reason']
  | NonNullable<ReturnType<typeof removeDrawingLayer>['reason']>;

const MESSAGE_KEYS = {
  invalidName: 'drawing.layer.invalidName',
  invalidColor: 'drawing.layer.invalidColor',
  invalidWidth: 'drawing.layer.invalidWidth',
  invalidLineType: 'drawing.layer.invalidLineType',
  duplicateName: 'drawing.layer.duplicateName',
  missing: 'drawing.layer.missing',
  last: 'drawing.layer.last',
} as const satisfies Record<DrawingLayerFailureReason, MessageKey>;

export function drawingLayerFailureMessage(reason: DrawingLayerFailureReason): string {
  return t(MESSAGE_KEYS[reason]);
}
