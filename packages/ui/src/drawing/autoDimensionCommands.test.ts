import type { Dimension, DrawingDocument, OutlinedText, Vector3 } from '@pointercad/drawing';
import { expressionValueFromNumber as num } from '@pointercad/expression';
import { parseDrawing, serializeDrawing } from '@pointercad/io';
import { createDrawingDocument, createEmptyPartDocument, createSubShapeReference, IDENTITY_PLACEMENT, resolveDrawingDimensions,
  type ChamferFeature, type DrawingSourceResolution, type HoleFeature, type OriginBinding, type ResolvedDrawingView, type SolidBody, type SubShapeOrigin } from '@pointercad/model';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialDocumentState } from '../store/initialDocumentState.js';
import { useAppStore } from '../store/useAppStore.js';
import { generateDrawingAutoDimensions, runDrawingAutoDimensions } from './autoDimensionCommands.js';
import { displayDrawingAnnotations } from './annotationDisplay.js';
import { deleteSelectedDrawingElements } from './dimensionCommands.js';
import { drawingFont } from './drawingFont.js';
import { displayDrawingDimension } from './dimensionDisplay.js';

const sourceMeta = { sourceRef: 's', sourceKind: 'part' as const, fileName: 'plate.pcad', path: '', contentHash: 'hash', importedAt: '' };
const vertices: readonly Vector3[] = [[0, 0, 0], [100, 0, 0], [100, 0, 60], [0, 0, 60]];
const body: SolidBody = { featureId: 'plate', isValid: true, volume: 600, threadMarks: [], faces: [],
  mesh: { positions: new Float32Array(vertices.flat()), normals: new Float32Array(), indices: new Uint32Array(), edgePositions: new Float32Array(), triangleCount: 0 },
  vertices: vertices.map((position, index) => ({ position, index })),
  edges: [{ index: 0, curveKind: 'circle', radius: 4, length: 8 * Math.PI, axis: [0, 1, 0], axisOrigin: [30, 0, 20],
    midpoint: [26, 0, 20], start: [34, 0, 20], end: [34, 0, 20], segmentOffset: 0, segmentCount: 8 }],
};
const source: DrawingSourceResolution = { bodyIds: ['worker-key'], center: [0, 0, 0],
  dimensionInstances: [{ sourceRef: 's', bodyId: 'worker-key', placement: IDENTITY_PLACEMENT, body }] };
const initial: DrawingDocument = { ...createDrawingDocument('図面', sourceMeta), views: [{ id: 'front', name: '正面', kind: 'front',
  position: [120, 120], scale: 1, direction: [0, 1, 0], xDir: [1, 0, 0], showHidden: true, showCenterLines: true, layerId: 'layer-1' }] };
const view: ResolvedDrawingView = { viewId: 'front', name: '正面', position: [120, 120], scale: 1, visible: [], hidden: [], cuttingCurves: [] };
const circle = { curve: { kind: 'arc' as const, center: [150, 140] as const, radius: 4, startAngle: 0, endAngle: 2 * Math.PI },
  provenance: { kind: 'edge', dimensionTarget: true, bodyId: 'worker-key', edgeIndex: 0, occurrenceId: null, parameterRange: [0, 2 * Math.PI] } };
function outline(text: string, sizeMm: number): OutlinedText {
  return { status: 'ready', subpaths: [], fillRule: 'nonzero', missingCharacters: [], metrics: { fontId: 'test', sizeMm,
    advanceMm: text.length * sizeMm / 2, inkBounds: { left: 0, right: text.length * sizeMm / 2, bottom: 0, top: sizeMm } } };
}
function generate(document = initial, projections: readonly ResolvedDrawingView[] = [view]): DrawingDocument {
  const result = generateDrawingAutoDimensions(document, source, projections, outline);
  if (result === null) throw new Error('自動寸法の生成失敗');
  return result;
}
function open(document = initial): void {
  useAppStore.getState().openDrawing(document);
  useAppStore.setState({ drawingSourceResolution: source, drawingResolution: { ok: true, document,
    projection: { ok: true, views: [view], failures: [], cancelled: false },
    dimensions: resolveDrawingDimensions(document, { instances: source.dimensionInstances ?? [], modelCenter: source.center }),
    unresolvedCount: 0, sourceChangedExternally: false } });
}

function installMachiningFixture(trackHoleEdge: boolean): void {
  const instance = source.dimensionInstances?.[0];
  if (instance === undefined) throw new Error('加工を投影する本体がありません');
  type FaceOrigin = Extract<SubShapeOrigin, { shapeKind: 'face' }>['identity'];
  type EdgeOrigin = Extract<SubShapeOrigin, { shapeKind: 'edge' }>['identity'];
  const holeOrigin = { kind: 'hole-face', featureId: 'hole', center: { sketchId: 'sketch',
    producer: { kind: 'point', featureId: 'center' } }, placement: { kind: 'original' }, stage: 'bore', role: 'wall' } satisfies FaceOrigin;
  const stockOrigin = { kind: 'box-face', featureId: 'plate', role: 'front' } satisfies FaceOrigin;
  const chamferEdge = { kind: 'box-edge', featureId: 'plate', role: 'bottom-front' } satisfies EdgeOrigin;
  const roles = ['bottom-front-left', 'bottom-front-right', 'top-front-right', 'top-front-left'] as const;
  const bindings: OriginBinding[] = roles.map((role, index) => ({ state: 'unique', current: { kind: 'vertex', index },
    origin: { version: 1, shapeKind: 'vertex', identity: { kind: 'box-vertex', featureId: 'plate', role } } }));
  bindings.push({ state: 'unique', current: { kind: 'face', index: 0 }, origin: { version: 1, shapeKind: 'face', identity: holeOrigin } },
    { state: 'unique', current: { kind: 'face', index: 1 }, origin: { version: 1, shapeKind: 'face',
      identity: { kind: 'blend-face', featureId: 'chamfer', operation: 'chamfer', source: chamferEdge } } });
  if (trackHoleEdge) {
    const holeEdge = {
      version: 1, shapeKind: 'edge',
      identity: { kind: 'face-intersection-edge', featureId: holeOrigin.featureId, faces: [stockOrigin, holeOrigin] },
    } satisfies SubShapeOrigin;
    bindings.push({ state: 'unique', current: { kind: 'edge', index: 0 }, origin: holeEdge });
  }
  const tracked: SolidBody = { ...body,
    faces: [{ index: 0, surfaceKind: 'cylinder', area: 16 * Math.PI, centroid: [30, 0, 20], axis: [0, 1, 0], radius: 4,
      triangleOffset: 0, triangleCount: 0, boundaryEdgeIndices: [0] },
    { index: 1, surfaceKind: 'plane', area: 30, centroid: [45, 0, 0], axis: [0, 1, 0], radius: null,
      triangleOffset: 0, triangleCount: 0, boundaryEdgeIndices: [1] }],
    edges: [...body.edges, { index: 1, curveKind: 'line', length: 30, midpoint: [45, 0, 0], start: [30, 0, 0], end: [60, 0, 0],
      axis: [1, 0, 0], radius: null, segmentOffset: 8, segmentCount: 1 }],
    origins: { version: 1, state: 'tracked', bindings } };
  const wall = createSubShapeReference(tracked, 'face', 0);
  if (wall === null) throw new Error('穴の面の由来がありません');
  const hole: HoleFeature = { id: 'hole', name: '穴', suppressed: false, kind: 'hole', targetFeatureId: 'plate', face: wall,
    centers: [{ sketchId: 'sketch', pointFeatureId: 'center' }], diameter: num(8), depth: { kind: 'through' },
    tiltAngle: num(0), tiltAzimuth: num(0) };
  const chamfer: ChamferFeature = { id: 'chamfer', name: '面取り', suppressed: false, kind: 'chamfer', targetFeatureId: 'hole',
    targets: [{ bodyFeatureId: 'hole', index: 1, fingerprint: { kind: 'edge', curveKind: 'line', length: 30,
      position: [45, 0, 0], axis: [1, 0, 0], radius: null } }],
    size: { kind: 'distanceAngle', distance: num(1), angle: num(45) }, swapReferenceFace: false };
  const document = { ...createEmptyPartDocument(), solids: [hole, chamfer] };
  const drawingSourceResolution = { ...source, dimensionInstances: [{ ...instance, body: tracked }] };
  const chamferProjection = { curve: { kind: 'segment' as const, from: [150, 120] as const, to: [180, 120] as const },
    provenance: { ...circle.provenance, edgeIndex: 1, parameterRange: [0, 30] } };
  const projected = { ...view, visible: [circle, chamferProjection, chamferProjection] };
  open();
  const resolved = useAppStore.getState().drawingResolution;
  if (resolved?.ok !== true) throw new Error('加工を含む正面図がありません');
  useAppStore.setState({ drawingSources: { sources: [{ metadata: sourceMeta, document }] }, drawingSourceResolution,
    drawingResolution: { ...resolved, projection: { ...resolved.projection, views: [projected] } } });
}

describe('自動寸法の操作と更新(P8-40)', () => {
  beforeEach(() => {
    useAppStore.setState(createInitialDocumentState());
    vi.spyOn(drawingFont, 'load').mockResolvedValue('ready');
    vi.spyOn(drawingFont, 'outline').mockImplementation(outline);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('100×60の板から2本の実寸法を生成する', () => {
    const next = generate();
    expect(next.dimensions).toHaveLength(2);
    expect(resolveDrawingDimensions(next, { instances: source.dimensionInstances ?? [], modelCenter: source.center }).map((item) => item.value)).toEqual([100, 60]);
  });
  it('自動寸法の現頂点に意味起点を保存し、追跡不能点を裸参照で補わない', () => {
    const instance = source.dimensionInstances?.[0];
    if (instance === undefined) throw new Error('図面instanceなし');
    const roles = ['bottom-front-left', 'bottom-front-right', 'top-front-right', 'top-front-left'] as const;
    const bindings = roles.map((role, index) => ({ origin: { version: 1 as const, shapeKind: 'vertex' as const,
      identity: { kind: 'box-vertex' as const, featureId: 'plate', role } },
      state: 'unique' as const, current: { kind: 'vertex' as const, index } }));
    const first = bindings[0];
    if (first === undefined) throw new Error('起点なし');
    const tracked: SolidBody = { ...body, origins: { version: 1, state: 'tracked', bindings } };
    const current: DrawingSourceResolution = { ...source, dimensionInstances: [{ ...instance, body: tracked }] };
    const next = generateDrawingAutoDimensions(initial, current, [view], outline);
    expect(next?.dimensions).toHaveLength(2);
    const refs = next?.dimensions.flatMap((dimension) => dimension.targets.flatMap((target) => target.kind === 'subShape' ? [target.ref] : []));
    expect(refs?.length).toBeGreaterThan(0);
    expect(refs?.every((ref) => ref.origin?.shapeKind === 'vertex')).toBe(true);
    const split: SolidBody = { ...tracked, origins: { version: 1, state: 'tracked', bindings: [
      { origin: first.origin, state: 'split', candidates: [{ kind: 'vertex', index: 0 }, { kind: 'vertex', index: 9 }] },
      ...bindings.slice(1),
    ] } };
    const without = generateDrawingAutoDimensions(initial,
      { ...current, dimensionInstances: [{ ...instance, body: split }] }, [view], outline);
    expect(without).not.toBeNull();
    expect(without?.dimensions.flatMap((dimension) => dimension.targets.flatMap((target) =>
      target.kind === 'subShape' ? [target.ref.index] : []))).not.toContain(0);
    expect(initial.dimensions).toHaveLength(0);
  });
  it('同名bodyの別sourceや重複instanceを自動寸法へ混ぜない', () => {
    const instance = source.dimensionInstances?.[0];
    if (instance === undefined) throw new Error('図面instanceなし');
    const wrong = { ...source, dimensionInstances: [{ ...instance, sourceRef: 'other' }] };
    expect(generateDrawingAutoDimensions(initial, wrong, [view], outline)).toBeNull();
    expect(generateDrawingAutoDimensions(initial,
      { ...source, dimensionInstances: [instance, instance] }, [view], outline)).toBeNull();
  });
  it('再実行でも同じIDと順序になり自動寸法が増殖しない', () => {
    const once = generate(); expect(generate(once)).toEqual(once);
  });
  it('補助図の解決済み基底で外形を測り、表示と同じ文字高さを使う', () => {
    const document = { ...initial, sheet: { ...initial.sheet, textHeight: 5 } };
    const rotated = { ...initial.views[0], xDir: [0, 0, 1] as const };
    const resolvedSource = { ...source, viewFrames: new Map([['front', { view: rotated, modelCenter: source.center }]]) };
    const measure = vi.fn(outline);
    const next = generateDrawingAutoDimensions(document, resolvedSource, [view], measure);
    if (next === null) throw new Error('回転図の自動寸法なし');
    expect(resolveDrawingDimensions(next, { instances: source.dimensionInstances ?? [], modelCenter: source.center,
      viewFrames: resolvedSource.viewFrames }).map((dimension) => dimension.value)).toEqual([60, 100]);
    expect(measure.mock.calls.every((call) => call[1] === 5)).toBe(true);
  });
  it('切り抜きの外の頂点から外形寸法を作らない', () => {
    const clipped = { ...source, viewFrames: new Map([['front', { view: initial.views[0], modelCenter: source.center,
      clips: [{ kind: 'polygon' as const, points: [[20, 10], [80, 10], [80, 50], [20, 50]] as const }] }]]) };
    expect(generateDrawingAutoDimensions(initial, clipped, [view], outline)).toBeNull();
    expect(initial.dimensions).toHaveLength(0);
  });
  it('非表示の図を自動記入の対象に戻さない', () => {
    const document = { ...initial, layers: initial.layers.map((layer) => layer.id === 'layer-1' ? { ...layer, visible: false } : layer) };
    expect(generate(document).dimensions).toHaveLength(0);
  });
  it('手動寸法の対象と配置と参照を保持する', () => {
    const base = generate();
    const manual: Dimension = { ...base.dimensions[0], id: 'dim-1', origin: 'manual', placement: { commonNormalCoordinate: 300, textPosition: [10, 300] } };
    const next = generate({ ...base, dimensions: [...base.dimensions, manual] });
    expect(next.dimensions.find((dimension) => dimension.id === manual.id)).toBe(manual);
    expect(next.dimensions.filter((dimension) => dimension.measurement === manual.measurement
      && JSON.stringify(dimension.targets) === JSON.stringify(manual.targets))).toEqual([manual]);
  });
  it('同じ位置の手動寸法を動かさず、字体の実測囲みが重ならない位置へ自動寸法を置く', () => {
    const base = generate();
    const manual: Dimension = { ...base.dimensions[0], id: 'manual', origin: 'manual' };
    const next = generate({ ...base, dimensions: [manual] });
    const context = { instances: source.dimensionInstances ?? [], modelCenter: source.center };
    const displays = resolveDrawingDimensions(next, context).map((dimension) => displayDrawingDimension(next, dimension, outline));
    const fixed = displays[0].bounds;
    if (fixed === null) throw new Error('手動寸法の字体がない');
    for (const { bounds } of displays.slice(1)) {
      if (bounds === null) throw new Error('自動寸法の字体がない');
      expect(bounds.left < fixed.right + 2 && fixed.left < bounds.right + 2
        && bounds.bottom < fixed.top + 2 && fixed.bottom < bounds.top + 2).toBe(false);
    }
    expect(next.dimensions[0]).toBe(manual);
    expect(generate(next)).toEqual(next);
  });
  it('見えている円は径1本と穴位置2本を追加する', () => {
    const next = generate(initial, [{ ...view, visible: [circle] }]);
    expect(next.dimensions).toHaveLength(5);
    expect(next.dimensions.filter((item) => item.kind === 'diameter')).toHaveLength(1);
  });
  it.each([{ tracked: true, coordinates: 1 }, { tracked: false, coordinates: 0 }])(
    '穴と面取りの注記を同じ操作で付け、輪郭の由来の有無 ($tracked) に応じ座標を作る', async ({ tracked, coordinates }) => {
      installMachiningFixture(tracked);
      expect(await runDrawingAutoDimensions()).toBe(true);
      const current = useAppStore.getState();
      const { drawing, drawingSourceResolution: geometry, drawingSources } = current;
      if (drawing === null || geometry === null) throw new Error('加工指示を記入した図面がありません');
      expect(drawing.annotations).toEqual([
        expect.objectContaining({ machiningNoteKind: 'hole', machiningFeatureId: 'hole' }),
        expect.objectContaining({ machiningNoteKind: 'chamfer', machiningFeatureId: 'chamfer' }),
      ]);
      const displayed = displayDrawingAnnotations(drawing, geometry, drawingSources, outline)
        .flatMap((item) => item.texts?.map((text) => text.text) ?? []);
      expect(displayed).toEqual(expect.arrayContaining(['φ8', 'C1']));
      const coordinate = drawing.dimensions.filter((item) => item.kind === 'coordinate');
      expect(coordinate).toHaveLength(coordinates);
      if (tracked) expect(coordinate[0].targets[1]).toMatchObject({ kind: 'subShape', ref: { index: 0 } });
      expect(drawing.dimensions.every((item) => item.kind !== 'diameter')).toBe(true);
      const saved = parseDrawing(serializeDrawing(drawing));
      if (!saved.ok) throw new Error(JSON.stringify(saved.error));
      expect(saved.document.annotations).toEqual(drawing.annotations);
      expect(saved.document.dimensions).toEqual(drawing.dimensions);
    },
  );
  it('同じ辺の投影線が分割されても穴の数を重複させない', () => {
    const next = generate(initial, [{ ...view, visible: [circle, circle] }]);
    expect(next.dimensions).toHaveLength(5);
  });
  it('隠れた円を見えている穴として記入しない', () => {
    expect(generate(initial, [{ ...view, hidden: [circle] }]).dimensions).toHaveLength(2);
  });
  it('由来の分からない輪郭を穴の寸法へ変えない', () => {
    expect(generate(initial, [{ ...view, visible: [{ ...circle, provenance: { kind: 'silhouette', dimensionTarget: false } }] }]).dimensions).toHaveLength(2);
  });
  it('自動寸法ボタンは1回の更新で追加しUndo/Redoできる', async () => {
    open(); const version = useAppStore.getState().documentVersion;
    expect(await runDrawingAutoDimensions()).toBe(true);
    expect(useAppStore.getState().documentVersion).toBe(version + 1);
    expect(useAppStore.getState().drawing?.dimensions).toHaveLength(2);
    useAppStore.getState().undo(); expect(useAppStore.getState().drawing).toBe(initial);
    useAppStore.getState().redo(); expect(useAppStore.getState().drawing?.dimensions).toHaveLength(2);
  });
  it('自動寸法を1本だけ削除してUndo1回で復元する', () => {
    const next = generate(); open(next);
    useAppStore.getState().selectDrawingIds([next.dimensions[0].id]);
    expect(deleteSelectedDrawingElements()).toBe(true);
    expect(useAppStore.getState().drawing?.dimensions).toHaveLength(1);
    useAppStore.getState().undo(); expect(useAppStore.getState().drawing).toBe(next);
  });
  it('字体が読めなければ推測幅で配置せず理由を出す', async () => {
    open(); vi.spyOn(drawingFont, 'load').mockResolvedValue('failed');
    expect(await runDrawingAutoDimensions()).toBe(false);
    expect(useAppStore.getState().drawing).toBe(initial);
    expect(useAppStore.getState().drawingMessage).toContain('字体');
  });
  it('字体の読込中に文書を閉じたら古い結果を追加しない', async () => {
    open();
    vi.spyOn(drawingFont, 'load').mockImplementation(() => {
      useAppStore.getState().closeDrawing(); return Promise.resolve('ready');
    });
    expect(await runDrawingAutoDimensions()).toBe(false);
    expect(useAppStore.getState().drawing).toBeNull();
  });
  it('形の再計算中は古い形へ自動寸法を付けない', async () => {
    open(); useAppStore.setState({ drawingBusy: true });
    expect(await runDrawingAutoDimensions()).toBe(false);
    expect(useAppStore.getState().drawing?.dimensions).toHaveLength(0);
  });
  it('字体待ちの間に再計算が始まった場合も古い投影へ寸法を追加しない', async () => {
    open(); vi.spyOn(drawingFont, 'load').mockImplementation(() => {
      useAppStore.setState({ drawingBusy: true }); return Promise.resolve('ready');
    });
    expect(await runDrawingAutoDimensions()).toBe(false);
    expect(useAppStore.getState().drawing).toBe(initial);
  });
  it('密集した文字を規定回数で避けられなかったときは件数を隠さない', async () => {
    const base = generate(), manual: Dimension = { ...base.dimensions[0], id: 'manual', origin: 'manual' };
    open({ ...initial, dimensions: [manual] });
    vi.spyOn(drawingFont, 'outline').mockImplementation((text, size) => ({ ...outline(text, size), metrics: {
      fontId: 'large-test', sizeMm: size, advanceMm: 1000, inkBounds: { left: 0, right: 1000, bottom: 0, top: 1000 },
    } }));
    expect(await runDrawingAutoDimensions()).toBe(true);
    expect(useAppStore.getState().drawingMessage).toContain('重な');
    expect(useAppStore.getState().drawing?.dimensions.find((item) => item.id === manual.id)).toBe(manual);
  });
});
