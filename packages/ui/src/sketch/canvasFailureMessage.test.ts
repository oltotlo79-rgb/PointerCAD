import { describe, expect, it } from 'vitest';
import { canvasFailureMessage } from './canvasFailureMessage.js';

describe('下絵を断る理由の文', () => {
  it.each([
    ['unsupportedFormat', '対応していない画像です。'],
    ['tooLarge', '画像が大きすぎます。8MB までにしてください。'],
    ['samePoint', '2 つの点が同じ位置です。離れた 2 点を指してください。'],
    ['invalidLength', '実寸は 0 より大きい長さを入れてください。'],
  ] as const)('%s', (reason, text) => {
    expect(canvasFailureMessage(reason)).toBe(text);
  });
});
