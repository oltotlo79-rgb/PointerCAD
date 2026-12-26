/** 画面に見えている、部分組立の中だけの動きの配置。店の駆動(assemblyOccurrenceDriveSlice)と、見える枠(shownJointFrames)の両方が読む。 */
import type { RigidPlacement } from '@pointercad/model';

import type { AppState } from '../store/appState.js';

/** 中の動きの配置を引くための店の欄。 */
export type OccurrenceMotionState = Pick<AppState, 'assembly' | 'assemblyView' | 'assemblyOccurrenceDrives'>;

/** Child placements of every current occurrence drive, keyed like flattenAssemblyGeometry's occurrence paths (JSON). */
export function shownOccurrencePlacements(state: OccurrenceMotionState): ReadonlyMap<string, ReadonlyMap<string, RigidPlacement>> {
  const shown = new Map<string, ReadonlyMap<string, RigidPlacement>>();
  for (const [key, entry] of state.assemblyOccurrenceDrives) {
    if (entry.document === state.assembly && entry.view === state.assemblyView) shown.set(key, entry.placements);
  }
  return shown;
}
