import { test } from '@playwright/test';
import { registerFilletWeldAcceptTests } from './filletWeldAcceptFlow.js';
import { registerFilletWeldTests } from './filletWeldFlow.js';
import { registerWeldMeshReplacementTests } from './weldMeshReplacementFlow.js';

registerFilletWeldTests(test);
registerFilletWeldAcceptTests(test);

registerWeldMeshReplacementTests(test);
