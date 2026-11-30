import { test } from '@playwright/test';
import { registerComponentRotationTests } from './componentRotationFlow.js';
import { registerDimensionMoveTests } from './dimensionMoveFlow.js';

registerDimensionMoveTests(test);
registerComponentRotationTests(test);
