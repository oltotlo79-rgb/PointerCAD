import { MAX_CANVAS_IMAGE_BYTES, type checkCanvasImage, type ScaleFromTwoPointsResult } from '@pointercad/model';
import { messageText } from '../i18n/failureMessage.js';
import type { MessageKey } from '../i18n/t.js';

type CanvasFailureReason = Extract<ReturnType<typeof checkCanvasImage> | ScaleFromTwoPointsResult, { ok: false }>['reason'];

const MESSAGE_KEYS = {
  unsupportedFormat: 'canvas.error.unsupportedFormat',
  tooLarge: 'canvas.error.tooLarge',
  samePoint: 'canvas.error.samePoint',
  invalidLength: 'canvas.error.invalidLength',
} as const satisfies Record<CanvasFailureReason, MessageKey>;

export function canvasFailureMessage(reason: CanvasFailureReason): string {
  const parameters = reason === 'tooLarge' ? { size: String(MAX_CANVAS_IMAGE_BYTES / 1024 / 1024) } : undefined;
  return messageText({ key: MESSAGE_KEYS[reason], parameters });
}
