import { test } from './floatingViewportObservation.js';
import { registerStandardPartFavoriteTests } from './standardPartFavoritesFlow.js';
import { registerStandardPartSearchTests } from './standardPartSearchFlow.js';

registerStandardPartSearchTests(test);
registerStandardPartFavoriteTests(test);
