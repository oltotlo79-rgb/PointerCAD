import { expect, type Locator } from '@playwright/test';
import { uiMessage } from './uiMessages.js';

const AXES = ['x', 'y', 'z'] as const;
type PoseAxis = typeof AXES[number];
type PoseField = 'position' | 'rotation';

/** Field identity is stable across translated labels, units and live expression output. */
export function placementPoseField(dialog: Locator, field: PoseField, axis: PoseAxis): Locator {
  return dialog.locator(`input[data-placement-pose-field="${field}-${axis}"]`);
}

export async function fillPlacementPosition(dialog: Locator, sources: readonly string[]): Promise<void> {
  for (const [index, axis] of AXES.entries()) {
    const source = sources[index];
    if (source !== undefined && source !== '') await placementPoseField(dialog, 'position', axis).fill(source);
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
