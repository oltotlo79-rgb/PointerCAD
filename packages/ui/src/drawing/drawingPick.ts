import { dotVec3 as dot } from '@pointercad/model/vec3';
import { belowMagnitude, magnitudeAtLeast, createSubShapeReference, crossVec2, drawingDimensionContext } from '@pointercad/model';
import { drawingRegionContainsPoint, drawingViewBasis, type DimensionTarget, type DrawingDocument, type Point2, type Vector3 } from '@pointercad/drawing';
import { applyPlacementToPoint, drawingTargetFromProjection, resolveDimensionTarget, resolvedDimensionView, unfoldDrawingPick, drawingSectionRetainsPoint,
  type DrawingSourceResolution, type ResolvedDrawingCurve, type ResolvedDrawingView } from '@pointercad/model';

function distanceToSegment(point: Point2, a: Point2, b: Point2): number {
  const x = b[0] - a[0], y = b[1] - a[1], denominator = x * x + y * y;
  const along = denominator === 0 ? 0 : Math.max(0, Math.min(1, ((point[0] - a[0]) * x + (point[1] - a[1]) * y) / denominator));
  return Math.hypot(point[0] - a[0] - along * x, point[1] - a[1] - along * y);
}
export function distanceToDrawingCurve(point: Point2, curve: ResolvedDrawingCurve): number {
  if (curve.kind === 'segment') return distanceToSegment(point, curve.from, curve.to);
  if (curve.kind === 'polyline') {
    let distance = Infinity;
    for (let i = 1; i < curve.points.length; i++) distance = Math.min(distance, distanceToSegment(point, curve.points[i - 1], curve.points[i]));
    if (curve.closed && curve.points.length > 1) distance = Math.min(distance, distanceToSegment(point, curve.points[curve.points.length - 1], curve.points[0]));
    return distance;
  }
  const sweep = curve.endAngle - curve.startAngle;
  const turn = Math.PI * 2;
  const angle = Math.atan2(point[1] - curve.center[1], point[0] - curve.center[0]);
  const along = ((sweep < 0 ? curve.startAngle - angle : angle - curve.startAngle) % turn + turn) % turn;
  if (magnitudeAtLeast(sweep, turn - 1e-9) || magnitudeAtLeast(sweep, along)) return Math.abs(Math.hypot(point[0] - curve.center[0], point[1] - curve.center[1]) - curve.radius);
  return Math.min(...[curve.startAngle, curve.endAngle].map((end) => Math.hypot(point[0] - curve.center[0] - curve.radius * Math.cos(end), point[1] - curve.center[1] - curve.radius * Math.sin(end))));
}

/** 表示した線の由来を優先し、見えない頂点・由来不明の輪郭へ寸法を付けない。 */
export function pickDrawingGeometry(document: DrawingDocument, source: DrawingSourceResolution, views: readonly ResolvedDrawingView[],
  point: Point2, toleranceMm: number, annotation = false): DimensionTarget | null {
  const instances = source.dimensionInstances ?? [];
  const context = drawingDimensionContext(source);
  let nearest: DimensionTarget | null = null, distance = toleranceMm;
  let vertexTarget: DimensionTarget | null = null, vertexDistance = toleranceMm * 0.65;
  for (const view of views) {
    const drawingView = document.views.find((item) => item.id === view.viewId);
    if (drawingView === undefined || document.layers.find((layer) => layer.id === drawingView.layerId)?.visible !== true) continue;
    for (const item of view.visible) {
      const candidateDistance = distanceToDrawingCurve(point, item.curve);
      if (candidateDistance > toleranceMm) continue;
      const target = drawingTargetFromProjection(item, view.viewId, document.source.sourceRef, instances, annotation);
      if (target === null || target.kind !== 'subShape') continue;
      if (candidateDistance < distance) { nearest = target; distance = candidateDistance; }
      if (annotation) continue;
      const matching = instances.filter((entry) => entry.sourceRef === target.sourceRef
        && entry.body.featureId === target.ref.bodyFeatureId && entry.componentId === target.componentId);
      const instance = matching.length === 1 ? matching[0] : undefined;
      const edge = instance?.body.edges.find((entry) => entry.index === target.ref.index);
      if (instance === undefined || edge === undefined || edge.curveKind !== 'line') continue;
      for (const vertex of instance.body.vertices) {
        if (![edge.start, edge.end].some((end) => Math.hypot(...end.map((value, axis) => value - vertex.position[axis])) < 1e-7)) continue;
        const ref = instance.body.origins?.state === 'tracked' ? createSubShapeReference(instance.body, 'vertex', vertex.index)
          : { bodyFeatureId: instance.body.featureId, index: vertex.index, fingerprint: { kind: 'vertex' as const, position: vertex.position } };
        if (ref === null) continue;
        const candidate: DimensionTarget = { ...target, ref };
        const resolved = resolveDimensionTarget(candidate, document, context);
        if (resolved?.kind !== 'point' || distanceToDrawingCurve(resolved.paperPoint, item.curve) > 1e-7) continue;
        const currentDistance = Math.hypot(point[0] - resolved.paperPoint[0], point[1] - resolved.paperPoint[1]);
        if (currentDistance < vertexDistance) { vertexTarget = candidate; vertexDistance = currentDistance; }
      }
    }
  }
  return vertexTarget ?? nearest ?? pickDrawingFace(document, source, views, point, annotation);
}

/** 実メッシュの三角形を紙面へ写し、視線の手前の面を選ぶ。輪郭の矩形で穴を埋めない。 */
export function pickDrawingFace(document: DrawingDocument, source: DrawingSourceResolution, views: readonly ResolvedDrawingView[],
  point: Point2, requireFrontReference = false): DimensionTarget | null {
  const context = drawingDimensionContext(source);
  for (const projected of views) {
    const view = resolvedDimensionView(projected.viewId, document, context);
    if (view === undefined || document.layers.find((layer) => layer.id === view.layerId)?.visible !== true) continue;
    const basis = drawingViewBasis({ normal: view.direction, xDir: view.xDir });
    if (basis === null) continue;
    const hit = unfoldDrawingPick(point, projected.viewId, document, context); if (hit === null) continue;
    const frame = source.viewFrames?.get(projected.viewId), center = frame?.modelCenter ?? source.center;
    const scale = view.scale ?? document.sheet.scale;
    let nearest: DimensionTarget | null = null, depth = Infinity, hitFrontFace = false;
    const originCoordinate = (axis: number): number => center[axis]
      + (hit[0] - view.position[0]) / scale * basis.x[axis] + (hit[1] - view.position[1]) / scale * basis.y[axis];
    const origin: Vector3 = [originCoordinate(0), originCoordinate(1), originCoordinate(2)];
    for (const area of projected.cuttingAreas ?? []) {
      if (!area.loops.reduce((inside, loop) => inside !== drawingRegionContainsPoint(hit, { kind: 'polygon', points: loop }), false)) continue;
      const denominator = dot(view.direction, area.normal);
      if (belowMagnitude(denominator, 1e-9)) continue;
      const relative: Vector3 = [area.point[0] - origin[0], area.point[1] - origin[1], area.point[2] - origin[2]];
      depth = Math.min(depth, dot(relative, area.normal) / denominator);
    }
    const instances = source.dimensionInstances ?? [];
    for (const instance of instances) {
      if (instance.sourceRef !== document.source.sourceRef) continue;
      if (instances.filter((other) => other.sourceRef === instance.sourceRef
        && other.body.featureId === instance.body.featureId && other.componentId === instance.componentId).length !== 1) continue;
      const mesh = instance.body.mesh;
      const vertices: { readonly point: Point2; readonly depth: number; readonly world: Vector3 }[] = [];
      for (let offset = 0; offset < mesh.positions.length; offset += 3) {
        const world = applyPlacementToPoint(instance.placement, [mesh.positions[offset], mesh.positions[offset + 1], mesh.positions[offset + 2]]);
        const relative: Vector3 = [world[0] - center[0], world[1] - center[1], world[2] - center[2]];
        vertices.push({ point: [view.position[0] + dot(relative, basis.x) * scale, view.position[1] + dot(relative, basis.y) * scale], depth: dot(relative, view.direction), world });
      }
      for (const face of instance.body.faces) {
        for (let triangle = face.triangleOffset; triangle < face.triangleOffset + face.triangleCount; triangle++) {
          const a = vertices[mesh.indices[triangle * 3]], b = vertices[mesh.indices[triangle * 3 + 1]], c = vertices[mesh.indices[triangle * 3 + 2]];
          if (a === undefined || b === undefined || c === undefined) continue;
          const cross = (x: Point2, y: Point2, z: Point2): number => crossVec2([y[0] - x[0], y[1] - x[1]], [z[0] - x[0], z[1] - x[1]]);
          const area = cross(a.point, b.point, c.point);
          if (belowMagnitude(area, 1e-10)) continue;
          const u = cross(hit, b.point, c.point) / area, v = cross(hit, c.point, a.point) / area, w = 1 - u - v;
          if (Math.min(u, v, w) < -1e-9) continue;
          const currentDepth = u * a.depth + v * b.depth + w * c.depth;
          // Keep the first valid reference at the same depth. A tied physical surface can
          // supply a reference for an unbindable foreground, but a farther surface cannot.
          const missingReferenceAtSameDepth = requireFrontReference && hitFrontFace && nearest === null && currentDepth === depth;
          if (currentDepth >= depth && !missingReferenceAtSameDepth) continue;
          const coordinate = (axis: number): number => u * a.world[axis] + v * b.world[axis] + w * c.world[axis];
          const world: Vector3 = [coordinate(0), coordinate(1), coordinate(2)];
          if (!drawingSectionRetainsPoint(world, frame?.section)) continue;
          const ref = instance.body.origins?.state === 'tracked' ? createSubShapeReference(instance.body, 'face', face.index)
            : { bodyFeatureId: instance.body.featureId, index: face.index, fingerprint: { kind: 'face' as const, surfaceKind: face.surfaceKind,
              area: face.area, position: face.centroid, axis: face.axis, radius: face.radius } };
          if (ref === null && !requireFrontReference) continue;
          // Annotation ownership belongs to the physical front face even when that face cannot issue a reference.
          // An unbindable foreground can obscure a valid hole or other feature farther along the same ray.
          hitFrontFace = true;
          depth = currentDepth;
          nearest = ref === null ? null : { kind: 'subShape', viewId: view.id, sourceRef: instance.sourceRef,
            ...(instance.componentId === undefined ? {} : { componentId: instance.componentId }),
            ref };
        }
      }
    }
    if (hitFrontFace) return nearest;
  }
  return null;
}
