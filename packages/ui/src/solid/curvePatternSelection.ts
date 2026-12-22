import {
  curvePatternPathFeature,
  curvePatternWorkPlaneIds,
  findSolid,
  isPlanarCurvePatternFeature,
  isPatternSource,
  liveBodyIds,
  type CurvePatternPlacement,
  type PartDocument,
  type SolidFeature,
} from '@pointercad/model';
import type { SolidInputCommit } from '../sketch/numericInput.js';
import { findSketchFeatureAt, type SketchFeatureLocation } from './sketchRefs.js';
import { selectedBodyIds } from './subShapeSelection.js';

type CurvePatternSelection =
  | { readonly ok: true; readonly path: CurvePatternPlacement['path'] }
  | { readonly ok: false; readonly reason: 'missing' | 'ambiguous' };

/** Readiness and submission use the same selection; a second distinct curve is ambiguous. */
function selectedCurvePatternPath(document: PartDocument, selection: readonly string[]): CurvePatternSelection {
  let found: SketchFeatureLocation | undefined;
  const planes = curvePatternWorkPlaneIds(document.references);
  for (const id of selection) {
    const candidate = findSketchFeatureAt(document, id);
    if (candidate === undefined || candidate.sketchId !== document.activeSketchId
      || !isPlanarCurvePatternFeature(candidate.feature) || !planes.has(candidate.feature.planeId)) continue;
    if (found !== undefined && (candidate.sketchId !== found.sketchId || candidate.featureId !== found.featureId)) {
      return { ok: false, reason: 'ambiguous' };
    }
    found = candidate;
  }
  if (found === undefined) return { ok: false, reason: 'missing' };
  const path: CurvePatternPlacement['path'] = { sketchId: found.sketchId, curveIds: [found.featureId] };
  return curvePatternPathFeature(document.sketches, path) === found.feature
    ? { ok: true, path } : { ok: false, reason: 'ambiguous' };
}

export function curvePatternPathValue(path: CurvePatternPlacement['path']): string {
  return path.unavailable === true ? JSON.stringify([null, path.sketchId, ...path.curveIds])
    : JSON.stringify([path.sketchId, ...path.curveIds]);
}

function duplicateIds(items: readonly { readonly id: string }[]): ReadonlySet<string> {
  const seen = new Set<string>(), duplicates = new Set<string>();
  for (const { id } of items) {
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);
  }
  return duplicates;
}

export function curvePatternPathCandidates(document: PartDocument) {
  const unavailable = duplicateIds(document.sketches);
  const planes = curvePatternWorkPlaneIds(document.references);
  return document.sketches.flatMap((sketch) => {
    if (unavailable.has(sketch.id) || sketch.id.trim().length === 0) return [];
    const duplicates = duplicateIds(sketch.features);
    return sketch.features.filter((feature) => feature.id.trim().length > 0 && !duplicates.has(feature.id)
      && isPlanarCurvePatternFeature(feature) && planes.has(feature.planeId)).map((feature) => {
      const path: CurvePatternPlacement['path'] = { sketchId: sketch.id, curveIds: [feature.id] };
      return { value: curvePatternPathValue(path), label: `${sketch.name} / ${feature.name}`, path };
    });
  });
}

interface CurvePatternOwner {
  readonly documentKey: string;
  readonly document: PartDocument;
}

export interface CurvePatternDraft {
  readonly documentKey: string;
  readonly partId: string;
  readonly source: SolidFeature;
}

type CurvePatternFields = Omit<CurvePatternPlacement, 'kind' | 'path'>;

/** Reuse the standard expression result. Switching modes submits only the visible number. */
export function curvePatternFields(commit: SolidInputCommit): CurvePatternFields | null {
  const distribution = commit.shapeChoices?.curvePatternDistribution;
  const orientation = commit.shapeChoices?.curvePatternOrientation;
  if (orientation !== 'fixed' && orientation !== 'tangent') return null;
  const { curvePatternCount: count, curvePatternPitch: pitch } = commit.values;
  const reverse = commit.flags.curvePatternReverse === true;
  if (distribution === 'count' && count !== undefined) return { distribution: { kind: 'count', count }, reverse, orientation };
  if (distribution === 'pitch' && pitch !== undefined) return { distribution: { kind: 'pitch', pitch }, reverse, orientation };
  return null;
}

/** Capture the original before entering sketch-curve picking, which replaces the viewport selection. */
export function beginCurvePatternDraft(owner: CurvePatternOwner, selection: readonly string[]): CurvePatternDraft | null {
  const { document, documentKey } = owner;
  const [sourceId, another] = selectedBodyIds(selection, liveBodyIds(document));
  if (sourceId === undefined || another !== undefined) return null;
  const source = findSolid(document, sourceId);
  if (source === undefined || !isPatternSource(source, document.solids)) return null;
  return { documentKey, partId: document.id, source };
}

type CurvePatternDraftResolution =
  | { readonly ok: true; readonly sourceFeatureId: string; readonly path: CurvePatternPlacement['path']; readonly fields: CurvePatternFields }
  | { readonly ok: false; readonly reason: 'cancelled' | 'input' | 'source' | 'missing' | 'ambiguous' };

/** Both preview and acceptance require the live draft; closing the numeric input discards that draft. */
export function resolveCurvePatternDraft(owner: CurvePatternOwner, draft: CurvePatternDraft | null,
  selection: readonly string[], fields: CurvePatternFields | null): CurvePatternDraftResolution {
  if (draft === null) return { ok: false, reason: 'cancelled' };
  if (fields === null) return { ok: false, reason: 'input' };
  const { document, documentKey } = owner;
  const source = findSolid(document, draft.source.id);
  if (documentKey !== draft.documentKey || document.id !== draft.partId || source !== draft.source
    || !liveBodyIds(document).includes(source.id) || !isPatternSource(source, document.solids)) {
    return { ok: false, reason: 'source' };
  }
  const selected = selectedCurvePatternPath(document, selection);
  return selected.ok ? { ok: true, sourceFeatureId: source.id, path: selected.path, fields } : selected;
}
