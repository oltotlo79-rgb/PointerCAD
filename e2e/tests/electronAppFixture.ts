import { expect, test as base, type ElectronApplication, type Page } from '@playwright/test';
import { launchDesktop } from './electronAppFlow.js';

/**
 * Call once per spec: the page/app association belongs to that spec's fixture closure.
 * `prepare` runs on the sized window before each test (the Electron specs that place threaded parts pass
 * useSimplifiedPlacementThreads, because Playwright's storageState does not reach Electron).
 */
export function createElectronAppFixture(prepare?: (page: Page) => Promise<void>) {
  const applications = new WeakMap<Page, ElectronApplication>();
  const test = base.extend({
    page: async ({ playwright }, use, info) => {
      const { app } = await launchDesktop(playwright, info);
      try {
        const page = await app.firstWindow();
        expect(page.url()).toBe('app://pointercad/index.html');
        await page.setViewportSize({ width: 1440, height: 900 });
        if (prepare !== undefined) await prepare(page);
        applications.set(page, app);
        await use(page);
      } finally {
        await app.close();
      }
    },
  });
  return { test, applicationFor: (page: Page): ElectronApplication | undefined => applications.get(page) };
}
