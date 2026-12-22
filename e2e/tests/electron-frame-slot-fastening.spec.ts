import { createElectronAppFixture } from './electronAppFixture.js';
import { useSimplifiedPlacementThreads } from './placementThreadSettingFlow.js';
import { registerFrameSlotFasteningTests } from './frameSlotFasteningFlow.js';

const { test, applicationFor } = createElectronAppFixture(useSimplifiedPlacementThreads);

registerFrameSlotFasteningTests(test, (page) => applicationFor(page));
