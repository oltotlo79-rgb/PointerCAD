/** Circular weld authoring state only. A saved snapshot never certifies current contact. */
import { evaluateExpression, exactExpressionValueFromNumber } from '@pointercad/expression';
import {
  applyCircularFilletWeld, bodyWeldOccurrenceScope, createSubShapeReference, jointOccurrencePath, occurrenceEditScope, planCircularFilletWeld,
  readCircularFilletWeldSource, resolveCircularWeldSelection, type WeldConstraintSuspensionPlan,
  resolveJointOccurrence, resolveSubShapeReference, segmentsFromLengthsAndGaps,
  type ApplyCircularFilletWeldResult, type AssemblyDocument, type CircularFilletWeldFailure, type CircularFilletWeldPlan, type CircularFilletWeldRequest,
  type CircularWeldPathEvidence, type JointOccurrenceCommandContext, type StandardPartSource, type SubShapeRef,
} from '@pointercad/model';

export interface CircularDraftPick { readonly path: readonly string[]; readonly reference: SubShapeRef }
export interface CircularFilletWeldDraft {
  readonly documentId: string; readonly sourceDocument: AssemblyDocument; readonly documentStamp: string;
  readonly editOwner?: readonly string[];
  readonly operation: 'create' | 'replace'; readonly weldId: string; readonly draftEpoch: string;
  readonly picks: readonly CircularDraftPick[]; readonly mode: 'continuous' | 'intermittent';
  readonly start: string; readonly lengths: string; readonly gaps: string; readonly radialLeg: string; readonly normalLeg: string;
  readonly radialDirection: 1 | -1 | null; readonly normalDirection: 1 | -1 | null; readonly materialId: string;
  readonly beadIds: readonly string[]; readonly savedSources: readonly StandardPartSource[];
}
export type CircularDraftFields = Partial<Pick<CircularFilletWeldDraft, 'mode' | 'start' | 'lengths' | 'gaps' | 'radialLeg'
  | 'normalLeg' | 'radialDirection' | 'normalDirection' | 'materialId'>>;
 type CircularDraftIssue = 'stale' | 'picks' | 'dimension' | 'segments' | 'material' | 'preview-changed' | 'saved-targets-unavailable';
export type CircularDraftPreview = { readonly ok: true; readonly draft: CircularFilletWeldDraft; readonly context: JointOccurrenceCommandContext;
  readonly request: CircularFilletWeldRequest; readonly plan: CircularFilletWeldPlan;
  readonly scope?: NonNullable<ReturnType<typeof occurrenceEditScope>> }
  | { readonly ok: false; readonly reason: CircularDraftIssue | CircularFilletWeldFailure; readonly conflictPlan?: WeldConstraintSuspensionPlan };

const text = (value: number): string => exactExpressionValueFromNumber(value).source;
const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);
function owned<T>(value: T): T {
  if (typeof value === 'object' && value !== null) { Object.values(value).forEach(owned); Object.freeze(value); }
  return value;
}
function freezeDraft(value: CircularFilletWeldDraft): CircularFilletWeldDraft {
  owned(value.picks); owned(value.beadIds); owned(value.savedSources);
  return Object.freeze(value);
}
function number(source: string): number | null {
  if (!source.trim()) return null;
  const value = evaluateExpression(source);
  return value.ok && Number.isFinite(value.value.value) ? value.value.value : null;
}
function numbers(source: string): readonly number[] | null {
  if (!source.trim()) return [];
  const rows = source.split(/[,、]/u).map(number);
  return rows.every((v): v is number => v !== null) ? rows : null;
}
export function createCircularFilletWeldDraft(document: AssemblyDocument, weldId: string, draftGeneration: string): CircularFilletWeldDraft {
  return freezeDraft({ documentId: document.id, sourceDocument: document, documentStamp: JSON.stringify(document),
    operation: 'create', weldId, draftEpoch: draftGeneration, picks: [], mode: 'continuous', start: '0', lengths: '', gaps: '',
    radialLeg: '', normalLeg: '', radialDirection: null, normalDirection: null, materialId: '', beadIds: [], savedSources: [] });
}
function isFreshDraftGeneration(draft: CircularFilletWeldDraft, generation: string): boolean {
  return generation.trim().length > 0 && generation !== draft.draftEpoch;
}

/** Only an actual change consumes a fresh caller-issued epoch. */
export function editCircularFilletWeldDraft(draft: CircularFilletWeldDraft, fields: CircularDraftFields, nextGeneration: string): CircularFilletWeldDraft | null {
  const next = { ...draft, ...fields };
  if (Object.entries(fields).every(([key, value]) => Reflect.get(draft, key) === value)) return draft;
  if (!isFreshDraftGeneration(draft, nextGeneration)) return null;
  return freezeDraft({ ...next, draftEpoch: nextGeneration });
}
export function circularFilletWeldPickKind(draft: CircularFilletWeldDraft): 'plane' | 'edge' | 'cylinder' | null {
  return (['plane', 'edge', 'cylinder'] as const)[draft.picks.length] ?? null;
}

/** Reject picks that cannot belong to the saved child scope or supply the last cylinder. */
export function circularWeldPickOwnerMatches(draft: CircularFilletWeldDraft,
  path: readonly string[] | undefined, bodyFeatureId: string): boolean {
  const owner = draft.editOwner;
  if (owner !== undefined && (path === undefined || !same(owner, path.slice(0, owner.length))
    || jointOccurrencePath(path.slice(owner.length)) === null)) return false;
  if (circularFilletWeldPickKind(draft) !== 'cylinder') return true;
  const [plane, edge] = draft.picks;
  if (plane === undefined || edge === undefined) return false;
  // If the edge can belong to the plane, the last face is still an explicit free pick.
  if (edge.reference.bodyFeatureId === plane.reference.bodyFeatureId && same(edge.path, plane.path)) return true;
  return path !== undefined && same(edge.path, path) && edge.reference.bodyFeatureId === bodyFeatureId;
}

export function appendCircularFilletWeldPick(draft: CircularFilletWeldDraft, pick: CircularDraftPick, nextGeneration: string): CircularFilletWeldDraft | null {
  const kind = circularFilletWeldPickKind(draft), f = pick.reference.fingerprint;
  if (kind === null || !pick.path.length || !isFreshDraftGeneration(draft, nextGeneration)
    || (kind === 'edge' ? f.kind !== 'edge' || f.curveKind !== 'circle' : f.kind !== 'face' || f.surfaceKind !== kind)
    || !circularWeldPickOwnerMatches(draft, pick.path, pick.reference.bodyFeatureId)) return null;
  const first = draft.picks[0], edge = draft.picks[1];
  if (kind === 'cylinder' && first !== undefined && same(first.path, pick.path)
    && (first.reference.bodyFeatureId === pick.reference.bodyFeatureId || edge === undefined
      || !same(edge.path, pick.path) || (edge.reference.bodyFeatureId !== first.reference.bodyFeatureId
        && edge.reference.bodyFeatureId !== pick.reference.bodyFeatureId))) return null;
  return freezeDraft({ ...draft, picks: [...draft.picks, structuredClone(pick)], draftEpoch: nextGeneration });
}

/** Restores all original beads and provenance for editing; picks are deliberately empty. */
export function restoreCircularFilletWeldDraft(document: AssemblyDocument, weldId: string, draftGeneration: string): CircularFilletWeldDraft | null {
  if (document.components.some(component => component.source.kind === 'standardPart'
    && component.source.options.weldCircular !== undefined && readCircularFilletWeldSource(component.source) === null)) return null;
  const rows = document.components.flatMap(component => {
    if (component.source.kind !== 'standardPart' || component.source.options.weldCircular === undefined) return [];
    const saved = readCircularFilletWeldSource(component.source);
    return saved?.options.weldId === weldId ? [{ component, saved, source: structuredClone(component.source) }] : [];
  });
  const first = rows[0];
  if (!first || !draftGeneration.trim()) return null;
  const path = first.saved.options.path, intervals = path.intervals, e = path.evidence;
  if (rows.length !== intervals.length || rows.length > 64 || new Set(rows.map(r => r.saved.options.beadId)).size !== rows.length
    || rows.some(r => JSON.stringify(r.saved.options.path) !== JSON.stringify(path)
      || JSON.stringify(r.saved.options.parents) !== JSON.stringify(first.saved.options.parents)
      || JSON.stringify(r.saved.section) !== JSON.stringify({ ...first.saved.section, beadId: r.saved.section.beadId })
      || r.component.materialId !== first.component.materialId)) return null;
  const ordered = intervals.map(i => rows.find(r => r.saved.options.beadId === i.beadId));
  if (ordered.some(r => r === undefined)) return null;
  const base = e.orientation === 1 ? e.parameterRange[0] : e.parameterRange[1];
  const start = e.orientation * (intervals[0].fromParameter - base) * e.radiusMm;
  const lengths = intervals.map(i => e.orientation * (i.toParameter - i.fromParameter) * e.radiusMm);
  const gaps = intervals.slice(1).map((i, index) => e.orientation * (i.fromParameter - intervals[index].toParameter) * e.radiusMm);
  return freezeDraft({ ...createCircularFilletWeldDraft(document, weldId, draftGeneration), operation: 'replace',
    mode: intervals.length === 1 ? 'continuous' : 'intermittent', start: text(start), lengths: lengths.map(text).join(', '),
    gaps: gaps.map(text).join(', '), radialLeg: text(first.saved.section.radialLegMm), normalLeg: text(first.saved.section.normalLegMm),
    radialDirection: first.saved.section.radialDirection, normalDirection: first.saved.section.normalDirection,
    materialId: first.component.materialId ?? '', beadIds: intervals.map(i => i.beadId), savedSources: rows.map(r => r.source) });
}

/** Millimetres measured from the actual traversal start are mapped without rounding. */
export function circularDraftIntervals(draft: CircularFilletWeldDraft, evidence: CircularWeldPathEvidence): CircularFilletWeldRequest['intervals'] | null {
  const [lo, hi] = evidence.parameterRange, radius = evidence.radiusMm, sign = evidence.orientation;
  const total = (hi - lo) * radius, start = number(draft.start);
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(radius) || radius <= 0 || start === null || start < 0 || start >= total) return null;
  const lengths = draft.mode === 'continuous' && !draft.lengths.trim() ? [total - start] : numbers(draft.lengths);
  const gaps = numbers(draft.gaps);
  if (lengths === null || gaps === null || lengths.length < 1 || lengths.length > 64
    || (draft.mode === 'continuous' && (lengths.length !== 1 || gaps.length !== 0))
    || lengths.some(v => v <= 0) || gaps.some(v => v < 0) || gaps.length !== lengths.length - 1) return null;
  const segments = segmentsFromLengthsAndGaps(start, lengths, gaps);
  if (segments === null || segments.some(s => s.start < 0 || s.length <= 0 || s.start + s.length > total)) return null;
  const base = sign === 1 ? lo : hi;
  const at = (v: number): number => v === 0 ? base : v === total ? (sign === 1 ? hi : lo) : base + sign * v / radius;
  const ids = segments.map((_, i) => draft.beadIds[i] ?? `${draft.weldId}:bead:${String(i + 1)}`);
  if (ids.some(id => !id.trim()) || new Set(ids).size !== ids.length) return null;
  return segments.map((s, i) => ({ beadId: ids[i], fromParameter: at(s.start), toParameter: at(s.start + s.length) }));
}

function currentFace(context: JointOccurrenceCommandContext, pick: CircularDraftPick, surface: 'plane' | 'cylinder') {
  const resolved = resolveJointOccurrence(context.inputs, pick.path, context.view);
  if (!resolved.ok) return null;
  const o = resolved.occurrence, bodies = context.bodiesOf(o)?.filter(b => b.featureId === pick.reference.bodyFeatureId);
  if (bodies?.length !== 1 || !bodies[0].isValid || bodies[0].bodyKind !== 'solid') return null;
  const steps = o.resolvedPart.steps.filter(s => s.featureId === bodies[0].featureId && s.visible && o.resolvedPart.liveBodyIds.includes(s.featureId));
  const found = resolveSubShapeReference(bodies[0], pick.reference);
  if (steps.length !== 1 || !steps[0].key.trim() || found.status !== 'matched' || found.match.geometry.kind !== 'face'
    || found.match.geometry.surfaceKind !== surface) return null;
  return { path: [...pick.path], reference: structuredClone(found.match.reference), sourceKey: o.sourceKey, bodyKey: steps[0].key,
    placementKey: JSON.stringify([o.worldPlacement.position, o.worldPlacement.rotation]) };
}
function currentSavedCircle(context: JointOccurrenceCommandContext,
  saved: CircularWeldPathEvidence['source']): SubShapeRef | null {
  if (context.inputs.document.id !== saved.documentId) return null;
  const current = resolveJointOccurrence(context.inputs, saved.occurrencePath, context.view);
  if (!current.ok) return null;
  const occurrence = current.occurrence;
  if (occurrence.leafComponent.id !== saved.ownerId || occurrence.sourceKey !== saved.sourceKey) return null;
  const steps = occurrence.resolvedPart.steps.filter(step => step.featureId === saved.bodyFeatureId && step.visible
    && occurrence.resolvedPart.liveBodyIds.includes(step.featureId));
  if (steps.length !== 1 || steps[0].key !== saved.bodyKey) return null;
  const bodies = context.bodiesOf(occurrence)?.filter(body => body.featureId === saved.bodyFeatureId);
  if (bodies?.length !== 1 || bodies[0].bodyKind !== 'solid') return null;
  const reference = createSubShapeReference(bodies[0], 'edge', saved.edgeIndex);
  return reference?.fingerprint.kind === 'edge' && reference.fingerprint.curveKind === 'circle' ? reference : null;
}

/** Suggest targets from the current resolved bodies. The normal preview still has to prove the original shape and contact. */
function savedBodyWeldCircleEdge(context: JointOccurrenceCommandContext,
  saved: NonNullable<ReturnType<typeof readCircularFilletWeldSource>>, current: CircularDraftPick['reference']) {
  const document = context.inputs.document;
  const beads = document.components.filter(component => component.source.kind === 'standardPart'
    && readCircularFilletWeldSource(component.source)?.options.weldId === saved.options.weldId);
  const ids = new Set(beads.map(bead => bead.id));
  const matching = (document.jointOccurrenceConnections ?? []).filter(connection => connection.bodyWeld?.shape === 'circle'
    && connection.componentIds.length === ids.size && connection.componentIds.every(id => ids.has(id)));
  const weld = matching[0]?.bodyWeld;
  if (matching.length !== 1 || weld === undefined || weld.edge.bodyFeatureId !== current.bodyFeatureId
    || weld.edge.index !== current.index) return null;
  return weld.edge;
}

export function restoreCircularWeldTargets(context: JointOccurrenceCommandContext, draft: CircularFilletWeldDraft,
  nextGeneration: string): CircularFilletWeldDraft | null {
  const source = draft.savedSources[0];
  if (draft.operation !== 'replace' || draft.picks.length !== 0 || source === undefined || !isFreshDraftGeneration(draft, nextGeneration)
    || context.inputs.document !== draft.sourceDocument || context.view.source !== context.inputs) return null;
  const saved = readCircularFilletWeldSource(source);
  if (saved === null || saved.options.weldId !== draft.weldId) return null;
  const [plane, cylinder] = saved.options.parents;
  const edge = saved.options.path.evidence.source;
  const prefix = draft.editOwner ?? [];
  const planePath = [...prefix, ...plane.occurrencePath], cylinderPath = [...prefix, ...cylinder.occurrencePath];
  const scope = draft.editOwner === undefined ? null : same(planePath, cylinderPath)
    ? bodyWeldOccurrenceScope(context, planePath) : occurrenceEditScope(context, planePath, cylinderPath);
  if (draft.editOwner !== undefined && (scope === null || !same(draft.editOwner, scope.ownerPath))) return null;
  const owner = scope?.context ?? context;
  const current = currentSavedCircle(owner, edge);
  if (current === null) return null;
  const reference = saved.options.bodyWeld === true ? savedBodyWeldCircleEdge(owner, saved, current) : current;
  if (reference === null) return null;
  return freezeDraft({ ...draft, draftEpoch: nextGeneration, picks: structuredClone([
    { path: planePath, reference: plane.reference }, { path: [...prefix, ...edge.occurrencePath], reference },
    { path: cylinderPath, reference: cylinder.reference },
  ]) });
}

export function previewCircularFilletWeldDraft(context: JointOccurrenceCommandContext, draft: CircularFilletWeldDraft): CircularDraftPreview {
  if (context.inputs.document !== draft.sourceDocument || context.inputs.document.id !== draft.documentId
    || JSON.stringify(context.inputs.document) !== draft.documentStamp
    || context.view.source !== context.inputs) return { ok: false, reason: 'stale' };
  const [planePick, edge, cylinderPick] = draft.picks;
  if (!planePick || !edge || !cylinderPick || draft.picks.length !== 3) return { ok: false, reason: 'picks' };
  const sameOwner = same(planePick.path, cylinderPick.path);
  const scope = draft.operation === 'create' || draft.editOwner !== undefined
    ? sameOwner ? bodyWeldOccurrenceScope(context, planePick.path) : occurrenceEditScope(context, planePick.path, cylinderPick.path) : null;
  if (draft.editOwner !== undefined && (scope === null || !same(draft.editOwner, scope.ownerPath))) {
    return { ok: false, reason: 'owner-unavailable' };
  }
  if (scope === null) return previewCircularInOwner(context, draft, planePick, edge, cylinderPick);
  const planePath = scope.localPath(planePick.path), edgePath = scope.localPath(edge.path), cylinderPath = scope.localPath(cylinderPick.path);
  if (planePath === null || edgePath === null || cylinderPath === null) return { ok: false, reason: 'picks' };
  const local = previewCircularInOwner(scope.context, draft, { ...planePick, path: planePath },
    { ...edge, path: edgePath }, { ...cylinderPick, path: cylinderPath });
  return local.ok ? { ...local, context, scope } : local;
}

function previewCircularInOwner(context: JointOccurrenceCommandContext, draft: CircularFilletWeldDraft,
  planePick: CircularDraftPick, edge: CircularDraftPick, cylinderPick: CircularDraftPick): CircularDraftPreview {
  const plane = currentFace(context, planePick, 'plane'), cylinder = currentFace(context, cylinderPick, 'cylinder');
  const evidence = resolveCircularWeldSelection(context, edge.path, edge.reference);
  if (plane === null || cylinder === null || evidence === null) return { ok: false, reason: 'stale' };
  const radialLegMm = number(draft.radialLeg), normalLegMm = number(draft.normalLeg);
  if (radialLegMm === null || normalLegMm === null || radialLegMm <= 0 || normalLegMm <= 0
    || draft.radialDirection === null || draft.normalDirection === null
    || (draft.radialDirection === -1 && radialLegMm >= evidence.radiusMm)) return { ok: false, reason: 'dimension' };
  if (!draft.materialId.trim()) return { ok: false, reason: 'material' };
  const intervals = circularDraftIntervals(draft, evidence);
  if (intervals === null) return { ok: false, reason: 'segments' };
  const request: CircularFilletWeldRequest = owned({ operation: draft.operation, weldId: draft.weldId, draftEpoch: draft.draftEpoch,
    plane, edge: structuredClone(edge), cylinder, intervals,
    section: { radialLegMm, normalLegMm, radialDirection: draft.radialDirection, normalDirection: draft.normalDirection }, materialId: draft.materialId });
  const result = planCircularFilletWeld(context, request);
  return result.ok ? { ok: true, draft, context, request, plan: result.plan } : result;
}
export function commitCircularFilletWeldDraft(context: JointOccurrenceCommandContext, draft: CircularFilletWeldDraft,
  preview: Extract<CircularDraftPreview, { readonly ok: true }>): Extract<ApplyCircularFilletWeldResult, { readonly ok: true }> & {
    readonly library?: JointOccurrenceCommandContext['inputs']['library'];
  } | { readonly ok: false; readonly document: AssemblyDocument; readonly reason: CircularDraftIssue | CircularFilletWeldFailure } {
  if (preview.draft !== draft || preview.context !== context || context.inputs.document !== draft.sourceDocument
    || context.inputs.document.id !== draft.documentId || JSON.stringify(context.inputs.document) !== draft.documentStamp
    || context.view.source !== context.inputs) return { ok: false, document: context.inputs.document, reason: 'preview-changed' };
  if (preview.scope === undefined) return applyCircularFilletWeld(context, preview.request, preview.plan);
  const result = applyCircularFilletWeld(preview.scope.context, preview.request, preview.plan);
  if (!result.ok) return { ...result, document: context.inputs.document };
  const applied = preview.scope.commit(result.document);
  return applied === null ? { ok: false, document: context.inputs.document, reason: 'owner-unavailable' } : { ...result, ...applied };
}
