/// <reference lib="dom" />
import type { Locator } from '@playwright/test';
import type { FunctionPlotCommitArm } from '@pointercad/ui/testing/function-plot-commit';

type CommitObservation = ReturnType<Parameters<FunctionPlotCommitArm['accept']>[0]>;

/** Consecutive animation frames in which the confirmation and its window keep the same geometry (frames, not time). */
const SETTLED_FRAMES = 3;
/** Animation frames to watch at most before reporting an unsettled window (about five seconds at 60 Hz). */
const SETTLE_FRAME_LIMIT = 300;

/**
 * Before the press, wait until the product has finished placing the plot window: the confirmation's box, the window's box,
 * its scroll offset and the translation written by the window layout stay the same for SETTLED_FRAMES frames. Playwright's
 * own stability check looks at the button's box only.
 */
export async function waitForSettledWindow(confirm: Locator): Promise<void> {
  const unsettled = await confirm.evaluate(async (node, limits) => {
    const dialog = node.closest('dialog');
    if (dialog === null) return 'the confirmation is not in a dialog';
    const snapshot = (): string => {
      const box = node.getBoundingClientRect(), frame = dialog.getBoundingClientRect();
      return JSON.stringify([box.left, box.top, box.width, box.height, frame.left, frame.top, frame.width, frame.height,
        dialog.scrollLeft, dialog.scrollTop, dialog.style.translate]);
    };
    const nextFrame = (): Promise<void> => new Promise(resolve => { requestAnimationFrame(() => { resolve(); }); });
    let previous = snapshot(), unchanged = 0;
    for (let step = 0; step < limits.limit; step += 1) {
      await nextFrame();
      const current = snapshot();
      unchanged = current === previous ? unchanged + 1 : 0;
      if (unchanged >= limits.settled) return null;
      previous = current;
    }
    return previous;
  }, { settled: SETTLED_FRAMES, limit: SETTLE_FRAME_LIMIT });
  if (unsettled !== null) throw new Error(`確定の前に窓の配置が落ち着かなかった: ${unsettled}`);
}

/**
 * Right after the press: the trusted click reached the armed confirmation. A click that landed elsewhere cannot enter the
 * product's commit, so fail now with the observation instead of waiting out the recompute limit.
 */
export function expectClickReachedButton(observation: CommitObservation | null): void {
  const click = observation?.points.find(point => point.phase === 'click');
  if (click?.onButton === true) return;
  throw new Error(`確定の押下が釦に届かなかった（click が釦の外）: ${JSON.stringify(observation?.points ?? [])}`);
}
