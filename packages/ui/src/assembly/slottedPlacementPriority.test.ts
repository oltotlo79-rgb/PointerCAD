import { describe, expect, it } from 'vitest';

import { seatOnPlacedSlottedMembers } from './slottedPlacementPriority.js';

type Host = Parameters<typeof seatOnPlacedSlottedMembers>[1][number];
const existing: Host = {
  componentId: 'component-1',
  start: [0, 0, 0],
  end: [0, 0, 120],
  xAxis: [1, 0, 0],
  yAxis: [0, 1, 0],
  bounds: { minX: -20, maxX: 20, minY: -30, maxY: 30 },
  slotLines: [],
  slotSpec: { width: 8, positionSimplified: false },
};

describe('seatOnPlacedSlottedMembers', () => {
  it('seats the new perpendicular end on the previously placed face in either draw direction', () => {
    expect(seatOnPlacedSlottedMembers({ start: [0, 0, 40], end: [100, 0, 40] }, [existing], 7, 4)).toEqual({
      startSeated: true, endSeated: false, startExtension: -20, endExtension: 4,
    });
    expect(seatOnPlacedSlottedMembers({ start: [0, 100, 40], end: [0, 0, 40] }, [existing], 7, 4)).toEqual({
      startSeated: false, endSeated: true, startExtension: 7, endExtension: -30,
    });
    expect(seatOnPlacedSlottedMembers({ start: [0, 0, 140], end: [100, 0, 140] }, [existing], 7, 4)).toEqual({
      startSeated: false, endSeated: false, startExtension: 7, endExtension: 4,
    });
  });
});
