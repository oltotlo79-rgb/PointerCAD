import { describe, expect, it } from 'vitest';

import { applyPlacementToPoint } from './placementMath.js';
import { WORKER_COLORS, workerMeshes } from './workerGeometry.js';
import { neutralWorkerPose, workerSegmentPlacements, WORKER_HEIGHTS_MM, type WorkerPose } from './workerPose.js';

describe('作業員の局所姿勢', () => {
  it('身長は両端を含む 21 通りで、直立時はヘルメットの天端まで指定の高さになる', () => {
    expect(WORKER_HEIGHTS_MM).toHaveLength(21);
    expect(WORKER_HEIGHTS_MM.at(0)).toBe(1000);
    expect(WORKER_HEIGHTS_MM.at(-1)).toBe(2000);
    expect(workerSegmentPlacements(neutralWorkerPose(1010))).toBeNull();
    for (const height of [1000, 1700, 2000]) {
      const placement = workerSegmentPlacements(neutralWorkerPose(height))?.get('neck');
      if (placement === undefined) throw new Error('Missing neck');
      const helmet = workerMeshes(height).find(({ surface }) => surface === 'helmet');
      if (helmet === undefined) throw new Error('Missing helmet');
      const top = Math.max(...helmet.mesh.positions.filter((_value, index) => index % 3 === 2));
      expect(applyPlacementToPoint(placement, [0, 0, top])[2]).toBeCloseTo(height, 4);
      expect(workerMeshes(height).find(({ surface }) => surface === 'jacket')?.color).toBe('#2463a3');
    }
  });

  it('左肩と上半身の編集はそれぞれの下流だけに届き、腰を支点に下半身は独立して動く', () => {
    const neutral = neutralWorkerPose();
    const base = workerSegmentPlacements(neutral);
    const shoulder: WorkerPose = { ...neutral, joints: { ...neutral.joints, leftShoulder: [Math.PI / 2, 0, 0] } };
    const arm = workerSegmentPlacements(shoulder);
    expect(arm?.get('leftWrist')?.position).not.toEqual(base?.get('leftWrist')?.position);
    expect(arm?.get('rightWrist')).toEqual(base?.get('rightWrist'));
    const upper = workerSegmentPlacements({ ...neutral, upperBody: { bend: Math.PI / 4, twist: Math.PI / 3 } });
    expect(upper?.get('neck')).not.toEqual(base?.get('neck'));
    expect(upper?.get('leftAnkle')).toEqual(base?.get('leftAnkle'));
    const lower = workerSegmentPlacements({ ...neutral, lowerBody: { bend: Math.PI / 4, twist: -Math.PI / 3 } });
    expect(lower?.get('leftAnkle')).not.toEqual(base?.get('leftAnkle'));
    expect(lower?.get('neck')).toEqual(base?.get('neck'));
  });
});

describe('作業員の色', () => {
  it('上着の色は青の色相(195〜255°)にある', () => {
    // '#rrggbb' の色相(度)。シアンが 180°、青が 240°、紫が 270° 付近なので、その間の 195〜255° を青とする。
    const hueDegrees = (hex: string): number => {
      const [r, g, b] = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
      const max = Math.max(r, g, b), chroma = max - Math.min(r, g, b);
      const sector = max === r ? (g - b) / chroma : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
      return (60 * sector + 360) % 360;
    };
    expect(WORKER_COLORS.jacket).toMatch(/^#[0-9a-f]{6}$/iu);
    expect(hueDegrees(WORKER_COLORS.jacket)).toBeGreaterThanOrEqual(195);
    expect(hueDegrees(WORKER_COLORS.jacket)).toBeLessThanOrEqual(255);
  });
});
