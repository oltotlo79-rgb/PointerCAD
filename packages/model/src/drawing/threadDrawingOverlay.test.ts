import { describe, expect, it } from 'vitest';
import type { DrawingView } from '@pointercad/drawing';

import type { DrawingDimensionInstance } from './dimensionTarget.js';
import type { DrawingProjectionCurve } from './resolveDrawing.js';
import { drawingThreadOverlay } from './threadDrawingOverlay.js';

const view: DrawingView = { id: 'v', name: 'V', kind: 'front', position: [0, 0], scale: 1,
  direction: [0, 0, 1], xDir: [1, 0, 0], showHidden: true, showCenterLines: false, layerId: 'l' };
const edge = (index: number, depth: number): DrawingDimensionInstance['body']['edges'][number] => ({
  index, curveKind: 'circle', length: 6 * Math.PI, midpoint: [-3, 0, depth],
  start: [3, 0, depth], end: [3, 0, depth], axis: [0, 0, 1], axisOrigin: [0, 0, depth],
  radius: 3, segmentOffset: 0, segmentCount: 0,
});
const arc = (edgeIndex: number, startAngle: number, endAngle: number): DrawingProjectionCurve => ({
  provenance: { kind: 'edge', bodyId: 'b', occurrenceId: 'left', edgeIndex, dimensionTarget: true },
  curve: { kind: 'arc', center: [10, 0], radius: 3, startAngle, endAngle },
});
const instance: DrawingDimensionInstance = {
  sourceRef: 's', bodyId: 'b', componentId: 'left',
  placement: { position: [10, 0, 0], rotation: [0, 0, 0, 1] },
  body: { featureId: 'screw', isValid: true, volume: 10, faces: [], edges: [edge(0, 0), edge(1, 10), edge(2, 3)], vertices: [],
    mesh: { positions: new Float32Array(), normals: new Float32Array(), indices: new Uint32Array(), edgePositions: new Float32Array(), triangleCount: 0 },
    threadMarks: [{ origin: [0, 0, 0], direction: [0, 0, 1], majorDiameter: 8, length: 10,
      drawing: { kind: 'internal', minorDiameter: 6 } }] },
};

describe('thread drawing follows actual operation and HLR occurrence', () => {
  it('adds only a three-quarter thin root rim for the directly visible threaded opening', () => {
    const opening = arc(0, 0, 2 * Math.PI);
    expect(drawingThreadOverlay(view, [instance], [opening], []).visible).toEqual([
      { provenance: {}, curve: { kind: 'arc', center: [10, 0], radius: 4, startAngle: Math.PI / 2, endAngle: 2 * Math.PI } },
    ]);
    expect(drawingThreadOverlay(view, [instance], [{ ...opening, provenance: { ...opening.provenance, occurrenceId: 'right' } }], []).visible).toEqual([]);
    expect(drawingThreadOverlay(view, [instance], [], [opening]).visible).toEqual([]);
  });
  it('never joins projected arcs belonging to different native edges or a non-thread depth', () => {
    const upper = arc(0, Math.PI / 2, Math.PI);
    const lower = arc(0, Math.PI, 2 * Math.PI);
    expect(drawingThreadOverlay(view, [instance], [upper, lower], []).visible).toHaveLength(1);
    expect(drawingThreadOverlay(view, [instance], [upper, arc(1, Math.PI, 2 * Math.PI)], []).visible).toEqual([]);
    expect(drawingThreadOverlay(view, [instance], [arc(2, 0, 2 * Math.PI)], []).visible).toEqual([]);
    const near = arc(0, 0, 2 * Math.PI), far = arc(1, 0, 2 * Math.PI);
    const ambiguous = drawingThreadOverlay(view, [instance], [near, far], []);
    expect(ambiguous.visible).toEqual([]);
    expect(ambiguous.omitted).toBe(1);
    expect(drawingThreadOverlay(view, [instance], [near], [far]).visible).toHaveLength(1);
    const reverse: DrawingView = { ...view, direction: [0, 0, -1] };
    expect(drawingThreadOverlay(reverse, [instance], [far], [near]).visible).toHaveLength(1);
    expect(drawingThreadOverlay(reverse, [instance], [far, near], []).omitted).toBe(1);
  });
});
