/**
 * 組立の規格部品 1 つを指す図面の参照の検査の支え。組図の組み立て(prepareAssemblyDrawingSource)は本物を通し、形の計算だけを、
 * 部品の文書を解いた結果と手作りの辺 1 本に替える。
 */
import type { DimensionTarget, DrawingDocument, DrawingView } from '@pointercad/drawing';
import {
  addComponent, createAssemblyDocument, createComponentFor, createDrawingDocument, drawingShapeTarget, representationChanges,
  resolveDrawingDimensions, resolvePart, type AssemblyDocument, type AssemblyKernelBridge, type ComponentSource,
  type DrawingDimensionInstance, type DrawingSourceResolution, type SolidBody, type ThreadRepresentation,
} from '@pointercad/model';

import { beginDocumentRequest } from '../store/documentRequest.js';
import { useAppStore } from '../store/useAppStore.js';
import type { DrawingPartRecomputer } from './attachDrawing.js';
import { prepareAssemblyDrawingSource } from './prepareAssemblyDrawingSource.js';

/** 長さ 20 の辺 1 本の形。表し方を替えても同じ辺なので、形の照合だけでは替わった事が分からない。 */
function bodyOf(featureId: string): SolidBody {
  return { featureId, mesh: { positions: new Float32Array([-50, -50, -50, 50, 50, 50]), normals: new Float32Array(),
    indices: new Uint32Array(), edgePositions: new Float32Array(), triangleCount: 0 }, volume: 1, isValid: true, bodyKind: 'solid',
  faces: [], vertices: [], threadMarks: [], edges: [{ index: 0, curveKind: 'line', length: 20, midpoint: [10, 0, 0], start: [0, 0, 0],
    end: [20, 0, 0], axis: [1, 0, 0], radius: null, segmentOffset: 0, segmentCount: 1 }] };
}

const recompute: DrawingPartRecomputer = (document, options) => {
  const resolved = resolvePart(document);
  options.onResolved?.(resolved);
  return Promise.resolve({ sketches: [], bodies: resolved.liveBodyIds.map(bodyOf), errors: [], cacheHits: 0, cancelled: false,
    generation: 0, appearanceMatches: [] });
};
const available: Pick<AssemblyKernelBridge, 'checkShapeAvailability'> = {
  checkShapeAvailability: (partId) => Promise.resolve({ partId, missingKeys: [] }),
};

export function assemblyWith(source: ComponentSource): AssemblyDocument {
  const document = createAssemblyDocument('ねじの部品');
  return addComponent(document, createComponentFor(document, source));
}

/** 組立の部品 1 つの表し方を替えた組立(画面の切り替えと同じ計画で作った保存の元)。 */
export function switched(document: AssemblyDocument, representation: ThreadRepresentation): AssemblyDocument {
  const [change] = representationChanges(document, null, representation);
  return { ...document, components: document.components.map((component) => ({ ...component, source: change.source })) };
}

/** 図面の元を解く。結果は openInStore で当てるので、待つ間に開いている文書が替わっていたら、渡さずに検査を失敗させる。 */
export async function sourceOf(document: AssemblyDocument): Promise<DrawingSourceResolution> {
  const request = beginDocumentRequest('test.assemblyDrawingSource');
  const { result } = await prepareAssemblyDrawingSource({ sourceKind: 'assembly', document }, 'source', 'drawing-1',
    available as AssemblyKernelBridge, recompute, () => false, () => undefined);
  if (!request.isCurrent()) throw new Error('図面の元を解く間に、開いている文書が替わりました');
  return result;
}

export const view: DrawingView = { id: 'front', name: '正面', kind: 'front', position: [100, 100], scale: null,
  direction: [0, 1, 0], xDir: [1, 0, 0], showHidden: true, showCenterLines: true, layerId: 'layer-1' };

/** 辺を選んだ時に作る参照(画面で選ぶ時・自動の寸法と同じ共通の口)。 */
export function edgeTarget(instance: DrawingDimensionInstance): Extract<DimensionTarget, { kind: 'subShape' }> {
  return drawingShapeTarget(instance, view.id, { bodyFeatureId: instance.body.featureId, index: 0,
    fingerprint: { kind: 'edge', curveKind: 'line', length: 20, position: [10, 0, 0], axis: [1, 0, 0], radius: null } });
}

export function drawingWith(target: DimensionTarget): DrawingDocument {
  return { ...createDrawingDocument('図面', { sourceRef: 'source', sourceKind: 'assembly', fileName: 'a.pcada', path: '',
    contentHash: 'hash', importedAt: '' }), views: [view], dimensions: [{ id: 'dim-1', kind: 'length', measurement: 'trueDistance',
    targets: [target], placement: { commonNormalCoordinate: 10, textPosition: null }, reference: false, origin: 'manual',
    layerId: 'layer-1' }] };
}

export function dimensionOf(document: DrawingDocument, source: DrawingSourceResolution) {
  return resolveDrawingDimensions(document, { instances: source.dimensionInstances ?? [], modelCenter: source.center })[0];
}

export function openInStore(document: DrawingDocument, source: DrawingSourceResolution): void {
  useAppStore.getState().openDrawing(document);
  useAppStore.setState({ drawingBusy: false, drawingSourceResolution: source, drawingResolution: { ok: true, document,
    projection: { ok: true, views: [], failures: [], cancelled: false }, dimensions: [], unresolvedCount: 1, sourceChangedExternally: false } });
}
