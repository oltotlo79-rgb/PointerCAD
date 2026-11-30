import { test } from '@playwright/test';
import { registerFrameJointSwapStretchTests } from './frameJointSwapStretchFlow.js';
import { registerMemberStretchOutlineTests } from './memberStretchOutlineFlow.js';

registerFrameJointSwapStretchTests(test);
registerMemberStretchOutlineTests(test);
