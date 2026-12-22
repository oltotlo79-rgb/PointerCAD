/** スケッチの基準縁を接線面へ剛体配置する。半径・径数角・スプラインの方式を保持する。 */
import { exceedsMagnitude } from '../numericTolerance.js';
import type { SketchFaceRef } from '../part/featureReferences.js';
import { curveSamplePoints } from '../sketch/curvePlaneSamples.js';
import { fitPlaneNormal } from '../sketch/resolveSketch.js';
import type { ResolvedCurve, ResolvedFace } from '../sketch/types.js';
import { crossVec3, distanceVec3, normalizeVec3, subVec3 } from '../sketch/vec3.js';
import { sheetPanelId } from './featureInputs.js';
import { flangeEndFrame, sheetBoundaryEdges, type SheetBoundaryEdge, type RectangularFlangeGeometry, type SheetGeometryResult, type SheetPanelGeometry, type SheetTangentFrame } from './panelGeometry.js';
import type { SheetFlangeProfile } from './types.js';
import { rigidSheetCurve } from './rigidCurve.js';
import { sheetPlanFailure } from './sheetPlanFailure.js';

/** 作成画面も保存した基準縁と同じ識別方法で候補を表示する。 */
export function sheetFlangeProfileEdges(face: ResolvedFace): SheetGeometryResult<readonly SheetBoundaryEdge[]> {
  if ((face.holes?.length ?? 0) > 0) return sheetPlanFailure('sheetMetal.flangeOuterWithHoles');
  const normal = fitPlaneNormal(face.curves.flatMap(curveSamplePoints));
  if (normal === null || !normal.every(Number.isFinite))
    return sheetPlanFailure('sheetMetal.flangeClosedProfile');
  return sheetBoundaryEdges({ id: face.featureId, normal, outer: face.curves, holes: [] });
}

export function profileFlangePanel(featureId: string, boundaryId: string, profile: SheetFlangeProfile,
  face: (reference: SketchFaceRef) => ResolvedFace | undefined, frame: SheetTangentFrame,
  width: number, thickness: number, radius: number, angle: number): SheetGeometryResult<RectangularFlangeGeometry> {
  const outer = face(profile.face);
  if (outer === undefined) return sheetPlanFailure('sheetMetal.flangeMissingProfile');
  if ((outer.holes?.length ?? 0) > 0) return sheetPlanFailure('sheetMetal.flangeOuterWithHoles');
  const normal = fitPlaneNormal(outer.curves.flatMap(curveSamplePoints));
  if (normal === null || !normal.every(Number.isFinite)) return sheetPlanFailure('sheetMetal.flangeClosedProfile');
  const holes: (readonly ResolvedCurve[])[] = [];
  for (const reference of profile.holes) {
    const hole = face(reference);
    if (hole === undefined) return sheetPlanFailure('sheetMetal.flangeMissingHole');
    if ((hole.holes?.length ?? 0) > 0) return sheetPlanFailure('sheetMetal.flangeNestedHole');
    holes.push(hole.curves);
  }
  const sourcePanel: SheetPanelGeometry = { id: outer.featureId, normal, outer: outer.curves, holes };
  const edges = sheetBoundaryEdges(sourcePanel); if (!edges.ok) return edges;
  const baseline = edges.value.find((edge) => edge.id === profile.baselineId);
  if (baseline === undefined) return sheetPlanFailure('sheetMetal.flangeBaseline');
  if (!Number.isFinite(width) || width <= 1e-7 || exceedsMagnitude(distanceVec3(baseline.from, baseline.to) - width, 1e-7))
    return sheetPlanFailure('sheetMetal.flangeBaselineWidth');
  const xAxis = normalizeVec3(subVec3(baseline.to, baseline.from));
  const source: SheetTangentFrame = { origin: baseline.from, xAxis, yAxis: crossVec3(normal, xAxis), normal };
  const end = flangeEndFrame(frame, thickness, radius, angle); if (!end.ok) return end;
  const mappedOuter = outer.curves.map((curve) => rigidSheetCurve(curve, source, end.value));
  const mappedHoles = holes.map((loop) => loop.map((curve) => rigidSheetCurve(curve, source, end.value)));
  if (![...mappedOuter, ...mappedHoles.flat()].flatMap(curveSamplePoints).flat().every(Number.isFinite))
    return sheetPlanFailure('sheetMetal.flangeCoordinateRange');
  return { ok: true, value: { panel: { id: sheetPanelId(featureId, boundaryId), normal: end.value.normal, outer: mappedOuter, holes: mappedHoles },
    tangentFrame: frame, endFrame: end.value, width } };
}
