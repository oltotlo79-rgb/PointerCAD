import { test } from '@playwright/test';
import { registerStandardPartFavoriteTests } from './standardPartFavoritesFlow.js';
import { registerStandardPartSearchTests } from './standardPartSearchFlow.js';

registerStandardPartSearchTests(test);
registerStandardPartFavoriteTests(test);
