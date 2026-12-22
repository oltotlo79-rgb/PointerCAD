import { test } from '@playwright/test';
import { ORACLE_RATIOS } from './assemblyMechanismOracleFixture.js';

test.describe('EX12 dragging a cross-level coupled parent in the viewport', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('turns the coupled parent by a viewport drag as joint motion, keeps an ordinary drag one Undo step, and saves neither motion', async ({ page }, info) => {
    const contextFixtureOperations = await loadContextFixtureOperations();
    const { disableFilePickers, assemblyCoupledDragFlow } = contextFixtureOperations;
    await disableFilePickers(page);
    await page.goto('/');
    await assemblyCoupledDragFlow(page, info, undefined);
  });

  for (const ratio of ORACLE_RATIOS) {
    test(`exact angle field: ratio ${String(ratio)}, nonzero phase, both half-turn boundaries and persistence`, async ({ page }, info) => {
      const contextFixtureOperations = await loadContextFixtureOperations();
      const { disableFilePickers, assemblyMechanismOracleFlow } = contextFixtureOperations;
      await disableFilePickers(page);
      await page.goto('/');
      await assemblyMechanismOracleFlow(page, info, undefined, ratio);
    });
  }

  test('rejects contradictory phase and missing reference files without changing the scene or history, then drives normally', async ({ page }, info) => {
    const contextFixtureOperations = await loadContextFixtureOperations();
    const { disableFilePickers, assemblyMechanismRefusalFlow } = contextFixtureOperations;
    await disableFilePickers(page);
    await page.goto('/');
    await assemblyMechanismRefusalFlow(page, info, undefined);
  });
});

async function loadContextFixtureOperations() {
  const { disableFilePickers } = await import('./boltedJointTestSupport.js');
  const { assemblyCoupledDragFlow } = await import('./assemblyCoupledDragFlow.js');
  const {
    assemblyMechanismOracleFlow,
    assemblyMechanismRefusalFlow,
  } = await import('./assemblyMechanismOracleFlow.js');
  return {
    disableFilePickers,
    assemblyCoupledDragFlow,
    assemblyMechanismOracleFlow,
    assemblyMechanismRefusalFlow,
  };
}
