import { createElectronAppFixture } from './electronAppFixture.js';
import { useSimplifiedPlacementThreads } from './placementThreadSettingFlow.js';
import { registerBoltedJointThroughThreadTests } from './boltedJointThroughThreadFlow.js';

const { test, applicationFor } = createElectronAppFixture(useSimplifiedPlacementThreads);

registerBoltedJointThroughThreadTests(test, (page) => applicationFor(page));
