import type { OpenCascadeInstance, TopoDS_Wire } from 'opencascade.js/dist/opencascade.full.js';

import type { MeasuredSpringEnd, SpringStepSpec } from '../types.js';
import { createAllocations, type Allocations } from './allocations.js';
import type { OcctShapeHandle } from './makeBox.js';
import { makeHelixEdge } from './makeHelix.js';
import { makeCurveEdge } from './makeSketchEdges.js';
import { sweepSpringWire } from './makeSpring.js';
import { planMeasuredSpringPath, type MeasuredSpringSpine } from './measuredSpringPath.js';
import { scaleVec } from './sketchCorner.js';
import { countSolidShapes } from './solidTopology.js';

export class MeasuredSpringShapeError extends Error {
  constructor(readonly issue: 'coil' | 'firstEnd' | 'secondEnd' | 'wire' | 'notSingleSolid') {
    super(issue);
  }
}

function fullSpringWire(oc: OpenCascadeInstance, spine: MeasuredSpringSpine, keep: Allocations['keep']): TopoDS_Wire {
  const maker = keep(new oc.BRepBuilderAPI_MakeWire_1());
  for (const curve of [...spine.first.edges].reverse()) {
    const handle = keep(makeCurveEdge(oc, curve));
    handle.edge.Reverse();
    maker.Add_1(handle.edge);
    if (!maker.IsDone()) throw new MeasuredSpringShapeError('wire');
  }
  maker.Add_1(makeHelixEdge(oc, spine.coil, keep));
  if (!maker.IsDone()) throw new MeasuredSpringShapeError('wire');
  for (const curve of spine.second.edges) {
    const handle = keep(makeCurveEdge(oc, curve));
    maker.Add_1(handle.edge);
    if (!maker.IsDone()) throw new MeasuredSpringShapeError('wire');
  }
  return keep(maker.Wire());
}

/** Produce one wire sweep. The caller supplies authored endpoint dimensions and owns the returned shape. */
export function makeMeasuredSpring(oc: OpenCascadeInstance, spec: SpringStepSpec,
  first: MeasuredSpringEnd, second: MeasuredSpringEnd): OcctShapeHandle {
  const planned = planMeasuredSpringPath(spec, first, second);
  if (!planned.ok) throw new MeasuredSpringShapeError(planned.issue);
  const { keep, release } = createAllocations();
  try {
    const { spine } = planned;
    const terminal = spine.first.terminal;
    const wire = fullSpringWire(oc, spine, keep);
    const frame = { point: terminal.point, tangent: scaleVec(terminal.tangent, -1) };
    const shape = sweepSpringWire(oc, wire, frame, spine.wireDiameter, keep);
    if (countSolidShapes(oc, shape, 2) !== 1) throw new MeasuredSpringShapeError('notSingleSolid');
    return { shape, delete: release };
  } catch (error) {
    release();
    throw error;
  }
}
