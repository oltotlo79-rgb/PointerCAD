import { isCurvePatternAttachmentId } from '../geometry/subShapeOriginValidation.js';
import { isFreeWorkPlaneId, WORK_PLANE_IDS } from '../sketch/planeMath.js';
import type { SketchDocument, SketchFeature } from '../sketch/types.js';
import type { CurvePatternPlacement, PartDocument, SolidFeature } from './types.js';

/** Only a single independently authored curve on an actual plane is a valid path. */
export function isPlanarCurvePatternFeature(feature: SketchFeature): boolean {
  return !isFreeWorkPlaneId(feature.planeId)
    && (feature.kind === 'line' || feature.kind === 'arc' || feature.kind === 'ellipse' || feature.kind === 'spline');
}

/** Do not fall back to a similarly named curve or the first owner of a duplicated ID. */
export function curvePatternPathFeature(sketches: readonly SketchDocument[], path: CurvePatternPlacement['path']): SketchFeature | null {
  if (path.unavailable === true || typeof path.sketchId !== 'string' || path.sketchId.trim().length === 0
    || (path.attachmentId !== undefined && !isCurvePatternAttachmentId(path.attachmentId))
    || !Array.isArray(path.curveIds) || path.curveIds.length !== 1) return null;
  const [curveId] = path.curveIds;
  if (typeof curveId !== 'string' || curveId.trim().length === 0) return null;
  const owners = sketches.filter((sketch) => sketch.id === path.sketchId);
  if (owners.length !== 1) return null;
  const candidates = owners[0].features.filter((feature) => feature.id === curveId);
  const [feature] = candidates;
  return candidates.length === 1 && feature !== undefined && isPlanarCurvePatternFeature(feature) ? feature : null;
}

/** Built-in planes and the uniquely identified authored planes can host a curve pattern. */
export function curvePatternWorkPlaneIds(references: PartDocument['references']): ReadonlySet<string> {
  const builtIn = new Set<string>(WORK_PLANE_IDS);
  const authored = new Set<string>();
  const seen = new Set<string>();
  for (const reference of references) {
    if (seen.has(reference.id)) authored.delete(reference.id);
    else if (reference.kind === 'referencePlane') authored.add(reference.id);
    seen.add(reference.id);
  }
  return new Set([...builtIn, ...authored]);
}

/** Keep missing curve and plane attachments unavailable even if their IDs are reused. */
export function retainUnavailableCurvePatternPaths(document: PartDocument, sketches = document.sketches,
  changedSketchId?: string, references = document.references): PartDocument {
  let solids: SolidFeature[] | undefined;
  let beforePlanes: ReadonlySet<string> | undefined;
  let afterPlanes: ReadonlySet<string> | undefined;
  const planeContinues = (before: string, after: string): boolean => {
    if (before !== after) return false;
    beforePlanes ??= curvePatternWorkPlaneIds(document.references);
    afterPlanes ??= references === document.references ? beforePlanes : curvePatternWorkPlaneIds(references);
    return beforePlanes.has(before) && afterPlanes.has(after);
  };
  for (const [index, feature] of document.solids.entries()) {
    if (feature.kind !== 'pattern' || feature.placement.kind !== 'curve') continue;
    const { path } = feature.placement;
    if (path.unavailable === true || (changedSketchId !== undefined && changedSketchId !== path.sketchId)) continue;
    const previous = curvePatternPathFeature(document.sketches, path);
    const next = sketches === document.sketches ? previous : curvePatternPathFeature(sketches, path);
    if (previous !== null && next !== null && previous.kind === next.kind
      && planeContinues(previous.planeId, next.planeId)) continue;
    solids ??= [...document.solids];
    solids[index] = { ...feature, placement: { ...feature.placement, path: { ...path, unavailable: true } } };
  }
  return solids === undefined ? document : { ...document, solids };
}
