import { drawingPolygonFailure, drawingViewFailure, type DrawingViewFailure, type DrawingViewFailureText } from './drawingViewFailure.js';
import { dotVec3 as dot } from '../sketch/vec3.js';
import { drawingViewBasis, type DimensionTarget, invalidBreakInterval, validateDrawingPolygon, type BreakSpec, type ClipRegion, type DrawingDocument, type DrawingExpressionValue,
  type DrawingLayoutFailure, type DrawingLayoutFailureText,
  type DrawingPlaneDefinition, type DrawingView, type Point2, type Vector3 } from '@pointercad/drawing';
import { evaluateExpression } from '@pointercad/expression';
import { analyzeParameters } from '../parameters/parameterTable.js';
import type { ResolvedPlane } from '../geometry/planeSpec.js';
import type { FailureText } from '../failureText.js';
import { drawingRepresentationDiffers, drawingShapeInstance, resolveDimensionTarget, type DimensionResolveContext, type DrawingDimensionInstance } from './dimensionTarget.js';
import { resolveDrawingPlane } from './resolveDrawingPlane.js';
import { auxiliaryDirectionFromPlane } from './viewDirection.js';
import { sectionBoundaryIssue, type SectionSpec } from './sectionSpec.js';
import type { DrawingExplosionFrame, DrawingSourceResolution } from './resolveDrawing.js';

export interface ConstructedDrawingView {
  readonly view: DrawingView;
  readonly modelCenter: Vector3;
  readonly explosion?: DrawingExplosionFrame;
  readonly explosionMissing?: true;
  readonly clips?: readonly ClipRegion[];
  readonly breakSpec?: BreakSpec;
  readonly section?: { readonly plane: ResolvedPlane; readonly kind: SectionSpec['kind']; readonly keepSide: SectionSpec['keepSide']; readonly boundary?: readonly Point2[] };
}
export interface ThreadReferenceRepairPlan {
  readonly viewId: string;
  readonly parentViewId: string;
  readonly parentViewIds: readonly string[];
  readonly targetIndices: readonly number[];
  readonly remainingCount: number;
  /** 選び直す参照の全部が外ねじの部品を指す時だけ在る(知らせの文を選ぶ)。 */
  readonly externalThread?: true;
}

export type DrawingConstructionResult = { readonly ok: true; readonly views: ReadonlyMap<string, ConstructedDrawingView> }
  | { readonly ok: false; readonly viewId: string; readonly message: string; readonly text?: DrawingLayoutFailureText | DrawingViewFailureText | FailureText;
      readonly threadReferenceRepair?: ThreadReferenceRepairPlan };

const planeDependencies = (plane: DrawingPlaneDefinition): readonly string[] => plane.kind === 'viewLine' ? [plane.sourceViewId]
  : plane.kind === 'face' ? [plane.target.viewId] : plane.kind === 'threePoints' ? plane.points.map((point) => point.viewId) : [];

function viewDependencies(view: DrawingView): readonly string[] {
  const definition = view.construction;
  return definition === undefined ? [] : [
    ...('sourceViewId' in definition ? [definition.sourceViewId] : []),
    ...('plane' in definition ? planeDependencies(definition.plane) : []),
  ];
}

function parentViewClosure(document: DrawingDocument, parentId: string, failedId: string): readonly string[] | null {
  const byId = new Map(document.views.map(view => [view.id, view]));
  if (byId.size !== document.views.length) return null;
  const ready = new Set<string>(), visiting = new Set<string>();
  const visit = (id: string): boolean => {
    if (ready.has(id)) return true;
    const view = byId.get(id);
    if (view === undefined || visiting.has(id) || id === failedId) return false;
    visiting.add(id);
    if (!viewDependencies(view).every(visit)) return false;
    visiting.delete(id);
    ready.add(id);
    return true;
  };
  return visit(parentId) ? [...ready] : null;
}

type PlaneReferences = Extract<DrawingPlaneDefinition, { kind: 'face' | 'threePoints' }>;

function planeReferences(view: DrawingView): PlaneReferences | null {
  const definition = view.construction;
  if (definition?.kind !== 'section' && definition?.kind !== 'auxiliary') return null;
  const { plane } = definition;
  return plane.kind === 'face' || plane.kind === 'threePoints' ? plane : null;
}

function representationChanged(target: DimensionTarget, document: DrawingDocument, instances: readonly DrawingDimensionInstance[]): boolean | null {
  if (target.kind !== 'subShape' || target.threadRepresentation === undefined) return false;
  if (target.sourceRef !== document.source.sourceRef || target.componentId === undefined) return null;
  const component = instances.filter(instance => instance.sourceRef === target.sourceRef && instance.componentId === target.componentId);
  const matches = component.filter(instance => instance.body.featureId === target.ref.bodyFeatureId);
  // 表し方を替えると立体の段の名も替わる部品が在る(溝を削るねじ軸など)。部品が在って表し方だけが違えば、替わったと数える。
  if (matches.length === 0 && component.length > 0) return component.every(instance => instance.body.isValid
    && drawingRepresentationDiffers(target, instance)) ? true : null;
  if (matches.length !== 1 || !matches[0].body.isValid) return null;
  return drawingShapeInstance(target, matches) === null;
}

/** Count physically known representation mismatches; coordinate validity is checked in dependency order. */
function pendingThreadReferences(document: DrawingDocument, instances: readonly DrawingDimensionInstance[]): number {
  let pending = 0;
  for (const view of document.views) {
    const plane = planeReferences(view);
    if (plane === null) continue;
    const targets = plane.kind === 'face' ? [plane.target] : plane.points;
    pending += targets.filter(target => representationChanged(target, document, instances) === true).length;
  }
  return pending;
}

/** 表し方が実際に変わったものだけを編集へ出す。部品や図が不明な場合は既存の失敗を保つ。 */
function threadReferenceRepairPlan(document: DrawingDocument, view: DrawingView, context: DimensionResolveContext): ThreadReferenceRepairPlan | null {
  const construction = view.construction;
  if (construction?.kind !== 'section' && construction?.kind !== 'auxiliary') return null;
  const plane = planeReferences(view);
  if (plane === null) return null;
  const targets = plane.kind === 'face' ? [plane.target] : plane.points;
  if (!targets.some(target => target.kind === 'subShape' && target.threadRepresentation !== undefined)) return null;
  const parentViewId = targets[0].viewId;
  if (targets.some(target => target.viewId !== parentViewId)
    || (construction.kind === 'auxiliary' && construction.sourceViewId !== parentViewId)) return null;
  const instances = context.viewFrames?.get(parentViewId)?.explosion?.dimensionInstances ?? context.instances;
  const targetIndices: number[] = [];
  let externalThread = true;
  for (const [index, target] of targets.entries()) {
    const changed = representationChanged(target, document, instances);
    if (changed === null) return null;
    if (changed) {
      if (target.kind !== 'subShape' || target.ref.fingerprint.kind !== (plane.kind === 'face' ? 'face' : 'vertex')) return null;
      targetIndices.push(index);
      externalThread &&= instances.some(instance => instance.sourceRef === target.sourceRef
        && instance.componentId === target.componentId && instance.representationSwitch?.().externalThread === true);
      continue;
    }
    if (resolveDimensionTarget(target, document, context)?.kind !== (plane.kind === 'face' ? 'plane' : 'point')) return null;
  }
  if (targetIndices.length === 0) return null;
  const parentViewIds = parentViewClosure(document, parentViewId, view.id);
  const remainingCount = pendingThreadReferences(document, context.instances);
  return parentViewIds === null || remainingCount < targetIndices.length ? null
    : { viewId: view.id, parentViewId, parentViewIds, targetIndices, remainingCount, ...(externalThread ? { externalThread: true as const } : {}) };
}

/** 保存した作成条件を親図から順に解く。座標・投影・寸法で同じ結果を共有する。 */
export function resolveViewConstructions(document: DrawingDocument, source: DrawingSourceResolution): DrawingConstructionResult {
  if (new Set(document.views.map((view) => view.id)).size !== document.views.length) {
    return { ...drawingViewFailure('drawing.error.duplicateViewId', 'drawing.error.duplicateViewId'), viewId: '' };
  }
  const complete = new Map<string, ConstructedDrawingView>();
  const visiting = new Set<string>();
  let failure: Extract<DrawingConstructionResult, { ok: false }> | null = null;
  const fail = (viewId: string, cause: DrawingLayoutFailure | DrawingViewFailure
    | { readonly ok: false; readonly message: string; readonly text: FailureText }, repair?: ThreadReferenceRepairPlan): null => {
    failure ??= { ...cause, viewId, ...(repair === undefined ? {} : { threadReferenceRepair: repair }) };
    return null;
  };
  const scalar = (input: DrawingExpressionValue): number | null => {
    const result = evaluateExpression(input.source, analyzeParameters(document.parameters, [input.source]));
    return result.ok && Number.isFinite(result.value.value) ? result.value.value : null;
  };
  function visit(id: string): ConstructedDrawingView | null {
    const cached = complete.get(id); if (cached !== undefined) return cached;
    const original = document.views.find((view) => view.id === id);
    if (original === undefined) return fail(id, drawingViewFailure('drawing.error.missingParentView', 'drawing.error.missingParentView'));
    if (visiting.has(id)) return fail(id, drawingViewFailure('drawing.error.cyclicParentView', 'drawing.error.cyclicParentView'));
    visiting.add(id);
    const definition = original.construction;
    if (definition !== undefined && original.kind !== definition.kind) return fail(id, drawingViewFailure('drawing.error.viewConstructionKind', 'drawing.error.viewConstructionKind'));
    for (const dependency of viewDependencies(original)) if (visit(dependency) === null) return null;
    const explosion = original.explodedStepId === undefined ? undefined : source.explosionForStep?.(original.explodedStepId);
    let frame: ConstructedDrawingView = { view: original, modelCenter: explosion?.center ?? source.center,
      ...(explosion === undefined || explosion === null ? {} : { explosion }),
      ...(original.explodedStepId !== undefined && explosion == null ? { explosionMissing: true as const } : {}),
    };
    const parent = definition !== undefined && 'sourceViewId' in definition ? complete.get(definition.sourceViewId) : undefined;
    if (parent !== undefined) frame = { ...frame, modelCenter: parent.modelCenter,
      view: { ...original, direction: parent.view.direction, xDir: parent.view.xDir },
      ...(parent.explosion === undefined ? {} : { explosion: parent.explosion }),
      ...(parent.explosionMissing === undefined ? {} : { explosionMissing: parent.explosionMissing }),
      ...(parent.section === undefined ? {} : { section: parent.section }),
      // 補助投影は新しい投影面。親図の二次元切り抜き領域を異なる面へ流用しない。
      ...(parent.clips === undefined || definition?.kind === 'auxiliary' ? {} : { clips: parent.clips }) };
    if (definition?.kind === 'section' || definition?.kind === 'auxiliary') {
      const views = document.views.map((view) => complete.get(view.id)?.view ?? view);
      const contextCenter = definition.plane.kind === 'viewLine' ? complete.get(definition.plane.sourceViewId)?.modelCenter ?? source.center : source.center;
      const resolvedDocument = { ...document, views };
      const context = { instances: source.dimensionInstances ?? [], modelCenter: contextCenter, viewFrames: complete };
      const plane = resolveDrawingPlane(definition.plane, resolvedDocument, context);
      if (!plane.ok) {
        const missingReference = definition.plane.kind === 'threePoints' && plane.reason === 'missingPoint'
          || definition.plane.kind === 'face' && plane.reason === 'missingSubShape';
        const repair = missingReference ? threadReferenceRepairPlan(resolvedDocument, original, context) : null;
        return fail(id, { ok: false, message: plane.message, text: plane.text }, repair ?? undefined);
      }
      if (definition.kind === 'section') {
        // 境界の個数・切り方は既存の切断契約で検証する。面の値は既に上で再評価済み。
        const invalid = sectionBoundaryIssue({ kind: definition.mode, boundary: definition.boundary });
        if (invalid !== null || definition.label.trim() === '') return fail(id, invalid ?? drawingViewFailure('drawing.error.sectionLabel', 'drawing.error.sectionLabel'));
        // 正側を残した切り口は負側から正側へ見る。directionはカメラ位置ではなく視線の向き。
        const sign = (definition.keepSide === 'positive' ? 1 : -1) * (definition.reversed ? -1 : 1);
        const direction: Vector3 = [plane.plane.normal[0] * sign, plane.plane.normal[1] * sign, plane.plane.normal[2] * sign];
        frame = { ...frame, view: { ...original, direction, xDir: plane.plane.axisU },
          section: { plane: plane.plane, kind: definition.mode, keepSide: definition.keepSide, boundary: definition.boundary } };
      } else {
        const basis = parent === undefined ? null : drawingViewBasis({ normal: parent.view.direction, xDir: parent.view.xDir });
        if (basis === null) return fail(id, drawingViewFailure('drawing.error.auxiliaryParentDirection', 'drawing.error.auxiliaryParentDirection'));
        const direction = auxiliaryDirectionFromPlane(plane.plane, basis.y);
        if (!direction.ok) return fail(id, direction);
        frame = { ...frame, view: { ...original, direction: direction.direction.normal, xDir: direction.direction.xDir } };
      }
    } else if (definition !== undefined && parent !== undefined) {
      const basis = drawingViewBasis({ normal: parent.view.direction, xDir: parent.view.xDir });
      if (basis === null) return fail(id, drawingViewFailure('drawing.error.parentViewDirection', 'drawing.error.parentViewDirection'));
      const rawCenter: Point2 = [dot(parent.modelCenter, basis.x), dot(parent.modelCenter, basis.y)];
      const rawPoint = (point: Point2): Point2 => [rawCenter[0] + point[0], rawCenter[1] + point[1]];
      if (definition.kind === 'detail') {
        const radius = scalar(definition.radius), scale = scalar(definition.scale);
        if (radius === null || radius <= 0 || scale === null || scale <= 0 || !definition.center.every(Number.isFinite)
          || definition.label.trim() === '') return fail(id, drawingViewFailure('drawing.error.detailConstructionValues', 'drawing.error.detailConstructionValues'));
        const coordinate = (axis: number): number => parent.modelCenter[axis] + basis.x[axis] * definition.center[0] + basis.y[axis] * definition.center[1];
        const center: Vector3 = [coordinate(0), coordinate(1), coordinate(2)];
        frame = { ...frame, modelCenter: center, view: { ...frame.view, scale }, clips: [...(frame.clips ?? []), { kind: 'circle', center: rawPoint(definition.center), radius }] };
      } else if (definition.kind === 'partial') {
        const region = definition.region;
        if (region.kind === 'circle') {
          const radius = scalar(region.radius);
          if (radius === null || radius <= 0 || !region.center.every(Number.isFinite)) return fail(id, drawingViewFailure('drawing.error.partialCircleValues', 'drawing.error.partialCircleValues'));
          frame = { ...frame, clips: [...(frame.clips ?? []), { kind: 'circle', center: rawPoint(region.center), radius }] };
        } else {
          const invalid = validateDrawingPolygon(region.points);
          if (invalid !== null) return fail(id, drawingPolygonFailure(invalid));
          frame = { ...frame, clips: [...(frame.clips ?? []), { kind: 'polygon', points: region.points.map(rawPoint) }] };
        }
      } else if (definition.kind === 'broken') {
        const from = scalar(definition.from), to = scalar(definition.to), gap = scalar(definition.gap), scale = frame.view.scale ?? document.sheet.scale;
        if (from === null || to === null || gap === null || from >= to || gap < 0 || !Number.isFinite(scale) || scale <= 0
          || gap >= (to - from) * scale) return fail(id, invalidBreakInterval());
        const origin = frame.view.position[definition.axis === 'u' ? 0 : 1];
        frame = { ...frame, breakSpec: { axis: definition.axis, from: origin + from * scale, to: origin + to * scale, keepGap: gap } };
      }
    }
    if (drawingViewBasis({ normal: frame.view.direction, xDir: frame.view.xDir }) === null) return fail(id, drawingViewFailure('drawing.error.projectionDirection', 'drawing.error.projectionDirection'));
    visiting.delete(id); complete.set(id, frame); return frame;
  }
  for (const view of document.views) if (visit(view.id) === null) break;
  return failure ?? { ok: true, views: complete };
}
