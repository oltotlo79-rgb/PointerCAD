import { expectWithinBudget } from '@pointercad/test-utils';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { extractEdges } from '../occt/extractEdges.js';
import { writeBrepBytes } from '../occt/brepBytes.js';
import { loadOcctForNode } from '../occt/loadOcct.node.js';
import { resolveEdgeReference, resolveFaceReference, scoreFace, SUB_SHAPE_MATCH_THRESHOLD } from '../occt/matchSubShape.js';
import * as primitiveModule from '../occt/makePrimitive.js';
import { createKernelApi } from './kernelApi.js';
import { makeExtrudeSolid } from '../occt/makeSolidSweep.js';
import { makeSpring } from '../occt/makeSpring.js';
import { buildSolidBodyMesh } from '../occt/solidMesh.js';
import { collectSubShapes } from '../occt/subShapes.js';
import { tessellate } from '../occt/tessellate.js';
import { solidFaceQuery as faceQuery } from '../occt/solidFaceQuery.testSupport.js';
import type {
  AppearanceQuery,
  CurveSpec,
  FilletStepSpec,
  HoleStepSpec,
  PrimitiveShapeSpec,
  PrimitiveStepSpec,
  SolidBodyMesh,
  SolidEdgeInfo,
  SolidFaceInfo,
  SolidProgress,
  SolidRecomputeRequest,
  SolidStepRequest,
  SolidStepSpec,
  SolidVertexInfo,
  SpringStepSpec,
  SubShapeQuery,
  ThruSectionsStepSpec,
  Vec3Tuple,
} from '../types.js';
import { recomputeSolids, solidMeshBuffers, localCachedReferenceMesh, type CachedSolid } from './recomputeSolids.js';
import { createShapeCache, type ShapeCache } from './shapeCache.js';

const { makePrimitive } = primitiveModule;

/** 原点を角とする長方形の閉ループ(z = 0 の XY 面)。押し出すと直方体になる。 */
function rectangle(width: number, depth: number): readonly CurveSpec[] {
  return [
    { kind: 'segment', from: [0, 0, 0], to: [width, 0, 0] },
    { kind: 'segment', from: [width, 0, 0], to: [width, depth, 0] },
    { kind: 'segment', from: [width, depth, 0], to: [0, depth, 0] },
    { kind: 'segment', from: [0, depth, 0], to: [0, 0, 0] },
  ];
}

/** 押し出しの段を 1 つ作る。距離は mm、向きは +Z。 */
function extrudeStep(
  id: string,
  key: string,
  width: number,
  depth: number,
  distance: number,
  visible = true,
): SolidStepRequest {
  return {
    key,
    id,
    label: id,
    visible,
    step: {
      kind: 'extrude',
      profile: rectangle(width, depth),
      direction: [0, 0, 1],
      distance,
    },
  };
}

/** ブーリアンの段を 1 つ作る。 */
function booleanStep(
  id: string,
  key: string,
  operation: 'union' | 'subtract' | 'intersect',
  targetKey: string,
  toolKey: string,
): SolidStepRequest {
  return {
    key,
    id,
    label: id,
    visible: true,
    step: { kind: 'boolean', operation, targetKey, toolKey },
  };
}

function request(steps: readonly SolidStepRequest[]): SolidRecomputeRequest {
  return { steps, generation: 1 };
}

/**
 * 表面積(`SolidBodyMesh.area`)まで測らせる依頼(P5 タスク14、統括の決定 2026-09-05)。
 * 既定では測らないので、面積を見る検査はこちらを使う。
 */
function requestWithAreas(steps: readonly SolidStepRequest[]): SolidRecomputeRequest {
  return { steps, generation: 1, measureAreas: true };
}

/** 外観の面の照合(FR-1106、P5 タスク3)を頼む依頼。 */
function requestWithAppearance(
  steps: readonly SolidStepRequest[],
  appearanceQueries: readonly AppearanceQuery[],
  measureAreas = false,
): SolidRecomputeRequest {
  return { steps, generation: 1, appearanceQueries, measureAreas };
}

/** 40 × 30 を 10 押し出した体積。40·30·10 = 12000 mm³(手計算)。 */
const EXTRUDE_VOLUME = 12000;
/** 20 × 20 を 5 押し出した体積。20·20·5 = 2000 mm³(手計算)。 */
const SECOND_VOLUME = 2000;
/** 20 × 20 を 20 押し出した体積。20³ = 8000 mm³(手計算)。 */
const BIG_VOLUME = 8000;
/** 10 × 10 を 10 押し出した体積。10³ = 1000 mm³(手計算)。 */
const SMALL_VOLUME = 1000;
/** 小さい箱は大きい箱にすっかり含まれるので、差は 8000 − 1000 = 7000 mm³。 */
const SUBTRACT_VOLUME = BIG_VOLUME - SMALL_VOLUME;

/** 検査用のキャッシュ。本物を包んで「作り直した段の数」を数える。 */
interface TestCache {
  readonly cache: ShapeCache<CachedSolid>;
  /**
   * set が呼ばれた回数 = OCCT で作り直した段の数。
   * メソッドではなく関数の値として宣言する(取り出して使うため。unbound-method 対策)。
   */
  readonly built: () => number;
}

const openCaches: ShapeCache<CachedSolid>[] = [];

/** 実際の形のボールねじの溝(P-14c)を作った結果と、削った体積 ÷ 管の体積。 */
interface BallScrewGrooveCut {
  readonly cache: ShapeCache<CachedSolid>;
  readonly result: Awaited<ReturnType<typeof recomputeSolids>>;
  readonly removedOverTube: number;
}

function newCache(measureMeshBytes = false, measureWholeBackings = false): TestCache {
  const inner = measureMeshBytes
    ? createShapeCache<CachedSolid>(undefined, ({ mesh }) => mesh.positions.byteLength
      + mesh.normals.byteLength + mesh.indices.byteLength + mesh.edgePositions.byteLength,
      measureWholeBackings ? ({ mesh }) => solidMeshBuffers(mesh) : undefined)
    : createShapeCache<CachedSolid>();
  let built = 0;
  const cache: ShapeCache<CachedSolid> = {
    get: (key) => inner.get(key),
    set: (key, entry) => {
      built += 1;
      inner.set(key, entry);
    },
    has: (key) => inner.has(key),
    delete: (key) => inner.delete(key),
    retain: (liveKeys) => inner.retain(liveKeys),
    clear: () => {
      inner.clear();
    },
    get size(): number {
      return inner.size;
    },
    get capacity(): number {
      return inner.capacity;
    },
    stats: () => inner.stats(),
    ...(measureWholeBackings ? { meshBufferSnapshot: () => inner.meshBufferSnapshot?.()
      ?? { status: 'unknown', reason: 'callback-missing' } as const } : {}),
  };
  openCaches.push(cache);
  return { cache, built: () => built };
}

describe('履歴の再計算(recomputeSolids)', () => {
  let oc: Awaited<ReturnType<typeof loadOcctForNode>>;

  beforeAll(async () => {
    oc = await loadOcctForNode();
  });

  // OCCT の形は JavaScript の回収の対象外なので、検査ごとに預けたものを手放す。
  afterEach(() => {
    for (const cache of openCaches.splice(0)) {
      cache.clear();
    }
  });

  // ここから下は加工の段(穴・R 面取り・ばね、計画書 タスク10)の検査が使う道具。
  // makeHole.test.ts と同じ考え方: 面・辺の指紋は「実際にその形を作って読み取る」ことで、
  // 手で数値を作らない(通し番号・面積・重心は実測でしか決まらないため)。

  /** tessellate / extractEdges と同じ形から一覧を作る(実際の使われ方と同じ順序)。 */
  function subShapesOf(shape: Parameters<typeof collectSubShapes>[1]) {
    const mesh = tessellate(oc, shape);
    const lines = extractEdges(oc, shape);
    return collectSubShapes(oc, shape, mesh.faceRanges, lines.edgeRanges);
  }

  describe('failed direct-edit visibility', () => {
    async function fixture(cache: ShapeCache<CachedSolid>) {
      const source = extrudeStep('source', 'source-key', 20, 20, 20, false);
      const initial = await recomputeSolids({ oc, cache }, request([{ ...source, visible: true }]));
      expect(initial.failures).toEqual([]);
      const face = initial.bodies[0].faces.find(item => item.axis?.[2] === 1);
      if (face === undefined) throw new Error('Missing top face');
      const query = faceQuery(face);
      const failed: SolidStepRequest = { id: 'failed', key: 'failed-key', label: 'Failed offset', visible: true,
        step: { kind: 'faceOffset', targetKey: source.key, face: query, offset: -50 } };
      return { source, failed, query, initial };
    }

    it.each(['none', 'boolean-target', 'boolean-tool', 'mirror', 'surface', 'chain'] as const)(
      '%s restores only inputs not consumed by another successful operation', async mode => {
        const { cache } = newCache();
        const { source, failed, query } = await fixture(cache);
        const steps = [source, failed];
        if (mode === 'boolean-target' || mode === 'boolean-tool') {
          const tool = extrudeStep('tool', 'tool-key', 10, 10, 10, false);
          steps.push(tool, booleanStep('success', 'success-key', 'union',
            mode === 'boolean-target' ? source.key : tool.key,
            mode === 'boolean-target' ? tool.key : source.key));
        } else if (mode === 'mirror') {
          steps.push({ id: 'reader', key: 'reader-key', label: 'Mirror', visible: true,
            step: { kind: 'mirror', targetKey: source.key, origin: [50, 0, 0], normal: [1, 0, 0] } });
        } else if (mode === 'surface') {
          steps.push({ id: 'reader', key: 'reader-key', label: 'Surface', visible: true,
            step: { kind: 'surface', targetKey: source.key, shape: { kind: 'face', face: query } } });
        } else if (mode === 'chain') {
          steps.push({ ...failed, id: 'downstream', key: 'downstream-key',
            step: { kind: 'faceOffset', targetKey: failed.key, face: query, offset: 1 } });
        }
        const result = await recomputeSolids({ oc, cache }, request(steps));
        expect(result.failures.map(item => item.id)).toEqual(mode === 'chain' ? ['failed', 'downstream'] : ['failed']);
        const expected = mode.startsWith('boolean') ? ['success'] : mode === 'mirror' || mode === 'surface'
          ? ['source', 'reader'] : ['source'];
        expect(result.bodies.map(body => body.id)).toEqual(expected);
        expect(new Set(result.bodies.map(body => body.id)).size).toBe(result.bodies.length);
      },
    );

    it('cancellation does not resurrect inputs or count an unexecuted consumer as success', async () => {
      const { cache } = newCache();
      const { source, failed } = await fixture(cache);
      let checks = 0;
      const result = await recomputeSolids({ oc, cache }, request([source, failed,
        extrudeStep('later', 'later-key', 10, 10, 10)]), {}, undefined, () => ++checks === 3);
      expect(result.cancelled).toBe(true);
      expect(result.failures.map(item => item.id)).toEqual(['failed']);
      expect(result.bodies).toEqual([]);
      expect(cache.has('later-key')).toBe(false);
    });

    it.each([false, true])('restored local meshes use real final accounting and current generation leases (shared import=%s)', async sharedImport => {
      const cache = createShapeCache<CachedSolid>(1, undefined, entry => solidMeshBuffers(entry.mesh));
      const api = createKernelApi(loadOcctForNode, cache);
      const partId = 'failed-input-lease';
      const localMesh = { maximumFloat32ErrorMm: 1e-4, maximumLiveMeshBytes: 64 * 1024 * 1024 };
      const buffers = (bodies: readonly SolidBodyMesh[]) => [...new Set(bodies.flatMap(body => solidMeshBuffers(body)))];
      const bytes = (values: readonly ArrayBufferLike[]) => values.reduce((sum, buffer) => sum + buffer.byteLength, 0);
      try {
        const base = await fixture(cache);
        let { source, failed } = base;
        const extra: SolidStepRequest[] = [];
        if (sharedImport) {
          const shape = cache.get(source.key)?.shape;
          if (shape === undefined) throw new Error('Missing BRep source');
          const brep = writeBrepBytes(oc, shape);
          source = { ...source, key: 'imported-twin-key', step: { kind: 'importedSolid', bytes: brep } };
          extra.push({ ...source, id: 'imported-first', key: 'imported-first-key', visible: true });
          failed = { ...failed, step: { kind: 'faceOffset', targetKey: source.key, face: base.query, offset: -50 } };
          await recomputeSolids({ oc, cache }, request([source]));
        }
        const borrowed = cache.get(source.key);
        if (borrowed === undefined) throw new Error('Missing source cache entry');
        const released = vi.spyOn(borrowed, 'delete');
        const steps = [...extra, source, failed];
        const owner = { dispatchId: 'failed-display-17', partId, generation: 17,
          kind: 'display' as const, steps: steps.map(step => ({ id: step.id, key: step.key })) };
        const result = await api.recomputeSolids({ steps, partId, generation: 17, localMesh },
          {}, undefined, undefined, owner, () => true);
        expect(result.failures.map(item => item.id)).toEqual(['failed']);
        expect(result.bodies.map(body => body.id)).toEqual(sharedImport ? ['imported-first', 'source'] : ['source']);
        expect(result.bodies[0].coordinateFrame?.space).toBe('local');
        expect(released).not.toHaveBeenCalled();
        const snapshot = cache.meshBufferSnapshot?.();
        if (snapshot?.status !== 'known') throw new Error('Missing real cache buffers');
        const reply = buffers(result.bodies), replyBytes = bytes(reply);
        const activeBytes = bytes([...new Set(snapshot.active)]);
        console.info('EX18 restored mesh accounting', JSON.stringify({ sharedImport, generation: owner.generation,
          sourceDeleteCalls: released.mock.calls.length, actualReplyBytes: replyBytes,
          actualCacheActiveBytes: activeBytes, accounting: result.meshJsAccounting,
          finalAccounting: result.meshJsFinalAccounting }));
        expect(replyBytes).toBeGreaterThan(0);
        expect(result.meshJsFinalAccounting).toEqual({ status: 'known', limitBytes: localMesh.maximumLiveMeshBytes,
          cacheActiveBytes: activeBytes, cacheRetiredBytes: bytes(snapshot.retired),
          cacheProtectedBytes: bytes(snapshot.protected), hiddenBackingBytes: 0, displayBackingBytes: replyBytes,
          replyBackingBytes: replyBytes, retainedBackingBytes: bytes([...new Set([...snapshot.active, ...snapshot.retired, ...reply])]),
          replyCloneReservedBytes: replyBytes });
        expect(result.meshJsAccounting?.status).toBe('known');
        if (result.meshJsAccounting?.status !== 'known') throw new Error('Missing live accounting');
        expect(result.meshJsAccounting.retainedReplyBytes).toBeGreaterThanOrEqual(replyBytes);
        expect(result.meshJsAccounting.requestPeakReservedBytes).toBeGreaterThanOrEqual(activeBytes + replyBytes);
        expect(result.meshJsAccounting.requestPeakReservedBytes).toBeLessThanOrEqual(localMesh.maximumLiveMeshBytes);
        expect(await api.readPartOwnership?.(owner)).toMatchObject({ status: 'current', owner });
        expect(await api.readPartOwnership?.({ ...owner, generation: 16 })).toEqual({ status: 'stale-owner' });
        expect(await api.acknowledgeMeshReply?.(owner)).toEqual({ acknowledged: true });
        expect((await api.getShapeCacheStats()).protectedKeyCount).toBe(sharedImport ? 2 : 1);
        await api.releasePart(partId);
        expect((await api.getShapeCacheStats()).protectedKeyCount).toBe(0);
        cache.clear();
        expect(released).toHaveBeenCalledTimes(1);
      } finally { await api.releasePart(partId); cache.clear(); }
    });
  });

  function edgeQuery(info: SolidEdgeInfo): Extract<SubShapeQuery, { kind: 'edge' }> {
    return {
      kind: 'edge',
      index: info.index,
      curveKind: info.curveKind,
      length: info.length,
      position: info.midpoint,
      axis: info.axis,
      radius: info.radius,
    };
  }

  /** 軸が axis に最も近い平面の面を 1 枚選ぶ。 */
  function planeFacing(faces: readonly SolidFaceInfo[], axis: readonly [number, number, number]): SolidFaceInfo {
    const found = faces.find(
      (face) =>
        face.surfaceKind === 'plane' &&
        face.axis !== null &&
        Math.abs(face.axis[0] - axis[0]) < 1e-9 &&
        Math.abs(face.axis[1] - axis[1]) < 1e-9 &&
        Math.abs(face.axis[2] - axis[2]) < 1e-9,
    );
    if (found === undefined) {
      throw new Error(`向き [${axis.join(',')}] の平面が見つかりませんでした`);
    }
    return found;
  }

  /** 原点にある角の垂直辺(長さ 10)を選ぶ。 */
  function cornerEdgeAtOrigin(edges: readonly SolidEdgeInfo[]): SolidEdgeInfo {
    const found = edges.find(
      (edge) =>
        edge.curveKind === 'line' &&
        Math.abs(edge.length - 10) < 1e-6 &&
        Math.abs(edge.midpoint[0]) < 1e-6 &&
        Math.abs(edge.midpoint[1]) < 1e-6,
    );
    if (found === undefined) {
      throw new Error('原点の角の辺が見つかりませんでした');
    }
    return found;
  }

  /**
   * 40 × 30 を 10 押し出した板(EXTRUDE_VOLUME = 12000)を実際に作り、
   * 上の面(z = 10)の指紋と、原点の角の垂直辺の指紋を読み取る。
   *
   * この板を作る extrudeStep('40x30x10 の押し出し', ...) と同じ形になるので、
   * 別々に作っても TopExp.MapShapes_2 の並びは一致する(2026-09-03 実測。決定的な構築)。
   */
  function plateFingerprints(): {
    readonly topFace: Extract<SubShapeQuery, { kind: 'face' }>;
    readonly cornerEdge: Extract<SubShapeQuery, { kind: 'edge' }>;
  } {
    const handle = makeExtrudeSolid(
      oc,
      { kind: 'extrude', profile: rectangle(40, 30), direction: [0, 0, 1], distance: 10 },
      {},
    );
    try {
      const tables = subShapesOf(handle.shape);
      return {
        topFace: faceQuery(planeFacing(tables.faces, [0, 0, 1])),
        cornerEdge: edgeQuery(cornerEdgeAtOrigin(tables.edges)),
      };
    } finally {
      handle.delete();
    }
  }

  /** 穴の段を 1 つ作る。既定は板の中心 [20,15,10] に φ6 の貫通穴。 */
  function holeStep(
    id: string,
    key: string,
    targetKey: string,
    face: SubShapeQuery,
    overrides: Partial<HoleStepSpec> = {},
    visible = true,
  ): SolidStepRequest {
    const step: HoleStepSpec = {
      kind: 'hole',
      targetKey,
      face,
      centers: [[20, 15, 10]],
      diameter: 6,
      depth: null,
      tiltAngle: 0,
      tiltAzimuth: 0,
      transforms: [],
      ...overrides,
    };
    return { key, id, label: id, visible, step };
  }

  /** R 面取りの段を 1 つ作る。 */
  function filletStep(
    id: string,
    key: string,
    targetKey: string,
    targets: readonly SubShapeQuery[],
    radius: number,
  ): SolidStepRequest {
    const step: FilletStepSpec = { kind: 'fillet', targetKey, targets, radius };
    return { key, id, label: id, visible: true, step };
  }

  /** ばねの段を 1 つ作る。既定はコイル径 20・線径 2・ピッチ 5・巻数 4(計画書 §2.7b.5)。 */
  function springStep(id: string, key: string, overrides: Partial<SpringStepSpec> = {}): SolidStepRequest {
    const step: SpringStepSpec = {
      kind: 'spring',
      origin: [0, 0, 0],
      direction: [0, 0, 1],
      coilDiameter: 20,
      wireDiameter: 2,
      pitch: 5,
      turns: 4,
      handedness: 'right',
      ...overrides,
    };
    return { key, id, label: id, visible: true, step };
  }

  /**
   * 基本形状の段を 1 つ作る(FR-429、P5 タスク14)。
   * 既定は原点・Z 軸で、形だけを差し替えて使う(`makePrimitive.test.ts` と同じ書き方)。
   */
  function primitiveStep(
    id: string,
    key: string,
    shape: PrimitiveShapeSpec,
    overrides: Partial<Omit<PrimitiveStepSpec, 'shape' | 'kind'>> = {},
    visible = true,
  ): SolidStepRequest {
    const step: PrimitiveStepSpec = {
      kind: 'primitive',
      origin: [0, 0, 0],
      axis: [0, 0, 1],
      shape,
      originQuery: null,
      targetKey: null,
      ...overrides,
    };
    return { key, id, label: id, visible, step };
  }

  function vertexQuery(info: SolidVertexInfo): Extract<SubShapeQuery, { kind: 'vertex' }> {
    return { kind: 'vertex', index: info.index, position: info.position };
  }

  /** 一覧の中から、その座標にある頂点を 1 つ選ぶ。 */
  function vertexAtPoint(
    vertices: readonly SolidVertexInfo[],
    point: readonly [number, number, number],
  ): SolidVertexInfo {
    const found = vertices.find(
      (vertex) =>
        Math.hypot(
          vertex.position[0] - point[0],
          vertex.position[1] - point[1],
          vertex.position[2] - point[2],
        ) < 1e-6,
    );
    if (found === undefined) {
      throw new Error(`[${point.join(',')}] の頂点が見つかりませんでした`);
    }
    return found;
  }

  it('surfaceCut copies each selected piece into the cache and preserves typed refusal reasons', async () => {
    const { cache } = newCache();
    const target = extrudeStep('surface-cut-target', 'surface-cut-target-key', 10, 10, 10, false);
    const cutting = (id: string, x: number, keepPositive: boolean): SolidStepRequest => ({
      id, key: id, label: id, visible: true, step: { kind: 'surfaceCut', targetKey: target.key,
        blade: { kind: 'plane', origin: [x, 0, 0], normal: [1, 0, 0] }, keepPositive },
    });
    const steps = [target, cutting('surface-positive', 5, true), cutting('surface-negative', 5, false)];
    const first = await recomputeSolids({ oc, cache }, request(steps));
    expect(first.failures).toEqual([]); expect(first.bodies).toHaveLength(2);
    for (const body of first.bodies) expect(Math.abs(body.volume - 500) / 500).toBeLessThanOrEqual(1e-9);
    const cached = await recomputeSolids({ oc, cache }, request(steps));
    expect(cached.failures).toEqual([]); expect(cached.cacheHits).toBe(3);
    expect(cached.bodies.map(body => body.positions)).toEqual(first.bodies.map(body => body.positions));
    for (const [x, code] of [[11, 'no-intersection'], [10, 'touch-only']] as const) {
      const rejected = await recomputeSolids({ oc, cache }, request([target, cutting(`reject-${code}`, x, true)]));
      expect(rejected.failures).toEqual([expect.objectContaining({ id: `reject-${code}`, code })]);
    }
  });

  it('1 段の押し出しから体積 12000 mm³ のボディを 1 つ返す', async () => {
    const { cache, built } = newCache();
    const result = await recomputeSolids(
      { oc, cache },
      request([extrudeStep('extrude-1', 'key-a', 40, 30, 10)]),
    );

    expect(result.failures).toEqual([]);
    expect(result.cancelled).toBe(false);
    expect(result.cacheHits).toBe(0);
    expect(result.bodies).toHaveLength(1);
    expect(result.bodies[0].id).toBe('extrude-1');
    expect(result.bodies[0].volume).toBeCloseTo(EXTRUDE_VOLUME, 6);
    expect(result.bodies[0].faceCount).toBe(6);
    expect(result.bodies[0].edgeCount).toBe(12);
    // Comlink 越しに渡せる型(TypedArray と純データ)だけを使っている。
    expect(result.bodies[0].positions).toBeInstanceOf(Float32Array);
    expect(result.bodies[0].indices).toBeInstanceOf(Uint32Array);
    expect(result.bodies[0].edgePositions).toBeInstanceOf(Float32Array);
    expect(built()).toBe(1);
    expect(cache.size).toBe(1);
  });

  it.each([
    { directionZ: 1, minZ: 0, maxZ: 7 },
    { directionZ: -1, minZ: -7, maxZ: 0 },
  ])('toFace worker honors resolved distance and endpoint for direction $directionZ', async ({ directionZ, minZ, maxZ }) => {
    const { cache, built } = newCache();
    const result = await recomputeSolids({ oc, cache }, request([{
      id: 'to-face', key: 'to-face-key', label: 'to-face', visible: true,
      step: {
        kind: 'extrude', profile: rectangle(4, 6), direction: [0, 0, directionZ],
        // The authored fallback is deliberately different: ignoring end.distance must fail.
        distance: 31, end: { kind: 'toFace', distance: 7 },
      },
    }]));

    expect(result.failures).toEqual([]);
    expect(result.cancelled).toBe(false);
    expect(result.bodies).toHaveLength(1);
    const body = result.bodies[0];
    expect(body.id).toBe('to-face');
    // Independent prism arithmetic: 4 * 6 * 7 = 168 mm^3 in either direction.
    expect(body.volume).toBeCloseTo(168, 6);
    expect(body.vertices).toHaveLength(8);
    const xs = body.vertices.map(vertex => vertex.position[0]);
    const ys = body.vertices.map(vertex => vertex.position[1]);
    const zs = body.vertices.map(vertex => vertex.position[2]);
    expect(Math.min(...xs)).toBeCloseTo(0, 4);
    expect(Math.max(...xs)).toBeCloseTo(4, 4);
    expect(Math.min(...ys)).toBeCloseTo(0, 4);
    expect(Math.max(...ys)).toBeCloseTo(6, 4);
    expect(Math.min(...zs)).toBeCloseTo(minZ, 4);
    expect(Math.max(...zs)).toBeCloseTo(maxZ, 4);
    expect(built()).toBe(1);
    expect(cache.size).toBe(1);
  });

  it('toFace worker rejects zero resolved distance despite a positive authored fallback', async () => {
    const { cache, built } = newCache();
    const result = await recomputeSolids({ oc, cache }, request([{
      id: 'to-face-zero', key: 'to-face-zero-key', label: 'to-face-zero', visible: true,
      step: {
        kind: 'extrude', profile: rectangle(4, 6), direction: [0, 0, 1],
        distance: 31, end: { kind: 'toFace', distance: 0 },
      },
    }]));

    expect(result.failures).toStrictEqual([{
      id: 'to-face-zero', code: 'extrude-distance', message: '押し出す長さは 0 より大きい数にしてください。', parameters: { distance: '0' },
    }]);
    expect(result.bodies).toEqual([]);
    expect(result.cancelled).toBe(false);
    expect(built()).toBe(0);
    expect(cache.size).toBe(0);
  });

  it('押し出しを 2 段続けると、履歴の順にボディが 2 つ並ぶ', async () => {
    const { cache, built } = newCache();
    const result = await recomputeSolids(
      { oc, cache },
      request([
        extrudeStep('extrude-1', 'key-a', 40, 30, 10),
        extrudeStep('extrude-2', 'key-b', 20, 20, 5),
      ]),
    );

    expect(result.failures).toEqual([]);
    expect(result.cacheHits).toBe(0);
    expect(result.bodies.map((body) => body.id)).toEqual(['extrude-1', 'extrude-2']);
    expect(result.bodies[0].volume).toBeCloseTo(EXTRUDE_VOLUME, 6);
    expect(result.bodies[1].volume).toBeCloseTo(SECOND_VOLUME, 6);
    expect(built()).toBe(2);
    expect(cache.size).toBe(2);
  });

  it('同じ依頼をもう一度渡すと、1 段も作り直さずにキャッシュから返す(NFR-PF-3)', async () => {
    const { cache, built } = newCache();
    const steps = [
      extrudeStep('extrude-1', 'key-a', 40, 30, 10),
      extrudeStep('extrude-2', 'key-b', 20, 20, 5),
    ];

    const first = await recomputeSolids({ oc, cache }, request(steps));
    expect(first.cacheHits).toBe(0);
    expect(built()).toBe(2);

    const second = await recomputeSolids({ oc, cache }, request(steps));
    expect(second.cacheHits).toBe(2);
    // 作り直しが起きていないこと。件数も増えない。
    expect(built()).toBe(2);
    expect(cache.size).toBe(2);
    expect(cache.stats().released).toBe(0);
    expect(second.bodies.map((body) => body.id)).toEqual(['extrude-1', 'extrude-2']);
    expect(second.bodies[0].volume).toBeCloseTo(EXTRUDE_VOLUME, 6);
    expect(second.bodies[1].volume).toBeCloseTo(SECOND_VOLUME, 6);
  });

  it('reserves native anonymous metadata and both clone copies before a local cached reply', async () => {
    const step = primitiveStep('anonymous-budget-box', 'anonymous-budget-key', { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 });
    const source = newCache(true);
    expect((await recomputeSolids({ oc, cache: source.cache }, request([step]))).failures).toEqual([]);
    const owned = source.cache.get(step.key);
    if (owned === undefined) throw new Error('world cache missing');
    const current = owned.mesh.faces[0];
    if (current === undefined) throw new Error('actual native face missing');
    const cache = newCache(true).cache;
    const origins = { version: 1, state: 'tracked', bindings: [], fingerprintFallback: Array.from({ length: 64 }, () => ({
      current: { kind: 'face', index: current.index }, reason: 'legacy',
    } as const)) } as const;
    cache.set(step.key, { ...owned, mesh: { ...owned.mesh, origins }, delete: () => undefined });
    const input = { ...request([step]), localMesh: { maximumFloat32ErrorMm: 1e-4, maximumLiveMeshBytes: 64 * 1024 * 1024 } };
    const result = await recomputeSolids({ oc, cache }, input);
    expect(result.failures).toEqual([]);
    expect(result.bodies[0].origins).toEqual(origins);
    expect(result.bodies[0].volume).toBe(owned.mesh.volume);
    expect(Math.abs(result.bodies[0].volume - 8000)).toBeLessThan(1e-6);
    if (result.meshJsAccounting?.status !== 'known') throw new Error('local accounting missing');
    const reserved = result.meshJsAccounting.requestPeakReservedBytes;
    expect(reserved).toBeGreaterThan(result.meshJsAccounting.cacheActiveBytes + 64 * 512);
    const short = await recomputeSolids({ oc, cache }, { ...input, localMesh: { ...input.localMesh, maximumLiveMeshBytes: reserved - 1 } });
    expect(short.failures).toHaveLength(1); expect(short.bodies).toEqual([]);
    expect(cache.get(step.key)?.mesh.origins).toBe(origins);
    const retry = await recomputeSolids({ oc, cache }, { ...input, localMesh: { ...input.localMesh, maximumLiveMeshBytes: reserved } });
    expect(retry.failures).toEqual([]); expect(retry.bodies[0].volume).toBe(owned.mesh.volume);
    expect(retry.bodies[0].origins).toEqual(origins);
  });

  it('hidden local conversion refuses a numeric-only cache with no whole-backing producer', async () => {
    const { cache, built } = newCache(true);
    const step = extrudeStep('hidden-unknown', 'hidden-unknown-key', 40, 30, 10);
    expect((await recomputeSolids({ oc, cache }, request([step]))).failures).toEqual([]);
    const cached = cache.get(step.key);
    if (cached === undefined) throw new Error('Actual cached native shape required');
    const before = cached.mesh;
    expect(cache.meshBufferSnapshot === undefined).toBe(true);
    expect(() => localCachedReferenceMesh(oc, cache, cached, step.id,
      { maximumFloat32ErrorMm: 0.005, maximumLiveMeshBytes: 512 * 1024 * 1024 },
      () => [])).toThrow(RangeError);
    expect(cache.get(step.key)).toBe(cached);
    expect(cached.mesh).toBe(before);
    expect(cached.mesh.coordinateFrame).toBeUndefined();
    expect(built()).toBe(1);
  });

  it('hidden local conversion keeps the exact cached native shape, world buffers and custom tessellation', async () => {
    const { cache, built } = newCache(true, true);
    const step = { ...extrudeStep('hidden-local', 'hidden-local-key', 40, 30, 10),
      tessellation: { linearDeflection: 0.07, angularDeflection: 0.11 } };
    const result = await recomputeSolids({ oc, cache }, request([step]));
    expect(result.failures).toEqual([]);
    const cached = cache.get(step.key);
    if (cached === undefined) throw new Error('Actual cached native shape required');
    const before = cached.mesh;
    const budget = { maximumFloat32ErrorMm: 0.005, maximumLiveMeshBytes: 64 * 1024 * 1024 };
    const local = localCachedReferenceMesh(oc, cache, cached, step.id, budget, () => []);
    expect(local.coordinateFrame?.space).toBe('local');
    const frame = local.coordinateFrame;
    if (frame === undefined) throw new Error('Actual native local frame required');
    expect(frame.origin.every(Number.isFinite)).toBe(true);
    expect(local.positions.byteLength).toBeGreaterThan(0);
    expect(local.edgePositions.byteLength).toBeGreaterThan(0);
    expect(local.positions.length).toBe(before.positions.length);
    expect(local.edgePositions.length).toBe(before.edgePositions.length);
    for (let i = 0; i < local.positions.length; i += 1)
      expect(local.positions[i] + frame.origin[i % 3]).toBeCloseTo(before.positions[i], 4);
    for (let i = 0; i < local.edgePositions.length; i += 1)
      expect(local.edgePositions[i] + frame.origin[i % 3]).toBeCloseTo(before.edgePositions[i], 4);
    expect(local.origins).toEqual(before.origins);
    expect(cache.get(step.key)).toBe(cached);
    expect(cached.mesh).toBe(before);
    expect(cached.mesh.coordinateFrame).toBeUndefined();
    expect(cached.tessellation).toEqual(step.tessellation);
    expect(built()).toBe(1);
    expect(() => localCachedReferenceMesh(oc, cache, cached, step.id,
      { ...budget, maximumLiveMeshBytes: 1 }, () => [])).toThrow();
    expect(cache.get(step.key)).toBe(cached);
  });

  it.each([0, 1e6, 1e9])('通常表示の局所予算で10mm箱の3尺度を保持する: %s mm', async (originX) => {
    for (const scale of [1e-3, 1, 1e3]) {
      const size = 10 * scale;
      const { cache } = newCache(true);
      const step = primitiveStep('display-box', `display-box-${originX}-${scale}`,
        { kind: 'box', sizeX: size, sizeY: size, sizeZ: size }, { origin: [originX, 0, 0] });
      const result = await recomputeSolids({ oc, cache }, { ...request([step]), localMesh: {
        maximumFloat32ErrorMm: 0.005, maximumLiveMeshBytes: 512 * 1024 * 1024,
      } });
      expect(result.cancelled).toBe(false);
      expect(result.failures).toEqual([]);
      expect(result.bodies).toHaveLength(1);
      const body = result.bodies[0], frame = body.coordinateFrame;
      if (frame === undefined) throw new Error('Ordinary display requires a local frame');
      expect(frame.maximumFloat32ErrorMm).toBe(0.005);
      expect(frame.maximumLiveMeshBytes).toBe(512 * 1024 * 1024);
      for (const positions of [body.positions, body.edgePositions]) {
        const xs = Array.from(positions).filter((_value, index) => index % 3 === 0);
        expect(xs.length).toBeGreaterThan(0);
        expect(Math.abs(Math.max(...xs) - Math.min(...xs) - size)).toBeLessThanOrEqual(1e-6);
        expect(Math.abs(Math.min(...xs) + frame.origin[0] - (originX - size / 2)))
          .toBeLessThanOrEqual(1e-6);
        expect(Math.abs(Math.max(...xs) + frame.origin[0] - (originX + size / 2)))
          .toBeLessThanOrEqual(1e-6);
      }
    }
  });

  it('local opt-inは同じnative形状の面と辺を同frameで返し、cache hit後のworld値を保つ', async () => {
    const { cache, built } = newCache(true);
    const step = primitiveStep('large-box', 'large-box-key',
      { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 }, { origin: [1e9, -1e9, 1e6] });
    const input = { ...request([step]), localMesh: {
      maximumFloat32ErrorMm: 1e-4, maximumLiveMeshBytes: 64 * 1024 * 1024 } };
    const first = await recomputeSolids({ oc, cache }, input);
    expect(first.failures).toEqual([]);
    expect(first.cacheHits).toBe(0);
    expect(first.meshJsAccounting?.status).toBe('known');
    if (first.meshJsAccounting?.status !== 'known') throw new Error('local accounting unavailable');
    expect(first.meshJsAccounting.limitBytes).toBe(input.localMesh.maximumLiveMeshBytes);
    expect(first.meshJsAccounting.cacheRetiredBytes).toBe(0);
    expect(first.meshJsAccounting.cacheProtectedBytes).toBe(0);
    expect(first.meshJsAccounting.cacheActiveBytes).toBeGreaterThan(0);
    expect(first.meshJsAccounting.retainedReplyBytes).toBeGreaterThan(0);
    expect(first.meshJsAccounting.requestPeakReservedBytes).toBeGreaterThanOrEqual(
      first.meshJsAccounting.cacheActiveBytes + first.meshJsAccounting.retainedReplyBytes);
    const local = first.bodies[0];
    expect(local.coordinateFrame?.space).toBe('local');
    expect(local.coordinateFrame?.origin).toEqual([1e9, -1e9, 1e6]);
    expect(local.coordinateFrame?.maximumLiveMeshBytes).toBe(64 * 1024 * 1024);
    expect(Math.max(...local.positions.map(Math.abs))).toBeLessThanOrEqual(10.001);
    expect(Math.max(...local.edgePositions.map(Math.abs))).toBeLessThanOrEqual(10.001);
    const world = cache.get(step.key)?.mesh;
    expect(world?.coordinateFrame).toBeUndefined();
    expect(world?.positions).not.toBe(local.positions);
    expect(world?.edgePositions).not.toBe(local.edgePositions);
    const hit = await recomputeSolids({ oc, cache }, input);
    expect(hit.failures).toEqual([]);
    expect(hit.cacheHits).toBe(1);
    expect(hit.bodies[0].coordinateFrame).toEqual(local.coordinateFrame);
    const legacy = await recomputeSolids({ oc, cache }, request([step]));
    expect(legacy.failures).toEqual([]);
    expect(legacy.meshJsAccounting).toBeUndefined();
    expect(legacy.bodies[0].coordinateFrame).toBeUndefined();
    expect(legacy.bodies[0].positions).toBe(world?.positions);
    expect(built()).toBe(1);
  });

  it('separate local bodies retain the same request limit without changing their world cache', async () => {
    const { cache } = newCache(true);
    const steps = [
      primitiveStep('local-a', 'local-a-key', { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 },
        { origin: [1e9, 0, 0] }),
      primitiveStep('local-b', 'local-b-key', { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 },
        { origin: [-1e9, 0, 0] }),
    ];
    const localMesh = { maximumFloat32ErrorMm: 1e-4, maximumLiveMeshBytes: 64 * 1024 * 1024 };
    const local = await recomputeSolids({ oc, cache }, { ...request(steps), localMesh });
    expect(local.failures).toEqual([]);
    expect(local.bodies.map((body) => body.coordinateFrame?.maximumLiveMeshBytes)).toEqual([
      localMesh.maximumLiveMeshBytes, localMesh.maximumLiveMeshBytes,
    ]);
    expect(local.bodies.map((body) => body.coordinateFrame?.origin)).toEqual([[1e9, 0, 0], [-1e9, 0, 0]]);
    expect(local.bodies[0].coordinateFrame).not.toBe(local.bodies[1].coordinateFrame);
    const world = await recomputeSolids({ oc, cache }, request(steps));
    expect(world.failures).toEqual([]);
    expect(world.bodies.map((body) => body.coordinateFrame)).toEqual([undefined, undefined]);
    expect(cache.get(steps[0].key)?.mesh.coordinateFrame).toBeUndefined();
    expect(cache.get(steps[1].key)?.mesh.coordinateFrame).toBeUndefined();
  });

  it('local opt-inは予算不正と1byteをbuilder前に拒否し、拒否後の正常依頼を通す', async () => {
    const step = primitiveStep('budget-box', 'budget-key',
      { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 });
    const input = request([step]);
    const { cache: measured, built } = newCache(true);
    for (const maximumLiveMeshBytes of [0, -1, Number.NaN, Number.POSITIVE_INFINITY,
      512 * 1024 * 1024 + 1]) {
      await expect(recomputeSolids({ oc, cache: measured }, { ...input, localMesh: {
        maximumFloat32ErrorMm: 1e-4, maximumLiveMeshBytes } })).rejects.toThrow(RangeError);
    }
    expect(built()).toBe(0);
    const tooSmall = await recomputeSolids({ oc, cache: measured }, { ...input, localMesh: {
      maximumFloat32ErrorMm: 1e-4, maximumLiveMeshBytes: 1 } });
    expect(tooSmall.bodies).toEqual([]);
    expect(tooSmall.failures).toHaveLength(1);
    expect(built()).toBe(0);
    expect(measured.size).toBe(0);
    const retry = await recomputeSolids({ oc, cache: measured }, { ...input, localMesh: {
      maximumFloat32ErrorMm: 1e-4, maximumLiveMeshBytes: 64 * 1024 * 1024 } });
    expect(retry.failures).toEqual([]);
    expect(retry.bodies).toHaveLength(1);
    expect(built()).toBe(1);
    expect(measured.get(step.key)?.mesh.coordinateFrame).toBeUndefined();
    const { cache: unmeasured, built: unmeasuredBuilt } = newCache();
    const unknown = await recomputeSolids({ oc, cache: unmeasured }, { ...input, localMesh: {
      maximumFloat32ErrorMm: 1e-4, maximumLiveMeshBytes: 64 * 1024 * 1024 } });
    expect(unknown.bodies).toEqual([]);
    expect(unknown.failures).toHaveLength(1);
    expect(unknown.meshJsAccounting).toEqual({ status: 'unknown',
      limitBytes: 64 * 1024 * 1024, reason: 'callback-missing' });
    expect(unmeasured.has(step.key)).toBe(false);
    expect(unmeasuredBuilt()).toBe(0);
  });

  it('fresh builder admission rejects a one-byte short bound before native shape creation', async () => {
    const { cache } = newCache(true);
    const step = primitiveStep('preflight-box', 'preflight-key',
      { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 });
    const build = vi.spyOn(primitiveModule, 'makePrimitive');
    try {
      const oneByteShort = await recomputeSolids({ oc, cache }, { ...request([step]), localMesh: {
        maximumFloat32ErrorMm: 1e-4, maximumLiveMeshBytes: 4096 } });
      expect(oneByteShort.failures).toHaveLength(1);
      expect(oneByteShort.bodies).toEqual([]);
      expect(build).not.toHaveBeenCalled();
      expect(cache.size).toBe(0);
      const exactlyAdmitted = await recomputeSolids({ oc, cache }, { ...request([step]), localMesh: {
        maximumFloat32ErrorMm: 1e-4, maximumLiveMeshBytes: 4097 } });
      expect(exactlyAdmitted.failures).toHaveLength(1);
      expect(build).toHaveBeenCalled();
      expect(cache.size).toBe(0);
    } finally {
      build.mockRestore();
    }
  });

  it('未計測cacheの非空と保護鍵だけの初回をlocal builder前に拒否する', async () => {
    const step = primitiveStep('unmeasured-box', 'unmeasured-key',
      { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 });
    const input = { ...request([step]), localMesh: {
      maximumFloat32ErrorMm: 1e-4, maximumLiveMeshBytes: 64 * 1024 * 1024 } };
    const initial = newCache();
    expect((await recomputeSolids({ oc, cache: initial.cache }, request([step]))).failures).toEqual([]);
    expect(initial.cache.stats()).toMatchObject({ shapeCount: 1, meshBytes: 0,
      meshBytesMeasured: false });
    const nonempty = await recomputeSolids({ oc, cache: initial.cache }, input);
    expect(nonempty.bodies).toEqual([]);
    expect(nonempty.failures).toHaveLength(1);
    expect(initial.built()).toBe(1);
    expect(initial.cache.has(step.key)).toBe(true);

    const reserved = createShapeCache<CachedSolid>();
    const token = reserved.acquire([step.key]);
    try {
      expect(reserved.stats()).toMatchObject({ shapeCount: 0, protectedKeyCount: 1,
        meshBytes: 0, meshBytesMeasured: false });
      const protectedOnly = await recomputeSolids({ oc, cache: reserved }, input);
      expect(protectedOnly.bodies).toEqual([]);
      expect(protectedOnly.failures).toHaveLength(1);
      expect(reserved.size).toBe(0);
    } finally {
      reserved.release(token);
      reserved.clear();
    }
  });

  it('未計測cacheのretired保持は非空0 bytesでありlocal返信を拒否する', async () => {
    const source = newCache(true);
    const step = primitiveStep('unmeasured-retired', 'unmeasured-retired-key',
      { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 });
    expect((await recomputeSolids({ oc, cache: source.cache }, request([step]))).failures).toEqual([]);
    const entry = source.cache.get(step.key);
    if (entry === undefined) throw new Error('world cache entry is missing');
    const unmeasured = createShapeCache<CachedSolid>();
    const token = unmeasured.acquire([step.key]);
    try {
      unmeasured.set(step.key, { ...entry, delete: () => {} });
      unmeasured.set(step.key, { ...entry, delete: () => {} });
      expect(unmeasured.stats()).toMatchObject({ size: 1, shapeCount: 2,
        meshBytes: 0, meshBytesMeasured: false });
      const refused = await recomputeSolids({ oc, cache: unmeasured }, { ...request([step]),
        localMesh: { maximumFloat32ErrorMm: 1e-4, maximumLiveMeshBytes: 64 * 1024 * 1024 } });
      expect(refused.bodies).toEqual([]);
      expect(refused.failures).toHaveLength(1);
      expect(unmeasured.stats().shapeCount).toBe(2);
    } finally {
      unmeasured.release(token);
      unmeasured.clear();
    }
  });

  it('cache hitのlocal返信はlive bytesぴったりを通し、1byte不足を拒否する', async () => {
    const { cache, built } = newCache(true);
    const step = primitiveStep('boundary-box', 'boundary-key',
      { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 });
    const world = await recomputeSolids({ oc, cache }, request([step]));
    expect(world.failures).toEqual([]);
    const mesh = cache.get(step.key)?.mesh;
    if (mesh === undefined) throw new Error('world cache body is missing');
    const arrays = mesh.positions.byteLength + mesh.normals.byteLength
      + mesh.indices.byteLength + mesh.edgePositions.byteLength;
    const metadata = 4096 + 512 * (mesh.faces.length + mesh.edges.length
      + mesh.vertices.length + mesh.threadMarks.length
      + (mesh.origins === undefined ? 0 : mesh.origins.state === 'tracked'
        ? mesh.origins.bindings.length + (mesh.origins.fingerprintFallback?.length ?? 0) : 1))
      + (mesh.origins === undefined ? 0 : 2 * new TextEncoder().encode(JSON.stringify(mesh.origins)).byteLength);
    const exact = 3 * arrays + 4 * mesh.edgePositions.byteLength
      + 2 * mesh.positions.byteLength + 2 * metadata;
    const atLimit = await recomputeSolids({ oc, cache }, { ...request([step]), localMesh: {
      maximumFloat32ErrorMm: 1e-4, maximumLiveMeshBytes: exact } });
    expect(atLimit.failures).toEqual([]);
    expect(atLimit.cacheHits).toBe(1);
    expect(atLimit.bodies).toHaveLength(1);
    expect(atLimit.bodies[0].coordinateFrame?.maximumLiveMeshBytes).toBe(exact);
    expect(atLimit.meshJsAccounting?.status).toBe('known');
    if (atLimit.meshJsAccounting?.status !== 'known') throw new Error('exact limit accounting missing');
    expect(atLimit.meshJsAccounting.requestPeakReservedBytes).toBe(exact);
    const below = await recomputeSolids({ oc, cache }, { ...request([step]), localMesh: {
      maximumFloat32ErrorMm: 1e-4, maximumLiveMeshBytes: exact - 1 } });
    expect(below.bodies).toEqual([]);
    expect(below.failures).toHaveLength(1);
    expect(cache.get(step.key)?.mesh).toBe(mesh);
    expect(built()).toBe(1);
    expect(below.meshJsAccounting?.status).toBe('known');
  });

  it('保護中の旧cache entryもlive bytesへ含め、現bodyだけの予算では拒否する', async () => {
    const source = newCache(true);
    const step = primitiveStep('retired-box', 'retired-key',
      { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 });
    expect((await recomputeSolids({ oc, cache: source.cache }, request([step]))).failures).toEqual([]);
    const entry = source.cache.get(step.key);
    if (entry === undefined) throw new Error('world cache entry is missing');
    const arrays = entry.mesh.positions.byteLength + entry.mesh.normals.byteLength
      + entry.mesh.indices.byteLength + entry.mesh.edgePositions.byteLength;
    const metadata = 4096 + 512 * (entry.mesh.faces.length + entry.mesh.edges.length
      + entry.mesh.vertices.length + entry.mesh.threadMarks.length
      + (entry.mesh.origins === undefined ? 0 : entry.mesh.origins.state === 'tracked'
        ? entry.mesh.origins.bindings.length + (entry.mesh.origins.fingerprintFallback?.length ?? 0) : 1))
      + (entry.mesh.origins === undefined ? 0 : 2 * new TextEncoder().encode(JSON.stringify(entry.mesh.origins)).byteLength);
    const oneWorldLimit = 3 * arrays + 4 * entry.mesh.edgePositions.byteLength
      + 2 * entry.mesh.positions.byteLength + 2 * metadata;
    const cache = createShapeCache<CachedSolid>(256, ({ mesh }) => mesh.positions.byteLength
      + mesh.normals.byteLength + mesh.indices.byteLength + mesh.edgePositions.byteLength);
    const token = cache.acquire([step.key]);
    try {
      cache.set(step.key, { ...entry, delete: () => {} });
      cache.set(step.key, { ...entry, delete: () => {} });
      expect(cache.stats().shapeCount).toBe(2);
      expect(cache.stats().meshBytes).toBe(2 * arrays);
      const refused = await recomputeSolids({ oc, cache }, { ...request([step]), localMesh: {
        maximumFloat32ErrorMm: 1e-4, maximumLiveMeshBytes: oneWorldLimit } });
      expect(refused.bodies).toEqual([]);
      expect(refused.failures).toHaveLength(1);
      expect(cache.has(step.key)).toBe(true);
      expect(refused.meshJsAccounting?.status).toBe('known');
      if (refused.meshJsAccounting?.status !== 'known') throw new Error('retired accounting missing');
      expect(refused.meshJsAccounting.cacheRetiredBytes).toBe(arrays);
      expect(refused.meshJsAccounting.cacheProtectedBytes).toBe(2 * arrays);
    } finally {
      cache.release(token);
      cache.clear();
    }
  });

  it('hidden world cacheと先のlocal返信を次のvisible段のlive予算へ累積する', async () => {
    const { cache, built } = newCache(true);
    const visible = primitiveStep('visible', 'visible-key',
      { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 });
    const hidden = { ...primitiveStep('hidden', 'hidden-key',
      { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 }), visible: false };
    const next = primitiveStep('next-visible', 'next-key',
      { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 });
    const warm = await recomputeSolids({ oc, cache }, request([visible, hidden]));
    expect(warm.failures).toEqual([]);
    const firstMesh = cache.get(visible.key)?.mesh;
    if (firstMesh === undefined) throw new Error('first world cache body is missing');
    const firstArrays = firstMesh.positions.byteLength + firstMesh.normals.byteLength
      + firstMesh.indices.byteLength + firstMesh.edgePositions.byteLength;
    const metadata = 4096 + 512 * (firstMesh.faces.length + firstMesh.edges.length
      + firstMesh.vertices.length + firstMesh.threadMarks.length
      + (firstMesh.origins === undefined ? 0 : firstMesh.origins.state === 'tracked'
        ? firstMesh.origins.bindings.length + (firstMesh.origins.fingerprintFallback?.length ?? 0) : 1))
      + (firstMesh.origins === undefined ? 0 : 2 * new TextEncoder().encode(JSON.stringify(firstMesh.origins)).byteLength);
    const firstReply = 2 * firstArrays + 4 * firstMesh.edgePositions.byteLength
      + 2 * firstMesh.positions.byteLength + 2 * metadata;
    const cap = cache.stats().meshBytes + firstReply;
    const capped = await recomputeSolids({ oc, cache }, { ...request([visible, hidden, next]), localMesh: {
      maximumFloat32ErrorMm: 1e-4, maximumLiveMeshBytes: cap } });
    expect(capped.bodies.map(body => body.id)).toEqual(['visible']);
    expect(capped.failures.map(failure => failure.id)).toEqual(['next-visible']);
    expect(cache.get(visible.key)?.mesh).toBe(firstMesh);
    expect(cache.has(hidden.key)).toBe(true);
    expect(cache.has(next.key)).toBe(false);
    expect(built()).toBe(2);
  });

  it('empty local requests distinguish measured zero from unknown zero', async () => {
    const localMesh = { maximumFloat32ErrorMm: 1e-4, maximumLiveMeshBytes: 64 * 1024 * 1024 };
    const measured = newCache(true);
    const unmeasured = newCache();
    const known = await recomputeSolids({ oc, cache: measured.cache },
      { ...request([]), localMesh });
    const unknown = await recomputeSolids({ oc, cache: unmeasured.cache },
      { ...request([]), localMesh });
    expect(known.meshJsAccounting).toEqual({ status: 'known',
      limitBytes: localMesh.maximumLiveMeshBytes, cacheActiveBytes: 0,
      cacheRetiredBytes: 0, cacheProtectedBytes: 0, retainedReplyBytes: 0,
      requestPeakReservedBytes: 0 });
    expect(unknown.meshJsAccounting).toEqual({ status: 'unknown',
      limitBytes: localMesh.maximumLiveMeshBytes, reason: 'callback-missing' });
  });

  it('cancellation after a local reply retains its reservation high-water and old reply', async () => {
    const { cache } = newCache(true);
    const steps = [
      primitiveStep('first', 'first-key', { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 }),
      primitiveStep('second', 'second-key', { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 }),
    ];
    let checks = 0;
    const localMesh = { maximumFloat32ErrorMm: 1e-4, maximumLiveMeshBytes: 64 * 1024 * 1024 };
    const cancelled = await recomputeSolids({ oc, cache }, { ...request(steps), localMesh },
      {}, undefined, () => { checks += 1; return checks === 2; });
    expect(cancelled.cancelled).toBe(true);
    expect(cancelled.bodies.map(body => body.id)).toEqual(['first']);
    expect(cancelled.meshJsAccounting?.status).toBe('known');
    if (cancelled.meshJsAccounting?.status !== 'known') throw new Error('cancelled accounting missing');
    expect(cancelled.meshJsAccounting.retainedReplyBytes).toBeGreaterThan(0);
    expect(cancelled.meshJsAccounting.requestPeakReservedBytes).toBeGreaterThanOrEqual(
      cancelled.meshJsAccounting.cacheActiveBytes
        + cancelled.meshJsAccounting.retainedReplyBytes);
    expect(cache.has('first-key')).toBe(true);
    const next = await recomputeSolids({ oc, cache }, { ...request([steps[1]]), localMesh });
    expect(next.failures).toEqual([]);
    expect(next.bodies.map(body => body.id)).toEqual(['second']);
  });

  it('evicting the first world mesh does not reduce the request reservation upper bound', async () => {
    const cache = createShapeCache<CachedSolid>(1, ({ mesh }) => mesh.positions.byteLength
      + mesh.normals.byteLength + mesh.indices.byteLength + mesh.edgePositions.byteLength);
    openCaches.push(cache);
    const steps = [
      primitiveStep('first-world', 'first-world-key',
        { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 }),
      primitiveStep('second-world', 'second-world-key',
        { kind: 'box', sizeX: 30, sizeY: 30, sizeZ: 30 }),
    ];
    const limitBytes = 64 * 1024 * 1024;
    const result = await recomputeSolids({ oc, cache }, { ...request(steps), localMesh: {
      maximumFloat32ErrorMm: 1e-4, maximumLiveMeshBytes: limitBytes } });
    expect(result.failures).toEqual([]);
    expect(result.bodies.map(body => body.id)).toEqual(['first-world', 'second-world']);
    expect(cache.has('first-world-key')).toBe(false);
    expect(cache.has('second-world-key')).toBe(true);
    expect(result.meshJsAccounting?.status).toBe('known');
    if (result.meshJsAccounting?.status !== 'known') throw new Error('eviction accounting missing');
    expect(result.meshJsAccounting.cacheRetiredBytes).toBe(0);
    expect(result.meshJsAccounting.requestPeakReservedBytes).toBe(limitBytes);
    expect(result.meshJsAccounting.cacheActiveBytes
      + result.meshJsAccounting.retainedReplyBytes).toBeLessThan(limitBytes);
  });

  describe('explicit whole-backing producers', () => {
    const viewBytes = (mesh: SolidBodyMesh): number => mesh.positions.byteLength
      + mesh.normals.byteLength + mesh.indices.byteLength + mesh.edgePositions.byteLength;
    /** Cache-hit local reply bound for one cached world body, as in the exact-limit test above. */
    const replyBound = (mesh: SolidBodyMesh): number => {
      const metadata = 4096 + 512 * (mesh.faces.length + mesh.edges.length
        + mesh.vertices.length + mesh.threadMarks.length
        + (mesh.origins === undefined ? 0 : mesh.origins.state === 'tracked'
        ? mesh.origins.bindings.length + (mesh.origins.fingerprintFallback?.length ?? 0) : 1))
      + (mesh.origins === undefined ? 0 : 2 * new TextEncoder().encode(JSON.stringify(mesh.origins)).byteLength);
      return 2 * viewBytes(mesh) + 4 * mesh.edgePositions.byteLength
        + 2 * mesh.positions.byteLength + 2 * metadata;
    };
    const backingCache = (capacity = 256) => {
      const cache = createShapeCache<CachedSolid>(capacity, ({ mesh }) => viewBytes(mesh),
        ({ mesh }) => solidMeshBuffers(mesh));
      openCaches.push(cache);
      return cache;
    };
    const local = (maximumLiveMeshBytes: number) => ({ maximumFloat32ErrorMm: 1e-4, maximumLiveMeshBytes });

    async function worldEntry(id: string, key: string): Promise<CachedSolid> {
      const source = newCache(true);
      const step = primitiveStep(id, key, { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 });
      expect((await recomputeSolids({ oc, cache: source.cache }, request([step]))).failures).toEqual([]);
      const entry = source.cache.get(key);
      if (entry === undefined) throw new Error('world cache entry is missing');
      return entry;
    }

    it('an aliased retired body is charged once, while a physically separate retired copy is charged in full', async () => {
      const step = primitiveStep('alias-box', 'alias-key', { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 });
      const entry = await worldEntry(step.id, step.key);
      const arrays = viewBytes(entry.mesh);
      const oneWorldLimit = arrays + replyBound(entry.mesh);

      const aliased = backingCache();
      const token = aliased.acquire([step.key]);
      try {
        aliased.set(step.key, { ...entry, delete: () => {} });
        aliased.set(step.key, { ...entry, delete: () => {} });
        // The legacy scalar keeps counting views per entry; ownership counts each buffer once.
        expect(aliased.stats().meshBytes).toBe(2 * arrays);
        expect(aliased.stats().meshByteCounts).toEqual({ status: 'known', activeBytes: arrays,
          retiredBytes: 0, protectedBytes: arrays, totalBytes: arrays });
        const admitted = await recomputeSolids({ oc, cache: aliased }, { ...request([step]),
          localMesh: local(oneWorldLimit) });
        expect(admitted.failures).toEqual([]);
        expect(admitted.bodies).toHaveLength(1);
        expect(admitted.meshJsAccounting).toMatchObject({ status: 'known', cacheActiveBytes: arrays,
          cacheRetiredBytes: 0, cacheProtectedBytes: arrays, requestPeakReservedBytes: oneWorldLimit });
      } finally {
        aliased.release(token);
      }

      const separate = backingCache();
      const held = separate.acquire([step.key]);
      try {
        const copy: SolidBodyMesh = { ...entry.mesh, positions: entry.mesh.positions.slice(),
          normals: entry.mesh.normals.slice(), indices: entry.mesh.indices.slice(),
          edgePositions: entry.mesh.edgePositions.slice() };
        separate.set(step.key, { ...entry, mesh: copy, delete: () => {} });
        separate.set(step.key, { ...entry, delete: () => {} });
        expect(separate.stats().meshByteCounts).toEqual({ status: 'known', activeBytes: arrays,
          retiredBytes: arrays, protectedBytes: 2 * arrays, totalBytes: 2 * arrays });
        const refused = await recomputeSolids({ oc, cache: separate }, { ...request([step]),
          localMesh: local(oneWorldLimit) });
        expect(refused.bodies).toEqual([]);
        expect(refused.failures).toHaveLength(1);
        expect(refused.meshJsAccounting).toMatchObject({ status: 'known', cacheRetiredBytes: arrays,
          cacheProtectedBytes: 2 * arrays });
      } finally {
        separate.release(held);
      }
    });

    it('a small view retains its whole backing buffer in the live budget', async () => {
      const step = primitiveStep('view-box', 'view-key', { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 });
      const entry = await worldEntry(step.id, step.key);
      const slack = 4096;
      const backing = new ArrayBuffer(entry.mesh.positions.byteLength + slack);
      const positions = new Float32Array(backing, 0, entry.mesh.positions.length);
      positions.set(entry.mesh.positions);
      const exactViews = viewBytes(entry.mesh) + replyBound(entry.mesh);
      // Control: a numeric view callback undercounts the retained allocation by `slack`.
      const numeric = newCache(true);
      numeric.cache.set(step.key, { ...entry, mesh: { ...entry.mesh, positions }, delete: () => {} });
      const undercounted = await recomputeSolids({ oc, cache: numeric.cache }, { ...request([step]),
        localMesh: local(exactViews) });
      expect(undercounted.failures).toEqual([]);
      expect(undercounted.meshJsAccounting).toMatchObject({ status: 'known',
        cacheActiveBytes: viewBytes(entry.mesh), requestPeakReservedBytes: exactViews });
      const cache = backingCache();
      cache.set(step.key, { ...entry, mesh: { ...entry.mesh, positions }, delete: () => {} });
      expect(cache.stats().meshBytes).toBe(viewBytes(entry.mesh));
      expect(cache.stats().meshByteCounts).toMatchObject({ status: 'known',
        totalBytes: viewBytes(entry.mesh) + slack });
      const refused = await recomputeSolids({ oc, cache }, { ...request([step]),
        localMesh: local(exactViews + slack - 1) });
      expect(refused.bodies).toEqual([]);
      expect(refused.failures).toHaveLength(1);
      const admitted = await recomputeSolids({ oc, cache }, { ...request([step]),
        localMesh: local(exactViews + slack) });
      expect(admitted.failures).toEqual([]);
      expect(admitted.meshJsAccounting).toMatchObject({ status: 'known',
        cacheActiveBytes: viewBytes(entry.mesh) + slack, requestPeakReservedBytes: exactViews + slack });
    });

    it('retained display arrays outside the cache join the live budget once, and failures stay unknown', async () => {
      const step = primitiveStep('display-box', 'display-key', { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 });
      const entry = await worldEntry(step.id, step.key);
      const exact = viewBytes(entry.mesh) + replyBound(entry.mesh);
      const cache = backingCache();
      cache.set(step.key, { ...entry, delete: () => {} });
      const outside = new ArrayBuffer(1000);
      // Control: without the producer the outside display arrays were invisible to the budget.
      const blind = await recomputeSolids({ oc, cache }, { ...request([step]), localMesh: local(exact) });
      expect(blind.failures).toEqual([]);
      const seen = await recomputeSolids({ oc, cache, retainedMeshBuffers: () => [outside] },
        { ...request([step]), localMesh: local(exact) });
      expect(seen.bodies).toEqual([]);
      expect(seen.failures).toHaveLength(1);
      // Display arrays which alias the cached world body add nothing.
      const aliasing = await recomputeSolids({ oc, cache, retainedMeshBuffers: () => [
        ...solidMeshBuffers(entry.mesh), entry.mesh.positions.buffer] },
      { ...request([step]), localMesh: local(exact) });
      expect(aliasing.failures).toEqual([]);
      expect(aliasing.meshJsAccounting).toMatchObject({ status: 'known', requestPeakReservedBytes: exact });
      const refused = await recomputeSolids({ oc, cache, retainedMeshBuffers: () => [outside, outside] },
        { ...request([step]), localMesh: local(exact + 999) });
      expect(refused.bodies).toEqual([]);
      expect(refused.failures).toHaveLength(1);
      const admitted = await recomputeSolids({ oc, cache, retainedMeshBuffers: () => [outside, outside] },
        { ...request([step]), localMesh: local(exact + 1000) });
      expect(admitted.failures).toEqual([]);
      // The display baseline is inside the peak, never inside the cache fields.
      expect(admitted.meshJsAccounting).toMatchObject({ status: 'known',
        cacheActiveBytes: viewBytes(entry.mesh), requestPeakReservedBytes: exact + 1000 });
      const throwing = await recomputeSolids({ oc, cache, retainedMeshBuffers: () => {
        throw new Error('display unavailable');
      } }, { ...request([step]), localMesh: local(64 * 1024 * 1024) });
      expect(throwing.bodies).toEqual([]);
      expect(throwing.failures).toHaveLength(1);
      expect(throwing.meshJsAccounting).toEqual({ status: 'unknown', limitBytes: 64 * 1024 * 1024,
        reason: 'callback-error' });
      const shared = await recomputeSolids({ oc, cache, retainedMeshBuffers: () => [new SharedArrayBuffer(8)] },
        { ...request([step]), localMesh: local(64 * 1024 * 1024) });
      expect(shared.failures).toHaveLength(1);
      expect(shared.meshJsAccounting).toEqual({ status: 'unknown', limitBytes: 64 * 1024 * 1024,
        reason: 'invalid-byte-count' });
      // A numeric-only cache cannot union display aliases, so it fails closed instead of guessing.
      const numeric = newCache(true);
      numeric.cache.set(step.key, { ...entry, delete: () => {} });
      const unknown = await recomputeSolids({ oc, cache: numeric.cache, retainedMeshBuffers: () => [outside] },
        { ...request([step]), localMesh: local(64 * 1024 * 1024) });
      expect(unknown.bodies).toEqual([]);
      expect(unknown.failures).toHaveLength(1);
      expect(unknown.meshJsAccounting).toEqual({ status: 'unknown', limitBytes: 64 * 1024 * 1024,
        reason: 'callback-missing' });
    });
  });

  it('鍵が同じで id が違う段には、キャッシュのメッシュを id だけ差し替えて返す', async () => {
    const { cache, built } = newCache();
    await recomputeSolids({ oc, cache }, request([extrudeStep('extrude-1', 'key-a', 40, 30, 10)]));

    const result = await recomputeSolids(
      { oc, cache },
      request([extrudeStep('extrude-9', 'key-a', 40, 30, 10)]),
    );

    expect(result.cacheHits).toBe(1);
    expect(built()).toBe(1);
    expect(result.bodies[0].id).toBe('extrude-9');
    expect(result.bodies[0].volume).toBeCloseTo(EXTRUDE_VOLUME, 6);
  });

  it('押し出し 2 段と差で、消費された 2 つは返さず 7000 mm³ のボディだけを返す', async () => {
    const { cache } = newCache();
    const result = await recomputeSolids(
      { oc, cache },
      request([
        extrudeStep('extrude-1', 'key-big', 20, 20, 20, false),
        extrudeStep('extrude-2', 'key-small', 10, 10, 10, false),
        booleanStep('boolean-1', 'key-cut', 'subtract', 'key-big', 'key-small'),
      ]),
    );

    expect(result.failures).toEqual([]);
    expect(result.bodies).toHaveLength(1);
    expect(result.bodies[0].id).toBe('boolean-1');
    expect(result.bodies[0].volume).toBeCloseTo(SUBTRACT_VOLUME, 6);
    // 消費された 2 つも次の再計算のためにキャッシュには残る。
    expect(cache.size).toBe(3);
  });

  it('作れない段があっても、後ろの段は計算する(FR-504)', async () => {
    const { cache } = newCache();
    const result = await recomputeSolids(
      { oc, cache },
      request([
        extrudeStep('extrude-1', 'key-a', 40, 30, 10),
        extrudeStep('extrude-2', 'key-bad', 20, 20, 0),
        extrudeStep('extrude-3', 'key-c', 20, 20, 5),
      ]),
    );

    expect(result.failures).toStrictEqual([
      { id: 'extrude-2', code: 'extrude-distance', message: '押し出す長さは 0 より大きい数にしてください。', parameters: { distance: '0' } },
    ]);
    expect(result.bodies.map((body) => body.id)).toEqual(['extrude-1', 'extrude-3']);
    expect(result.bodies[1].volume).toBeCloseTo(SECOND_VOLUME, 6);
    expect(result.cancelled).toBe(false);
    // 失敗した段はキャッシュに入らない。
    expect(cache.has('key-bad')).toBe(false);
    expect(cache.size).toBe(2);
  });

  it('作れなかった段を入力にする段も、上流の名前を添えた理由で失敗して続く(FR-504)', async () => {
    const { cache } = newCache();
    const result = await recomputeSolids(
      { oc, cache },
      request([
        extrudeStep('押し出し1', 'key-bad', 20, 20, 0),
        extrudeStep('押し出し2', 'key-small', 10, 10, 10, false),
        booleanStep('組み合わせ1', 'key-cut', 'subtract', 'key-bad', 'key-small'),
        extrudeStep('押し出し3', 'key-c', 20, 20, 5),
      ]),
    );

    expect(result.failures).toStrictEqual([
      { id: '押し出し1', code: 'extrude-distance', message: '押し出す長さは 0 より大きい数にしてください。', parameters: { distance: '0' } },
      {
        id: '組み合わせ1',
        message: 'もとになるソリッド「押し出し1」を作れなかったため、このソリッドも作れませんでした。',
      },
    ]);
    // 巻き添えにならない段は最後まで計算される。
    expect(result.bodies.map((body) => body.id)).toEqual(['押し出し3']);
    expect(result.cancelled).toBe(false);
  });

  it('どこにも無い鍵を指すブーリアンは、もとになるソリッドが無いと断る', async () => {
    const { cache } = newCache();
    const result = await recomputeSolids(
      { oc, cache },
      request([
        extrudeStep('extrude-1', 'key-big', 20, 20, 20, false),
        booleanStep('boolean-1', 'key-cut', 'subtract', 'key-big', 'key-nowhere'),
      ]),
    );

    expect(result.failures).toEqual([
      { id: 'boolean-1', message: 'もとになるソリッドが見つかりませんでした。' },
    ]);
    expect(result.bodies).toEqual([]);
  });

  it('段ごとに進捗を 1 回ずつ知らせる(NFR-PF-4)', async () => {
    const { cache } = newCache();
    const progress: SolidProgress[] = [];
    const result = await recomputeSolids(
      { oc, cache },
      request([
        extrudeStep('extrude-1', 'key-a', 40, 30, 10),
        extrudeStep('extrude-2', 'key-b', 20, 20, 5),
        extrudeStep('extrude-3', 'key-bad', 20, 20, 0),
      ]),
      {},
      (value) => {
        progress.push(value);
      },
      () => false,
    );

    // 失敗する段も含めて、段の数だけ知らせる。
    expect(progress).toEqual([
      { stepId: 'extrude-1', index: 0, total: 3, label: 'extrude-1' },
      { stepId: 'extrude-2', index: 1, total: 3, label: 'extrude-2' },
      { stepId: 'extrude-3', index: 2, total: 3, label: 'extrude-3' },
    ]);
    expect(result.cancelled).toBe(false);
    expect(result.bodies).toHaveLength(2);
  });

  it('2 段目の前で中止すると、1 段目までを返して中止の印を立てる(NFR-PF-4)', async () => {
    const { cache } = newCache();
    const progress: SolidProgress[] = [];
    let asked = 0;
    const result = await recomputeSolids(
      { oc, cache },
      request([
        extrudeStep('extrude-1', 'key-a', 40, 30, 10),
        extrudeStep('extrude-2', 'key-b', 20, 20, 5),
        extrudeStep('extrude-3', 'key-c', 10, 10, 10),
      ]),
      {},
      (value) => {
        progress.push(value);
      },
      () => {
        asked += 1;
        return progress.length > 0;
      },
    );

    expect(result.cancelled).toBe(true);
    expect(result.bodies.map((body) => body.id)).toEqual(['extrude-1']);
    expect(result.bodies[0].volume).toBeCloseTo(EXTRUDE_VOLUME, 6);
    expect(result.failures).toEqual([]);
    // 1段目の前は未取消、2段目の前で取消。
    expect(asked).toBe(2);
    expect(progress).toHaveLength(1);
    expect(cache.size).toBe(1);
  });

  it('中止の口が Promise を返しても受け取れる(Comlink 越しの形)', async () => {
    const { cache } = newCache();
    const result = await recomputeSolids(
      { oc, cache },
      request([
        extrudeStep('extrude-1', 'key-a', 40, 30, 10),
        extrudeStep('extrude-2', 'key-b', 20, 20, 5),
      ]),
      {},
      undefined,
      () => Promise.resolve(true),
    );

    expect(result.cancelled).toBe(true);
    expect(result.bodies).toHaveLength(0);
    expect(cache.size).toBe(0);
  });

  it.each([false, true])('実行前の取消はキャッシュ有り=%sでも形状と成功結果を作らない', async (warm) => {
    const { cache, built } = newCache();
    const input = request([extrudeStep('cancelled', 'cancelled-key', 40, 30, 10)]);
    if (warm) await recomputeSolids({ oc, cache }, input);
    const before = built(), progress: SolidProgress[] = [];
    const result = await recomputeSolids({ oc, cache }, input, {}, (item) => progress.push(item), () => true);
    expect(result).toMatchObject({ cancelled: true, bodies: [], failures: [], cacheHits: 0 });
    expect(progress).toEqual([]); expect(built()).toBe(before);
    expect(cache.size).toBe(warm ? 1 : 0);
  });

  it('段が 1 つも無い依頼は、何もせずに空の結果を返す', async () => {
    const { cache, built } = newCache();
    const result = await recomputeSolids({ oc, cache }, request([]));

    // appearanceMatches は P5 タスク3 で足した欄。外観を頼んでいないので必ず空配列。
    expect(result).toEqual({
      bodies: [],
      failures: [],
      cacheHits: 0,
      cancelled: false,
      appearanceMatches: [],
    });
    expect(built()).toBe(0);
  });

  it('再計算のたびにキャッシュを掃除しない(Undo で作り直さないため。統括判断)', async () => {
    const { cache } = newCache();
    await recomputeSolids({ oc, cache }, request([extrudeStep('extrude-1', 'key-a', 40, 30, 10)]));

    // 前の段を含まない依頼を流しても、前の鍵は残っている(retain を呼ばない)。
    await recomputeSolids({ oc, cache }, request([extrudeStep('extrude-2', 'key-b', 20, 20, 5)]));

    expect(cache.has('key-a')).toBe(true);
    expect(cache.has('key-b')).toBe(true);
    expect(cache.size).toBe(2);
  });

  // ---------------------------------------------------------------------------
  // 加工の段(穴・R 面取り・ばね、計画書 P3 タスク10)。
  // 加工の段が上流のキャッシュから面・辺の一覧を引けていることを確かめる(手順4)。
  // ---------------------------------------------------------------------------

  /** φ6 の貫通穴 1 つが 40×30×10 の板から削る体積。π·3²·10 = 282.743338823…(makeHole.test.ts と同じ)。 */
  const THROUGH_HOLE_VOLUME = Math.PI * 3 * 3 * 10;

  it('実押出し上面originで穴→3穴patternを冷再計算し、同寸法別featureを拒否する', async () => {
    const { cache } = newCache();
    const basePlate = extrudeStep('plate-origin', 'plate-origin-key', 40, 30, 10, false);
    if (basePlate.step.kind !== 'extrude') throw new Error('押出し対照ではありません');
    const plate = { ...basePlate, step: { ...basePlate.step, profileOrigin: {
      sketchId: 'pattern-sketch', faceFeatureId: 'pattern-region',
      lineFeatureIds: ['line-0', 'line-1', 'line-2', 'line-3'] as const } } };
    const initial = await recomputeSolids({ oc, cache }, request([{ ...plate, visible: true }]));
    expect(initial.failures).toEqual([]);
    const body = initial.bodies[0];
    const top = planeFacing(body.faces, [0, 0, 1]);
    if (body.origins?.state !== 'tracked') throw new Error('実押出しoriginがありません');
    const binding = body.origins.bindings.find(item => item.state === 'unique'
      && item.current.kind === 'face' && item.current.index === top.index);
    if (binding?.state !== 'unique') throw new Error('実押出し上面originがありません');
    const face = { ...faceQuery(top), origin: binding.origin };
    const steps = [plate,
      holeStep('first-hole', 'first-hole-key', plate.key, face, { centers: [[5, 15, 10]] }, false),
      holeStep('pattern', 'pattern-key', 'first-hole-key', face, { centers: [[5, 15, 10]],
        transforms: [{ translation: [15, 0, 0], rotationOrigin: [0, 0, 0],
          rotationAxis: [0, 0, 1], rotationAngle: 0 },
          { translation: [30, 0, 0], rotationOrigin: [0, 0, 0],
            rotationAxis: [0, 0, 1], rotationAngle: 0 }] })];
    const cold = newCache();
    for (const currentCache of [cache, cold.cache]) {
      const result = await recomputeSolids({ oc, cache: currentCache }, request(steps));
      expect(result.failures).toEqual([]);
      expect(result.bodies).toHaveLength(1);
      expect(result.bodies[0].volume).toBeCloseTo(EXTRUDE_VOLUME - 3 * THROUGH_HOLE_VOLUME, 6);
      expect(result.bodies[0].origins?.state).toBe('tracked');
      expect(resolveFaceReference(result.bodies[0].faces, face, 30, result.bodies[0].origins).status)
        .toBe('matched');
    }
    expect(cold.cache.get('pattern-key')?.mesh.origins).toEqual(cache.get('pattern-key')?.mesh.origins);
    const foreign = { ...plate, id: 'foreign-plate', key: 'foreign-key', label: 'foreign-plate' };
    const rejected = await recomputeSolids({ oc, cache: cold.cache }, request([foreign,
      holeStep('wrong-hole', 'wrong-key', foreign.key, face, { centers: [[5, 15, 10]] })]));
    expect(rejected.failures).toHaveLength(1);
    expect(rejected.bodies).toEqual([]);
  });

  it('押し出し → 穴(貫通)の 2 段で、板から穴ぶんを引いた体積になる', async () => {
    const { cache, built } = newCache();
    const { topFace } = plateFingerprints();

    const result = await recomputeSolids(
      { oc, cache },
      request([
        extrudeStep('押し出し1', 'key-plate', 40, 30, 10, false),
        holeStep('穴1', 'key-hole', 'key-plate', topFace),
      ]),
    );

    expect(result.failures).toEqual([]);
    expect(result.bodies).toHaveLength(1);
    expect(result.bodies[0].id).toBe('穴1');
    expect(result.bodies[0].volume).toBeCloseTo(EXTRUDE_VOLUME - THROUGH_HOLE_VOLUME, 6);
    expect(built()).toBe(2);
  });

  it('押し出し → 穴 → R 面取りの 3 段が続けて成功する(面・辺の一覧を上流から引く)', async () => {
    const { cache } = newCache();
    const { topFace, cornerEdge } = plateFingerprints();

    const result = await recomputeSolids(
      { oc, cache },
      request([
        extrudeStep('押し出し1', 'key-plate', 40, 30, 10, false),
        holeStep('穴1', 'key-hole', 'key-plate', topFace, {}, false),
        filletStep('面取り1', 'key-fillet', 'key-hole', [cornerEdge], 2),
      ]),
    );

    expect(result.failures).toEqual([]);
    expect(result.bodies).toHaveLength(1);
    expect(result.bodies[0].id).toBe('面取り1');
  });

  it('同じ 3 段をもう一度渡すと、3 段とも命中する', async () => {
    const { cache } = newCache();
    const { topFace, cornerEdge } = plateFingerprints();
    const steps = [
      extrudeStep('押し出し1', 'key-plate', 40, 30, 10, false),
      holeStep('穴1', 'key-hole', 'key-plate', topFace, {}, false),
      filletStep('面取り1', 'key-fillet', 'key-hole', [cornerEdge], 2),
    ];

    await recomputeSolids({ oc, cache }, request(steps));
    const second = await recomputeSolids({ oc, cache }, request(steps));

    expect(second.failures).toEqual([]);
    expect(second.cacheHits).toBe(3);
  });

  it('穴の段だけ径を変えると、押し出しだけ命中して体積が変わる', async () => {
    const { cache } = newCache();
    const { topFace } = plateFingerprints();

    await recomputeSolids(
      { oc, cache },
      request([
        extrudeStep('押し出し1', 'key-plate', 40, 30, 10, false),
        holeStep('穴1', 'key-hole-6', 'key-plate', topFace, { diameter: 6 }),
      ]),
    );

    const second = await recomputeSolids(
      { oc, cache },
      request([
        extrudeStep('押し出し1', 'key-plate', 40, 30, 10, false),
        holeStep('穴1', 'key-hole-10', 'key-plate', topFace, { diameter: 10 }),
      ]),
    );

    expect(second.failures).toEqual([]);
    expect(second.cacheHits).toBe(1);
    const largerHoleVolume = EXTRUDE_VOLUME - Math.PI * 5 * 5 * 10;
    expect(second.bodies[0].volume).toBeCloseTo(largerHoleVolume, 6);
    expect(second.bodies[0].volume).not.toBeCloseTo(EXTRUDE_VOLUME - THROUGH_HOLE_VOLUME, 3);
  });

  it('面が見つからない穴は理由つきで失敗し、後の段は計算される(FR-504)', async () => {
    const { cache } = newCache();
    // 円柱面の指紋にしてある(板には円柱面が 1 枚も無いので、候補が 0 件で必ず見つからない)。
    const bogusFace: SubShapeQuery = {
      kind: 'face',
      index: 99,
      surfaceKind: 'cylinder',
      area: 1,
      position: [0, 0, 0],
      axis: [0, 0, 1],
      radius: 1,
    };

    const result = await recomputeSolids(
      { oc, cache },
      request([
        extrudeStep('押し出し1', 'key-plate', 40, 30, 10, false),
        holeStep('穴1', 'key-hole', 'key-plate', bogusFace),
        extrudeStep('押し出し2', 'key-b', 20, 20, 5),
      ]),
    );

    expect(result.failures).toEqual([
      {
        id: '穴1',
        code: 'missingSubShape',
        message: '穴をあけるもとの面が見つかりません。形が大きく変わったため、選び直してください。',
      },
    ]);
    // 巻き添えにならない段は最後まで計算される。
    expect(result.bodies.map((body) => body.id)).toEqual(['押し出し2']);
  });

  it('丸め切れない半径の R 面取りは、例外にならず理由つきで失敗する(NFR-RE-1)', async () => {
    const { cache } = newCache();
    const { cornerEdge } = plateFingerprints();

    const result = await recomputeSolids(
      { oc, cache },
      request([
        extrudeStep('押し出し1', 'key-plate', 40, 30, 10, false),
        // 辺の長さ(10)よりずっと大きい半径は丸め切れない。
        filletStep('面取り1', 'key-fillet', 'key-plate', [cornerEdge], 100),
      ]),
    );

    expect(result.failures).toHaveLength(1);
    expect(result.failures[0].id).toBe('面取り1');
    expect(result.bodies).toEqual([]);
  });

  it('加工の段が「もとになる立体」を失っていると、同じ理由で断る(ブーリアンと共通)', async () => {
    const { cache } = newCache();
    const bogusFace: SubShapeQuery = {
      kind: 'face',
      index: 0,
      surfaceKind: 'plane',
      area: 1,
      position: [0, 0, 0],
      axis: [0, 0, 1],
      radius: null,
    };

    const result = await recomputeSolids(
      { oc, cache },
      request([holeStep('穴1', 'key-hole', 'key-nowhere', bogusFace)]),
    );

    expect(result.failures).toEqual([
      { id: '穴1', message: 'もとになるソリッドが見つかりませんでした。' },
    ]);
  });

  it('ばね 1 段だけの依頼は、対象を取らずに体積 792.064406711 mm³ 前後のボディを返す(FR-414)', async () => {
    const { cache } = newCache();
    const result = await recomputeSolids({ oc, cache }, request([springStep('ばね1', 'key-spring')]));

    expect(result.failures).toEqual([]);
    expect(result.bodies).toHaveLength(1);
    expect(result.bodies[0].id).toBe('ばね1');
    const expectedVolume = 792.064406711;
    expect(Math.abs(result.bodies[0].volume - expectedVolume) / expectedVolume).toBeLessThan(0.005);
  });

  it('押し出し + ばねの 2 段は、ばねが何も消費しないので両方とも残る(§0.36)', async () => {
    const { cache } = newCache();
    const result = await recomputeSolids(
      { oc, cache },
      request([extrudeStep('押し出し1', 'key-a', 40, 30, 10), springStep('ばね1', 'key-spring')]),
    );

    expect(result.failures).toEqual([]);
    expect(result.bodies.map((body) => body.id)).toEqual(['押し出し1', 'ばね1']);
  });

  it('同じ押し出し + ばねの 2 段をもう一度渡すと、2 段とも命中する', async () => {
    const { cache } = newCache();
    const steps = [extrudeStep('押し出し1', 'key-a', 40, 30, 10), springStep('ばね1', 'key-spring')];

    await recomputeSolids({ oc, cache }, request(steps));
    const second = await recomputeSolids({ oc, cache }, request(steps));

    expect(second.failures).toEqual([]);
    expect(second.cacheHits).toBe(2);
  });

  /**
   * P3 仕上げ(2026-09-04)の回帰検査: ばねは掃引体向けに粗くした許容値
   * (線形 0.15mm・角度 0.7rad)でテッセレーションする。既定(線形 0.1mm・角度 0.5rad)の
   * 半分未満の三角形数になることを確かめる(実測は 10114 枚 → 2066 枚、recomputeSolids.ts の
   * `SWEEP_TESSELLATION_OPTIONS` の注釈に検証表がある)。この検査が壊れたら、
   * 掃引体向けの粗い許容値が既定へ巻き戻っていないか確認すること。
   */
  it('ばねは既定より粗いテッセレーションを使い、三角形が既定の半分未満になる(P3 仕上げ)', async () => {
    const { cache } = newCache();
    const result = await recomputeSolids({ oc, cache }, request([springStep('ばね1', 'key-spring')]));
    expect(result.failures).toEqual([]);

    const reference = makeSpring(oc, {
      kind: 'spring',
      origin: [0, 0, 0],
      direction: [0, 0, 1],
      coilDiameter: 20,
      wireDiameter: 2,
      pitch: 5,
      turns: 4,
      handedness: 'right',
    });
    try {
      const defaultMesh = tessellate(oc, reference.shape);
      expect(result.bodies[0].triangleCount).toBeLessThan(defaultMesh.triangleCount / 2);
    } finally {
      reference.delete();
    }
  });

  /**
   * 対照検査: 掃引体ではない段(押し出し)は、既定のテッセレーション(線形 0.1mm・角度
   * 0.5rad)のままであることを確かめる。`resolveTessellationOptions` が対象を
   * ばね・実らせんの溝だけに絞れているかの歯止め(広げすぎて穴等が粗くなる事故を防ぐ)。
   */
  it('押し出しは既定のテッセレーションのまま(掃引体向けの粗さを適用しない)', async () => {
    const { cache } = newCache();
    const result = await recomputeSolids(
      { oc, cache },
      request([extrudeStep('押し出し1', 'key-a', 40, 30, 10)]),
    );
    expect(result.failures).toEqual([]);

    const reference = makeExtrudeSolid(oc, {
      kind: 'extrude',
      profile: rectangle(40, 30),
      direction: [0, 0, 1],
      distance: 10,
    });
    try {
      const defaultMesh = tessellate(oc, reference.shape);
      expect(result.bodies[0].triangleCount).toBe(defaultMesh.triangleCount);
    } finally {
      reference.delete();
    }
  });

  /**
   * 寸法指定のボールねじ(P-14c)の既定の形(実際の形)の溝。段の並びは model の families/ballScrew.ts と同じで、
   * 円柱 → 表面に中心を置いたらせんの掃引 → 掃引を軸方向へ移す → 差(sweptCylinderSubtraction の道)。
   * 巻数は 2 巻に絞る(画面検査の 20 巻は、外部検査の Chromium の組で差 6.2〜9.7 s・確かめ 3.9〜5.8 s。run 49757499428)。
   * 削った体積は管の体積の半分未満(管の中心が円柱の面の上にあり、円柱は凸なので、内側に入るのは半分より少ない)。
   * 差に使われる 3 段は、組み立ての側と同じく見せない段にする(見せる段は消費されてもボディとして返る)。
   */
  it('円柱をらせんの掃引で削ると、溝の分だけ体積が減った 1 つの立体になる(P-14c の実際の形、2 巻)', async () => {
    const { cache } = newCache();
    const turns = 2;
    const moved: SolidStepRequest = { key: 'key-groove-moved', id: '工具の移動', label: '工具の移動', visible: false, step: {
      kind: 'transform', targetKey: 'key-groove', translation: [0, 0, 10],
      rotationOrigin: [0, 0, 0], rotationAxis: [0, 0, 1], rotationAngle: 0,
    } };
    const result = await recomputeSolids({ oc, cache }, request([
      primitiveStep('軸', 'key-shaft', { kind: 'cylinder', radius: 10, height: 30 }, {}, false),
      { ...springStep('溝の工具', 'key-groove', { turns }), visible: false },
      moved,
      booleanStep('溝', 'key-cut', 'subtract', 'key-shaft', 'key-groove-moved'),
    ]));

    expect(result.failures).toEqual([]);
    expect(result.bodies.map((body) => body.id)).toEqual(['溝']);
    const shaftVolume = Math.PI * 10 ** 2 * 30;
    const tubeVolume = Math.PI * 1 ** 2 * Math.hypot(Math.PI * 20, 5) * turns;
    const removed = shaftVolume - result.bodies[0].volume;
    expect(removed).toBeGreaterThan(0.4 * tubeVolume);
    expect(removed).toBeLessThan(0.5 * tubeVolume);
  });

  /**
   * 上の 2 巻と同じ段の並びで、巻数だけを変えて溝を作る(円柱 φ20 の両端に 10 ずつ残す)。キャッシュは巻数ごとに
   * 新しくする(同じ鍵に形の違う段を混ぜない)。
   */
  async function ballScrewGrooveCut(turns: number): Promise<BallScrewGrooveCut> {
    const { cache } = newCache();
    const height = 5 * turns + 20;
    const moved: SolidStepRequest = { key: 'key-groove-moved', id: '工具の移動', label: '工具の移動', visible: false, step: {
      kind: 'transform', targetKey: 'key-groove', translation: [0, 0, 10],
      rotationOrigin: [0, 0, 0], rotationAxis: [0, 0, 1], rotationAngle: 0,
    } };
    const result = await recomputeSolids({ oc, cache }, request([
      primitiveStep('軸', 'key-shaft', { kind: 'cylinder', radius: 10, height }, {}, false),
      { ...springStep('溝の工具', 'key-groove', { turns }), visible: false },
      moved,
      booleanStep('溝', 'key-cut', 'subtract', 'key-shaft', 'key-groove-moved'),
    ]));
    const tubeVolume = Math.PI * 1 ** 2 * Math.hypot(Math.PI * 20, 5) * turns;
    const volume = result.bodies[0]?.volume ?? Number.NaN;
    return { cache, result, removedOverTube: (Math.PI * 10 ** 2 * height - volume) / tubeVolume };
  }

  /** 点が立体の中か外か(BRepClass3d_SolidClassifier。許容 1e-7 mm)。 */
  function classifyPoint(shape: CachedSolid['shape'], at: Vec3Tuple) {
    const point = new oc.gp_Pnt_3(at[0], at[1], at[2]);
    const classifier = new oc.BRepClass3d_SolidClassifier_3(shape, point, 1e-7);
    try {
      return classifier.State();
    } finally {
      classifier.delete();
      point.delete();
    }
  }

  /**
   * 10 巻を超える溝(P-14c の画面検査と同じ 20 巻)。らせんを 1 本の辺のまま掃いた管で削ると、この溝は 18・20 巻で
   * 管を全部削った誤った形が妥当のまま出た(2026-12-19 の測り。makeHelix.ts の注)。5 巻以下の辺に分けた後は、
   * 削った体積 ÷ 管の体積が 10 巻と同じ値になり、溝の間の材料の外と、継ぎ目(5・10・15 巻)の上の溝の中が外になる。
   * 10 巻の溝は公開済みの版と同じ 1 本の辺の形(面 16 = 6 + 巻数・辺 42)。20 巻は継ぎ目 3 つの分だけ面が増える(26 → 29)。
   */
  it('20 巻の溝も、削った体積 ÷ 管の体積が 10 巻と同じ正しい形になる(P-14c の実際の形)', async () => {
    const ten = await ballScrewGrooveCut(10);
    expect(ten.result.failures).toEqual([]);
    expect([ten.result.bodies[0].faceCount, ten.result.bodies[0].edgeCount]).toEqual([16, 42]);
    expect(ten.removedOverTube).toBeGreaterThan(0.4);
    expect(ten.removedOverTube).toBeLessThan(0.5);

    const twenty = await ballScrewGrooveCut(20);
    expect(twenty.result.failures).toEqual([]);
    expect(twenty.result.bodies.map((body) => body.id)).toEqual(['溝']);
    expect(twenty.result.bodies[0].faceCount).toBe(29);
    expect(twenty.removedOverTube).toBeCloseTo(ten.removedOverTube, 6);

    const shape = twenty.cache.get('key-cut')?.shape;
    if (shape === undefined) throw new Error('Missing groove shape');
    // y = 0・x > 0 の断面で、管の中心は z = 10 + 5k(k 巻目)、半径 10 の円柱の面の上にある。半径 10.5 の溝の間の 4 点は、
    // 1 本の辺のまま削った 18・20 巻の誤った形で中と出た点(その形の比は 1.0。溝と材料の点は、その形でも正しい側に出た)。
    const outside: readonly Vec3Tuple[] = [
      [10.5, 0, 12.5], [10.5, 0, 17.5], [10.5, 0, 22.5], [10.5, 0, 27.5],
      [9.5, 0, 35], [9.5, 0, 60], [9.5, 0, 85],
    ];
    for (const at of outside) expect(classifyPoint(shape, at)).toBe(oc.TopAbs_State.TopAbs_OUT);
    expect(classifyPoint(shape, [9.5, 0, 57.5])).toBe(oc.TopAbs_State.TopAbs_IN);
  });

  // ---------------------------------------------------------------------------
  // 表面積・形の種類・外観の面の照合(P5 タスク3、FR-1102・FR-428・FR-1106)
  // ---------------------------------------------------------------------------

  /** 40 × 30 × 10 の板の表面積。2(40·30 + 40·10 + 30·10) = 3800 mm²(手計算)。 */
  const PLATE_AREA = 3800;
  /** φ6 の貫通穴を 1 つあけた板の上の面の面積。1200 − π·3² = 1200 − 9π mm²(手計算)。 */
  const HOLED_TOP_FACE_AREA = 1200 - 9 * Math.PI;

  /** 外観の依頼を 1 件作る。 */
  function appearanceQuery(id: string, bodyKey: string, face: SubShapeQuery): AppearanceQuery {
    return { id, bodyKey, query: face };
  }

  it('表面積を求めた依頼では、ボディに 3800 mm² と形の種類 solid が乗る(既存の欄は変わらない)', async () => {
    const { cache } = newCache();
    const result = await recomputeSolids(
      { oc, cache },
      requestWithAreas([extrudeStep('extrude-1', 'key-a', 40, 30, 10)]),
    );

    expect(result.failures).toEqual([]);
    expect(result.bodies[0].area).toBeCloseTo(PLATE_AREA, 6);
    expect(result.bodies[0].bodyKind).toBe('solid');
    // P3 の不変条件(faceCount = faces.length、edgeCount = edges.length)を壊していない。
    expect(result.bodies[0].faceCount).toBe(result.bodies[0].faces.length);
    expect(result.bodies[0].edgeCount).toBe(result.bodies[0].edges.length);
    expect(result.bodies[0].volume).toBeCloseTo(EXTRUDE_VOLUME, 6);
  });

  it('外観を頼まなければ照合の結果は空になる(費用ゼロ)', async () => {
    const { cache } = newCache();
    const result = await recomputeSolids(
      { oc, cache },
      request([extrudeStep('extrude-1', 'key-a', 40, 30, 10)]),
    );

    expect(result.appearanceMatches).toEqual([]);
  });

  it('実OCCTの番号交換で曖昧になった加工と外観を断り、下流の明示参照と借りた形を保つ', async () => {
    const { cache } = newCache();
    const boxes = [primitiveStep('near', 'near-key', { kind: 'box', sizeX: 20, sizeY: 30, sizeZ: 40 }, {}, false),
      primitiveStep('far', 'far-key', { kind: 'box', sizeX: 20, sizeY: 30, sizeZ: 40 }, { origin: [100, 0, 0] }, false)];
    const beforeStep = booleanStep('joined-before', 'joined-before-key', 'union', 'near-key', 'far-key');
    const afterStep = booleanStep('joined-after', 'joined-after-key', 'union', 'far-key', 'near-key');
    const before = await recomputeSolids({ oc, cache }, request([...boxes, beforeStep]));
    expect(before.failures).toEqual([]);
    const topFaces = (body: SolidBodyMesh) => body.faces.filter((face) => face.surfaceKind === 'plane' && face.axis !== null && face.axis[2] > 0.999)
      .sort((a, b) => a.centroid[0] - b.centroid[0]);
    const top = topFaces(before.bodies[0]);
    expect(top).toHaveLength(2);
    const savedQuery = faceQuery(top[0]), original = JSON.stringify(savedQuery);
    const after = await recomputeSolids({ oc, cache }, request([...boxes, afterStep]));
    expect(after.failures).toEqual([]);
    const currentFaces = topFaces(after.bodies[0]);
    expect(currentFaces[1].index).toBe(savedQuery.index);
    const currentQuery = faceQuery(currentFaces[0]);
    const cached = cache.get('joined-after-key');
    if (cached === undefined) throw new Error('再計算形状なし');
    const release = vi.spyOn(cached, 'delete');
    const result = await recomputeSolids({ oc, cache }, requestWithAppearance([...boxes, afterStep,
      holeStep('ambiguous-hole', 'ambiguous-hole-key', 'joined-after-key', savedQuery, { centers: [currentFaces[0].centroid] }),
      holeStep('current-hole', 'current-hole-key', 'joined-after-key', currentQuery, { centers: [currentFaces[0].centroid] })], [
      { id: 'old-appearance', bodyKey: 'joined-after-key', query: savedQuery },
      { id: 'current-appearance', bodyKey: 'joined-after-key', query: currentQuery },
    ]));
    expect(result.failures.map((failure) => failure.id)).toEqual(['ambiguous-hole']);
    expect(result.appearanceMatches).toEqual([
      { id: 'old-appearance', bodyId: 'joined-after', faceIndex: null },
      { id: 'current-appearance', bodyId: 'joined-after', faceIndex: currentQuery.index },
    ]);
    const originalBody = result.bodies.find((body) => body.id === 'joined-after');
    const drilled = result.bodies.find((body) => body.id === 'current-hole');
    expect(originalBody?.volume).toBeCloseTo(48_000, 8);
    const expected = 48_000 - Math.PI * 3 ** 2 * 40;
    expect(Math.abs((drilled?.volume ?? NaN) - expected) / expected).toBeLessThan(1e-9);
    expect(release).not.toHaveBeenCalled();
    expect(JSON.stringify(savedQuery)).toBe(original);
    cache.clear();
    expect(release).toHaveBeenCalledTimes(1);
    cache.clear();
    expect(release).toHaveBeenCalledTimes(1);
  });

  /*
   * 押し出しの距離を 10 → 20 に変えても、上の面へ付けた外観が同じ面に残る(FR-1106)。
   *
   * 点の内訳(P3 §2.2.3 の検算表 1 行目、手計算): 物差しは 20 mm 高い板の境界箱の
   * 対角長の半分 √(40² + 30² + 20²) / 2 = √2900 / 2 ≒ 26.9258。位置のずれは 10 mm なので
   * 位置の点は 1 − 10 / 26.9258 ≒ 0.6286。軸 1・大きさ 1・番号 1 と合わせて
   * 0.35 + 0.25 + 0.2 + 0.2 × 0.6286 ≒ 0.9257 で、しきい値 0.6 を大きく超える。
   */
  it('押し出しの距離を 10 → 20 に変えても、上の面の指紋が同じ面を選び直す(FR-1106)', async () => {
    const { topFace } = plateFingerprints();
    const { cache } = newCache();
    const result = await recomputeSolids(
      { oc, cache },
      requestWithAppearance(
        [extrudeStep('extrude-1', 'key-a', 40, 30, 20)],
        [appearanceQuery('appearance-1', 'key-a', topFace)],
      ),
    );

    expect(result.failures).toEqual([]);
    expect(result.appearanceMatches).toHaveLength(1);
    const match = result.appearanceMatches?.[0];
    expect(match?.id).toBe('appearance-1');
    expect(match?.bodyId).toBe('extrude-1');
    expect(match?.faceIndex).not.toBeNull();

    // 選ばれたのが「上の面」であること(裏の面ではないこと)を、面の素性で確かめる。
    const chosen = result.bodies[0].faces[match?.faceIndex ?? -1];
    expect(chosen.surfaceKind).toBe('plane');
    expect(chosen.axis?.[2]).toBeCloseTo(1, 9);
    expect(chosen.centroid[2]).toBeCloseTo(20, 6);
  });

  /*
   * 穴をあけて面が 6 枚 → 7 枚に増えても、上の面へ付けた外観が残る(FR-1106)。
   * 面積は穴のぶんだけ減る(1200 → 1200 − 9π ≒ 1171.7256)ので、大きさの点は
   * 0.9764 まで下がるが、軸と位置が満点なので 0.6 を割らない。
   */
  it('穴をあけて面が増えても、上の面の指紋が穴の分だけ小さくなった同じ面を選び直す', async () => {
    const { topFace } = plateFingerprints();
    const { cache } = newCache();
    const result = await recomputeSolids(
      { oc, cache },
      requestWithAppearance(
        [
          extrudeStep('extrude-1', 'key-a', 40, 30, 10, false),
          holeStep('hole-1', 'key-b', 'key-a', topFace),
        ],
        [appearanceQuery('appearance-1', 'key-b', topFace)],
      ),
    );

    expect(result.failures).toEqual([]);
    const match = result.appearanceMatches?.[0];
    expect(match?.bodyId).toBe('hole-1');
    expect(match?.faceIndex).not.toBeNull();

    const chosen = result.bodies[0].faces[match?.faceIndex ?? -1];
    expect(chosen.axis?.[2]).toBeCloseTo(1, 9);
    // 穴 1 つぶんだけ面積が減った上の面である(1200 − 9π、手計算)。
    expect(chosen.area).toBeCloseTo(HOLED_TOP_FACE_AREA, 6);
  });

  /*
   * 「見つからない」側の歯止め。大きさだけを 100 倍にした指紋は
   * 0.35 + 0.25 × 0.01 + 0.2 + 0.2 = 0.7525 でしきい値を超えてしまう
   * (docs/報告記録.md 2026-09-03 の P3 タスク5 の実測)ので、
   * 番号・大きさ・位置をすべて外した指紋で固定する。
   */
  it('番号・大きさ・位置がすべて外れた指紋は見つからず faceIndex が null になる', async () => {
    const { topFace } = plateFingerprints();
    const { cache } = newCache();
    const result = await recomputeSolids(
      { oc, cache },
      requestWithAppearance(
        [extrudeStep('extrude-1', 'key-a', 40, 30, 10)],
        [
          appearanceQuery('appearance-1', 'key-a', {
            ...topFace,
            index: 99,
            area: topFace.area * 100,
            position: [1000, 1000, 1000],
          }),
        ],
      ),
    );

    expect(result.appearanceMatches).toEqual([
      { id: 'appearance-1', bodyId: 'extrude-1', faceIndex: null },
    ]);
  });

  it('消費されて画面に出ないボディの面には照合しない(bodyId が空・faceIndex が null)', async () => {
    const { topFace } = plateFingerprints();
    const { cache } = newCache();
    const result = await recomputeSolids(
      { oc, cache },
      requestWithAppearance(
        [
          extrudeStep('extrude-1', 'key-a', 40, 30, 10, false),
          holeStep('hole-1', 'key-b', 'key-a', topFace),
        ],
        [appearanceQuery('appearance-1', 'key-a', topFace)],
      ),
    );

    expect(result.failures).toEqual([]);
    expect(result.appearanceMatches).toEqual([
      { id: 'appearance-1', bodyId: '', faceIndex: null },
    ]);
  });

  it('ボディが 1 つも無い依頼でも、依頼の件数だけ「見つからない」を返して落ちない', async () => {
    const { topFace } = plateFingerprints();
    const { cache } = newCache();
    const result = await recomputeSolids(
      { oc, cache },
      requestWithAppearance(
        [],
        [
          appearanceQuery('appearance-1', 'key-a', topFace),
          appearanceQuery('appearance-2', 'key-b', topFace),
        ],
      ),
    );

    expect(result.bodies).toEqual([]);
    expect(result.appearanceMatches).toEqual([
      { id: 'appearance-1', bodyId: '', faceIndex: null },
      { id: 'appearance-2', bodyId: '', faceIndex: null },
    ]);
  });

  it('キャッシュに命中した段でも、表面積・形の種類と外観の照合がそろって返る', async () => {
    const { topFace } = plateFingerprints();
    const { cache, built } = newCache();
    const steps = [extrudeStep('extrude-1', 'key-a', 40, 30, 10)];
    const queries = [appearanceQuery('appearance-1', 'key-a', topFace)];

    await recomputeSolids({ oc, cache }, requestWithAppearance(steps, queries, true));
    const second = await recomputeSolids({ oc, cache }, requestWithAppearance(steps, queries, true));

    expect(built()).toBe(1);
    expect(second.cacheHits).toBe(1);
    expect(second.bodies[0].area).toBeCloseTo(PLATE_AREA, 6);
    expect(second.bodies[0].bodyKind).toBe('solid');
    expect(second.appearanceMatches?.[0].faceIndex).not.toBeNull();
  });

  // ---------------------------------------------------------------------------
  // 表面積を測るかどうかの切り替え(P5 タスク14、統括の決定 2026-09-05)
  // ---------------------------------------------------------------------------

  /*
   * 表面積は「求められたときだけ」測る。NFR-PF-2 の上限 500ms に対し、穴 20 個の板が
   * すでに 485〜510ms を使っている(P3 の実測)ところへ、誰も見ない表面積のために
   * 11.4ms(面 26 枚の板、2026-09-05 実測)を足さないための決めである。
   * 形の種類(`bodyKind`)は `hasSolid` の判定そのままで安いので、常に入る。
   */
  it('表面積を求めない依頼では area が入らず、bodyKind だけが入る(既定)', async () => {
    const { cache } = newCache();
    const result = await recomputeSolids(
      { oc, cache },
      request([extrudeStep('extrude-1', 'key-a', 40, 30, 10)]),
    );

    expect(result.failures).toEqual([]);
    expect(result.bodies[0].area).toBeUndefined();
    expect(result.bodies[0].bodyKind).toBe('solid');
    // 体積は表面積とは別で、常に測る(P2 からの不変条件)。
    expect(result.bodies[0].volume).toBeCloseTo(EXTRUDE_VOLUME, 6);
  });

  it('外観の照合だけを頼んでも表面積は測らない(照合は面ごとの面積しか使わない)', async () => {
    const { topFace } = plateFingerprints();
    const { cache } = newCache();
    const result = await recomputeSolids(
      { oc, cache },
      requestWithAppearance(
        [extrudeStep('extrude-1', 'key-a', 40, 30, 10)],
        [appearanceQuery('appearance-1', 'key-a', topFace)],
      ),
    );

    expect(result.appearanceMatches?.[0].faceIndex).not.toBeNull();
    expect(result.bodies[0].area).toBeUndefined();
  });

  /*
   * 先に「測らない」依頼でキャッシュへ入った段へ、あとから「測る」依頼が来る場合。
   * 覚えてある形からその場で測って足すので、段は作り直さない(`built()` が増えない)。
   */
  it('測らずに覚えた段へ後から表面積を求めると、作り直さずに測って足す', async () => {
    const { cache, built } = newCache();
    const steps = [extrudeStep('extrude-1', 'key-a', 40, 30, 10)];

    const first = await recomputeSolids({ oc, cache }, request(steps));
    expect(first.bodies[0].area).toBeUndefined();

    const second = await recomputeSolids({ oc, cache }, requestWithAreas(steps));

    expect(built()).toBe(1);
    expect(second.cacheHits).toBe(1);
    expect(second.bodies[0].area).toBeCloseTo(PLATE_AREA, 6);
  });

  // ---------------------------------------------------------------------------
  // 基本形状の段(FR-429、P5 タスク14)
  // ---------------------------------------------------------------------------

  /** 球 r=10 の体積。4/3·π·10³ = 4000π/3 mm³(手計算)。 */
  const SPHERE_VOLUME = (4 / 3) * Math.PI * 1000;
  /** 箱 40×30×10 の体積。12000 mm³(手計算。押し出しの板と同じ大きさ)。 */
  const PRIMITIVE_BOX_VOLUME = 12000;
  /** トーラス R=20 r=5 の体積。2π²·20·5² = 1000π² mm³(手計算)。 */
  const TORUS_VOLUME = 2 * Math.PI * Math.PI * 20 * 25;

  it('球 1 段だけの依頼は、対象を取らずに体積 4188.790204786391 mm³ のボディを返す', async () => {
    const { cache } = newCache();
    const result = await recomputeSolids(
      { oc, cache },
      request([primitiveStep('球1', 'key-sphere', { kind: 'sphere', radius: 10 })]),
    );

    expect(result.failures).toEqual([]);
    expect(result.bodies).toHaveLength(1);
    expect(result.bodies[0].id).toBe('球1');
    expect(result.bodies[0].volume).toBeCloseTo(SPHERE_VOLUME, 6);
    expect(result.bodies[0].bodyKind).toBe('solid');
    // 球は面 1 枚の曲面(makePrimitive.test.ts の実測と同じ値)。
    expect(result.bodies[0].faceCount).toBe(1);
    expect(result.bodies[0].faces).toHaveLength(1);
  });

  it('箱 40×30×10 の段は体積 12000 mm³・形の種類 solid・面 6 枚になる', async () => {
    const { cache } = newCache();
    const result = await recomputeSolids(
      { oc, cache },
      request([
        primitiveStep('箱1', 'key-box', { kind: 'box', sizeX: 40, sizeY: 30, sizeZ: 10 }),
      ]),
    );

    expect(result.failures).toEqual([]);
    expect(result.bodies[0].volume).toBeCloseTo(PRIMITIVE_BOX_VOLUME, 6);
    expect(result.bodies[0].bodyKind).toBe('solid');
    expect(result.bodies[0].faceCount).toBe(6);
    expect(result.bodies[0].faces).toHaveLength(6);
    expect(result.bodies[0].edgeCount).toBe(result.bodies[0].edges.length);
  });

  it('押し出し + 球の 2 段は、球が何も消費しないので両方とも残る(§0.a-0.19)', async () => {
    const { cache } = newCache();
    const result = await recomputeSolids(
      { oc, cache },
      request([
        extrudeStep('押し出し1', 'key-a', 40, 30, 10),
        primitiveStep('球1', 'key-sphere', { kind: 'sphere', radius: 10 }),
      ]),
    );

    expect(result.failures).toEqual([]);
    expect(result.bodies.map((body) => body.id)).toEqual(['押し出し1', '球1']);
  });

  /*
   * 球と箱を作り、球から箱を引く。球(中心 原点、r=10)と箱(中心 原点、20³)は
   * 箱が球を完全に包む(箱の内接球の半径が 10 = 球の半径)ので、差は 0 になり
   * 「立体になりませんでした」で断られる…のではなく、接しているだけなので
   * **実測して報告する**(計画書 タスク14 の検証表「球 → 箱 → 差 の 3 段」)。
   * ここでは確実に一部だけ重なる配置(箱を +Z へずらす)にして、
   * 差の体積が「球 − 交わり」になることを球冠の公式で検算する。
   *
   * 箱は中心 [0,0,15] の 20³ なので z = 5 〜 25 を占める。球 r=10 のうち
   * z ≧ 5 の部分(球冠、高さ h = 5)が交わりで、その体積は
   * πh²(3r − h)/3 = π·25·25/3 = 625π/3 ≒ 654.4984694978736 mm³(手計算)。
   * 箱の x/y は ±10 で球を覆うので、球冠がそのまま交わりになる。
   */
  it('球 → 箱 → 差 の 3 段で、差の体積が 球 − 球冠 になる', async () => {
    const { cache } = newCache();
    const sphereCapVolume = (Math.PI * 25 * (3 * 10 - 5)) / 3;
    const result = await recomputeSolids(
      { oc, cache },
      request([
        primitiveStep('球1', 'key-sphere', { kind: 'sphere', radius: 10 }, {}, false),
        primitiveStep(
          '箱1',
          'key-box',
          { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 },
          { origin: [0, 0, 15] },
          false,
        ),
        booleanStep('差1', 'key-cut', 'subtract', 'key-sphere', 'key-box'),
      ]),
    );

    expect(result.failures).toEqual([]);
    expect(result.bodies.map((body) => body.id)).toEqual(['差1']);
    console.log(
      `球 r=10 − 箱(中心 [0,0,15] の 20³): 体積 実測 ${result.bodies[0].volume.toFixed(9)} / ` +
        `計算 ${(SPHERE_VOLUME - sphereCapVolume).toFixed(9)}`,
    );
    expect(result.bodies[0].volume).toBeCloseTo(SPHERE_VOLUME - sphereCapVolume, 6);
  });

  it('同じ基本形状の段をもう一度渡すと、段の数だけ命中して作り直さない', async () => {
    const { cache, built } = newCache();
    const steps = [
      primitiveStep('球1', 'key-sphere', { kind: 'sphere', radius: 10 }),
      primitiveStep('トーラス1', 'key-torus', {
        kind: 'torus',
        majorRadius: 20,
        minorRadius: 5,
      }),
    ];

    await recomputeSolids({ oc, cache }, request(steps));
    const second = await recomputeSolids({ oc, cache }, request(steps));

    expect(second.failures).toEqual([]);
    expect(second.cacheHits).toBe(steps.length);
    expect(built()).toBe(steps.length);
    // 命中した段でも覚えていた体積がそのまま返る(トーラス R=20 r=5 = 2π²·20·5²)。
    expect(second.bodies[1].volume).toBeCloseTo(TORUS_VOLUME, 6);
  });

  it('半径を変えた 2 回目は、その段だけ作り直す(鍵の連鎖)', async () => {
    const { cache, built } = newCache();
    const first = [
      primitiveStep('球1', 'key-sphere-10', { kind: 'sphere', radius: 10 }),
      primitiveStep('箱1', 'key-box', { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 }),
    ];
    const second = [
      primitiveStep('球1', 'key-sphere-20', { kind: 'sphere', radius: 20 }),
      primitiveStep('箱1', 'key-box', { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 }),
    ];

    await recomputeSolids({ oc, cache }, request(first));
    const result = await recomputeSolids({ oc, cache }, request(second));

    expect(result.failures).toEqual([]);
    // 箱の段は鍵が変わっていないので命中し、球の段だけ作り直す。
    expect(result.cacheHits).toBe(1);
    expect(built()).toBe(3);
    expect(result.bodies[0].volume).toBeCloseTo((4 / 3) * Math.PI * 8000, 6);
  });

  it('作れない基本形状は、日本語の理由を添えて失敗し、次の段は続く(FR-504)', async () => {
    const { cache } = newCache();
    const result = await recomputeSolids(
      { oc, cache },
      request([
        primitiveStep('球1', 'key-bad', { kind: 'sphere', radius: 0 }),
        primitiveStep('箱1', 'key-box', { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 }),
      ]),
    );

    expect(result.failures).toEqual([
      { id: '球1', message: '半径は 0 より大きい数にしてください。' },
    ]);
    expect(result.bodies.map((body) => body.id)).toEqual(['箱1']);
  });

  /*
   * 基本形状は掃引体ではないので、既定のテッセレーション(線形 0.1mm・角度 0.5rad)の
   * ままであることを固定する(`isRelaxableSweepStep` を広げていないことの歯止め)。
   * 2026-09-05 実測の三角形の数は 球 r=10 が 978 枚、トーラス R=20 r=5 が 2600 枚で、
   * 緩める目安(2000 枚超かつ 100ms 超)に届かないため緩めていない
   * (判断の全文は `recomputeSolids.ts` の `isRelaxableSweepStep` の注釈)。
   */
  it('球とトーラスは既定のテッセレーションのまま(掃引体向けの粗さを当てない)', async () => {
    const { cache } = newCache();
    const shapes: readonly { label: string; key: string; shape: PrimitiveShapeSpec }[] = [
      { label: '球1', key: 'key-sphere', shape: { kind: 'sphere', radius: 10 } },
      {
        label: 'トーラス1',
        key: 'key-torus',
        shape: { kind: 'torus', majorRadius: 20, minorRadius: 5 },
      },
    ];
    const result = await recomputeSolids(
      { oc, cache },
      request(shapes.map((entry) => primitiveStep(entry.label, entry.key, entry.shape))),
    );
    expect(result.failures).toEqual([]);

    shapes.forEach((entry, index) => {
      const reference = makePrimitive(oc, {
        kind: 'primitive',
        origin: [0, 0, 0],
        axis: [0, 0, 1],
        shape: entry.shape,
        originQuery: null,
        targetKey: null,
      });
      try {
        const defaultMesh = tessellate(oc, reference.shape);
        console.log(`${entry.label}: 三角形 ${result.bodies[index].triangleCount} 枚(既定のまま)`);
        expect(result.bodies[index].triangleCount).toBe(defaultMesh.triangleCount);
      } finally {
        reference.delete();
      }
    });
  });

  /*
   * 段ごとの粗さ(`SolidStepRequest.tessellation`、P5 §2.13)。
   * 呼び出し側が段に許容値を添えたら、段の種類ごとの既定より優先される。
   * これは P6 の STL / 3MF の品質指定(FR-803)の入り口でもある(計画書 §7.1-(d))。
   */
  it('段ごとの粗さを添えると、その段だけ三角形が減る', async () => {
    const { cache } = newCache();
    const shape: PrimitiveShapeSpec = { kind: 'torus', majorRadius: 20, minorRadius: 5 };
    const base = primitiveStep('トーラス1', 'key-torus', shape);
    const result = await recomputeSolids(
      { oc, cache },
      request([{ ...base, tessellation: { linearDeflection: 0.15, angularDeflection: 0.7 } }]),
    );
    expect(result.failures).toEqual([]);

    const reference = makePrimitive(oc, {
      kind: 'primitive',
      origin: [0, 0, 0],
      axis: [0, 0, 1],
      shape,
      originQuery: null,
      targetKey: null,
    });
    try {
      const defaultMesh = tessellate(oc, reference.shape);
      console.log(
        `トーラス R=20 r=5: 既定 ${defaultMesh.triangleCount} 枚 → 段ごとの指定 ${result.bodies[0].triangleCount} 枚`,
      );
      expect(result.bodies[0].triangleCount).toBeLessThan(defaultMesh.triangleCount);
    } finally {
      reference.delete();
    }
  });

  /*
   * 段ごとの粗さは、掃引体向けの既定(ばね)よりも優先される。
   * 「段ごとの指定 > 全体の指定 > 段の種類ごとの既定」の順序を固定する。
   */
  it('ばねの段に細かい粗さを添えると、掃引体向けの既定より三角形が増える', async () => {
    const { cache } = newCache();
    const relaxed = await recomputeSolids(
      { oc, cache },
      request([springStep('ばね1', 'key-spring')]),
    );
    const { cache: cache2 } = newCache();
    const fine = await recomputeSolids(
      { oc, cache: cache2 },
      request([
        {
          ...springStep('ばね1', 'key-spring'),
          tessellation: { linearDeflection: 0.1, angularDeflection: 0.5 },
        },
      ]),
    );

    expect(relaxed.failures).toEqual([]);
    expect(fine.failures).toEqual([]);
    expect(fine.bodies[0].triangleCount).toBeGreaterThan(relaxed.bodies[0].triangleCount);
  });

  /*
   * NFR-PF-2「単一フィーチャーの適用は 500ms 以内」。5 種それぞれ 1 段の所要を測る。
   * 上限は緩めない(rules/02)。並列作業中の CPU 競合で落ちないよう、判定は
   * `solidPerformance.test.ts` と同じく実測の記録を主とし、上限超過だけを固定する。
   */
  it('5 種それぞれ 1 段の所要が 500ms 未満(NFR-PF-2)', async () => {
    const cases: readonly { label: string; shape: PrimitiveShapeSpec }[] = [
      { label: '球 r=10', shape: { kind: 'sphere', radius: 10 } },
      { label: '箱 40×30×10', shape: { kind: 'box', sizeX: 40, sizeY: 30, sizeZ: 10 } },
      { label: '円柱 r=10 h=20', shape: { kind: 'cylinder', radius: 10, height: 20 } },
      {
        label: '円錐 R=10 r=0 h=20',
        shape: { kind: 'cone', bottomRadius: 10, topRadius: 0, height: 20 },
      },
      { label: 'トーラス R=20 r=5', shape: { kind: 'torus', majorRadius: 20, minorRadius: 5 } },
    ];

    for (const [index, entry] of cases.entries()) {
      const { cache } = newCache();
      const started = performance.now();
      const result = await recomputeSolids(
        { oc, cache },
        request([primitiveStep(`形${index}`, `key-shape-${index}`, entry.shape)]),
      );
      const elapsed = performance.now() - started;
      expect(result.failures).toEqual([]);
      console.log(
        `${entry.label} の 1 段の所要: ${elapsed.toFixed(1)} ms / 三角形 ${result.bodies[0].triangleCount} 枚 / 上限 500 ms`,
      );
      expectWithinBudget(elapsed, 500, entry.label);
    }
  });

  /*
   * 基準点を「立体の頂点」にする追補(FR-429、§0.a-0.18、P5 タスク14b)。
   *
   * 指紋は必ず「同じ形を実際に作って読み取る」ことで用意する(番号も座標も
   * 手でこしらえない)。段の側は `originQuery` と `targetKey` を組で受け取り、
   * **対象を消費しない**ので、結果には対象と基本形状の両方のボディが残る。
   */
  describe('基準点を立体の頂点にする(FR-429、§0.a-0.18、タスク14b)', () => {
    /** 箱 20³(中心 原点)の体積。20³ = 8000 mm³(手計算)。 */
    const CENTERED_BOX_VOLUME = 8000;
    /** 球 r=5 の体積。4/3·π·125 = 500π/3 ≒ 523.598775598299 mm³(手計算)。 */
    const SPHERE5_VOLUME = (4 / 3) * Math.PI * 125;

    /** 中心が原点の箱 20³ を実際に作り、[10,10,10] の頂点の指紋を読み取る。 */
    function centeredBoxCornerQuery(): Extract<SubShapeQuery, { kind: 'vertex' }> {
      const handle = makePrimitive(oc, {
        kind: 'primitive',
        origin: [0, 0, 0],
        axis: [0, 0, 1],
        shape: { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 },
        originQuery: null,
        targetKey: null,
      });
      try {
        return vertexQuery(vertexAtPoint(subShapesOf(handle.shape).vertices, [10, 10, 10]));
      } finally {
        handle.delete();
      }
    }

    /** 20 × 20 を distance だけ押し出した板を作り、[20,20,distance] の頂点の指紋を読み取る。 */
    function plateCornerQuery(distance: number): Extract<SubShapeQuery, { kind: 'vertex' }> {
      const handle = makeExtrudeSolid(
        oc,
        { kind: 'extrude', profile: rectangle(20, 20), direction: [0, 0, 1], distance },
        {},
      );
      try {
        return vertexQuery(vertexAtPoint(subShapesOf(handle.shape).vertices, [20, 20, distance]));
      } finally {
        handle.delete();
      }
    }

    /** 中心が原点の箱 20³ の段(頂点を貸すだけで消費されないので visible のまま)。 */
    function centeredBoxStep(id: string, key: string): SolidStepRequest {
      return primitiveStep(id, key, { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 });
    }

    it('箱 20³ の頂点を基準にした球 r=5 は、その頂点が中心になり、両方のボディが残る', async () => {
      const { cache } = newCache();
      const corner = centeredBoxCornerQuery();
      const result = await recomputeSolids(
        { oc, cache },
        request([
          centeredBoxStep('箱1', 'key-box'),
          primitiveStep(
            '球1',
            'key-sphere',
            { kind: 'sphere', radius: 5 },
            { originQuery: corner, targetKey: 'key-box' },
          ),
        ]),
      );

      expect(result.failures).toEqual([]);
      // 対象は消費しないので 2 ボディ(ばね・穴と違い、頂点を貸した立体はそのまま残る)。
      expect(result.bodies.map((body) => body.id)).toEqual(['箱1', '球1']);
      expect(result.bodies[0].volume).toBeCloseTo(CENTERED_BOX_VOLUME, 6);
      expect(result.bodies[1].volume).toBeCloseTo(SPHERE5_VOLUME, 6);
      // 球は面 1 枚で、その面の重心が球の中心になる(subShapes.ts の CentreOfMass)。
      const center = result.bodies[1].faces[0].centroid;
      console.log(
        `箱の頂点 [10,10,10] を基準にした球 r=5 の中心: [${center.map((value) => value.toFixed(9)).join(', ')}] / ` +
          `箱 ${result.bodies[0].volume.toFixed(6)} mm³・球 ${result.bodies[1].volume.toFixed(6)} mm³`,
      );
      expect(center[0]).toBeCloseTo(10, 6);
      expect(center[1]).toBeCloseTo(10, 6);
      expect(center[2]).toBeCloseTo(10, 6);
    });

    it('オフセットを添えると、頂点からその分だけ動いた位置が中心になる', async () => {
      const { cache } = newCache();
      const corner = centeredBoxCornerQuery();
      const result = await recomputeSolids(
        { oc, cache },
        request([
          centeredBoxStep('箱1', 'key-box'),
          primitiveStep(
            '球1',
            'key-sphere',
            { kind: 'sphere', radius: 5 },
            { origin: [0, 0, 5], originQuery: corner, targetKey: 'key-box' },
          ),
        ]),
      );

      expect(result.failures).toEqual([]);
      const center = result.bodies[1].faces[0].centroid;
      expect(center[0]).toBeCloseTo(10, 6);
      expect(center[1]).toBeCloseTo(10, 6);
      expect(center[2]).toBeCloseTo(15, 6);
    });

    /*
     * 上流の押し出しを 10 → 20 に伸ばすと、指紋が指していた角の頂点は
     * [20,20,10] から [20,20,20] へ動く。通し番号は変わらないので採点は
     * 0.5(番号)+ 0.5 ×(1 − 10 / 17.32)= 0.711 でしきい値 0.6 を超え、
     * 球はその新しい頂点へ追従する(数値は検査の中で実測して記録する)。
     */
    it('押し出しを 10 → 20 に伸ばすと、頂点が動いて球も追従する', async () => {
      const { cache } = newCache();
      const corner = plateCornerQuery(10);
      const sphereAtCorner = (key: string, targetKey: string): SolidStepRequest =>
        primitiveStep(
          '球1',
          key,
          { kind: 'sphere', radius: 5 },
          { originQuery: corner, targetKey },
        );

      const first = await recomputeSolids(
        { oc, cache },
        request([
          extrudeStep('板1', 'key-plate-10', 20, 20, 10),
          sphereAtCorner('key-sphere-10', 'key-plate-10'),
        ]),
      );
      expect(first.failures).toEqual([]);
      expect(first.bodies[1].faces[0].centroid[2]).toBeCloseTo(10, 6);

      // 押し出しの段の鍵と、頂点を参照する段の鍵の両方が変わる
      // (model は `targetKey` を鍵の材料に含めるので、対象が変われば必ずこうなる)。
      const second = await recomputeSolids(
        { oc, cache },
        request([
          extrudeStep('板1', 'key-plate-20', 20, 20, 20),
          sphereAtCorner('key-sphere-20', 'key-plate-20'),
        ]),
      );

      expect(second.failures).toEqual([]);
      const center = second.bodies[1].faces[0].centroid;
      console.log(
        `押し出し 10 → 20: 球の中心が [${center.map((value) => value.toFixed(6)).join(', ')}] へ追従`,
      );
      expect(center[0]).toBeCloseTo(20, 6);
      expect(center[1]).toBeCloseTo(20, 6);
      expect(center[2]).toBeCloseTo(20, 6);
    });

    it('頂点の指紋が当たらないときは理由を添えて断り、対象の立体は残る(FR-504)', async () => {
      const { cache } = newCache();
      const result = await recomputeSolids(
        { oc, cache },
        request([
          centeredBoxStep('箱1', 'key-box'),
          primitiveStep(
            '球1',
            'key-sphere',
            { kind: 'sphere', radius: 5 },
            {
              originQuery: { kind: 'vertex', index: 99, position: [1000, 1000, 1000] },
              targetKey: 'key-box',
            },
          ),
        ]),
      );

      expect(result.failures).toEqual([
        {
          id: '球1',
          code: 'missingSubShape',
          message: '中心にする頂点が見つかりません。形が大きく変わったため、選び直してください。',
        },
      ]);
      // 断られても対象は消費されないので、箱はそのまま画面に残る。
      expect(result.bodies.map((body) => body.id)).toEqual(['箱1']);
    });

    it('頂点の指紋があるのに対象の鍵が無いときは、頂点を選び直すよう促して断る', async () => {
      const { cache } = newCache();
      const corner = centeredBoxCornerQuery();
      const result = await recomputeSolids(
        { oc, cache },
        request([
          centeredBoxStep('箱1', 'key-box'),
          primitiveStep(
            '球1',
            'key-sphere',
            { kind: 'sphere', radius: 5 },
            { originQuery: corner, targetKey: null },
          ),
        ]),
      );

      expect(result.failures).toEqual([
        { id: '球1', message: '中心にする頂点を持つソリッドが見つかりません。頂点を選び直してください。' },
      ]);
      expect(result.bodies.map((body) => body.id)).toEqual(['箱1']);
    });

    it('頂点を借りる相手の段が作れなかったときは、その段の名前を添えて断る(FR-504)', async () => {
      const { cache } = newCache();
      const corner = centeredBoxCornerQuery();
      const result = await recomputeSolids(
        { oc, cache },
        request([
          primitiveStep('箱1', 'key-bad-box', { kind: 'box', sizeX: 0, sizeY: 20, sizeZ: 20 }),
          primitiveStep(
            '球1',
            'key-sphere',
            { kind: 'sphere', radius: 5 },
            { originQuery: corner, targetKey: 'key-bad-box' },
          ),
        ]),
      );

      expect(result.failures).toEqual([
        { id: '箱1', message: 'X の長さは 0 より大きい数にしてください。' },
        { id: '球1', message: 'もとになるソリッド「箱1」を作れなかったため、このソリッドも作れませんでした。' },
      ]);
      expect(result.bodies).toEqual([]);
    });

    it('指紋が無ければ対象の鍵があっても見に行かず、基準点は世界座標のまま', async () => {
      const { cache } = newCache();
      const result = await recomputeSolids(
        { oc, cache },
        request([
          centeredBoxStep('箱1', 'key-box'),
          primitiveStep(
            '球1',
            'key-sphere',
            { kind: 'sphere', radius: 5 },
            { origin: [1, 2, 3], originQuery: null, targetKey: 'key-box' },
          ),
        ]),
      );

      expect(result.failures).toEqual([]);
      const center = result.bodies[1].faces[0].centroid;
      expect(center[0]).toBeCloseTo(1, 6);
      expect(center[1]).toBeCloseTo(2, 6);
      expect(center[2]).toBeCloseTo(3, 6);
    });
  });

  /*
   * 罫線面・ロフトの輪郭に立体の面を使う(FR-430、§0.a-0.73、P5 タスク24b)。
   *
   * 指紋は「同じ形を実際に作って読み取る」ことで用意し(頂点の追補と同じ流儀)、
   * 段の側は `faceQuery`(`targetKey` + 指紋)を受け取って**対象を消費しない**。
   * 体積はロフトの台形則 h/3 ×(A1 + A2 + √(A1·A2))で担当が導出する。
   */
  describe('立体の面を輪郭にする罫線面(FR-430、§0.a-0.73、タスク24b)', () => {
    /** 板 40×30×10 の上面(z = 10、面積 1200)と、その上の矩形 20×15(z = 30)をつないだ体積。 */
    const RULED_VOLUME = (20 / 3) * (1200 + 300 + Math.sqrt(1200 * 300));

    /** 板の上面(z = 20)と矩形 20×15(z = 30)をつないだ体積(高さが 10 になった場合)。 */
    const RULED_VOLUME_SHORT = (10 / 3) * (1200 + 300 + Math.sqrt(1200 * 300));

    /** 板の中心(20, 15)に合わせた長方形の閉ループ。罫線面の相手の輪郭に使う。 */
    function centeredRectangle(width: number, depth: number, z: number): readonly CurveSpec[] {
      const corners: readonly [number, number, number][] = [
        [20 - width / 2, 15 - depth / 2, z],
        [20 + width / 2, 15 - depth / 2, z],
        [20 + width / 2, 15 + depth / 2, z],
        [20 - width / 2, 15 + depth / 2, z],
      ];
      return corners.map((from, index) => ({
        kind: 'segment',
        from,
        to: corners[(index + 1) % corners.length],
      }));
    }

    /** 面の輪郭と矩形をつなぐ段を 1 つ作る。 */
    function ruledStep(
      id: string,
      key: string,
      targetKey: string,
      face: SubShapeQuery,
      topZ: number,
    ): SolidStepRequest {
      const step: ThruSectionsStepSpec = {
        kind: 'thruSections', smooth: false,
        sections: [
          { kind: 'faceQuery', targetKey, query: face },
          { kind: 'curves', curves: centeredRectangle(20, 15, topZ) },
        ],
        ruled: true,
        closed: true,
        twist: 0,
        sphereSegments: 24,
      };
      return { key, id, label: id, visible: true, step };
    }

    /** 円柱 r=10 h=20 を実際に作り、側面(円柱面)の指紋を読み取る。 */
    function cylinderSideQuery(): Extract<SubShapeQuery, { kind: 'face' }> {
      const handle = makePrimitive(oc, {
        kind: 'primitive',
        origin: [0, 0, 0],
        axis: [0, 0, 1],
        shape: { kind: 'cylinder', radius: 10, height: 20 },
        originQuery: null,
        targetKey: null,
      });
      try {
        const found = subShapesOf(handle.shape).faces.find(
          (face) => face.surfaceKind === 'cylinder',
        );
        if (found === undefined) {
          throw new Error('円柱の側面が見つかりませんでした');
        }
        return faceQuery(found);
      } finally {
        handle.delete();
      }
    }

    it('板の上面と矩形をつなぐと 14000 mm³ になり、板も残って 2 ボディになる', async () => {
      const { cache } = newCache();
      const { topFace } = plateFingerprints();
      const result = await recomputeSolids(
        { oc, cache },
        request([
          extrudeStep('板1', 'key-plate', 40, 30, 10),
          ruledStep('罫線面1', 'key-ruled', 'key-plate', topFace, 30),
        ]),
      );

      expect(result.failures).toEqual([]);
      // 輪郭を貸した立体は消費されない(§0.a-0.27)ので 2 ボディ。
      expect(result.bodies.map((body) => body.id)).toEqual(['板1', '罫線面1']);
      expect(result.bodies[0].volume).toBeCloseTo(EXTRUDE_VOLUME, 6);
      console.log(
        `板の上面 → 矩形 20×15 の罫線面: ${result.bodies[1].volume} mm³(手計算 ${RULED_VOLUME})`,
      );
      expect(Math.abs(result.bodies[1].volume - RULED_VOLUME) / RULED_VOLUME).toBeLessThan(1e-6);
    });

    it('同じ依頼の 2 回目は 2 段とも命中して作り直さない(NFR-PF-3)', async () => {
      const { cache, built } = newCache();
      const { topFace } = plateFingerprints();
      const steps = [
        extrudeStep('板1', 'key-plate', 40, 30, 10),
        ruledStep('罫線面1', 'key-ruled', 'key-plate', topFace, 30),
      ];

      const first = await recomputeSolids({ oc, cache }, request(steps));
      expect(first.failures).toEqual([]);
      expect(built()).toBe(2);

      const second = await recomputeSolids({ oc, cache }, request(steps));
      expect(second.failures).toEqual([]);
      expect(second.cacheHits).toBe(2);
      expect(built()).toBe(2);
      expect(second.bodies[1].volume).toBeCloseTo(first.bodies[1].volume, 9);
    });

    it('板を 10 → 20 に伸ばすと、上面が動いて罫線面も追従する(鍵の連鎖)', async () => {
      const { cache } = newCache();
      const { topFace } = plateFingerprints();

      const first = await recomputeSolids(
        { oc, cache },
        request([
          extrudeStep('板1', 'key-plate-10', 40, 30, 10),
          ruledStep('罫線面1', 'key-ruled-10', 'key-plate-10', topFace, 30),
        ]),
      );
      expect(first.failures).toEqual([]);

      const second = await recomputeSolids(
        { oc, cache },
        request([
          extrudeStep('板1', 'key-plate-20', 40, 30, 20),
          ruledStep('罫線面1', 'key-ruled-20', 'key-plate-20', topFace, 30),
        ]),
      );

      expect(second.failures).toEqual([]);
      console.log(
        `押し出し 10 → 20: 罫線面の体積が ${first.bodies[1].volume} → ${second.bodies[1].volume}(手計算 ${RULED_VOLUME_SHORT})`,
      );
      expect(
        Math.abs(second.bodies[1].volume - RULED_VOLUME_SHORT) / RULED_VOLUME_SHORT,
      ).toBeLessThan(1e-6);
    });

    it('面の指紋が当たらないときは選び直しを促して断り、対象の立体は残る(FR-504)', async () => {
      const { cache } = newCache();
      const result = await recomputeSolids(
        { oc, cache },
        request([
          extrudeStep('板1', 'key-plate', 40, 30, 10),
          ruledStep(
            '罫線面1',
            'key-ruled',
            'key-plate',
            {
              kind: 'face',
              index: 99,
              surfaceKind: 'plane',
              area: 999999,
              position: [1000, 1000, 1000],
              axis: [0, 0, 1],
              radius: null,
            },
            30,
          ),
        ]),
      );

      expect(result.failures).toEqual([
        { id: '罫線面1', code: 'geometry-loft-missing-face', message: 'つなぐ面が見つかりません。形が変わったため、選び直してください。' },
      ]);
      expect(result.bodies.map((body) => body.id)).toEqual(['板1']);
    });

    it('円柱の側面のように縁が 1 本につながらない面は、理由を添えて断る', async () => {
      const { cache } = newCache();
      const result = await recomputeSolids(
        { oc, cache },
        request([
          primitiveStep('円柱1', 'key-cylinder', { kind: 'cylinder', radius: 10, height: 20 }),
          ruledStep('罫線面1', 'key-ruled', 'key-cylinder', cylinderSideQuery(), 40),
        ]),
      );

      expect(result.failures).toEqual([
        {
          id: '罫線面1',
          code: 'geometry-loft-unusable-face',
          message: 'つなぐ面は平らな面か、縁が 1 本につながる面にしてください。',
        },
      ]);
      expect(result.bodies.map((body) => body.id)).toEqual(['円柱1']);
    });

    it('輪郭を借りる相手の段が無ければ、ブーリアンと同じ理由で断る', async () => {
      const { cache } = newCache();
      const { topFace } = plateFingerprints();
      const result = await recomputeSolids(
        { oc, cache },
        request([ruledStep('罫線面1', 'key-ruled', 'key-missing', topFace, 30)]),
      );

      expect(result.failures).toEqual([
        { id: '罫線面1', message: 'もとになるソリッドが見つかりませんでした。' },
      ]);
      expect(result.bodies).toEqual([]);
    });

    /*
     * 輪郭を貸した立体を、あとの段が使えなくなっていないこと(2026-09-06 の実測の再現)。
     *
     * Web で「長いセッションで切断・くり抜きが失敗し、頁を読み直すと直る」が実測された。
     * 切り分けると**失敗したロフトを挟んだあと、輪郭を貸したのと同じ立体を切る段が必ず失敗**し、
     * 別の寸法の箱(キャッシュの鍵が別物)なら成功した。原因は借りた面をそのまま
     * `BRepOffsetAPI_ThruSections` へ渡していたことで、組む途中の書き込みが下地の TShape を
     * 通じてキャッシュ上の立体へ届いていた(`makeThruSections.ts` の `sectionWireFromFace`)。
     * 頁を読み直すと直るのはキャッシュが空になるためである。
     *
     * ここで確かめるのは**貸したあとの立体が無事なこと**なので、体積は
     * 「切る前の箱の半分」という手計算だけを見る(ロフトそのものの形は上の検査群が固定済み)。
     */
    describe('輪郭を貸した立体はあとの段でも無事(2026-09-06 の実測)', () => {
      /** 20 × 20 を 20 押し出した箱。体積 8000、上面は z = 20、+X の側面は x = 20。 */
      function boxStep(): SolidStepRequest {
        return extrudeStep('箱1', 'key-box', 20, 20, 20);
      }

      /** その箱を z = 10 で切って下側だけ残す段。半分の 4000 になるはず(手計算)。 */
      function cutStep(): SolidStepRequest {
        return {
          key: 'key-cut',
          id: '切断1',
          label: '切断1',
          visible: true,
          step: {
            kind: 'cut',
            targetKey: 'key-box',
            origin: [10, 10, 10],
            normal: [0, 0, 1],
            keepPositive: false,
          },
        };
      }

      /** 箱の中心(10, 10)に合わせた正方形の閉ループ。成功する罫線面の相手の輪郭に使う。 */
      function boxTopRectangle(size: number, z: number): readonly CurveSpec[] {
        const half = size / 2;
        const corners: readonly Vec3Tuple[] = [
          [10 - half, 10 - half, z],
          [10 + half, 10 - half, z],
          [10 + half, 10 + half, z],
          [10 - half, 10 + half, z],
        ];
        return corners.map((from, index) => ({
          kind: 'segment',
          from,
          to: corners[(index + 1) % corners.length],
        }));
      }

      /** 箱 20³ を実際に作り、上面(+Z)と +X の側面の指紋を読み取る。 */
      function boxFaceQueries(): {
        readonly top: Extract<SubShapeQuery, { kind: 'face' }>;
        readonly side: Extract<SubShapeQuery, { kind: 'face' }>;
      } {
        const handle = makeExtrudeSolid(
          oc,
          { kind: 'extrude', profile: rectangle(20, 20), direction: [0, 0, 1], distance: 20 },
          {},
        );
        try {
          const faces = subShapesOf(handle.shape).faces;
          return {
            top: faceQuery(planeFacing(faces, [0, 0, 1])),
            side: faceQuery(planeFacing(faces, [1, 0, 0])),
          };
        } finally {
          handle.delete();
        }
      }

      /** 箱の上面と +X の側面(直交する 2 枚)をつなぐ段。この組み合わせは必ず失敗する。 */
      function failingLoftStep(
        top: SubShapeQuery,
        side: SubShapeQuery,
      ): SolidStepRequest {
        const spec: ThruSectionsStepSpec = {
          kind: 'thruSections', smooth: false,
          sections: [
            { kind: 'faceQuery', targetKey: 'key-box', query: top },
            { kind: 'faceQuery', targetKey: 'key-box', query: side },
          ],
          ruled: false,
          closed: false,
          twist: 0,
          sphereSegments: 24,
        };
        return { key: 'key-loft', id: 'ロフト1', label: 'ロフト1', visible: true, step: spec };
      }

      it('ロフトを挟まなければ、箱を z = 10 で切って 4000 になる(足場の確認)', async () => {
        const { cache } = newCache();
        const result = await recomputeSolids({ oc, cache }, request([boxStep(), cutStep()]));

        expect(result.failures).toEqual([]);
        expect(result.bodies.map((body) => body.id)).toEqual(['箱1', '切断1']);
        expect(result.bodies[1].volume).toBeCloseTo(BIG_VOLUME / 2, 6);
      });

      it('失敗したロフトを挟んでも、同じ箱を切る段は 4000 のまま通る', async () => {
        const { cache } = newCache();
        const { top, side } = boxFaceQueries();
        const result = await recomputeSolids(
          { oc, cache },
          request([boxStep(), failingLoftStep(top, side), cutStep()]),
        );

        // 失敗するのはロフトの段だけ。切断は巻き添えにならない。
        expect(result.failures).toEqual([
          {
            id: 'ロフト1',
            code: 'geometry-loft-build',
            message: '面と面をつなげませんでした。輪郭の形を見直してください。',
          },
        ]);
        expect(result.bodies.map((body) => body.id)).toEqual(['箱1', '切断1']);
        expect(result.bodies[1].volume).toBeCloseTo(BIG_VOLUME / 2, 6);
      });

      it('成功した罫線面を挟んでも、同じ箱を切る段は 4000 のまま通る', async () => {
        const { cache } = newCache();
        const { top } = boxFaceQueries();
        const spec: ThruSectionsStepSpec = {
          kind: 'thruSections', smooth: false,
          sections: [
            { kind: 'faceQuery', targetKey: 'key-box', query: top },
            { kind: 'curves', curves: boxTopRectangle(10, 40) },
          ],
          ruled: true,
          closed: true,
          twist: 0,
          sphereSegments: 24,
        };
        const result = await recomputeSolids(
          { oc, cache },
          request([
            boxStep(),
            { key: 'key-ruled', id: '罫線面1', label: '罫線面1', visible: true, step: spec },
            cutStep(),
          ]),
        );

        expect(result.failures).toEqual([]);
        expect(result.bodies.map((body) => body.id)).toEqual(['箱1', '罫線面1', '切断1']);
        expect(result.bodies[2].volume).toBeCloseTo(BIG_VOLUME / 2, 6);
      });
    });
  });

  // ---------------------------------------------------------------------------
  // P5 の Should 群・Could 群の段(FR-401、FR-409、FR-415〜FR-428、FR-432。タスク42a)。
  //
  // ここで確かめるのは**段の配線**である——依頼の欄がそのまま作り手へ渡り、上流の形と
  // 部分形状の一覧をキャッシュから引き、消費の有無どおりにボディが残り、同じ依頼の
  // 2 回目が命中すること。**形そのものの期待値**(細かい体積・境界箱・断りの文言)は
  // 各 `occt/make*.test.ts` が固定済みなので、ここで同じ数値を書き写さない
  // (同じ期待値を 2 か所に置くと、片方だけ直したときに食い違う)。
  // ---------------------------------------------------------------------------
  describe('P5 の Should 群・Could 群の段(タスク42a)', () => {
    /** 高さ z に置いた長方形の閉ループ(XY 面に平行)。 */
    function rectangleAtZ(width: number, depth: number, z: number): readonly CurveSpec[] {
      const corners: readonly Vec3Tuple[] = [
        [0, 0, z],
        [width, 0, z],
        [width, depth, z],
        [0, depth, z],
      ];
      return corners.map((from, index) => ({
        kind: 'segment',
        from,
        to: corners[(index + 1) % corners.length],
      }));
    }

    /** 中心 centre のまわりの一辺 size の正方形(XY 面に平行)。 */
    function squareAt(centre: Vec3Tuple, size: number): readonly CurveSpec[] {
      const half = size / 2;
      const corners: readonly Vec3Tuple[] = [
        [centre[0] - half, centre[1] - half, centre[2]],
        [centre[0] + half, centre[1] - half, centre[2]],
        [centre[0] + half, centre[1] + half, centre[2]],
        [centre[0] - half, centre[1] + half, centre[2]],
      ];
      return corners.map((from, index) => ({
        kind: 'segment',
        from,
        to: corners[(index + 1) % corners.length],
      }));
    }

    /** 段 1 つを依頼の形にする(種類を選ばない汎用の包み)。 */
    function step(
      id: string,
      key: string,
      spec: SolidStepSpec,
      visible = true,
    ): SolidStepRequest {
      return { key, id, label: id, visible, step: spec };
    }

    /** 40 × 30 × 10 の板(体積 12000)を作る段。加工の相手なので既定では画面に出さない。 */
    function plateStep(visible = false): SolidStepRequest {
      return extrudeStep('板', 'key-plate', 40, 30, 10, visible);
    }

    /** 20 × 20 × 20 の箱(体積 8000)を作る段。 */
    function boxStep(visible = false): SolidStepRequest {
      return extrudeStep('箱', 'key-box', 20, 20, 20, visible);
    }

    /** 板の上面(z = 10)と 4 つの側面の指紋。抜き勾配・エンボス・くり抜きが使う。 */
    function plateFaces(width: number, depth: number, height: number): {
      readonly top: Extract<SubShapeQuery, { kind: 'face' }>;
      readonly sides: readonly SubShapeQuery[];
    } {
      const handle = makeExtrudeSolid(
        oc,
        { kind: 'extrude', profile: rectangle(width, depth), direction: [0, 0, 1], distance: height },
        {},
      );
      try {
        const faces = subShapesOf(handle.shape).faces;
        return {
          top: faceQuery(planeFacing(faces, [0, 0, 1])),
          sides: [
            faceQuery(planeFacing(faces, [1, 0, 0])),
            faceQuery(planeFacing(faces, [-1, 0, 0])),
            faceQuery(planeFacing(faces, [0, 1, 0])),
            faceQuery(planeFacing(faces, [0, -1, 0])),
          ],
        };
      } finally {
        handle.delete();
      }
    }

    /** 箱の縦の辺(長さ 20)を 1 本選んだ指紋。可変半径フィレットが使う。 */
    function boxVerticalEdge(): Extract<SubShapeQuery, { kind: 'edge' }> {
      const handle = makeExtrudeSolid(
        oc,
        { kind: 'extrude', profile: rectangle(20, 20), direction: [0, 0, 1], distance: 20 },
        {},
      );
      try {
        const edges = subShapesOf(handle.shape).edges;
        const found = edges.find(
          (edge) =>
            edge.curveKind === 'line' &&
            Math.abs(edge.length - 20) < 1e-6 &&
            edge.axis !== null &&
            Math.abs(Math.abs(edge.axis[2]) - 1) < 1e-9,
        );
        if (found === undefined) {
          throw new Error('箱の縦の辺が見つかりませんでした');
        }
        return edgeQuery(found);
      } finally {
        handle.delete();
      }
    }

    /** 半径 5・高さ 20 の円柱(体積 π·25·20)の側面の指紋。外ねじが使う。 */
    function shaftSideFace(): Extract<SubShapeQuery, { kind: 'face' }> {
      const handle = makePrimitive(oc, {
        kind: 'primitive',
        origin: [0, 0, 0],
        axis: [0, 0, 1],
        shape: { kind: 'cylinder', radius: 5, height: 20 },
        originQuery: null,
        targetKey: null,
      });
      try {
        const found = subShapesOf(handle.shape).faces.find(
          (face) => face.surfaceKind === 'cylinder',
        );
        if (found === undefined) {
          throw new Error('軸の円柱面が見つかりませんでした');
        }
        return faceQuery(found);
      } finally {
        handle.delete();
      }
    }

    /** 5 度(ラジアン)。抜き勾配とテーパで使う。 */
    const FIVE_DEGREES = (5 * Math.PI) / 180;

    /** 円柱の軸(半径 5・高さ 20)の体積 π·25·20 = 1570.796…(手計算)。 */
    const SHAFT_VOLUME = Math.PI * 25 * 20;

    /** φ6 の貫通穴 1 つが板から削る体積 π·3²·10(makeHole.test.ts と同じ)。 */
    const PLAIN_HOLE_VOLUME = Math.PI * 9 * 10;

    /** 1 段だけの依頼と、その結果の確かめ方。 */
    interface StepCase {
      /** 依頼(上流の対象は visible: false で前に置く)。 */
      readonly steps: readonly SolidStepRequest[];
      /** 画面に残るボディの数。ミラーは対象を消費しないので 2 になる。 */
      readonly bodyCount: number;
      /** 作り直す段の数(= キャッシュに預ける件数)。 */
      readonly built: number;
      /** 表面積を測らせるか(曲面だけ true)。 */
      readonly measureAreas?: boolean;
      readonly check: (bodies: readonly SolidBodyMesh[]) => void;
    }

    /**
     * 検査する段の名前。`it` の登録は describe の時点で行うが、指紋を読むには
     * OCCT(`beforeAll` で読む)が要るので、依頼そのものは `caseFor` が実行時に作る。
     */
    const CASE_NAMES = [
      '押し出しの終端(次の面まで)',
      '押し出しのテーパ',
      '薄板押し出し',
      '抜き勾配',
      'ミラー',
      '移動/回転',
      '拡大縮小',
      'スイープ',
      'リブ',
      'リブ(材料まで伸ばさない)',
      'エンボス',
      'ざぐり穴',
      'ざぐりのねじ穴',
      '外ねじ(簡略)',
      '曲面(押し出し面)',
      '曲面(面のオフセット)',
      '切断',
      'くり抜き',
      '可変半径フィレット',
    ] as const;

    type StepCaseName = (typeof CASE_NAMES)[number];

    function caseFor(name: StepCaseName): StepCase {
      switch (name) {
        case '押し出しの終端(次の面まで)': {
          // 40×30 の断面をすっかり覆う板を z = 10 〜 20 に置き、下から「次の面まで」押す。
          // 板の中の 40·30·10 = 12000 mm³ だけが残る(makeSolidSweep.test.ts と同じ配置)。
          return {
            steps: [
              step(
                '上の板',
                'key-above',
                { kind: 'extrude', profile: rectangleAtZ(60, 50, 10), direction: [0, 0, 1], distance: 10 },
                false,
              ),
              step('押し出し1', 'key-to-next', {
                kind: 'extrude',
                profile: rectangle(40, 30),
                direction: [0, 0, 1],
                distance: 10,
                end: { kind: 'toNext' },
                targetKey: 'key-above',
              }),
            ],
            bodyCount: 1,
            built: 2,
            check: (bodies) => {
              expect(bodies[0].volume).toBeCloseTo(EXTRUDE_VOLUME, 6);
            },
          };
        }
        case '押し出しのテーパ':
          return {
            steps: [
              step('押し出し1', 'key-taper', {
                kind: 'extrude',
                profile: rectangle(40, 30),
                direction: [0, 0, 1],
                distance: 10,
                taperAngle: FIVE_DEGREES,
                taperOutward: false,
              }),
            ],
            bodyCount: 1,
            built: 1,
            check: (bodies) => {
              // 内へ絞るので、傾けない押し出し(12000)より必ず小さくなる。
              expect(bodies[0].volume).toBeGreaterThan(0);
              expect(bodies[0].volume).toBeLessThan(EXTRUDE_VOLUME);
            },
          };
        case '薄板押し出し':
          return {
            steps: [
              step('押し出し1', 'key-thin', {
                kind: 'extrude',
                profile: rectangle(40, 30),
                direction: [0, 0, 1],
                distance: 10,
                thin: { thickness: 2, side: 'inner' },
              }),
            ],
            bodyCount: 1,
            built: 1,
            check: (bodies) => {
              // (40·30 − 36·26) · 10 = 2640 mm³(計画書 §2.12 の検証表)。
              expect(bodies[0].volume).toBeCloseTo(2640, 6);
            },
          };
        case '抜き勾配': {
          const { top, sides } = plateFaces(40, 30, 10);
          return {
            steps: [
              plateStep(),
              step('抜き勾配1', 'key-draft', {
                kind: 'draft',
                targetKey: 'key-plate',
                faces: sides,
                neutralFace: top,
                angle: FIVE_DEGREES,
                reversed: false,
              }),
            ],
            bodyCount: 1,
            built: 2,
            check: (bodies) => {
              // 外向き(reversed = false)なので下へ広がり、板より大きくなる。
              expect(bodies[0].volume).toBeGreaterThan(EXTRUDE_VOLUME);
            },
          };
        }
        case 'ミラー':
          return {
            // 対象を消費しない(§0.a-0.36)ので、板と鏡像の 2 ボディが残る。
            steps: [
              plateStep(true),
              step('ミラー1', 'key-mirror', {
                kind: 'mirror',
                targetKey: 'key-plate',
                origin: [0, 0, 0],
                normal: [1, 0, 0],
              }),
            ],
            bodyCount: 2,
            built: 2,
            check: (bodies) => {
              expect(bodies.map((body) => body.id)).toEqual(['板', 'ミラー1']);
              for (const body of bodies) {
                expect(body.volume).toBeCloseTo(EXTRUDE_VOLUME, 6);
              }
              // 鏡像は x < 0 の側へ移る(もとの板は 0 ≦ x ≦ 40)。
              const mirrored = bodies[1].vertices.map((vertex) => vertex.position[0]);
              expect(Math.max(...mirrored)).toBeLessThanOrEqual(1e-9);
            },
          };
        case '移動/回転':
          return {
            steps: [
              plateStep(),
              step('移動1', 'key-transform', {
                kind: 'transform',
                targetKey: 'key-plate',
                translation: [100, 0, 0],
                rotationOrigin: [0, 0, 0],
                rotationAxis: [0, 0, 1],
                rotationAngle: 0,
              }),
            ],
            bodyCount: 1,
            built: 2,
            check: (bodies) => {
              expect(bodies[0].volume).toBeCloseTo(EXTRUDE_VOLUME, 6);
              const xs = bodies[0].vertices.map((vertex) => vertex.position[0]);
              expect(Math.min(...xs)).toBeCloseTo(100, 6);
            },
          };
        case '拡大縮小':
          return {
            steps: [
              plateStep(),
              step('拡大1', 'key-scale', {
                kind: 'scale',
                targetKey: 'key-plate',
                origin: [0, 0, 0],
                uniform: 2,
                perAxis: null,
              }),
            ],
            bodyCount: 1,
            built: 2,
            check: (bodies) => {
              // 一様 2 倍なら体積は 2³ 倍(12000 → 96000)。
              expect(bodies[0].volume).toBeCloseTo(EXTRUDE_VOLUME * 8, 6);
            },
          };
        case 'スイープ':
          return {
            // 対象を取らない「作る」段。円 r=2 を長さ 50 の直線に沿って掃く。
            steps: [
              step('スイープ1', 'key-sweep', {
                kind: 'sweep',
                profile: [
                  {
                    kind: 'arc',
                    center: [0, 0, 0],
                    normal: [0, 0, 1],
                    xAxis: [1, 0, 0],
                    radius: 2,
                    startAngle: 0,
                    endAngle: 2 * Math.PI,
                  },
                ],
                path: [{ kind: 'segment', from: [0, 0, 0], to: [0, 0, 50] }],
                frenet: true,
              }),
            ],
            bodyCount: 1,
            built: 1,
            check: (bodies) => {
              // π·2²·50 = 628.3185307179587(計画書 §2.11 の検証表)。円は分割で近似されるので
              // 許容は makeSweep.test.ts と同じ相対 0.5%。
              const expected = Math.PI * 4 * 50;
              expect(Math.abs(bodies[0].volume - expected) / expected).toBeLessThan(0.005);
            },
          };
        case 'リブ':
          return {
            steps: [
              plateStep(),
              step('リブ1', 'key-rib', {
                kind: 'rib',
                targetKey: 'key-plate',
                // 板の 20 mm 上(z = 30)を横切る長さ 40 の線。下向きに伸ばして板へ当てる。
                profile: [{ kind: 'segment', from: [0, 15, 30], to: [40, 15, 30] }],
                normal: [0, 1, 0],
                thickness: 2,
                symmetric: true,
                direction: [0, 0, -1],
              }),
            ],
            bodyCount: 1,
            built: 2,
            check: (bodies) => {
              // 板 12000 + 壁(長さ 40 × 厚み 2 × 高さ 20 = 1600)= 13600(makeRib.test.ts と同じ)。
              expect(bodies[0].volume).toBeCloseTo(EXTRUDE_VOLUME + 1600, 6);
            },
          };
        case 'リブ(材料まで伸ばさない)':
          return {
            steps: [
              plateStep(),
              step('リブ2', 'key-rib-short', {
                kind: 'rib',
                targetKey: 'key-plate',
                profile: [{ kind: 'segment', from: [0, 15, 30], to: [40, 15, 30] }],
                normal: [0, 1, 0],
                thickness: 2,
                symmetric: true,
                direction: [0, 0, -1],
                // 輪郭の長さ(40)ぶんだけ伸ばす。板(z = 0〜10)を突き抜けるので壁は立つ。
                extendToBody: false,
              }),
            ],
            bodyCount: 1,
            built: 2,
            check: (bodies) => {
              // 伸ばす長さが変わっても、採る塊は「帯に接している塊」で同じなので 13600
              // (makeRib.test.ts が同じ配置で固定している)。
              expect(bodies[0].volume).toBeCloseTo(EXTRUDE_VOLUME + 1600, 6);
            },
          };
        case 'エンボス': {
          const { top } = plateFaces(40, 30, 10);
          return {
            steps: [
              plateStep(),
              step('エンボス1', 'key-emboss', {
                kind: 'emboss',
                targetKey: 'key-plate',
                face: top,
                profiles: [squareAt([20, 15, 10], 10)],
                depth: 2,
                raised: false,
              }),
            ],
            bodyCount: 1,
            built: 2,
            check: (bodies) => {
              // 12000 − 10·10·2 = 11800(計画書 §2.11 の検証表)。
              expect(bodies[0].volume).toBeCloseTo(EXTRUDE_VOLUME - 200, 6);
            },
          };
        }
        case 'ざぐり穴': {
          const { top } = plateFaces(40, 30, 10);
          return {
            steps: [
              plateStep(),
              step('穴1', 'key-counterbore', {
                kind: 'hole',
                targetKey: 'key-plate',
                face: top,
                centers: [[20, 15, 10]],
                diameter: 6,
                depth: null,
                tiltAngle: 0,
                tiltAzimuth: 0,
                transforms: [],
                entry: { kind: 'counterbore', diameter: 11, depth: 4 },
              }),
            ],
            bodyCount: 1,
            built: 2,
            check: (bodies) => {
              // 入口の指定が makeHole まで届いていれば、真っ直ぐな穴より必ず多く削れる。
              // ざぐりぶんの正確な値は makeHole.test.ts が固定している。
              expect(bodies[0].volume).toBeLessThan(EXTRUDE_VOLUME - PLAIN_HOLE_VOLUME);
              expect(bodies[0].volume).toBeGreaterThan(0);
            },
          };
        }
        case 'ざぐりのねじ穴': {
          const { top } = plateFaces(40, 30, 10);
          return {
            steps: [
              plateStep(),
              step('ねじ穴1', 'key-thread-counterbore', {
                kind: 'thread',
                targetKey: 'key-plate',
                face: top,
                centers: [[20, 15, 10]],
                // 下穴 φ6 で入口を φ11 深さ 4 に広げる(簡略表示なので実らせんは切らない)。
                drillDiameter: 6,
                depth: null,
                tiltAngle: 0,
                tiltAzimuth: 0,
                transforms: [],
                thread: null,
                mark: { majorDiameter: 8, length: 10 },
                entry: { kind: 'counterbore', diameter: 11, depth: 4 },
              }),
            ],
            bodyCount: 1,
            built: 2,
            check: (bodies) => {
              // 入口の指定が makeThreadHole まで届いていれば、真っ直ぐな下穴より多く削れる。
              // ざぐりぶんの正確な値は makeThread.test.ts が固定している。
              expect(bodies[0].volume).toBeLessThan(EXTRUDE_VOLUME - PLAIN_HOLE_VOLUME);
              expect(bodies[0].volume).toBeGreaterThan(0);
              // 印は入口があっても変わらない(§0.a-0.15)。
              expect(bodies[0].threadMarks).toHaveLength(1);
              expect(bodies[0].threadMarks[0].origin).toEqual([20, 15, 10]);
            },
          };
        }
        case '外ねじ(簡略)':
          return {
            steps: [
              step(
                '軸',
                'key-shaft',
                {
                  kind: 'primitive',
                  origin: [0, 0, 0],
                  axis: [0, 0, 1],
                  shape: { kind: 'cylinder', radius: 5, height: 20 },
                  originQuery: null,
                  targetKey: null,
                },
                false,
              ),
              step('外ねじ1', 'key-thread-shaft', {
                kind: 'threadShaft',
                targetKey: 'key-shaft',
                face: shaftSideFace(),
                majorDiameter: 10,
                pitch: 1.5,
                length: 10,
                fromEnd: 'first',
                modeled: false,
              }),
            ],
            bodyCount: 1,
            built: 2,
            check: (bodies) => {
              // 簡略表示は B-rep に触れないので体積はそのまま。印だけが 1 本増える(§0.a-0.15)。
              expect(bodies[0].volume).toBeCloseTo(SHAFT_VOLUME, 6);
              expect(bodies[0].threadMarks).toHaveLength(1);
              expect(bodies[0].threadMarks[0].majorDiameter).toBe(10);
              expect(bodies[0].threadMarks[0].length).toBe(10);
            },
          };
        case '曲面(押し出し面)':
          return {
            steps: [
              step('曲面1', 'key-surface', {
                kind: 'surface',
                shape: {
                  kind: 'extrude',
                  profile: [{ kind: 'segment', from: [0, 0, 0], to: [0, 40, 0] }],
                  direction: [0, 0, 1],
                  distance: 10,
                },
                targetKey: null,
              }),
            ],
            bodyCount: 1,
            built: 1,
            measureAreas: true,
            check: (bodies) => {
              // 長さ 40 の線を 10 掃いた面。面積 400 mm²・立体ではない(FR-428、§0.a-0.45)。
              expect(bodies[0].bodyKind).toBe('shell');
              expect(bodies[0].area).toBeCloseTo(400, 6);
            },
          };
        case '曲面(面のオフセット)':
          // 板の上面(z = 10、面積 1200)を +5 ずらした殻。**板は消費しない**ので
          // 画面には板と殻の 2 つが残る(§0.a-0.45、タスク42b)。
          return {
            steps: [
              plateStep(true),
              step('曲面1', 'key-offset', {
                kind: 'surface',
                shape: {
                  kind: 'offset',
                  face: plateFaces(40, 30, 10).top,
                  distance: 5,
                },
                targetKey: 'key-plate',
              }),
            ],
            bodyCount: 2,
            built: 2,
            measureAreas: true,
            check: (bodies) => {
              // 板はそのまま立体で残る(対象を消費しない段)。
              expect(bodies[0].bodyKind).toBe('solid');
              expect(bodies[0].volume).toBeCloseTo(EXTRUDE_VOLUME, 6);
              // ずらした面は面だけの形。面積は makeSurface が測った値がそのまま載る。
              expect(bodies[1].bodyKind).toBe('shell');
              expect(bodies[1].area).toBeCloseTo(1200, 6);
            },
          };
        case '切断':
          return {
            steps: [
              plateStep(),
              step('切断1', 'key-cut', {
                kind: 'cut',
                targetKey: 'key-plate',
                origin: [20, 15, 5],
                normal: [1, 0, 0],
                keepPositive: true,
              }),
            ],
            bodyCount: 1,
            built: 2,
            check: (bodies) => {
              // 40 の板を真ん中で切って法線の側(x ≧ 20)を残すので半分の 6000。
              expect(bodies[0].volume).toBeCloseTo(EXTRUDE_VOLUME / 2, 6);
            },
          };
        case 'くり抜き': {
          const { top } = plateFaces(20, 20, 20);
          return {
            steps: [
              boxStep(),
              step('くり抜き1', 'key-shell', {
                kind: 'shell',
                targetKey: 'key-box',
                openFaces: [top],
                thickness: 2,
                outward: false,
              }),
            ],
            bodyCount: 1,
            built: 2,
            check: (bodies) => {
              // 20³ − 16·16·18 = 3392(計画書 §2.12 の検証表)。
              expect(bodies[0].volume).toBeCloseTo(BIG_VOLUME - 16 * 16 * 18, 6);
            },
          };
        }
        case '可変半径フィレット':
          return {
            steps: [
              boxStep(),
              step('丸め1', 'key-variable-fillet', {
                kind: 'fillet',
                targetKey: 'key-box',
                targets: [boxVerticalEdge()],
                radius: { start: 2, end: 5 },
              }),
            ],
            bodyCount: 1,
            built: 2,
            check: (bodies) => {
              // 一定 R2(8000 − 17.168… = 7982.83)と一定 R5(8000 − 107.30… = 7892.70)の
              // 間に入る。この 2 つの外側なら、半径の振り分け(FilletRadiusSpec)が
              // 効いていないことになる。正確な値は makeVariableFillet.test.ts が固定済み。
              const removedR2 = (1 - Math.PI / 4) * 20 * 2 * 2;
              const removedR5 = (1 - Math.PI / 4) * 20 * 5 * 5;
              expect(bodies[0].volume).toBeLessThan(BIG_VOLUME - removedR2);
              expect(bodies[0].volume).toBeGreaterThan(BIG_VOLUME - removedR5);
            },
          };
      }
    }

    for (const name of CASE_NAMES) {
      it(`${name} の 1 段だけの依頼が動く`, async () => {
        const { cache, built } = newCache();
        const testCase = caseFor(name);
        const result = await recomputeSolids(
          { oc, cache },
          testCase.measureAreas === true
            ? requestWithAreas(testCase.steps)
            : request(testCase.steps),
        );

        expect(result.failures).toEqual([]);
        expect(result.cancelled).toBe(false);
        expect(result.cacheHits).toBe(0);
        expect(result.bodies).toHaveLength(testCase.bodyCount);
        expect(built()).toBe(testCase.built);
        testCase.check(result.bodies);
      });
    }

    it('同じ依頼の 2 回目は、どの段も全件命中して作り直さない(NFR-PF-3)', async () => {
      for (const name of CASE_NAMES) {
        const { cache, built } = newCache();
        const testCase = caseFor(name);
        const payload =
          testCase.measureAreas === true
            ? requestWithAreas(testCase.steps)
            : request(testCase.steps);

        const first = await recomputeSolids({ oc, cache }, payload);
        const second = await recomputeSolids({ oc, cache }, payload);

        expect(first.failures).toEqual([]);
        expect(second.failures, name).toEqual([]);
        // 2 回目は 1 段も作り直さない(預けた件数が増えない)。
        expect(second.cacheHits, name).toBe(testCase.steps.length);
        expect(built(), name).toBe(testCase.built);
        expect(second.bodies, name).toHaveLength(testCase.bodyCount);
      }
    });

    it('「次の面まで」なのに相手の鍵が無ければ、理由を添えて断る(FR-504)', async () => {
      const { cache } = newCache();
      const result = await recomputeSolids(
        { oc, cache },
        request([
          step('押し出し1', 'key-no-target', {
            kind: 'extrude',
            profile: rectangle(40, 30),
            direction: [0, 0, 1],
            distance: 10,
            end: { kind: 'toNext' },
            targetKey: null,
          }),
        ]),
      );

      expect(result.failures).toStrictEqual([
        {
          id: '押し出し1',
          code: 'extrude-next-target',
          message: '「次の面まで」の相手になるソリッドが見つかりません。相手のソリッドを選び直してください。',
        },
      ]);
      expect(result.bodies).toEqual([]);
    });

    it('薄板押し出しに終端やテーパを一緒に頼まれたら、黙って無視せずに断る(FR-504)', async () => {
      const { cache } = newCache();
      const result = await recomputeSolids(
        { oc, cache },
        request([
          step('押し出し1', 'key-thin-end', {
            kind: 'extrude',
            profile: rectangle(40, 30),
            direction: [0, 0, 1],
            distance: 10,
            thin: { thickness: 2, side: 'inner' },
            end: { kind: 'symmetric', forward: 5, backward: 5 },
          }),
        ]),
      );

      expect(result.failures).toEqual([
        {
          id: '押し出し1',
          message:
            '薄い板の押し出しでは、終端の指定と側面の傾きは使えません。厚みを外すか、指定を外してください。',
        },
      ]);
      expect(result.bodies).toEqual([]);
    });

    it('作れない段があっても後の段は続く(P5 の段も FR-504 の扱いは同じ)', async () => {
      const { cache } = newCache();
      const result = await recomputeSolids(
        { oc, cache },
        request([
          // 対象がどこにも無い切断。ブーリアン・加工と同じ文言で断る。
          step('切断1', 'key-cut-missing', {
            kind: 'cut',
            targetKey: 'key-missing',
            origin: [0, 0, 0],
            normal: [1, 0, 0],
            keepPositive: true,
          }),
          extrudeStep('押し出し1', 'key-after', 40, 30, 10),
        ]),
      );

      expect(result.failures).toEqual([
        { id: '切断1', message: 'もとになるソリッドが見つかりませんでした。' },
      ]);
      expect(result.bodies).toHaveLength(1);
      expect(result.bodies[0].volume).toBeCloseTo(EXTRUDE_VOLUME, 6);
    });

    it('スイープと実らせんの外ねじは掃引体向けの粗いテッセレーションを使う(§2.13)', async () => {
      const { cache } = newCache();
      const sweep: SolidStepSpec = {
        kind: 'sweep',
        profile: [
          {
            kind: 'arc',
            center: [0, 0, 0],
            normal: [0, 0, 1],
            xAxis: [1, 0, 0],
            radius: 2,
            startAngle: 0,
            endAngle: 2 * Math.PI,
          },
        ],
        path: [{ kind: 'segment', from: [0, 0, 0], to: [0, 0, 50] }],
        frenet: true,
      };

      const relaxed = await recomputeSolids({ oc, cache }, request([step('掃引1', 'key-sweep-a', sweep)]));
      // 段ごとの指定(P5 §2.13)は種類ごとの既定より優先されるので、細かい値を添えると増える。
      const fine = await recomputeSolids(
        { oc, cache },
        request([
          {
            ...step('掃引2', 'key-sweep-b', sweep),
            tessellation: { linearDeflection: 0.1, angularDeflection: 0.5 },
          },
        ]),
      );

      expect(relaxed.failures).toEqual([]);
      expect(fine.failures).toEqual([]);
      expect(fine.bodies[0].triangleCount).toBeGreaterThan(relaxed.bodies[0].triangleCount);
    });
  });

  /*
   * 読み込んだ形(FR-802、P6 §2.8、タスク10)。
   *
   * 三角形の形(`bodyKind: 'mesh'`)は B-rep へ変換しない(§0.a-0.23)ので、
   * **段の材料にできない**。断りは `findStepInput` の 1 か所だけにあり、上流の形を
   * 触る段は例外なくそこを通る——だから「削る段」と「借りるだけの段」の両方が
   * 同じ文言で断ることを、この 1 つの検査で確かめる。
   *
   * `bodyKind: 'mesh'` のボディを作るのは model 側(`importedMesh`、タスク20)で
   * kernel の段には無いため、キャッシュへ直に預けて作る(検査がキャッシュを
   * 注入できるようにしてあるのはこのためでもある。`SolidRecomputeDeps` の注釈)。
   */
  describe('読み込んだ三角形の形(bodyKind: mesh)は段の材料にできない(P6 §0.a-0.23)', () => {
    /** 段 1 つを組み立てる(上の入れ子の describe の `step` と同じ形)。 */
    function meshStep(id: string, key: string, spec: SolidStepSpec): SolidStepRequest {
      return { key, id, label: id, visible: true, step: spec };
    }

    /** 40×30×10 の板を、`bodyKind` だけ `'mesh'` に差し替えてキャッシュへ預ける。 */
    function putMeshBody(cache: ShapeCache<CachedSolid>, key: string): void {
      const handle = makeExtrudeSolid(
        oc,
        { kind: 'extrude', profile: rectangle(40, 30), direction: [0, 0, 1], distance: 10 },
        {},
      );
      const mesh = buildSolidBodyMesh(oc, '読み込んだ三角形の形', handle.shape);
      cache.set(key, {
        shape: handle.shape,
        mesh: { ...mesh, bodyKind: 'mesh' },
        delete(): void {
          handle.delete();
        },
      });
    }

    it('削る段(切断)も借りるだけの段(ミラー)も、同じ 1 つの文言で断る', async () => {
      const { cache } = newCache();
      putMeshBody(cache, 'key-mesh-body');

      const result = await recomputeSolids(
        { oc, cache },
        request([
          meshStep('切断1', 'key-mesh-cut', {
            kind: 'cut',
            targetKey: 'key-mesh-body',
            origin: [20, 15, 5],
            normal: [0, 0, 1],
            keepPositive: false,
          }),
          meshStep('ミラー1', 'key-mesh-mirror', {
            kind: 'mirror',
            targetKey: 'key-mesh-body',
            origin: [0, 0, 0],
            normal: [1, 0, 0],
          }),
          // 断りが下流を巻き込まないことも一緒に確かめる(FR-504)。
          extrudeStep('押し出し1', 'key-mesh-after', 40, 30, 10),
        ]),
      );

      expect(result.failures).toEqual([
        { id: '切断1', message: '読み込んだ三角形の形には、穴あけや面取りはできません。' },
        { id: 'ミラー1', message: '読み込んだ三角形の形には、穴あけや面取りはできません。' },
      ]);
      expect(result.bodies).toHaveLength(1);
      expect(result.bodies[0].id).toBe('押し出し1');
      expect(result.bodies[0].volume).toBeCloseTo(EXTRUDE_VOLUME, 6);
    });
  });

  it('円柱A/B同形状の後勝ちでも保存cap/sideを別ownerへ誤採用せず、現Aの穴へ再結合する', async () => {
    const cylinderA = primitiveStep('cylinder-a', 'cylinder-a-key',
      { kind: 'cylinder', radius: 5, height: 20 });
    const cylinderB = primitiveStep('cylinder-b', 'cylinder-b-key',
      { kind: 'cylinder', radius: 5, height: 20 });
    const collisionCache = createShapeCache<CachedSolid>();
    openCaches.push(collisionCache);
    const initial = await recomputeSolids({ oc, cache: collisionCache }, request([cylinderA]));
    expect(initial.failures).toEqual([]);
    const old = initial.bodies[0];
    if (old?.origins?.state !== 'tracked') throw new Error('実円柱Aの起点なし');
    const topBinding = old.origins.bindings.find(binding => binding.state === 'unique'
      && binding.origin.identity.kind === 'cylinder-face' && binding.origin.identity.role === 'end');
    const sideBinding = old.origins.bindings.find(binding => binding.state === 'unique'
      && binding.origin.identity.kind === 'cylinder-face' && binding.origin.identity.role === 'side');
    if (topBinding?.state !== 'unique' || topBinding.current.kind !== 'face'
      || sideBinding?.state !== 'unique' || sideBinding.current.kind !== 'face') {
      throw new Error('実円柱Aのcap/side起点なし');
    }
    const top = old.faces.find(face => face.index === topBinding.current.index);
    const side = old.faces.find(face => face.index === sideBinding.current.index);
    if (top === undefined || side === undefined) throw new Error('実円柱Aの現行面なし');
    const savedTop = { ...faceQuery(top), origin: topBinding.origin };
    const savedSide = { ...faceQuery(side), origin: sideBinding.origin };
    const saved = JSON.stringify([savedTop, savedSide]);

    // 旧モデル鍵に相当する同keyの後勝ちを実Workerへ入力し、参照がBへ誤転用されないことを確かめる。
    const aliasedB = { ...cylinderB, key: cylinderA.key };
    const collision = await recomputeSolids({ oc, cache: collisionCache }, request([aliasedB,
      holeStep('foreign-hole', 'foreign-hole-key', aliasedB.key, savedTop,
        { centers: [[0, 0, 20]], diameter: 2 }),
    ]));
    expect(collision.failures.map(failure => failure.id)).toEqual(['foreign-hole']);
    expect(collision.bodies.find(body => body.id === aliasedB.id)?.origins?.state).toBe('tracked');
    expect(collisionCache.get(aliasedB.key)?.mesh.id).toBe(aliasedB.id);
    expect(JSON.stringify([savedTop, savedSide])).toBe(saved);

    const cache = createShapeCache<CachedSolid>();
    openCaches.push(cache);
    const distinct = await recomputeSolids({ oc, cache }, request([cylinderA, cylinderB]));
    expect(distinct.failures).toEqual([]);
    expect(distinct.cacheHits).toBe(0);
    expect(distinct.bodies.map(body => body.id)).toEqual([cylinderA.id, cylinderB.id]);
    const bodyA = distinct.bodies[0];
    const bodyB = distinct.bodies[1];
    if (bodyA?.origins?.state !== 'tracked' || bodyB?.origins?.state !== 'tracked') {
      throw new Error('別keyの実円柱A/B起点なし');
    }
    expect(bodyA.origins.bindings).toHaveLength(8);
    expect(bodyB.origins.bindings).toHaveLength(8);
    expect(bodyA.origins.bindings.every(binding =>
      binding.origin.identity.featureId === cylinderA.id)).toBe(true);
    expect(bodyB.origins.bindings.every(binding =>
      binding.origin.identity.featureId === cylinderB.id)).toBe(true);
    const bTopBinding = bodyB.origins.bindings.find(binding => binding.state === 'unique'
      && binding.origin.identity.kind === 'cylinder-face' && binding.origin.identity.role === 'end');
    const bSideBinding = bodyB.origins.bindings.find(binding => binding.state === 'unique'
      && binding.origin.identity.kind === 'cylinder-face' && binding.origin.identity.role === 'side');
    if (bTopBinding?.state !== 'unique' || bTopBinding.current.kind !== 'face'
      || bSideBinding?.state !== 'unique' || bSideBinding.current.kind !== 'face') {
      throw new Error('実円柱Bのcap/side起点なし');
    }
    const bTop = bodyB.faces.find(face => face.index === bTopBinding.current.index);
    const bSide = bodyB.faces.find(face => face.index === bSideBinding.current.index);
    if (bTop === undefined || bSide === undefined) throw new Error('実円柱Bの現行面なし');
    const foreignTop = { ...faceQuery(bTop), origin: bTopBinding.origin };
    const foreignSide = { ...faceQuery(bSide), origin: bSideBinding.origin };
    const borrowed = cache.get(cylinderA.key);
    if (borrowed === undefined) throw new Error('円柱Aの借用cacheなし');
    const dispose = vi.spyOn(borrowed, 'delete');
    const good = await recomputeSolids({ oc, cache }, request([cylinderA, cylinderB,
      holeStep('hole-a', 'hole-a-key', cylinderA.key, savedTop,
        { centers: [[0, 0, 20]], diameter: 2 }),
    ]));
    expect(good.failures).toEqual([]);
    expect(good.bodies.find(body => body.id === 'hole-a')?.volume)
      .toBeCloseTo(Math.PI * (25 - 1) * 20, 5);
    expect(dispose).not.toHaveBeenCalled();
    const wrong = await recomputeSolids({ oc, cache }, request([cylinderA, cylinderB,
      holeStep('wrong-owner-hole', 'wrong-owner-hole-key', cylinderA.key, foreignTop,
        { centers: [[0, 0, 20]], diameter: 2 }),
    ]));
    expect(wrong.failures.map(failure => failure.id)).toEqual(['wrong-owner-hole']);
    const sideOnA = await recomputeSolids({ oc, cache }, requestWithAppearance(
      [cylinderA, cylinderB], [{ id: 'foreign-side', bodyKey: cylinderA.key, query: foreignSide }]));
    expect(sideOnA.appearanceMatches).toEqual([
      { id: 'foreign-side', bodyId: cylinderA.id, faceIndex: null },
    ]);
    expect(dispose).not.toHaveBeenCalled();

    expect(cache.delete(cylinderA.key)).toBe(true);
    expect(dispose).toHaveBeenCalledTimes(1);
    const movedA = primitiveStep(cylinderA.id, 'cylinder-a-moved-key',
      { kind: 'cylinder', radius: 6, height: 24 }, { origin: [500, 500, 5] });
    const moved = await recomputeSolids({ oc, cache }, request([movedA,
      holeStep('moved-hole', 'moved-hole-key', movedA.key, savedTop,
        { centers: [[500, 500, 29]], diameter: 2 }),
    ]));
    expect(moved.failures).toEqual([]);
    expect(moved.bodies.find(body => body.id === movedA.id)?.volume)
      .toBeCloseTo(Math.PI * 36 * 24, 5);
    expect(moved.bodies.find(body => body.id === 'moved-hole')?.volume)
      .toBeCloseTo(Math.PI * (36 - 1) * 24, 5);
    expect(JSON.stringify([savedTop, savedSide])).toBe(saved);
  }, 180_000);

  it('carries Box native origins through real Boolean, fillet, and chamfer makers', async () => {
    const boxA = primitiveStep('origin-box-a', 'origin-box-a-key',
      { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 });
    const boxB = primitiveStep('origin-box-b', 'origin-box-b-key',
      { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 }, { origin: [10, 0, 0] });
    for (const operation of ['union', 'subtract', 'intersect'] as const) {
      const cache = createShapeCache<CachedSolid>();
      openCaches.push(cache);
      const output = await recomputeSolids({ oc, cache }, request([
        boxA, boxB, booleanStep(`origin-${operation}`, `origin-${operation}-key`, operation,
          boxA.key, boxB.key),
      ]));
      expect(output.failures).toEqual([]);
      const result = output.bodies.find((body) => body.id === `origin-${operation}`);
      expect(result?.origins?.state).toBe('tracked');
      if (result?.origins?.state === 'tracked') {
        expect(result.origins.bindings.length).toBeGreaterThan(0);
      }
    }

    for (const operation of ['fillet', 'chamfer'] as const) {
      const cache = createShapeCache<CachedSolid>();
      openCaches.push(cache);
      const source = await recomputeSolids({ oc, cache }, request([boxA]));
      const edge = source.bodies[0]?.edges[0];
      if (edge === undefined) throw new Error('Box edge missing');
      const step: SolidStepRequest = operation === 'fillet'
        ? filletStep('origin-fillet', 'origin-fillet-key', boxA.key, [edgeQuery(edge)], 2)
        : { id: 'origin-chamfer', key: 'origin-chamfer-key', label: 'Chamfer', visible: true,
          step: { kind: 'chamfer', targetKey: boxA.key, targets: [edgeQuery(edge)],
            size: { kind: 'equal', distance: 2 }, swapReferenceFace: false } };
      const output = await recomputeSolids({ oc, cache }, request([boxA, step]));
      expect(output.failures).toEqual([]);
      const result = output.bodies.find((body) => body.id === step.id);
      expect(result?.origins?.state).toBe('tracked');
      if (result?.origins?.state === 'tracked') {
        expect(result.origins.bindings.some((binding) =>
          binding.origin.identity.kind === 'blend-face')).toBe(true);
      }
    }
  }, 180_000);

  it('再生成 Box の保存起点が低 score の上面と R/C/可変半径の縦辺を実形状へ結ぶ', async () => {
    const cache = createShapeCache<CachedSolid>();
    openCaches.push(cache);
    const small = primitiveStep('semantic-box', 'semantic-small',
      { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 });
    const large = primitiveStep('semantic-box', 'semantic-large',
      { kind: 'box', sizeX: 200, sizeY: 200, sizeZ: 30 }, { origin: [500, 500, 0] });
    const original = await recomputeSolids({ oc, cache }, request([small]));
    const source = original.bodies[0];
    if (source?.origins?.state !== 'tracked') throw new Error('Box 起点なし');
    const faceBinding = source.origins.bindings.find(binding =>
      binding.state === 'unique' && binding.origin.shapeKind === 'face'
      && binding.origin.identity.kind === 'box-face' && binding.origin.identity.role === 'top');
    const edgeBinding = source.origins.bindings.find(binding =>
      binding.state === 'unique' && binding.origin.shapeKind === 'edge'
      && binding.origin.identity.kind === 'box-edge' && binding.origin.identity.role === 'front-left');
    if (faceBinding?.state !== 'unique' || faceBinding.current.kind !== 'face'
      || edgeBinding?.state !== 'unique' || edgeBinding.current.kind !== 'edge') {
      throw new Error('Box 上面・縦辺の unique 起点なし');
    }
    const face = source.faces.find(item => item.index === faceBinding.current.index);
    const edge = source.edges.find(item => item.index === edgeBinding.current.index);
    if (face === undefined || edge === undefined) throw new Error('Box 面・辺の現行表なし');
    const savedFace = { ...faceQuery(face), origin: faceBinding.origin };
    const savedEdge = { ...edgeQuery(edge), origin: edgeBinding.origin };
    const saved = JSON.stringify([savedFace, savedEdge]);

    // 保存済み query だけを残して旧形状を退去させ、現在表を新しい形から作り直す。
    expect(cache.delete(small.key)).toBe(true);
    expect(cache.has(small.key)).toBe(false);
    const current = await recomputeSolids({ oc, cache }, request([large]));
    const body = current.bodies[0];
    if (body?.origins?.state !== 'tracked') throw new Error('再生成 Box 起点なし');
    const scale = Math.hypot(200, 200, 30) / 2;
    const faceMatch = resolveFaceReference(body.faces, savedFace, scale, body.origins);
    const edgeMatch = resolveEdgeReference(body.edges, savedEdge, scale, body.origins);
    expect(faceMatch.status).toBe('matched');
    expect(edgeMatch.status).toBe('matched');
    if (faceMatch.status !== 'matched' || edgeMatch.status !== 'matched') return;
    expect(scoreFace(faceMatch.match.candidate, savedFace, scale).total).toBeLessThan(SUB_SHAPE_MATCH_THRESHOLD);
    expect(faceMatch.match.candidate.centroid[2]).toBeCloseTo(15, 8);
    expect(edgeMatch.match.candidate.length).toBeCloseTo(30, 8);
    const appearance = await recomputeSolids({ oc, cache }, requestWithAppearance([large], [
      { id: 'top-appearance', bodyKey: large.key, query: savedFace },
    ]));
    expect(appearance.appearanceMatches).toEqual([
      { id: 'top-appearance', bodyId: large.id, faceIndex: faceMatch.match.index },
    ]);

    const borrowed = cache.get(large.key);
    if (borrowed === undefined) throw new Error('再生成 Box の cache なし');
    const release = vi.spyOn(borrowed, 'delete');
    const steps: readonly SolidStepRequest[] = [
      filletStep('semantic-fillet', 'semantic-fillet-key', large.key, [savedEdge], 2),
      { id: 'semantic-chamfer', key: 'semantic-chamfer-key', label: 'Chamfer', visible: true,
        step: { kind: 'chamfer', targetKey: large.key, targets: [savedEdge],
          size: { kind: 'equal', distance: 2 }, swapReferenceFace: false } },
      { id: 'semantic-variable', key: 'semantic-variable-key', label: 'Variable', visible: true,
        step: { kind: 'fillet', targetKey: large.key, targets: [savedEdge],
          radius: { start: 2, end: 5 } } },
    ];
    for (const step of steps) {
      const result = await recomputeSolids({ oc, cache }, request([large, step]));
      expect(result.failures).toEqual([]);
      const output = result.bodies.find(item => item.id === step.id);
      expect(output?.volume).toBeGreaterThan(0);
      expect(output?.volume).toBeLessThan(1_200_000);
      if (step.id === 'semantic-fillet') {
        expect(output?.volume).toBeCloseTo(1_200_000 - 30 * (4 - Math.PI), 4);
      } else if (step.id === 'semantic-chamfer') {
        expect(output?.volume).toBeCloseTo(1_200_000 - 60, 4);
      }
      expect(release).not.toHaveBeenCalled();
    }
    expect(JSON.stringify([savedFace, savedEdge])).toBe(saved);

    const other = primitiveStep('different-feature', 'different-feature-key',
      { kind: 'box', sizeX: 200, sizeY: 200, sizeZ: 30 }, { origin: [500, 500, 0] });
    const wrong = await recomputeSolids({ oc, cache }, requestWithAppearance([other, filletStep(
      'wrong-fillet', 'wrong-fillet-key', other.key, [savedEdge], 2,
    )], [{ id: 'wrong-appearance', bodyKey: other.key, query: savedFace }]));
    expect(wrong.appearanceMatches?.[0]?.faceIndex).toBeNull();
    expect(wrong.failures.map(failure => failure.id)).toContain('wrong-fillet');
    expect(release).not.toHaveBeenCalled();
  }, 180_000);

  it('公開再計算で同じ現Box起点を孔・ねじ下穴・Emboss・頂点基準へ渡す', async () => {
    const cache = createShapeCache<CachedSolid>();
    openCaches.push(cache);
    const small = primitiveStep('consumer-box', 'consumer-small',
      { kind: 'box', sizeX: 20, sizeY: 20, sizeZ: 20 });
    const first = await recomputeSolids({ oc, cache }, request([small]));
    const source = first.bodies[0];
    if (source?.origins?.state !== 'tracked') throw new Error('実Box起点なし');
    const faceBinding = source.origins.bindings.find(binding => binding.state === 'unique'
      && binding.origin.identity.kind === 'box-face' && binding.origin.identity.role === 'top');
    const vertex = vertexAtPoint(source.vertices, [10, 10, 10]);
    const vertexBinding = source.origins.bindings.find(binding => binding.state === 'unique'
      && binding.current.kind === 'vertex' && binding.current.index === vertex.index);
    if (faceBinding?.state !== 'unique' || faceBinding.current.kind !== 'face'
      || vertexBinding?.state !== 'unique' || vertexBinding.current.kind !== 'vertex') {
      throw new Error('実Box面・頂点の一意起点なし');
    }
    const face = source.faces.find(item => item.index === faceBinding.current.index);
    if (face === undefined) throw new Error('保存top面なし');
    const savedFace = { ...faceQuery(face), origin: faceBinding.origin };
    const savedVertex = { ...vertexQuery(vertex), origin: vertexBinding.origin };
    const saved = JSON.stringify([savedFace, savedVertex]);
    expect(cache.delete(small.key)).toBe(true);
    const large = primitiveStep('consumer-box', 'consumer-large',
      { kind: 'box', sizeX: 200, sizeY: 200, sizeZ: 30 }, { origin: [500, 500, 0] });
    const topCenter: Vec3Tuple = [500, 500, 15];
    const square: readonly CurveSpec[] = [
      { kind: 'segment', from: [495, 495, 15], to: [505, 495, 15] },
      { kind: 'segment', from: [505, 495, 15], to: [505, 505, 15] },
      { kind: 'segment', from: [505, 505, 15], to: [495, 505, 15] },
      { kind: 'segment', from: [495, 505, 15], to: [495, 495, 15] },
    ];
    const steps: readonly SolidStepRequest[] = [large,
      holeStep('semantic-hole', 'semantic-hole-key', large.key, savedFace,
        { centers: [topCenter] }),
      { id: 'semantic-thread', key: 'semantic-thread-key', label: 'Thread', visible: true,
        step: { kind: 'thread', targetKey: large.key, face: savedFace, centers: [topCenter],
          drillDiameter: 6, depth: null, tiltAngle: 0, tiltAzimuth: 0,
          transforms: [], thread: null, mark: { majorDiameter: 8, length: 30 } } },
      { id: 'semantic-emboss', key: 'semantic-emboss-key', label: 'Emboss', visible: true,
        step: { kind: 'emboss', targetKey: large.key, face: savedFace,
          profiles: [square], depth: 2, raised: false } },
      primitiveStep('semantic-origin', 'semantic-origin-key', { kind: 'sphere', radius: 3 },
        { origin: [3, 4, 5], originQuery: savedVertex, targetKey: large.key }),
    ];
    const result = await recomputeSolids({ oc, cache }, request(steps));
    expect(result.failures).toEqual([]);
    const current = result.bodies.find(item => item.id === large.id);
    const hole = result.bodies.find(item => item.id === 'semantic-hole');
    const thread = result.bodies.find(item => item.id === 'semantic-thread');
    const emboss = result.bodies.find(item => item.id === 'semantic-emboss');
    const placed = result.bodies.find(item => item.id === 'semantic-origin');
    if (current?.origins?.state !== 'tracked' || hole === undefined || thread === undefined
      || emboss === undefined || placed === undefined) throw new Error('公開再計算のbody不足');
    const scale = Math.hypot(200, 200, 30) / 2;
    const match = resolveFaceReference(current.faces, savedFace, scale, current.origins);
    expect(match.status).toBe('matched');
    if (match.status !== 'matched') throw new Error('現Box topを解決できません');
    expect(scoreFace(match.match.candidate, savedFace, scale).total)
      .toBeLessThan(SUB_SHAPE_MATCH_THRESHOLD);
    expect(hole.volume).toBeCloseTo(1_200_000 - Math.PI * 9 * 30, 5);
    expect(thread.volume).toBeCloseTo(1_200_000 - Math.PI * 9 * 30, 5);
    expect(thread.threadMarks[0]?.origin).toEqual(topCenter);
    expect(emboss.volume).toBeCloseTo(1_200_000 - 200, 5);
    expect(placed.volume).toBeCloseTo((4 / 3) * Math.PI * 27, 5);
    const xs = Array.from(placed.positions).filter((_, index) => index % 3 === 0);
    expect(Math.min(...xs)).toBeCloseTo(600, 1);
    expect(Math.max(...xs)).toBeCloseTo(606, 1);
    expect(JSON.stringify([savedFace, savedVertex])).toBe(saved);
    expect(cache.has(large.key)).toBe(true);
    const other = primitiveStep('different-consumer-feature', 'different-consumer-key',
      { kind: 'box', sizeX: 200, sizeY: 200, sizeZ: 30 }, { origin: [500, 500, 0] });
    const wrong = await recomputeSolids({ oc, cache }, request([other,
      holeStep('wrong-hole', 'wrong-hole-key', other.key, savedFace,
        { centers: [topCenter] }),
      primitiveStep('wrong-origin', 'wrong-origin-key', { kind: 'sphere', radius: 3 },
        { origin: [3, 4, 5], originQuery: savedVertex, targetKey: other.key }),
    ]));
    expect(wrong.failures.map(item => item.id)).toEqual(['wrong-hole', 'wrong-origin']);
    expect(wrong.bodies.some(item => item.id === other.id)).toBe(true);
    expect(JSON.stringify([savedFace, savedVertex])).toBe(saved);
  }, 180_000);
});
