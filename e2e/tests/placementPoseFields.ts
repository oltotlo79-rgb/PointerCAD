import { expect, type Locator } from '@playwright/test';
import { uiMessage } from './uiMessages.js';

const AXES = ['x', 'y', 'z'] as const;
type PoseAxis = typeof AXES[number];
type PoseField = 'position' | 'rotation';

/** Field identity is stable across translated labels, units and live expression output. */
export function placementPoseField(dialog: Locator, field: PoseField, axis: PoseAxis): Locator {
  return dialog.locator(`input[data-placement-pose-field="${field}-${axis}"]`);
}

/** 位置か角度の欄の X・Y・Z へ順に式を打つ。空の式の欄は触らない。 */
async function fillPlacementPose(dialog: Locator, field: PoseField, sources: readonly string[]): Promise<void> {
  for (const [index, axis] of AXES.entries()) {
    const source = sources[index];
    if (source !== undefined && source !== '') await placementPoseField(dialog, field, axis).fill(source);
  }
}

export async function fillPlacementPosition(dialog: Locator, sources: readonly string[]): Promise<void> {
  await fillPlacementPose(dialog, 'position', sources);
}

/** 角度の欄(X、Y、Z 軸まわり。°)。置く向きは世界の軸の X、Y、Z の順に掛かる(placementRotation.ts:88-94)。 */
export async function fillPlacementAngles(dialog: Locator, sources: readonly string[]): Promise<void> {
  await fillPlacementPose(dialog, 'rotation', sources);
}

/** 位置の欄の X・Y・Z の文字(3D の画面で押して欄へ入れた点など)。 */
export async function expectPlacementPosition(dialog: Locator, sources: readonly string[]): Promise<void> {
  for (const [index, axis] of AXES.entries()) {
    await expect(placementPoseField(dialog, 'position', axis)).toHaveValue(sources[index] ?? '');
  }
}

export async function expectPlacementPoseLabels(dialog: Locator): Promise<void> {
  for (const axis of AXES) {
    const positionLabel = uiMessage('assembly', `assembly.place.${axis}`);
    const angleLabel = uiMessage('assembly', `assembly.place.rotate${axis.toUpperCase()}`);
    const unit = uiMessage('assembly', 'assembly.place.unit');
    await expect(placementPoseField(dialog, 'position', axis))
      .toHaveAccessibleName(new RegExp(`^${positionLabel} ${unit}(?: =.*)?$`, 'u'));
    await expect(placementPoseField(dialog, 'rotation', axis)).toHaveAccessibleName(`${angleLabel} °`);
  }
}
