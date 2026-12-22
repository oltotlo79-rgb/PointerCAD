import { beforeAll, describe, expect, it, vi } from 'vitest';

import type { BoxParameters, CurveSpec, Vec3Tuple } from '../types.js';
import { loadOcctForNode } from './loadOcct.node.js';
import { makeBox } from './makeBox.js';
import { makeExpandedMetalBoundary } from './makeExpandedMetalBoundary.js';
import { makePlanarFace } from './makePlanarFace.js';
import { makeExtrudeSolid } from './makeSolidSweep.js';
import { buildSolidBodyMesh, hasSolid, isValidShape, measureArea, measureVolume } from './solidMesh.js';
import { tessellate } from './tessellate.js';
import { extractEdges } from './extractEdges.js';
import type { MeshCoordinateFrame } from './meshCoordinateFrame.js';

const BOX: BoxParameters = { dx: 10, dy: 20, dz: 30 };
/** 10 × 20 × 30 = 6000 mm³。手計算した期待値で、実測に合わせて動かさない。 */
const BOX_VOLUME = 6000;
/** 10 × 20 × 30 の箱の表面積。2(10·20 + 20·30 + 30·10) = 2(200 + 600 + 300) = 2200 mm²。 */
const BOX_AREA = 2200;

/** 計画書 タスク3 の検証表にある板。40 × 30 を 10 押し出した形。 */
const PLATE_WIDTH = 40;
const PLATE_DEPTH = 30;
const PLATE_HEIGHT = 10;
/**
 * 40 × 30 × 10 の板の表面積。2(40·30 + 40·10 + 30·10) = 2(1200 + 400 + 300) = 3800 mm²。
 *
 * **計画書 タスク3 の検証表は同じ導出式に 4200 と書いているが、式を計算すると 3800 になる。**
 * 期待値を実測へ合わせるのではなく、導出式から自分で計算した 3800 を採る
 * (`rules/02-禁止事項.md`「テストの期待値を安易に書き換えない」)。
 */
const PLATE_AREA = 3800;

/** 半径 20 の円を Z へ 5 押し出した円柱の表面積。2π·20² + 2π·20·5 = 1000π mm²。 */
const CYLINDER_AREA = 1000 * Math.PI;

/** z = 0 の平面に置いた 40 × 30 の長方形。押し出すと板になる。 */
const PLATE_PROFILE: readonly CurveSpec[] = [
  { kind: 'segment', from: [0, 0, 0], to: [PLATE_WIDTH, 0, 0] },
  { kind: 'segment', from: [PLATE_WIDTH, 0, 0], to: [PLATE_WIDTH, PLATE_DEPTH, 0] },
  { kind: 'segment', from: [PLATE_WIDTH, PLATE_DEPTH, 0], to: [0, PLATE_DEPTH, 0] },
  { kind: 'segment', from: [0, PLATE_DEPTH, 0], to: [0, 0, 0] },
];

/** 半径 20 の円 1 本(全周)。押し出すと円柱になる。 */
const CIRCLE_PROFILE: readonly CurveSpec[] = [
  {
    kind: 'arc',
    center: [0, 0, 0],
    normal: [0, 0, 1],
    xAxis: [1, 0, 0],
    radius: 20,
    startAngle: 0,
    endAngle: 2 * Math.PI,
  },
];

/** z = 0 の平面に置いた 10 × 10 の正方形。面がソリッドを含まないことの確認に使う。 */
const SQUARE: readonly CurveSpec[] = [
  { kind: 'segment', from: [0, 0, 0], to: [10, 0, 0] },
  { kind: 'segment', from: [10, 0, 0], to: [10, 10, 0] },
  { kind: 'segment', from: [10, 10, 0], to: [0, 10, 0] },
  { kind: 'segment', from: [0, 10, 0], to: [0, 0, 0] },
];

/** 0〜10 mm の立方体の 8 頂点。面は外から見て反時計回り(展開金網の境界と同じ形)。 */
const CUBE_VERTICES: readonly Vec3Tuple[] = [
  [0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0], [0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10],
];
const CUBE_FACES: readonly (readonly number[])[] = [
  [0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [3, 7, 6, 2], [0, 4, 7, 3], [1, 2, 6, 5],
];
/**
 * 頂点 6 だけを z へ 8e-9 mm 上げると、上の面(4 頂点)は Newell の平面から ±8e-9/4 = ±2e-9 mm 離れ、
 * 多角形の平面の上限 1e-9 mm(GEOMETRIC_CONFUSION_MM の 1%)を超える。横の 2 面は頂点 6 が面の中で動くだけ。
 */
const LIFTED_CUBE_VERTICES: readonly Vec3Tuple[] = CUBE_VERTICES.map((vertex, index): Vec3Tuple => (
  index === 6 ? [vertex[0], vertex[1], vertex[2] + 8e-9] : vertex));
const MOVED_CUBE_VERTICES: readonly Vec3Tuple[] = CUBE_VERTICES.map(([x, y, z]): Vec3Tuple => [x + 30, y - 20, z + 50]);
/** 底面は直角をはさむ 2 辺が 6 と 8 の三角形、上面は底面を (3, 4, 10) だけずらした物。横の 3 面はどれも傾いている。 */
const OBLIQUE_PRISM_VERTICES: readonly Vec3Tuple[] = [
  [30, -20, 50], [36, -20, 50], [30, -12, 50], [33, -16, 60], [39, -16, 60], [33, -8, 60],
];
const OBLIQUE_PRISM_FACES: readonly (readonly number[])[] = [[0, 2, 1], [3, 4, 5], [0, 1, 4, 3], [1, 2, 5, 4], [2, 0, 3, 5]];

function phaseField(line: unknown, name: string): unknown {
  return typeof line === 'object' && line !== null && name in line ? Reflect.get(line, name) : undefined;
}

describe('ソリッドの体積・妥当性・表示用データのまとめ取り', () => {
  let oc: Awaited<ReturnType<typeof loadOcctForNode>>;

  beforeAll(async () => {
    oc = await loadOcctForNode();
  });

  it('an internal explicit frame does not change the world-coordinate body builder', () => {
    const box = makeBox(oc, BOX);
    try {
      const before = buildSolidBodyMesh(oc, 'box-before', box.shape);
      const frame: MeshCoordinateFrame = { origin: [5, 10, 15], maximumFloat32ErrorMm: 0.01 };
      tessellate(oc, box.shape, {}, undefined, frame);
      extractEdges(oc, box.shape, {}, frame);
      const after = buildSolidBodyMesh(oc, 'box-after', box.shape);
      expect(after.positions).toEqual(before.positions);
      expect(after.edgePositions).toEqual(before.edgePositions);
      expect(after.normals).toEqual(before.normals);
      expect(after.indices).toEqual(before.indices);
    } finally {
      box.delete();
    }
  });

  it('body builder gives surfaces and edges one frame and rejects an uncertified prepared surface', () => {
    const box = makeBox(oc, BOX);
    try {
      const world = buildSolidBodyMesh(oc, 'world', box.shape);
      const frame: MeshCoordinateFrame = { origin: [5, 10, 15], maximumFloat32ErrorMm: 0.01 };
      const local = buildSolidBodyMesh(oc, 'local', box.shape, {}, [], true,
        undefined, undefined, undefined, frame);
      expect(local.coordinateFrame).toEqual({ space: 'local', ...frame });
      expect(local.indices).toEqual(world.indices);
      expect(local.normals).toEqual(world.normals);
      for (let index = 0; index < world.positions.length; index += 1) {
        expect(local.positions[index] + frame.origin[index % 3]).toBeCloseTo(world.positions[index], 5);
      }
      for (let index = 0; index < world.edgePositions.length; index += 1) {
        expect(local.edgePositions[index] + frame.origin[index % 3]).toBeCloseTo(world.edgePositions[index], 5);
      }
      const preparedWorld = tessellate(oc, box.shape);
      expect(() => buildSolidBodyMesh(oc, 'bad', box.shape, {}, [], true,
        undefined, undefined, preparedWorld, frame)).toThrow(/prepared surface/);
    } finally {
      box.delete();
    }
  });

  it('passes one memory admission through edges and sub-shapes before growing their arrays', () => {
    const box = makeBox(oc, BOX);
    try {
      let edges = 0;
      let entries = 0;
      const mesh = buildSolidBodyMesh(oc, 'admitted', box.shape, { jsAdmission: {
        admitEdges: (segments, count) => { edges = Math.max(edges, segments, count); },
        admitSubShapes: (count) => { entries = Math.max(entries, count); },
      } });
      expect(edges).toBeGreaterThan(0);
      expect(entries).toBe(mesh.faces.length + mesh.edges.length + mesh.vertices.length);
      expect(() => buildSolidBodyMesh(oc, 'rejected', box.shape, { jsAdmission: {
        admitEdges: () => {},
        admitSubShapes: (count) => { if (count > 0) throw new RangeError('sub-shape budget'); },
      } })).toThrow('sub-shape budget');
      expect(buildSolidBodyMesh(oc, 'retry', box.shape).positions).toEqual(mesh.positions);
    } finally {
      box.delete();
    }
  });

  it('rejects an insufficient face array admission before the final TypedArrays and permits retry', () => {
    const box = makeBox(oc, BOX);
    try {
      const surface = tessellate(oc, box.shape);
      const surfaceBytes = surface.positions.byteLength + surface.normals.byteLength
        + surface.indices.byteLength + surface.faceRanges.length * 64;
      expect(() => buildSolidBodyMesh(oc, 'face-rejected', box.shape, { admission: {
        remainingTriangles: surface.triangleCount,
        remainingJsBytes: surfaceBytes - 1,
        checkDeadline: () => {},
      } })).toThrow();
      const retry = buildSolidBodyMesh(oc, 'face-retry', box.shape);
      expect(retry.positions).toEqual(surface.positions);
    } finally {
      box.delete();
    }
  });

  it('10 × 20 × 30 mm の箱の体積が 6000 mm³ になる', () => {
    const handle = makeBox(oc, BOX);
    try {
      expect(measureVolume(oc, handle.shape)).toBeCloseTo(BOX_VOLUME, 6);
    } finally {
      handle.delete();
    }
  });

  // 計画書 §1.2-2 の未確認点の実測を検査として残す。
  // 閉じた立体では OnlyClosed の真偽で結果が変わらないため、
  // measureVolume は false を採っている(solidMesh.ts の注釈を参照)。
  it('閉じた立体では OnlyClosed の true と false が同じ体積を返す', () => {
    const handle = makeBox(oc, BOX);
    const openProps = new oc.GProp_GProps_1();
    const closedProps = new oc.GProp_GProps_1();
    try {
      oc.BRepGProp.VolumeProperties_1(handle.shape, openProps, false, false, false);
      oc.BRepGProp.VolumeProperties_1(handle.shape, closedProps, true, false, false);
      expect(openProps.Mass()).toBeCloseTo(BOX_VOLUME, 6);
      expect(closedProps.Mass()).toBeCloseTo(BOX_VOLUME, 6);
      expect(openProps.Mass()).toBeCloseTo(closedProps.Mass(), 9);
    } finally {
      closedProps.delete();
      openProps.delete();
      handle.delete();
    }
  });

  it('箱は B-rep として妥当である', () => {
    const handle = makeBox(oc, BOX);
    try {
      expect(isValidShape(oc, handle.shape)).toBe(true);
    } finally {
      handle.delete();
    }
  });

  it('箱は閉じたソリッドを含む', () => {
    const handle = makeBox(oc, BOX);
    try {
      expect(hasSolid(oc, handle.shape)).toBe(true);
    } finally {
      handle.delete();
    }
  });

  it('平面の面はソリッドを含まない', () => {
    const handle = makePlanarFace(oc, SQUARE);
    try {
      expect(hasSolid(oc, handle.face)).toBe(false);
    } finally {
      handle.delete();
    }
  });

  it('平面の面の体積は 0 になる', () => {
    const handle = makePlanarFace(oc, SQUARE);
    try {
      expect(measureVolume(oc, handle.face)).toBeCloseTo(0, 6);
    } finally {
      handle.delete();
    }
  });

  it('箱の表示用データを面 6・三角形 12・稜線 12・体積 6000 でまとめて返す', () => {
    const handle = makeBox(oc, BOX);
    try {
      const body = buildSolidBodyMesh(oc, 'extrude-1', handle.shape);
      expect(body.id).toBe('extrude-1');
      expect(body.faceCount).toBe(6);
      expect(body.triangleCount).toBe(12);
      expect(body.edgeCount).toBe(12);
      expect(body.volume).toBeCloseTo(BOX_VOLUME, 6);
      // 直方体は節点 24 個(面ごとに 4 個 × 6 面)、三角形 12 枚、稜線 12 本。
      expect(body.positions.length).toBe(72);
      expect(body.normals.length).toBe(72);
      expect(body.indices.length).toBe(36);
      expect(body.edgePositions.length).toBe(72);
    } finally {
      handle.delete();
    }
  });

  // 計画書 §2.8(タスク10)。面・辺・頂点の一覧を collectSubShapes から添える。
  it('箱の面・辺・頂点の一覧を添え、faceCount / edgeCount が一覧の長さと一致する', () => {
    const handle = makeBox(oc, BOX);
    try {
      const body = buildSolidBodyMesh(oc, 'extrude-1', handle.shape);
      // faceCount / edgeCount は faces.length / edges.length と必ず一致する(§2.8)。
      expect(body.faces).toHaveLength(body.faceCount);
      expect(body.edges).toHaveLength(body.edgeCount);
      expect(body.faces).toHaveLength(6);
      expect(body.edges).toHaveLength(12);
      // 直方体の頂点は 8 個。
      expect(body.vertices).toHaveLength(8);
      // 通し番号は 0 始まりの連番(subShapes.ts の約束)。
      expect(body.faces.map((face) => face.index)).toEqual([0, 1, 2, 3, 4, 5]);
      // ねじ穴以外の段は印を渡さない。既定は空配列(threadMarks が第 5 引数の省略時)。
      expect(body.threadMarks).toEqual([]);
    } finally {
      handle.delete();
    }
  });

  // ここから下は P5 タスク3(FR-1102、FR-428)で足した表面積と形の種類。
  // 期待値はすべて手計算で、実測に合わせて動かさない。

  it('10 × 20 × 30 mm の箱の表面積が 2200 mm² になる', () => {
    const handle = makeBox(oc, BOX);
    try {
      expect(measureArea(oc, handle.shape)).toBeCloseTo(BOX_AREA, 6);
    } finally {
      handle.delete();
    }
  });

  it('40 × 30 × 10 mm の板の表面積が 3800 mm² になる', () => {
    const handle = makeExtrudeSolid(oc, {
      kind: 'extrude',
      profile: PLATE_PROFILE,
      direction: [0, 0, 1],
      distance: PLATE_HEIGHT,
    });
    try {
      expect(measureArea(oc, handle.shape)).toBeCloseTo(PLATE_AREA, 6);
    } finally {
      handle.delete();
    }
  });

  it('半径 20・高さ 5 の円柱の表面積が 1000π mm² になる', () => {
    const handle = makeExtrudeSolid(oc, {
      kind: 'extrude',
      profile: CIRCLE_PROFILE,
      direction: [0, 0, 1],
      distance: 5,
    });
    try {
      expect(measureArea(oc, handle.shape)).toBeCloseTo(CYLINDER_AREA, 6);
    } finally {
      handle.delete();
    }
  });

  // 全体の表面積(SurfaceProperties_1)と、面 1 枚ずつの面積(subShapes.ts)は
  // 同じ指定(SkipShared=false・UseTriangulation=false)で測っているので必ず一致する。
  it('箱の表面積は面ごとの面積の合計と一致する', () => {
    const handle = makeBox(oc, BOX);
    try {
      const body = buildSolidBodyMesh(oc, 'extrude-1', handle.shape);
      const sum = body.faces.reduce((total, face) => total + face.area, 0);
      expect(body.area).toBeCloseTo(sum, 6);
      expect(body.area).toBeCloseTo(BOX_AREA, 6);
    } finally {
      handle.delete();
    }
  });

  /*
   * 表面積は求められたときだけ測る(P5 タスク14、統括の決定 2026-09-05)。
   * `buildSolidBodyMesh` の既定は「測る」で、測らないのは `recomputeSolids` が
   * 依頼の `measureAreas` を見て false を渡したときだけ(理由は types.ts の注釈)。
   * 形の種類(`bodyKind`)は安いので、測らない指定でも必ず入る。
   */
  it('measureAreas を false にすると area は入らず、bodyKind と体積はそのまま入る', () => {
    const handle = makeBox(oc, BOX);
    try {
      const body = buildSolidBodyMesh(oc, 'extrude-1', handle.shape, {}, [], false);
      expect(body.area).toBeUndefined();
      expect(body.bodyKind).toBe('solid');
      expect(body.volume).toBeCloseTo(BOX_VOLUME, 6);
      expect(body.faceCount).toBe(body.faces.length);
    } finally {
      handle.delete();
    }
  });

  it('閉じた立体の bodyKind は solid になる(曲面はタスク41)', () => {
    const handle = makeBox(oc, BOX);
    try {
      const body = buildSolidBodyMesh(oc, 'extrude-1', handle.shape);
      expect(body.bodyKind).toBe('solid');
      expect(body.volume).toBeCloseTo(BOX_VOLUME, 6);
    } finally {
      handle.delete();
    }
  });

  // FR-428 の曲面が来たときの分岐を先に固定する(§0.a-0.45 の
  // 「shell の段だけ体積 0 を通して面積 > 0 を確かめる」の材料)。
  it('閉じていない面だけの形は bodyKind が shell になり、体積 0・面積 100 で返る', () => {
    const handle = makePlanarFace(oc, SQUARE);
    try {
      const body = buildSolidBodyMesh(oc, 'surface-1', handle.face);
      expect(body.bodyKind).toBe('shell');
      expect(body.volume).toBeCloseTo(0, 6);
      expect(body.area).toBeCloseTo(100, 6);
    } finally {
      handle.delete();
    }
  });

  it('渡した threadMarks をそのまま返す(ねじ穴の段、§0.a-0.15)', () => {
    const handle = makeBox(oc, BOX);
    try {
      const marks = [
        { origin: [0, 0, 0] as const, direction: [0, 0, 1] as const, majorDiameter: 6, length: 10 },
      ];
      const body = buildSolidBodyMesh(oc, 'thread-1', handle.shape, {}, marks);
      expect(body.threadMarks).toEqual(marks);
    } finally {
      handle.delete();
    }
  });

  it('展開金網の面は多角形の平面を使い、平面から 1e-9 mm を超える面だけ元の平面探しへ戻る。面の面積と重心は表から読み、積分と同じ', async () => {
    const lines: unknown[] = [];
    const debug = vi.spyOn(console, 'debug').mockImplementation((prefix: unknown, body: unknown) => {
      if (prefix === '[pcad:expanded-metal-phase]' && typeof body === 'string') lines.push(JSON.parse(body));
    });
    try {
      for (const [vertices, searched] of [[CUBE_VERTICES, 0], [LIFTED_CUBE_VERTICES, 1]] as const) {
        const solid = await makeExpandedMetalBoundary(oc, { vertices, faces: CUBE_FACES }, () => false);
        if (solid === null) throw new Error('the cube boundary was cancelled');
        try {
          const construction = lines.filter(line => phaseField(line, 'phase') === 'construction').at(-1);
          expect(phaseField(construction, 'searchedPlanes')).toBe(searched);
          expect(solid.volume).toBeCloseTo(1000, 5);
          expect(isValidShape(oc, solid.shape)).toBe(true);
          const surface = solid.prepareSurface();
          if (surface === undefined) throw new Error('the cube surface was not recovered');
          expect(surface.faceRanges.every(range => range.planarMoments?.length === CUBE_FACES.length * 4)).toBe(true);
          const tabulated = buildSolidBodyMesh(oc, 'tabulated', solid.shape, {}, [], true, undefined, undefined, surface);
          const integrated = buildSolidBodyMesh(oc, 'integrated', solid.shape);
          expect(tabulated.faces).toHaveLength(CUBE_FACES.length);
          for (const [index, face] of tabulated.faces.entries()) {
            expect(face.area).toBeCloseTo(integrated.faces[index].area, 9);
            for (const axis of [0, 1, 2]) expect(face.centroid[axis]).toBeCloseTo(integrated.faces[index].centroid[axis], 9);
          }
          // 表を読んだ証: 表の値を 1e-10 ずらして組み直すと、面の情報はずらした表と完全一致する(積分へ戻れば一致しない)。
          const table = surface.faceRanges[0]?.planarMoments;
          if (table === undefined) throw new Error('the cube surface has no planar moments');
          for (let at = 0; at < table.length; at++) table[at] += 1e-10;
          const marked = buildSolidBodyMesh(oc, 'marked', solid.shape, {}, [], true, undefined, undefined, surface);
          expect(marked.faces).toHaveLength(CUBE_FACES.length);
          for (const [index, face] of marked.faces.entries()) {
            expect(face.area).toBe(table[index * 4]);
            for (const axis of [0, 1, 2]) expect(face.centroid[axis]).toBe(table[index * 4 + 1 + axis]);
          }
        } finally {
          solid.delete();
        }
      }
    } finally {
      debug.mockRestore();
    }
  });

  // 期待の体積: 立方体は 10 の 3 乗、斜めの三角柱は底面積 24 × 高さ 10(上面を横へずらしても変わらない)。
  it.each([
    ['多角形の平面だけの面', CUBE_VERTICES, CUBE_FACES, 1000, [6, 12, 8]],
    ['平面探しへ戻る面を含む', LIFTED_CUBE_VERTICES, CUBE_FACES, 1000, [6, 12, 8]],
    ['原点から離れた立方体', MOVED_CUBE_VERTICES, CUBE_FACES, 1000, [6, 12, 8]],
    ['斜めの面を持つ、原点から離れた三角柱', OBLIQUE_PRISM_VERTICES, OBLIQUE_PRISM_FACES, 240, [5, 9, 6]],
  ] as const)('展開金網の面を1回の巡りで確かめても、体積・面・辺・頂点・表示の網は従来の読み方と同じ（%s）', async (_, vertices, faces, volume, counts) => {
    const proven = await makeExpandedMetalBoundary(oc, { vertices, faces }, () => false, true);
    const native = await makeExpandedMetalBoundary(oc, { vertices, faces }, () => false);
    if (proven === null || native === null) throw new Error('the cube boundary was cancelled');
    try {
      expect(proven.volume).toBeCloseTo(volume, 5);
      expect(proven.volume).toBeCloseTo(native.volume, 8);
      expect(proven.linearExpandedBoundary).toBe(true);
      expect(isValidShape(oc, proven.shape)).toBe(true);
      expect(measureVolume(oc, proven.shape)).toBeCloseTo(proven.volume, 8);
      const surface = proven.prepareSurface();
      const expected = native.prepareSurface();
      if (surface === undefined || expected === undefined) throw new Error('the cube surface was not recovered');
      expect(surface.positions).toEqual(expected.positions);
      expect(surface.normals).toEqual(expected.normals);
      expect(surface.indices).toEqual(expected.indices);
      const body = buildSolidBodyMesh(oc, 'proven', proven.shape, {}, [], true, undefined, undefined, surface);
      expect([body.faces.length, body.edges.length, body.vertices.length]).toEqual(counts);
    } finally {
      proven.delete();
      native.delete();
    }
  });

  it('展開金網の面を確かめられない時は従来の確かめと積分へ戻り、面が欠けた境界は断る', async () => {
    const provenCounts: unknown[] = [];
    const debug = vi.spyOn(console, 'debug').mockImplementation((_prefix: unknown, body: unknown) => {
      if (typeof body !== 'string') return;
      const line: unknown = JSON.parse(body);
      if (phaseField(line, 'phase') === 'construction') provenCounts.push(phaseField(line, 'provenFaces'));
    });
    const build = async (): Promise<number> => {
      const solid = await makeExpandedMetalBoundary(oc, { vertices: CUBE_VERTICES, faces: CUBE_FACES }, () => false, true);
      if (solid === null) throw new Error('the cube boundary was cancelled');
      try {
        expect(solid.linearExpandedBoundary).toBe(true);
        return solid.volume;
      } finally {
        solid.delete();
      }
    };
    try {
      const volume = await build();
      const outerWire = vi.spyOn(oc.BRepTools, 'OuterWire').mockImplementation(() => { throw new Error('unavailable'); });
      try {
        expect(await build()).toBeCloseTo(volume, 8);
      } finally {
        outerWire.mockRestore();
      }
      expect(provenCounts).toEqual([CUBE_FACES.length, 0]);
      await expect(makeExpandedMetalBoundary(oc, { vertices: CUBE_VERTICES, faces: CUBE_FACES.slice(1) }, () => false, true))
        .rejects.toThrow('エキスパンドメタルの立体境界を構成できません。');
    } finally {
      debug.mockRestore();
    }
  });
});
