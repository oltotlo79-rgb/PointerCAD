import { describe, expect, it } from 'vitest';

import { addComponent, createAssemblyDocument, createComponentFor, IDENTITY_PLACEMENT } from '@pointercad/model';
import { commitStandardPartChoice } from './standardPartPicker.js';
import { seatOnPlacedSlottedMembers, steelFlatBarPlacementHosts } from './slottedPlacementPriority.js';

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


it('reads the saved flat bar and locates both real side planes without treating its end as a seat', () => {
  const choice = commitStandardPartChoice('structuralSection', 'steel:SS400:flatBar:FB 50×6', '120');
  expect(choice.ok).toBe(true);
  if (!choice.ok) return;
  const initial = createAssemblyDocument('Flat bar seating');
  const component = createComponentFor(initial, choice.value.source);
  const document = addComponent(initial, component);
  const hosts = steelFlatBarPlacementHosts(document, new Map([[component.id, IDENTITY_PLACEMENT]]));
  expect(hosts).toHaveLength(1);
  expect(seatOnPlacedSlottedMembers({ start: [25, 3, 40], end: [125, 3, 40] }, hosts, 0, 0))
    .toMatchObject({ startSeated: true, startExtension: -25 });
  expect(seatOnPlacedSlottedMembers({ start: [25, 3, 40], end: [25, 103, 40] }, hosts, 0, 0))
    .toMatchObject({ startSeated: true, startExtension: -3 });
  expect(seatOnPlacedSlottedMembers({ start: [25, 3, 120], end: [25, 103, 120] }, hosts, 0, 0))
    .toMatchObject({ startSeated: false, startExtension: 0 });
});
