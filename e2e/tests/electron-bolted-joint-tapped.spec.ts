import { createElectronAppFixture } from './electronAppFixture.js';
import { useSimplifiedPlacementThreads } from './placementThreadSettingFlow.js';
import { registerBoltedJointTappedTests } from './boltedJointTappedFlow.js';

const { test, applicationFor } = createElectronAppFixture(useSimplifiedPlacementThreads);

registerBoltedJointTappedTests(test, (page) => applicationFor(page));
