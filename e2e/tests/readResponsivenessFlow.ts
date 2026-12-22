import type { ElectronApplication, Page, TestInfo } from '@playwright/test';
import { readPcadFile } from '../../packages/io/src/index.js';



export { readPcadFile };
export async function readOrphanIntegrityFlow(page: Page, info: TestInfo, mib: 32 | 128, app?: ElectronApplication): Promise<void> {
  const { readResponsivenessRuntime } = await import('./readResponsivenessRuntime.js');
  return readResponsivenessRuntime.readOrphanIntegrityFlow(page, info, mib, app);
}

export async function readResponsivenessFlow(page: Page, info: TestInfo, mib: 32 | 128,
  kind: 'orphan' | 'referenced', app?: ElectronApplication): Promise<void> {
  const { readResponsivenessRuntime } = await import('./readResponsivenessRuntime.js');
  return readResponsivenessRuntime.readResponsivenessFlow(page, info, mib, kind, app);
}
