import type { ElectronApplication, Page, TestInfo } from '@playwright/test';





export async function canvasPerspectiveFlow(page: Page, info: TestInfo, app?: ElectronApplication): Promise<void> {
  const { canvasPerspectiveRuntime } = await import('./canvasPerspectiveRuntime.js');
  return canvasPerspectiveRuntime.canvasPerspectiveFlow(page, info, app);
}
