import { test } from '@playwright/test';

test('W21 actual Electron OCCT HTTP rejection preserves geometry and cleanup', async ({ playwright }, info) => {
  const { electronOcctTransportNegative } = await import('./electronOcctTransportNegativeFlow.js');
  await electronOcctTransportNegative(playwright, info);
});
