import { buildSteelStockList, buildBom, buildStandardPartFromSource, componentRepresentation, createBodyMateTargetResolver, resolveMatePair, drawingSourceCenter, EMPTY_PART_LIBRARY, resolveConstrainedAssembly,
  type AssemblyDocument, type AssemblyKernelBridge, type BomResolvedData, type DrawingDimensionInstance,
  type DrawingSourceInput, type DrawingSourceResolution, type ResolvedAssembly, type ResolvedPart,
  type FailureText, type MateResidualTargetPair, type PartDocument, type RigidPlacement, type SolidBody } from '@pointercad/model';
import { collectLoadedAssemblyPartSources } from '../assembly/attachAssembly.js';
import { flattenAssemblyGeometry } from '../viewport/createAssemblyLayer.js';
import { failureMessage, mixedFailureMessages } from '../i18n/failureMessage.js';
import { t } from '../i18n/t.js';
import { DrawingCreationError } from './drawingCreationError.js';
import type { DrawingPartRecomputer } from './attachDrawing.js';
import { partErrorMessage } from '../solid/surfaceBodyFailureText.js';
import { assemblyMotionPlacements } from '../assembly/animation.js';
import { frameDimensionGroups } from './insideDimensionSeries.js';
import { prepareThreadDrawingShapes } from './threadDrawingShapePlan.js';

export interface PreparedAssemblyDrawing {
  readonly result: DrawingSourceResolution;
  readonly owners: ReadonlyMap<string, readonly string[]>;
}

function bomData(resolved: ResolvedAssembly,
  bodies: ReadonlyMap<string, readonly SolidBody[]>, documents: ReadonlyMap<string, PartDocument>): BomResolvedData {
  const subAssemblies = new Map<string, { assembly: AssemblyDocument; resolved: BomResolvedData }>();
  for (const nested of resolved.subAssemblies?.values() ?? []) {
    subAssemblies.set(nested.assemblyRef, { assembly: nested.assembly,
      resolved: bomData(nested.resolved, bodies, documents) });
  }
  return { partKeys: resolved.partKeys, bodies, documents, subAssemblies };
}

/** 組図自身の名前空間で各部品を一度だけ計算し、解決した合致と原本から表を導く。 */
export async function prepareAssemblyDrawingSource(source: Extract<DrawingSourceInput, { sourceKind: 'assembly' }>,
  sourceRef: string, documentId: string, bridge: AssemblyKernelBridge, recompute: DrawingPartRecomputer,
  shouldCancel: () => boolean, retain: (id: string) => void): Promise<PreparedAssemblyDrawing> {
  const library = source.library ?? EMPTY_PART_LIBRARY;
  // 図面の文書に入っている組図は、画面で開いていない事があるので、族の部品の表をここでも読み込んで待つ。
  const { references, standardSources, catalogFailures } = await collectLoadedAssemblyPartSources(source.document, library);
  if (catalogFailures.length > 0) throw new Error(catalogFailures.join('\n'));
  const resolvedParts = new Map<string, ResolvedPart>();
  const bodies = new Map<string, readonly SolidBody[]>();
  const documents = new Map<string, PartDocument>();
  const owners = new Map<string, readonly string[]>();
  const threadDrawingShapes = new Map<string, { projectionBodyId: string; edges: SolidBody['edges'] }>();
  for (const ref of references) {
    if (shouldCancel()) throw new Error(t('drawing.error.viewFailed'));
    const standard = standardSources.get(ref);
    let internalFailure: FailureText | undefined;
    const document = standard === undefined ? library.parts.get(ref) : buildStandardPartFromSource(standard, (text) => {
      internalFailure = text;
    });
    if (internalFailure !== undefined) throw new Error(failureMessage(internalFailure));
    if (document === undefined || document === null) throw new DrawingCreationError('drawing.error.selectSource');
    const partId = `drawing:${documentId}:${sourceRef}:${ref}`;
    retain(partId);
    const result = await recompute(document, { partId, importedShapes: library.attachments.get(ref)?.shapes, shouldCancel,
      onResolved: (resolved) => { resolvedParts.set(ref, resolved); } });
    if (shouldCancel() || result.cancelled) throw new Error(t('drawing.error.viewFailed'));
    if (result.errors.length > 0) throw new Error(result.errors.map(partErrorMessage).join('\n'));
    const resolved = resolvedParts.get(ref);
    if (resolved === undefined) throw new Error(t('drawing.error.viewFailed'));
    const keys = resolved.steps.filter((step) => step.visible && result.bodies.some((body) => body.featureId === step.featureId)).map((step) => step.key);
    if ((await bridge.checkShapeAvailability(partId, keys)).missingKeys.length > 0) throw new Error(t('drawing.error.viewFailed'));
    owners.set(partId, keys); bodies.set(ref, result.bodies); documents.set(ref, document);
    const projectionOwner = JSON.stringify(['thread-projection', documentId, sourceRef, ref]);
    const alternatives = await prepareThreadDrawingShapes({
      document, real: resolved, bodies: result.bodies, ownerId: projectionOwner, bridge, recompute,
      attachments: library.attachments.get(ref)?.shapes, shouldCancel, retain,
    });
    if (shouldCancel()) throw new Error(t('drawing.error.viewFailed'));
    if (alternatives.size > 0) owners.set(projectionOwner, [...alternatives.values()].map((shape) => shape.projectionBodyId));
    for (const [key, alternative] of alternatives) threadDrawingShapes.set(key, alternative);
  }
  const resolved = resolveConstrainedAssembly(source.document, bodies, { library, resolvedParts,
    standardPart: buildStandardPartFromSource, subAssemblies: library.assemblies });
  if (!resolved.ok) throw new Error(resolved.messages.length > 0 ? mixedFailureMessages(resolved.messages).join('\n') : t('drawing.error.assemblyConstraints'));
  const solved = resolved.resolved;
  const toDimensionInstances = (pose: ReadonlyMap<string, RigidPlacement>): readonly DrawingDimensionInstance[] => {
    const flat = flattenAssemblyGeometry(source.document, solved, pose, undefined, true);
    const instances: DrawingDimensionInstance[] = [];
    for (const component of flat.components) {
      if (!component.visible || component.suppressed || component.source.kind === 'subAssembly') continue;
      const ref = flat.partKeys.get(component.id), placement = flat.placements.get(component.id);
      if (ref === undefined || placement === undefined) continue;
      // 行IDが重なった配置も位置は別々に描き、図面の参照には今までと同じ名前を渡す。
      const componentId = flat.exactOccurrencePaths?.get(component.id)?.join('/') ?? component.id;
      const document = documents.get(ref);
      const componentMode = componentRepresentation(component);
      const usesExternalThread = componentMode !== null && document?.solids.some(feature =>
        feature.kind === 'threadShaft' && feature.modeled === (componentMode === 'modeled')) === true;
      const representation = usesExternalThread ? componentMode : null;
      for (const body of bodies.get(ref) ?? []) {
        const step = resolvedParts.get(ref)?.steps.find((entry) => entry.visible && entry.featureId === body.featureId);
        if (step === undefined) throw new Error(t('drawing.error.viewFailed'));
        instances.push({ sourceRef, componentId, bodyId: step.key, body, placement,
          ...(representation === null ? {} : { threadRepresentation: representation }) });
      }
    }
    return instances;
  };
  const toProjection = (instances: readonly DrawingDimensionInstance[]) => instances.map((instance) => ({
    bodyId: instance.bodyId, occurrenceId: instance.componentId ?? '', placement: instance.placement,
  }));
  const frameCache = new Map<string, ReturnType<NonNullable<DrawingSourceResolution['explosionForStep']>>>();
  const explosionForStep: NonNullable<DrawingSourceResolution['explosionForStep']> = (id) => {
    const cached = frameCache.get(id);
    if (cached !== undefined) return cached;
    const step = source.document.presentation.find((entry) => entry.id === id && entry.body.kind === 'explode');
    if (step === undefined) return null;
    const resolveTarget = createBodyMateTargetResolver(solved, bodies);
    const mateTargets = new Map<string, MateResidualTargetPair>();
    const jointFrames = solved.solvedJointFrames;
    if (jointFrames === undefined) return null;
    for (const mate of source.document.mates) {
      if (mate.suppressed) continue;
      const { a, b } = resolveMatePair(mate, resolveTarget);
      if (!a.ok || !b.ok) return null;
      mateTargets.set(mate.id, { a: a.target, b: b.target });
    }
    const placed = assemblyMotionPlacements({ document: source.document, resolved: solved, time: step.end, mateTargets, jointFrames });
    if (!placed.ok) return null;
    const dimensionInstances = toDimensionInstances(placed.placements);
    const center = drawingSourceCenter(dimensionInstances);
    const frame = center === null ? null : { center, dimensionInstances, instances: toProjection(dimensionInstances) };
    frameCache.set(id, frame);
    return frame;
  };
  const dimensionInstances = toDimensionInstances(solved.placements);
  const center = drawingSourceCenter(dimensionInstances);
  if (center === null) throw new DrawingCreationError('drawing.error.noSolid');
  return { owners, result: { dimensionInstances, center, explosionForStep,
    ...(threadDrawingShapes.size === 0 ? {} : { threadDrawingShapes }),
    frameDimensionGroups: frameDimensionGroups(source.document, resolved.resolved),
    bodyIds: [...new Set(dimensionInstances.map((instance) => instance.bodyId))],
    instances: toProjection(dimensionInstances),
    steelStockList: buildSteelStockList(source.document, library.assemblies, library.parts),
    bomRows: buildBom(source.document, bomData(resolved.resolved, bodies, documents), source.document.bom) } };
}
