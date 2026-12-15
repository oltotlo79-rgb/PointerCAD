import { expect } from '@playwright/test';
import { attachFloatingViewport, test } from './floatingViewportObservation.js';
import { floatingViewportFlow, type FloatingMeasurement } from './floatingViewportFlow.js';

test('浮かぶ設定・説明・ヘルプが狭い画面と表示倍率変更後も読める', async ({ page }, info) => {
  const errors: string[] = [];
  const measurements: FloatingMeasurement[] = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await floatingViewportFlow(page, measurements);
    expect(errors).toEqual([]);
  } finally {
    await attachFloatingViewport(info, 'x11-floating-viewport-measurements',
      { project: info.project.name, measurements, errors });
  }
});
