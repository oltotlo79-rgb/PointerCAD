import { lengthVec3, SKETCH_TOLERANCE_MM, subVec3, type ConstraintTarget, type ResolvedSketch } from '@pointercad/model';
import { CONSTRAINT_PICK_RADIUS_PIXELS, openSplineEndpointVertices, sketchVertices, vertexAt } from '../sketch/constraintPicking.js';
import { pickSketchElement } from '../sketch/pickMath.js';
import type { ProjectToScreen } from '../sketch/snapMath.js';

/** Visible shared points own a drag even when several line endpoints overlap them. */
export function pickSketchDragTarget(
  resolved: ResolvedSketch,
  project: ProjectToScreen,
  pointer: readonly [number, number],
): ConstraintTarget | null {
  const picked = pickSketchElement(resolved, project, pointer, CONSTRAINT_PICK_RADIUS_PIXELS);
  if (picked?.kind === 'point') return { kind: 'point', pointId: picked.elementId };
  const splineEndpoints = openSplineEndpointVertices(resolved);
  let vertex = vertexAt(resolved, project, pointer, CONSTRAINT_PICK_RADIUS_PIXELS,
    [...sketchVertices(resolved), ...splineEndpoints]);
  if (vertex !== null && vertex.vertex !== 'center'
      && resolved.arcs.some((arc) => arc.featureId === vertex?.featureId)) {
    // At a solved G2 join, the coincident arc end is derived and cannot own a drag.
    const arcEndpoint = vertex.position;
    vertex = vertexAt(resolved, project, pointer, CONSTRAINT_PICK_RADIUS_PIXELS, splineEndpoints.filter(
      (endpoint) => lengthVec3(subVec3(endpoint.position, arcEndpoint)) <= SKETCH_TOLERANCE_MM)) ?? vertex;
  }
  return vertex === null ? null : { kind: 'vertex', featureId: vertex.featureId, vertex: vertex.vertex };
}
