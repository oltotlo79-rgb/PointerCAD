import {
  historyDependencies, type AssemblyKernelBridge, type PartDocument, type ResolvedPart, type SolidBody, type SolidFeature,
} from '@pointercad/model';
import type { DrawingPartRecomputer } from './attachDrawing.js';

interface ThreadDrawingShapePlan {
  readonly document: PartDocument;
  readonly changedIds: ReadonlySet<string>;
  readonly outputIds: readonly string[];
}

function simplifiedThread(feature: SolidFeature): SolidFeature {
  if (feature.suppressed) return feature;
  if (feature.kind === 'threadShaft' && feature.modeled) return { ...feature, modeled: false };
  if (feature.kind === 'threadHole' && feature.representation === 'modeled') {
    return { ...feature, representation: 'simplified' };
  }
  return feature;
}

/** Replay only an explicitly known suffix. Other machining keeps the authoritative real drawing shape. */
function threadDrawingShapePlan(document: PartDocument, part: ResolvedPart): ThreadDrawingShapePlan | null {
  const solids = document.solids.map(simplifiedThread);
  const changedIds = new Set(solids.filter((feature, index) => feature !== document.solids[index]).map(({ id }) => id));
  if (changedIds.size === 0) return null;
  const dependencies = historyDependencies(document, { includeSelf: true });
  for (const feature of document.solids) {
    if (feature.suppressed) continue;
    const affected = dependencies.get(feature.id)?.some((id) => changedIds.has(id)) === true;
    if (!affected) continue;
    // An affected union repeats the actual end operation. Its unchanged thread side
    // is required again from the actual worker result before using the alternative.
    if (feature.kind !== 'boolean' || feature.operation !== 'union'
      || changedIds.has(feature.targetFeatureId) === changedIds.has(feature.toolFeatureId)) return null;
    changedIds.add(feature.id);
  }
  const outputIds = part.liveBodyIds.filter((id) => changedIds.has(id));
  return outputIds.length === 0 ? null : { document: { ...document, solids }, changedIds, outputIds };
}

/** A replay may never introduce, skip or change the execution key of an unrelated operation. */
function threadDrawingReplayMatches(plan: ThreadDrawingShapePlan, real: ResolvedPart, projection: ResolvedPart): boolean {
  if (projection.errors.length > 0 || real.liveBodyIds.length !== projection.liveBodyIds.length
    || !real.liveBodyIds.every((id, index) => id === projection.liveBodyIds[index])
    || real.steps.length !== projection.steps.length) return false;
  return real.steps.every((step, index) => {
    const other = projection.steps[index];
    return other !== undefined && other.featureId === step.featureId && other.visible === step.visible
      && (plan.changedIds.has(step.featureId) || step.key === other.key);
  });
}

interface ShapeReplayRequest {
  readonly document: PartDocument;
  readonly real: ResolvedPart;
  readonly bodies: readonly SolidBody[];
  readonly ownerId: string;
  readonly recompute: DrawingPartRecomputer;
  readonly bridge: AssemblyKernelBridge;
  readonly attachments?: Parameters<DrawingPartRecomputer>[1]['importedShapes'];
  readonly shouldCancel: () => boolean;
  readonly retain: (id: string) => void;
}

function threadMarksMatch(real: SolidBody, projection: SolidBody): boolean {
  return real.isValid && projection.isValid && real.bodyKind === 'solid' && projection.bodyKind === 'solid'
    && real.threadMarks.length > 0
    && JSON.stringify(real.threadMarks) === JSON.stringify(projection.threadMarks);
}

type ProjectionShapes = Map<string, { projectionBodyId: string; edges: SolidBody['edges'] }>;

async function resolveThreadDrawingShapes(request: ShapeReplayRequest, plan: ThreadDrawingShapePlan): Promise<ProjectionShapes> {
  const { real, bodies, ownerId, recompute, bridge, attachments, shouldCancel } = request;
  const alternatives: ProjectionShapes = new Map();
  const resolved = new Map<string, ResolvedPart>();
  const result = await recompute(plan.document, {
    partId: ownerId, importedShapes: attachments, shouldCancel,
    onResolved: (projection) => { resolved.set(ownerId, projection); },
  });
  const projection = resolved.get(ownerId);
  if (result.cancelled || shouldCancel() || result.errors.length > 0 || projection === undefined
    || !threadDrawingReplayMatches(plan, real, projection)) return alternatives;
  for (const id of plan.outputIds) {
    const physical = bodies.find((body) => body.featureId === id);
    const nominal = result.bodies.find((body) => body.featureId === id);
    const before = real.steps.find((step) => step.featureId === id);
    const after = projection.steps.find((step) => step.featureId === id);
    if (physical === undefined || nominal === undefined || before === undefined || after === undefined
      || before.key === after.key || !threadMarksMatch(physical, nominal)) {
      alternatives.clear();
      return alternatives;
    }
    alternatives.set(before.key, { projectionBodyId: after.key, edges: nominal.edges });
  }
  const keys = [...alternatives.values()].map(({ projectionBodyId }) => projectionBodyId);
  const available = await bridge.checkShapeAvailability(ownerId, keys);
  if (shouldCancel() || available.missingKeys.length > 0) alternatives.clear();
  return alternatives;
}

/** 使わない形を放す。放せなければ持ち主として残し、その失敗を返す。 */
async function releaseUnusedShapes({ bridge, ownerId, retain }: ShapeReplayRequest): Promise<{ readonly error: unknown } | null> {
  try {
    await bridge.releasePart(ownerId);
    return null;
  } catch (error) {
    retain(ownerId);
    return { error };
  }
}

export async function prepareThreadDrawingShapes(request: ShapeReplayRequest): Promise<ProjectionShapes> {
  const { document, real, bodies, ownerId, shouldCancel, retain } = request;
  const plan = threadDrawingShapePlan(document, real);
  if (plan === null || shouldCancel() || !plan.outputIds.every((id) =>
    bodies.some((body) => body.featureId === id && body.isValid && body.threadMarks.length > 0))) return new Map();
  let shapes: ProjectionShapes;
  let adopted: boolean;
  try {
    shapes = await resolveThreadDrawingShapes(request, plan);
    adopted = !shouldCancel() && shapes.size > 0;
  } catch (failure) {
    const unreleased = await releaseUnusedShapes(request);
    if (unreleased === null) throw failure;
    throw new AggregateError([failure, unreleased.error], 'Drawing shape preparation and release failed', { cause: failure });
  }
  if (adopted) {
    retain(ownerId);
    return shapes;
  }
  const unreleased = await releaseUnusedShapes(request);
  if (unreleased !== null) throw unreleased.error;
  return new Map();
}
