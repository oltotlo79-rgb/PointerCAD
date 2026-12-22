import {
  isValidLayerColor,
  type DrawingDocument,
  type DrawingLayer,
} from '@pointercad/drawing';

import { nextDrawingLayerId } from './createDrawingDocument.js';

/** 追加・編集を断る理由。画面に出す文は packages/ui の一覧が持つ。 */
type DrawingLayerRefusal =
  'invalidName' | 'invalidColor' | 'invalidWidth' | 'invalidLineType' | 'duplicateName' | 'missing';

interface DrawingLayerFailure {
  readonly ok: false;
  readonly reason: DrawingLayerRefusal;
}

function layerFailure(reason: DrawingLayerRefusal): DrawingLayerFailure {
  return { ok: false, reason };
}

function validateLayer(document: DrawingDocument, layer: DrawingLayer, replacingId?: string): DrawingLayerFailure | null {
  if (layer.name.trim() === '') return layerFailure('invalidName');
  if (!isValidLayerColor(layer.color)) return layerFailure('invalidColor');
  if (!Number.isFinite(layer.lineWidth) || layer.lineWidth <= 0) return layerFailure('invalidWidth');
  if (!['solid', 'dashed', 'chain', 'chain2', 'zigzag'].includes(layer.lineType)) return layerFailure('invalidLineType');
  if (document.layers.some((entry) => entry.id !== replacingId && entry.name.trim() === layer.name.trim())) {
    return layerFailure('duplicateName');
  }
  return null;
}

export type DrawingLayerEditResult =
  | { readonly ok: true; readonly document: DrawingDocument }
  | DrawingLayerFailure;

export interface NewDrawingLayer {
  readonly name: string;
  readonly visible?: boolean;
  readonly printable?: boolean;
  readonly color?: string;
  readonly lineType?: DrawingLayer['lineType'];
  readonly lineWidth?: number;
}

export function addDrawingLayer(
  document: DrawingDocument,
  input: NewDrawingLayer,
): DrawingLayerEditResult {
  const layer: DrawingLayer = {
    id: nextDrawingLayerId(document),
    name: input.name.trim(),
    visible: input.visible ?? true,
    printable: input.printable ?? true,
    color: input.color ?? '#000000',
    lineType: input.lineType ?? 'solid',
    lineWidth: input.lineWidth ?? 0.25,
  };
  const failure = validateLayer(document, layer);
  if (failure !== null) return failure;
  return { ok: true, document: { ...document, layers: [...document.layers, layer] } };
}

export function replaceDrawingLayer(
  document: DrawingDocument,
  layerId: string,
  replacement: DrawingLayer,
): DrawingLayerEditResult {
  const existing = document.layers.find((layer) => layer.id === layerId);
  if (existing === undefined || replacement.id !== layerId) {
    return layerFailure('missing');
  }
  const failure = validateLayer(document, replacement, layerId);
  if (failure !== null) return failure;
  const layer = { ...replacement, name: replacement.name.trim() };
  if (JSON.stringify(existing) === JSON.stringify(layer)) return { ok: true, document };
  return {
    ok: true,
    document: {
      ...document,
      layers: document.layers.map((entry) => entry.id === layerId ? layer : entry),
    },
  };
}

export interface RemoveDrawingLayerResult {
  readonly document: DrawingDocument;
  /** 確認表示へ出すため、削除前に数えた要素数。 */
  readonly removedElementCount: number;
  /** 削除を断った理由。知らないレイヤーを渡した時は断らずに元の文書を返す。 */
  readonly reason?: 'last';
}

function countLayerElements(
  elements: readonly { readonly layerId: string }[],
  layerId: string,
): number {
  return elements.filter((element) => element.layerId === layerId).length;
}

/** レイヤーと、それを参照する図・寸法・注記・表・風船をまとめて消す(FR-730)。 */
export function removeDrawingLayer(
  document: DrawingDocument,
  layerId: string,
): RemoveDrawingLayerResult {
  const removedElementCount =
    countLayerElements(document.views, layerId)
    + countLayerElements(document.dimensions, layerId)
    + countLayerElements(document.annotations, layerId)
    + countLayerElements(document.tables, layerId)
    + countLayerElements(document.balloons, layerId)
    + countLayerElements(document.datums, layerId)
    + countLayerElements(document.gdtFrames, layerId)
    + countLayerElements(document.weldSymbols, layerId);
  if (!document.layers.some((layer) => layer.id === layerId)) {
    return { document, removedElementCount: 0 };
  }
  if (document.layers.length === 1) return { document, removedElementCount: 0, reason: 'last' };
  return {
    removedElementCount,
    document: {
      ...document,
      layers: document.layers.filter((layer) => layer.id !== layerId),
      views: document.views.filter((view) => view.layerId !== layerId),
      dimensions: document.dimensions.filter((dimension) => dimension.layerId !== layerId),
      annotations: document.annotations.filter((annotation) => annotation.layerId !== layerId),
      tables: document.tables.filter((table) => table.layerId !== layerId),
      balloons: document.balloons.filter((balloon) => balloon.layerId !== layerId),
      datums: document.datums.filter((datum) => datum.layerId !== layerId),
      gdtFrames: document.gdtFrames.filter((frame) => frame.layerId !== layerId),
      weldSymbols: document.weldSymbols.filter((symbol) => symbol.layerId !== layerId),
    },
  };
}

export function reorderDrawingLayer(
  document: DrawingDocument,
  layerId: string,
  targetIndex: number,
): DrawingDocument {
  const index = document.layers.findIndex((layer) => layer.id === layerId);
  if (index < 0 || !Number.isFinite(targetIndex)) {
    return document;
  }
  const layers = [...document.layers];
  const [moved] = layers.splice(index, 1);
  if (moved === undefined) {
    return document;
  }
  const boundedIndex = Math.max(0, Math.min(layers.length, Math.trunc(targetIndex)));
  if (boundedIndex === index) return document;
  layers.splice(boundedIndex, 0, moved);
  return { ...document, layers };
}
