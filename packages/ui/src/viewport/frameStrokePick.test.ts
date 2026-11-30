import {
  addComponent, createAssemblyDocument, createComponentFor, createStandardPartSource, steelProductOptions, steelProducts, type Vec3,
  type WorkPlane,
} from '@pointercad/model';
import { describe, expect, it, vi } from 'vitest';

import type { SubShapeBody } from '../solid/subShapeSelection.js';
import { frameStrokeHitAt } from './frameStrokePick.js';

type FrameStrokePickSource = Parameters<typeof frameStrokeHitAt>[0];

/* 一筆書きの配置(E-08)の押下: 見えている部品の頂点(画面で 6px 以内の一番近い物)、無ければ前の点の高さの面の上の点。 */
const plate = (vertices: readonly Vec3[]): SubShapeBody => ({
  featureId: 'plate', mesh: { edgePositions: new Float32Array() }, faces: [], edges: [],
  vertices: vertices.map((position, index) => ({ index, position })),
});

function source(options: { readonly visible?: boolean; readonly suppressed?: boolean } = {}): FrameStrokePickSource {
  return {
    components: [{ id: 'c1', suppressed: options.suppressed ?? false, visible: options.visible ?? true }],
    // 部品は X へ 100 動かして置く(頂点はワールドの点で返す)。
    placements: new Map([['c1', { position: [100, 0, 0], rotation: [0, 0, 0, 1] }]]),
    partKeys: new Map([['c1', 'part']]),
    bodies: new Map([['part', [plate([[0, 0, 10], [50, 0, 10]])]]]),
  };
}

/** 画面の写し方: ワールドの X・Y をそのまま画素にする(上から見た形)。面の上の点は渡された面の高さで返す。 */
const scene = {
  worldToScreen: (point: Vec3): readonly [number, number] => [point[0], point[1]],
  screenToPlanePoint: vi.fn((x: number, y: number, plane: WorkPlane): Vec3 => [x, y, plane.origin[2]]),
};
const STROKE = { points: [[0, 0, 40]] as const, closed: false, up: 'z' } as const;

describe('一筆書きの押下の当たり', () => {
  it('画面で 6px 以内の頂点はワールドの点(置いた位置を含む)、二つあれば近い方', () => {
    expect(frameStrokeHitAt(source(), scene, [104, 3], STROKE)).toEqual({ kind: 'vertex', point: [100, 0, 10] });
    expect(frameStrokeHitAt(source(), scene, [147, 0], STROKE)).toEqual({ kind: 'vertex', point: [150, 0, 10] });
  });

  it('頂点が遠い・隠した・抑制した部品なら、前の点の高さの面の上の点', () => {
    expect(frameStrokeHitAt(source(), scene, [120, 30], STROKE)).toEqual({ kind: 'level', point: [120, 30, 40] });
    expect(frameStrokeHitAt(source({ visible: false }), scene, [100, 0], STROKE)).toEqual({ kind: 'level', point: [100, 0, 40] });
    expect(frameStrokeHitAt(source({ suppressed: true }), scene, [100, 0], STROKE)).toEqual({ kind: 'level', point: [100, 0, 40] });
  });

  it('頂点が優先で、頂点への吸着を切ると同じ画面位置で方眼を拾う', () => {
    const grid = { spacing: 20, radiusPixels: 12, extent: 100 };
    expect(frameStrokeHitAt(source(), scene, [104, 3], STROKE, 6, grid))
      .toEqual({ kind: 'vertex', point: [100, 0, 10] });
    expect(frameStrokeHitAt(source(), scene, [104, 3], STROKE, null, grid))
      .toEqual({ kind: 'grid', point: [100, 0, 40] });
    expect(frameStrokeHitAt(source(), scene, [122, 3], STROKE, null, grid))
      .toEqual({ kind: 'level', point: [122, 3, 40] });
  });

  it('面と視線が平行(面の上の点が無い)・面の口が無い時は null', () => {
    expect(frameStrokeHitAt(source(), { ...scene, screenToPlanePoint: () => null }, [120, 30], STROKE)).toBeNull();
    expect(frameStrokeHitAt(source(), { worldToScreen: scene.worldToScreen }, [120, 30], STROKE)).toBeNull();
  });


  it('keeps a reversed steel section midpoint in world space and only with a visible body', () => {
    const empty = createAssemblyDocument('stroke-midpoint');
    // The steel picker places a steel product (its options), the same as the other placement tests.
    const product = steelProducts('SS400', 'equalAngle').find((row) => row.size === 'L 50×50×6');
    if (product === undefined) throw new Error('L 50×50×6 is not a steel product');
    const component = createComponentFor(empty,
      createStandardPartSource(product.catalog, product.size, { ...steelProductOptions(product), length: '150*2' }));
    const document = addComponent(empty, component);
    const viewport: FrameStrokePickSource = { components: document.components,
      placements: new Map([[component.id, { position: [35, 65, 200], rotation: [0, 1, 0, 0] }]]),
      partKeys: new Map([[component.id, 'steel']]), bodies: new Map([['steel', [plate([])]]]) };
    const snap = { document, radiusPixels: 6 };
    const grid = { spacing: 10, radiusPixels: 6, extent: 100 };
    const pointer = [10, 90] as const;
    expect(frameStrokeHitAt({ ...viewport, midpointSnap: snap }, scene, pointer, STROKE, 6, grid))
      .toEqual({ kind: 'midpoint', point: [10, 90, 50] });
    const sideView = { ...scene, worldToScreen: (point: Vec3): readonly [number, number] => [point[0], point[2]] };
    expect(frameStrokeHitAt({ ...viewport, midpointSnap: snap }, sideView, [10, 124], STROKE, 6))
      .toEqual({ kind: 'midpoint', division: '1/4', point: [10, 90, 125] });
    expect(frameStrokeHitAt({ ...viewport, midpointSnap: snap }, sideView, [10, 101], STROKE, 6))
      .toEqual({ kind: 'midpoint', division: '1/3', point: [10, 90, 100] });
    expect(frameStrokeHitAt({ ...viewport, midpointSnap: snap }, sideView, [10, -24], STROKE, 6))
      .toEqual({ kind: 'midpoint', division: '3/4', point: [10, 90, -25] });
    expect(frameStrokeHitAt({ ...viewport, midpointSnap: snap }, sideView, [10, -1], STROKE, 6))
      .toEqual({ kind: 'midpoint', division: '2/3', point: [10, 90, 0] });
    expect(frameStrokeHitAt(viewport, sideView, [10, 125], STROKE, null))
      .toEqual({ kind: 'level', point: [10, 125, 40] });
    const withVertex = { ...viewport, bodies: new Map([['steel', [plate([[25, 25, 10]])]]]) };
    expect(frameStrokeHitAt({ ...withVertex, midpointSnap: snap }, scene, pointer, STROKE, 6, grid))
      .toEqual({ kind: 'vertex', point: [10, 90, 190] });
    expect(frameStrokeHitAt({ ...viewport, bodies: new Map(), midpointSnap: snap }, scene, pointer, STROKE, 6, grid))
      .toEqual({ kind: 'grid', point: [10, 90, 40] });
    expect(frameStrokeHitAt(viewport, scene, pointer, STROKE, 6, grid))
      .toEqual({ kind: 'grid', point: [10, 90, 40] });
  });
});
