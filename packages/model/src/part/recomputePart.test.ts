import { plainText } from '../failureText.js';
import { evaluateExpression, type ExpressionValue } from '@pointercad/expression';
import { createKernelApi, OCCT_LOAD_ERROR_NAME } from '@pointercad/kernel';
import { describe, expect, it, vi, type Mock } from 'vitest';

import {
  createDirectKernelBridge,
  createKernelHealth,
  toAppearanceMatches,
  toAppearanceQueries,
  toSolidOutcome,
  toSolidStepRequest,
  type AppearanceFaceRequest,
  type KernelBridge,
  type MeasureOutcome,
  type MeshLedgerOwner,
  type PartProgress,
  type SketchOffsetContour,
  type SketchOffsetResult,
  type SketchProjectionResult,
  type SketchTessellationOutcome,
  type ShapeExportOutcome,
  type ShapeImportOutcome,
  type PrintabilityOutcome,
  type SolidBody,
  type SolidRecomputeOutcome,
} from '../kernelBridge.js';
import {
  absoluteCoordinate,
  appendFeature,
  createPointFeature,
  DEFAULT_FACE_COLOR,
  nextFeatureId,
  nextFeatureName,
} from '../sketch/createSketchDocument.js';
import { createOffsetCache } from '../sketch/offsetMath.js';
import { createProjectionCache } from '../sketch/projectionMath.js';
import { DEFAULT_WORK_PLANE_ID } from '../sketch/planeMath.js';
import type {
  ResolvedCurve,
  SketchDocument,
  SketchFaceFeature,
  SketchFaceMesh,
  SketchFeature,
  SketchLineFeature,
} from '../sketch/types.js';
import type { SubShapeRef } from '../geometry/subShapeRef.js';
import {
  addSketch,
  appendSolid,
  createEmptyPartDocument,
  replaceSketch,
} from './createPartDocument.js';
import { appearanceOf, assignFaceAppearance } from '../appearance/documentAppearance.js';
import { DEFAULT_APPEARANCE } from '../appearance/materialPresets.js';
import { affectsShape } from './documentChange.js';
import { recomputePart, type PartRecomputeOptions } from './recomputePart.js';
import { createSubShapeCache } from './subShapeCache.js';
import { historyDependencies, recomputeHistoryDependencies } from './timelineOrder.js';
import { sketchProfileFeatureIds } from './solidSketchReferences.js';
import { resolvePart, type ResolvedSolidStep, type SubShapeQueryPlan } from './resolvePart.js';
import type {
  BooleanFeature,
  BooleanOperation,
  ExtrudeFeature,
  PartDocument,
  RevolveFeature,
  SewFeature,
  SketchFaceRef,
  SketchLineRef,
  SolidFeature,
} from './types.js';

/** テストの中で式を書くための補助。評価できない式はテストの誤りとして落とす。 */
function expr(source: string): ExpressionValue {
  const result = evaluateExpression(source);
  if (!result.ok) {
    throw new Error(`テストの式が評価できない: ${source}(${result.error.code})`);
  }
  return result.value;
}

// ---------------------------------------------------------------------------
// 偽のカーネル(OCCT は読み込まない)
// ---------------------------------------------------------------------------

const EMPTY_SKETCH_OUTCOME: SketchTessellationOutcome = { mesh: { faces: [] }, failures: [] };

const EMPTY_SOLID_OUTCOME: SolidRecomputeOutcome = {
  bodies: [],
  failures: [],
  cacheHits: 0,
  cancelled: false,
};

/** オフセットを頼まないときの戻り値(FR-321、P4 タスク15)。 */
const EMPTY_OFFSET_RESULT: SketchOffsetResult = { results: [], failures: [] };

/** 投影・交差を頼まないときの戻り値(FR-325、P4 タスク25)。 */
const EMPTY_PROJECTION_RESULT: SketchProjectionResult = { results: [], failures: [] };

/**
 * 測定(FR-1101、FR-1102、P5 タスク29)を頼まないときの戻り値。
 * このテストは `measure` を検査しないので、呼ばれたら分かるよう失敗にしておく。
 */
const UNCALLED_MEASURE_OUTCOME: MeasureOutcome = {
  kind: 'failed',
  message: 'このテストの偽のカーネルは measure を検査しません。',
};

/**
 * 書き出し・読み込み(FR-802、FR-803、P6 タスク32b)を頼まないときの戻り値。
 * 再計算はどちらも呼ばないので、呼ばれたら分かるよう失敗にしておく
 * (断りの形は書き出しと読み込みで同じ `kind: 'failed'` なので 1 つで足りる)。
 */
const UNCALLED_EXCHANGE_MESSAGE = 'このテストの偽のカーネルは書き出しと読み込みを検査しません。';

const UNCALLED_EXPORT_OUTCOME: ShapeExportOutcome = {
  kind: 'failed',
  message: UNCALLED_EXCHANGE_MESSAGE,
};

const UNCALLED_IMPORT_OUTCOME: ShapeImportOutcome = {
  kind: 'failed',
  message: UNCALLED_EXCHANGE_MESSAGE,
};

/**
 * 3D プリントの点検(FR-815、P6 タスク46)も再計算からは頼まない。
 * 呼ばれたら分かるよう失敗にしておく(書き出し・読み込みと同じ扱い)。
 */
const UNCALLED_PRINTABILITY_OUTCOME: PrintabilityOutcome = {
  kind: 'failed',
  message: 'このテストの偽のカーネルは 3D プリントの点検を検査しません。',
};

/**
 * 偽のカーネル。OCCT は読み込まない(実物は kernel 側の Node テストで確かめてある)。
 * async を使わないのは、await の無い async 関数を書かないため(計画書 §4)。
 */
function fakeBridge(overrides: Partial<KernelBridge> = {}): KernelBridge {
  return {
    tessellateSketchFaces: () => Promise.resolve(EMPTY_SKETCH_OUTCOME),
    recomputeSolids: () => Promise.resolve(EMPTY_SOLID_OUTCOME),
    offsetSketchCurves: () => Promise.resolve(EMPTY_OFFSET_RESULT),
    projectSketchCurves: () => Promise.resolve(EMPTY_PROJECTION_RESULT),
    sectionSketchCurves: () => Promise.resolve(EMPTY_PROJECTION_RESULT),
    measure: () => Promise.resolve(UNCALLED_MEASURE_OUTCOME),
    // 再計算は書き出し・読み込みを呼ばない(どちらも別の口。P6 タスク32b)。
    exportShapes: () => Promise.resolve(UNCALLED_EXPORT_OUTCOME),
    importShape: () => Promise.resolve(UNCALLED_IMPORT_OUTCOME),
    inspectPrintability: () => Promise.resolve(UNCALLED_PRINTABILITY_OUTCOME),
    dispose: () => undefined,
    ...overrides,
  };
}

describe('最終巡回の通知(P7 11a)', () => {
  it.each(['missing-worker', 'worker-error'] as const)('数学計算部が%sなら保存キャッシュをカーネルへ送らない', async mode => {
    const source = createEmptyPartDocument();
    const value: ExpressionValue = { source: '2', value: 999, display: '999', mathDefinition: {
      format: 'pointercad-math/1', source: '2', inputNotation: 'text', angleUnit: 'degree', expression: { kind: 'number', decimal: '2' },
    } };
    const document: PartDocument = { ...source, parameters: [{ name: 'A', mathId: 'A', value, unit: 'mm', description: '' }] };
    const recomputeSolids = vi.fn(() => Promise.resolve(EMPTY_SOLID_OUTCOME));
    const tessellateSketchFaces = vi.fn(() => Promise.resolve(EMPTY_SKETCH_OUTCOME));
    const onResolved = vi.fn<NonNullable<PartRecomputeOptions['onResolved']>>();
    const math: PartRecomputeOptions['math'] = mode === 'missing-worker' ? undefined : {
      identity: { documentId: document.id, documentVersion: 1 }, isCurrent: () => true,
      client: { evaluate: request => Promise.resolve({ status: 'worker-error', identity: request.identity }) },
    };
    const result = await recomputePart(document, fakeBridge({ recomputeSolids, tessellateSketchFaces }), { math, onResolved });
    expect(result.cancelled).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.bodies).toEqual([]);
    expect(recomputeSolids).not.toHaveBeenCalled();
    expect(tessellateSketchFaces).not.toHaveBeenCalled();
    expect(onResolved).not.toHaveBeenCalled();
  });
  it('完了時に 1 回だけ通知し、最終スケッチと同じ参照を渡す', async () => {
    const { document } = oneExtrude();
    const onResolved = vi.fn<NonNullable<PartRecomputeOptions['onResolved']>>();
    const result = await recomputePart(document, fakeBridge(), { onResolved });
    expect(result.cancelled).toBe(false);
    expect(onResolved).toHaveBeenCalledTimes(1);
    const resolved = onResolved.mock.calls[0][0];
    expect(resolved.steps).toHaveLength(1);
    expect(resolved.sketches[0].resolved).toBe(result.sketches[0].resolved);
  });

  it('ソリッドの計算中に取り消されたら通知しない', async () => {
    const { document } = oneExtrude();
    let cancelled = false;
    const onResolved = vi.fn<NonNullable<PartRecomputeOptions['onResolved']>>();
    const result = await recomputePart(document, fakeBridge({
      recomputeSolids: () => {
        cancelled = true;
        return Promise.resolve(EMPTY_SOLID_OUTCOME);
      },
    }), { onResolved, shouldCancel: () => cancelled });
    expect(result.cancelled).toBe(true);
    expect(onResolved).not.toHaveBeenCalled();
  });

  it('スケッチの最終処理中の取消でも通知しない', async () => {
    let cancelled = false;
    const onResolved = vi.fn<NonNullable<PartRecomputeOptions['onResolved']>>();
    const result = await recomputePart(createFixture().document, fakeBridge({
      tessellateSketchFaces: () => {
        cancelled = true;
        return Promise.resolve(EMPTY_SKETCH_OUTCOME);
      },
    }), { onResolved, shouldCancel: () => cancelled });
    expect(result.cancelled).toBe(true);
    expect(onResolved).not.toHaveBeenCalled();
  });
});

/** ソリッドの依頼を記録する偽の口。呼ばれた回数と引数をそのまま覚える。 */
function recordSolids(
  outcome: SolidRecomputeOutcome = EMPTY_SOLID_OUTCOME,
): Mock<KernelBridge['recomputeSolids']> {
  return vi.fn<KernelBridge['recomputeSolids']>(() => Promise.resolve(outcome));
}

function faceMesh(featureId: string): SketchFaceMesh {
  return {
    featureId,
    color: DEFAULT_FACE_COLOR,
    positions: new Float32Array([0, 0, 0, 40, 0, 0, 40, 30, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    indices: new Uint32Array([0, 1, 2]),
    triangleCount: 1,
    boundaryPositions: new Float32Array([0, 0, 0, 40, 0, 0]),
  };
}

function solidBody(featureId: string, volume = 12000): SolidBody {
  return {
    featureId,
    mesh: {
      positions: new Float32Array([0, 0, 0, 40, 0, 0, 40, 30, 0]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
      indices: new Uint32Array([0, 1, 2]),
      edgePositions: new Float32Array([0, 0, 0, 40, 0, 0]),
      triangleCount: 1,
    },
    volume,
    isValid: true,
    // P3 タスク17 で SolidBody に必須で足された欄。ここでは中身を使わない検査ばかりなので
    // 空配列で埋める(kernelBody と同じ考え方)。
    faces: [],
    edges: [],
    vertices: [],
    threadMarks: [],
  };
}

/**
 * kernel が返すボディ 1 つ(@pointercad/kernel の SolidBodyMesh と同じ形)。
 * 型の名前を model のテストへ持ち込まないよう、構造だけで書く。
 *
 * faces / edges / vertices / threadMarks は P3 タスク10 で SolidBodyMesh へ足された欄
 * (計画書 §2.8)。ここでは中身を使わない検査ばかりなので空配列で埋めておく。
 * 中身のある一覧が SolidBody へそのまま写ることは、この関数を使わない
 * 「faces / edges / vertices / threadMarks を model の言葉へそのまま写す」検査(タスク17)で
 * 個別に固定する。
 */
function kernelBody(
  id: string,
  volume: number,
  triangleCount = 12,
  // P5 タスク3 で SolidBodyMesh へ足された欄(表面積と形の種類)。
  // 表面積は「求めたときだけ測る」ので既定では入れず、詰め替えの検査だけが明示的に渡す。
  extra: { readonly area?: number; readonly bodyKind?: 'solid' | 'shell' } = {},
) {
  return {
    ...extra,
    // 形の種類は §0.a-0.77(タスク42b)で SolidBodyMesh の必須の欄になったので、
    // 見本のカーネルも必ず入れる。指定が無いときは閉じた立体(= hasSolid が真)とみなす。
    bodyKind: extra.bodyKind ?? 'solid',
    id,
    positions: new Float32Array([0, 0, 0, 40, 0, 0, 40, 30, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    indices: new Uint32Array([0, 1, 2]),
    edgePositions: new Float32Array([0, 0, 0, 40, 0, 0]),
    triangleCount,
    faceCount: 6,
    edgeCount: 12,
    volume,
    faces: [],
    edges: [],
    vertices: [],
    threadMarks: [],
  };
}

// ---------------------------------------------------------------------------
// 検査の土台
// ---------------------------------------------------------------------------

function addPoints(
  sketch: SketchDocument,
  coordinates: readonly (readonly [number, number, number])[],
): { sketch: SketchDocument; pointIds: readonly string[] } {
  let current = sketch;
  const pointIds: string[] = [];
  for (const [x, y, z] of coordinates) {
    const point = createPointFeature(current, absoluteCoordinate(x, y, z));
    current = appendFeature(current, point);
    pointIds.push(point.id);
  }
  return { sketch: current, pointIds };
}

function addFace(
  sketch: SketchDocument,
  pointIds: readonly string[],
): { sketch: SketchDocument; faceId: string } {
  const face: SketchFaceFeature = {
    id: nextFeatureId(sketch, 'face'),
    name: nextFeatureName(sketch, 'face'),
    planeId: DEFAULT_WORK_PLANE_ID,
    kind: 'face',
    boundary: pointIds.map((featureId) => ({ featureId })),
    color: DEFAULT_FACE_COLOR,
  };
  return { sketch: appendFeature(sketch, face), faceId: face.id };
}

interface Fixture {
  readonly document: PartDocument;
  /** z = 0 の 40×30 の長方形。 */
  readonly faceA: SketchFaceRef;
  /** z = 10 の 40×30 の長方形。 */
  readonly faceB: SketchFaceRef;
  /** (1,2,3) から (4,6,3) への線分。回転軸に使う。 */
  readonly axisLine: SketchLineRef;
}

/** 1 本のスケッチに面 2 枚と線分 1 本を入れた部品。ソリッドはまだ無い。 */
function createFixture(): Fixture {
  const base = createEmptyPartDocument();
  const cornersA = addPoints(base.sketches[0], [
    [0, 0, 0],
    [40, 0, 0],
    [40, 30, 0],
    [0, 30, 0],
  ]);
  const faceA = addFace(cornersA.sketch, cornersA.pointIds);
  const cornersB = addPoints(faceA.sketch, [
    [0, 0, 10],
    [40, 0, 10],
    [40, 30, 10],
    [0, 30, 10],
  ]);
  const faceB = addFace(cornersB.sketch, cornersB.pointIds);
  const line: SketchLineFeature = {
    id: nextFeatureId(faceB.sketch, 'line'),
    name: nextFeatureName(faceB.sketch, 'line'),
    planeId: DEFAULT_WORK_PLANE_ID,
    kind: 'line',
    from: absoluteCoordinate(1, 2, 3),
    to: absoluteCoordinate(4, 6, 3),
    construction: false,
  };
  const sketch = appendFeature(faceB.sketch, line);
  return {
    document: replaceSketch(base, sketch),
    faceA: { sketchId: sketch.id, faceFeatureId: faceA.faceId },
    faceB: { sketchId: sketch.id, faceFeatureId: faceB.faceId },
    axisLine: { sketchId: sketch.id, lineFeatureId: line.id },
  };
}

/** 境界の点が実在しない面を 1 枚足す。スケッチ側の解決が missingBase で失敗する。 */
function withBrokenFace(document: PartDocument): PartDocument {
  const sketch = document.sketches[0];
  const broken = addFace(sketch, ['point-404']);
  return replaceSketch(document, broken.sketch);
}

function extrudeFeature(
  id: string,
  profile: SketchFaceRef,
  options: { readonly distance?: string; readonly name?: string } = {},
): ExtrudeFeature {
  return {
    id,
    name: options.name ?? id,
    suppressed: false,
    kind: 'extrude',
    profile,
    distance: expr(options.distance ?? '10'),
    reversed: false,
    symmetric: false,
  };
}

function revolveFeature(id: string, profile: SketchFaceRef, axis: SketchLineRef): RevolveFeature {
  return {
    id,
    name: id,
    suppressed: false,
    kind: 'revolve',
    profile,
    axis: { kind: 'line', line: axis },
    angle: expr('180'),
    reversed: false,
  };
}

function sewFeature(id: string, faces: readonly SketchFaceRef[]): SewFeature {
  return { id, name: id, suppressed: false, kind: 'sew', faces, tolerance: expr('0.01') };
}

function booleanFeature(
  id: string,
  operation: BooleanOperation,
  targetFeatureId: string,
  toolFeatureId: string,
): BooleanFeature {
  return { id, name: id, suppressed: false, kind: 'boolean', operation, targetFeatureId, toolFeatureId };
}

function withSolids(document: PartDocument, ...solids: readonly SolidFeature[]): PartDocument {
  return solids.reduce((current, solid) => appendSolid(current, solid), document);
}

/** 押し出し 1 段だけを持つ部品と、その段の解決結果。 */
function oneExtrude(): { document: PartDocument; step: ResolvedSolidStep } {
  const fixture = createFixture();
  const document = withSolids(
    fixture.document,
    extrudeFeature('extrude-1', fixture.faceA, { name: '押し出し1' }),
  );
  return { document, step: resolvePart(document).steps[0] };
}

// ---------------------------------------------------------------------------
// 再計算の流れ
// ---------------------------------------------------------------------------

describe('部品の再計算(要件§6.3)', () => {
  it('空の部品ではカーネルを 1 回も呼ばない(NFR-PF-1)', async () => {
    const tessellateSketchFaces = vi.fn(() => Promise.resolve(EMPTY_SKETCH_OUTCOME));
    const recomputeSolids = recordSolids();
    const result = await recomputePart(
      createEmptyPartDocument(),
      fakeBridge({ tessellateSketchFaces, recomputeSolids }),
    );

    expect(tessellateSketchFaces).not.toHaveBeenCalled();
    expect(recomputeSolids).not.toHaveBeenCalled();
    expect(result.bodies).toEqual([]);
    expect(result.errors).toEqual([]);
    expect(result.cacheHits).toBe(0);
    expect(result.cancelled).toBe(false);
    expect(result.sketches).toHaveLength(1);
    expect(result.sketches[0].mesh).toBeNull();
  });

  it('面はあって段が無ければ、面だけ頼んでソリッドは頼まない', async () => {
    const tessellateSketchFaces = vi.fn(() => Promise.resolve(EMPTY_SKETCH_OUTCOME));
    const recomputeSolids = recordSolids();
    const { document } = createFixture();
    const result = await recomputePart(document, fakeBridge({ tessellateSketchFaces, recomputeSolids }));

    expect(tessellateSketchFaces).toHaveBeenCalledTimes(1);
    expect(recomputeSolids).not.toHaveBeenCalled();
    expect(result.bodies).toEqual([]);
    expect(result.errors).toEqual([]);
  });

  it('カーネルが返した面をスケッチごとに持ち帰る(FR-309)', async () => {
    const { document, faceA } = createFixture();
    const result = await recomputePart(
      document,
      fakeBridge({
        tessellateSketchFaces: () =>
          Promise.resolve({ mesh: { faces: [faceMesh(faceA.faceFeatureId)] }, failures: [] }),
      }),
    );

    expect(result.sketches).toHaveLength(1);
    expect(result.sketches[0].sketchId).toBe(document.sketches[0].id);
    expect(result.sketches[0].mesh?.faces).toHaveLength(1);
    expect(result.sketches[0].resolved.faces).toHaveLength(2);
  });

  it('段があれば 1 回だけ頼み、解決した段をそのまま渡す(FR-401)', async () => {
    const recomputeSolids = recordSolids();
    const { document, step } = oneExtrude();
    await recomputePart(document, fakeBridge({ recomputeSolids }));

    expect(recomputeSolids).toHaveBeenCalledTimes(1);
    const steps = recomputeSolids.mock.calls[0][0];
    expect(steps).toHaveLength(1);
    expect(steps[0].featureId).toBe('extrude-1');
    expect(steps[0].name).toBe('押し出し1');
    expect(steps[0].visible).toBe(true);
    // 鍵は resolvePart が決めたものをそのまま渡す(NFR-PF-3 のキャッシュがこの鍵で当たる)。
    expect(steps[0].key).toBe(step.key);
    expect(steps[0].plan).toEqual(step.plan);
  });

  /**
   * パラメータ表(FR-207)の配線。**部品の再計算の経路で実際に効く**ことをここで固定する
   * (`reevaluateDocument` が P1 から一度も呼ばれていなかったのと同じ配線もれを防ぐため。
   * docs/報告記録.md 2026-09-04 21:05 の教訓、計画書 タスク3)。
   *
   * 距離の式 `板厚 * 2` は変数表が無ければ評価できず、保存値の 0 が残る。0 の押し出しは
   * `resolvePart` が断って段を作らないので、段が 1 つあって距離が 6 であることが
   * 「表の値が式へ配られた」ことの証明になる。
   */
  /** 距離が `板厚 * 2`(そのままでは評価できない)の押し出しと、板厚の値を持つ部品。 */
  function withThicknessParameter(thickness: string, savedDistance: number): PartDocument {
    const fixture = createFixture();
    const extrude: ExtrudeFeature = {
      ...extrudeFeature('extrude-1', fixture.faceA),
      distance: { source: '板厚 * 2', value: savedDistance, display: String(savedDistance) },
    };
    return {
      ...withSolids(fixture.document, extrude),
      parameters: [{ name: '板厚', value: expr(thickness), unit: 'mm', description: '' }],
    };
  }

  it('パラメータ表の値を全式へ配ってから解決する(FR-207、FR-502)', async () => {
    const recomputeSolids = recordSolids();
    await recomputePart(withThicknessParameter('3', 0), fakeBridge({ recomputeSolids }));

    const steps = recomputeSolids.mock.calls[0][0];
    expect(steps).toHaveLength(1);
    expect(steps[0].plan).toEqual(expect.objectContaining({ kind: 'extrude', distance: 6 }));
  });

  it('パラメータの値を変えると立体の寸法が追従する(板厚 3 → 5 で 6 → 10)', async () => {
    const recomputeSolids = recordSolids();
    await recomputePart(withThicknessParameter('5', 6), fakeBridge({ recomputeSolids }));

    const steps = recomputeSolids.mock.calls[0][0];
    expect(steps[0].plan).toEqual(expect.objectContaining({ kind: 'extrude', distance: 10 }));
  });

  it('段は履歴の順に並び、消費されたボディは visible が false になる(§0.a-0.5)', async () => {
    const recomputeSolids = recordSolids();
    const fixture = createFixture();
    const document = withSolids(
      fixture.document,
      extrudeFeature('extrude-1', fixture.faceA),
      extrudeFeature('extrude-2', fixture.faceB, { distance: '20' }),
      booleanFeature('subtract-1', 'subtract', 'extrude-1', 'extrude-2'),
    );
    await recomputePart(document, fakeBridge({ recomputeSolids }));

    const steps = recomputeSolids.mock.calls[0][0];
    expect(steps.map((step) => step.featureId)).toEqual(['extrude-1', 'extrude-2', 'subtract-1']);
    expect(steps.map((step) => step.visible)).toEqual([false, false, true]);
  });

  it('解決できなかった段はカーネルへ渡さず、理由を errors に入れる(FR-504)', async () => {
    const recomputeSolids = recordSolids();
    const fixture = createFixture();
    const document = withSolids(
      fixture.document,
      extrudeFeature('extrude-1', fixture.faceA, { distance: '0' }),
      extrudeFeature('extrude-2', fixture.faceB),
    );
    const result = await recomputePart(document, fakeBridge({ recomputeSolids }));

    const steps = recomputeSolids.mock.calls[0][0];
    expect(steps.map((step) => step.featureId)).toEqual(['extrude-2']);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].featureId).toBe('extrude-1');
    expect(result.errors[0].code).toBe('invalidValue');
  });

  it('成功したボディをそのまま返す(FR-401)', async () => {
    const { document } = oneExtrude();
    const result = await recomputePart(
      document,
      fakeBridge({
        recomputeSolids: () =>
          Promise.resolve({
            bodies: [solidBody('extrude-1')],
            failures: [],
            cacheHits: 3,
            cancelled: false,
          }),
      }),
    );

    expect(result.bodies).toHaveLength(1);
    expect(result.bodies[0].featureId).toBe('extrude-1');
    expect(result.bodies[0].volume).toBe(12000);
    expect(result.cacheHits).toBe(3);
    expect(result.errors).toEqual([]);
  });

  it('段ごとの失敗を kernelFailed として理由つきで返す(FR-504)', async () => {
    const fixture = createFixture();
    const document = withSolids(
      fixture.document,
      extrudeFeature('extrude-1', fixture.faceA),
      extrudeFeature('extrude-2', fixture.faceB),
    );
    const result = await recomputePart(
      document,
      fakeBridge({
        recomputeSolids: () =>
          Promise.resolve({
            bodies: [solidBody('extrude-2')],
            failures: [{ featureId: 'extrude-1', message: '押し出しても厚みが出ませんでした。' }],
            cacheHits: 0,
            cancelled: false,
          }),
      }),
    );

    // 1 段失敗しても残りのボディは残る(止めずに警告する、NFR-RE-1)。
    expect(result.bodies).toHaveLength(1);
    expect(result.errors).toEqual([
      {
        featureId: 'extrude-1',
        code: 'kernelFailed',
        text: plainText('押し出しても厚みが出ませんでした。'),
      },
    ]);
  });

  it('ソリッドの呼び出しごと失敗しても例外にせず、全段を kernelFailed にする(FR-504)', async () => {
    const fixture = createFixture();
    const document = withSolids(
      fixture.document,
      extrudeFeature('extrude-1', fixture.faceA),
      extrudeFeature('extrude-2', fixture.faceB),
    );
    const result = await recomputePart(
      document,
      fakeBridge({ recomputeSolids: () => Promise.reject(new Error('Worker が落ちました')) }),
    );

    expect(result.bodies).toEqual([]);
    expect(result.errors).toHaveLength(2);
    expect(result.errors.map((error) => error.featureId)).toEqual(['extrude-1', 'extrude-2']);
    expect(result.errors[0].code).toBe('kernelFailed');
    expect(result.errors[0].text).toEqual({ key: 'partError.solidInvocation.occtLoad',
      parameters: { reason: 'Worker が落ちました', retried: '' } });
  });

  it('Worker の例外の種類が素の Error でなければ、種類と文の両方を失敗の文に残し、頼み直さない(FR-504)', async () => {
    const fixture = createFixture();
    const document = withSolids(fixture.document, extrudeFeature('extrude-1', fixture.faceA));
    const recomputeSolids = vi.fn(() => Promise.reject(new RangeError('unreachable')));
    const result = await recomputePart(document, fakeBridge({ recomputeSolids }), { generation: 3 });

    expect(recomputeSolids).toHaveBeenCalledTimes(1);
    expect(result.cancelled).toBe(false);
    expect(result.errors.map((error) => error.text)).toEqual([{ key: 'partError.solidInvocation.occtLoad',
      parameters: { reason: 'RangeError: unreachable', retried: '' } }]);
  });

  it('実物の窓口が OCCT を読み込めなければ同じ世代で 1 回だけ頼み直し、理由と頼み直した事実を失敗の文に残す(NFR-RE-1)', async () => {
    const fixture = createFixture();
    const document = withSolids(fixture.document, extrudeFeature('extrude-1', fixture.faceA));
    // 面の作成(tessellateSketch)も同じ窓口で読み込みに失敗するが、頼み直すのは立体の再計算だけ。
    const direct = createDirectKernelBridge(createKernelApi(() => Promise.reject(new TypeError('fetch failed'))));
    const generations: (number | undefined)[] = [];
    const bridge: KernelBridge = { ...direct, recomputeSolids: (steps, options) => {
      generations.push(options?.generation);
      return direct.recomputeSolids(steps, options);
    } };
    const result = await recomputePart(document, bridge, { generation: 7 });

    expect(generations).toEqual([7, 7]);
    expect(result.cancelled).toBe(false);
    expect(result.bodies).toEqual([]);
    expect(result.errors.filter((error) => error.featureId === 'extrude-1').map(({ code, text }) => [code, text])).toEqual([['kernelFailed',
      { key: 'partError.solidInvocation.occtLoad', parameters: { reason: '形の計算の機能を読み込めませんでした: TypeError: fetch failed', retried: { key: 'partError.solidInvocation.occtRetried', parameters: {} } } }]]);
  });

  it('OCCT の読み込みの失敗でも取消の後なら頼み直さない', async () => {
    const fixture = createFixture();
    const document = withSolids(fixture.document, extrudeFeature('extrude-1', fixture.faceA));
    let cancelled = false;
    const recomputeSolids = vi.fn(() => {
      cancelled = true;
      return Promise.reject(Object.assign(new Error('形の計算の機能を読み込めませんでした: TypeError: fetch failed'), { name: OCCT_LOAD_ERROR_NAME }));
    });
    const result = await recomputePart(document, fakeBridge({ recomputeSolids }), { shouldCancel: () => cancelled });

    expect(recomputeSolids).toHaveBeenCalledTimes(1);
    expect(result.cancelled).toBe(true);
  });

  it('スケッチの解決の失敗とカーネルの失敗を errors へ集める(FR-504)', async () => {
    const fixture = createFixture();
    const document = withSolids(
      withBrokenFace(fixture.document),
      extrudeFeature('extrude-1', fixture.faceA),
    );
    const result = await recomputePart(
      document,
      fakeBridge({
        tessellateSketchFaces: () =>
          Promise.resolve({
            mesh: { faces: [] },
            failures: [{ featureId: fixture.faceA.faceFeatureId, message: '面が閉じていません' }],
          }),
      }),
    );

    // 上流(スケッチ)から下流(ソリッド)の順に並べる。
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0].code).toBe('missingBase');
    expect(result.errors[1]).toEqual({
      featureId: fixture.faceA.faceFeatureId,
      code: 'kernelFailed',
      text: { key: 'partError.sketchKernel.face', parameters: { reason: plainText('面が閉じていません') } },
    });
  });

  it('面の呼び出しごと失敗しても例外にせず、頼んだ面すべてを kernelFailed にする', async () => {
    const { document, faceA, faceB } = createFixture();
    const result = await recomputePart(
      document,
      fakeBridge({ tessellateSketchFaces: () => Promise.reject(new Error('Worker が落ちました')) }),
    );

    expect(result.sketches[0].mesh).toBeNull();
    expect(result.errors.map((error) => error.featureId)).toEqual([
      faceA.faceFeatureId,
      faceB.faceFeatureId,
    ]);
    expect(result.errors.map(({ text }) => text)).toEqual(Array.from({ length: 2 }, () => ({ key: 'assembly.error.internal', parameters: {} })));
  });

  it('進捗をそのまま呼び出し側へ伝える(NFR-PF-4)', async () => {
    const received: PartProgress[] = [];
    const { document } = oneExtrude();
    await recomputePart(
      document,
      fakeBridge({
        // 段を始める前に 1 回ずつ知らせる、という kernel の約束をここで真似る。
        recomputeSolids: (steps, options) => {
          steps.forEach((step, index) => {
            options?.onProgress?.({
              featureId: step.featureId,
              index,
              total: steps.length,
              label: step.name,
            });
          });
          return Promise.resolve(EMPTY_SOLID_OUTCOME);
        },
      }),
      { onProgress: (progress) => received.push(progress) },
    );

    expect(received).toEqual([{ featureId: 'extrude-1', index: 0, total: 1, label: '押し出し1' }]);
  });

  it('中止を尋ねる口をそのまま橋へ渡す(NFR-PF-4)', async () => {
    const recomputeSolids = recordSolids();
    const shouldCancel = (): boolean => false;
    const { document } = oneExtrude();
    await recomputePart(document, fakeBridge({ recomputeSolids }), { shouldCancel });

    expect(recomputeSolids.mock.calls[0][1]?.shouldCancel).toBe(shouldCancel);
  });

  it('初回から取消なら橋を呼ばず、途中の結果を返さない(NFR-PF-4)', async () => {
    const recomputeSolids = recordSolids();
    const tessellateSketchFaces = vi.fn<KernelBridge['tessellateSketchFaces']>();
    const { document } = oneExtrude();
    const result = await recomputePart(document, fakeBridge({
      recomputeSolids, tessellateSketchFaces,
    }), { shouldCancel: () => true, generation: 8 });

    expect(recomputeSolids).not.toHaveBeenCalled();
    expect(tessellateSketchFaces).not.toHaveBeenCalled();
    expect(result).toEqual({
      sketches: [], bodies: [], errors: [], cacheHits: 0,
      cancelled: true, generation: 8, appearanceMatches: [],
    });
  });

  it('打ち切られたことを結果に写す(NFR-PF-4)', async () => {
    const { document } = oneExtrude();
    const result = await recomputePart(
      document,
      fakeBridge({
        recomputeSolids: () =>
          Promise.resolve({ bodies: [], failures: [], cacheHits: 0, cancelled: true }),
      }),
    );

    expect(result.cancelled).toBe(true);
    expect(result.bodies).toEqual([]);
  });

  it('世代番号を橋へ渡し、結果にも入れる(古い応答を捨てられるようにする)', async () => {
    const recomputeSolids = recordSolids();
    const { document } = oneExtrude();
    const result = await recomputePart(document, fakeBridge({ recomputeSolids }), { generation: 7 });

    expect(recomputeSolids.mock.calls[0][1]?.generation).toBe(7);
    expect(result.generation).toBe(7);
  });

  it('世代番号を省いたら 0 になる', async () => {
    const { document } = oneExtrude();
    const result = await recomputePart(document, fakeBridge());

    expect(result.generation).toBe(0);
  });

  it(
    'measureAreas を省くと橋へは false を渡す' +
      '(P5 仕上げ (i)、§0.a-0.67「穴 20 個の性能の余裕を削らない」)',
    async () => {
      const recomputeSolids = recordSolids();
      const { document } = oneExtrude();
      await recomputePart(document, fakeBridge({ recomputeSolids }));

      expect(recomputeSolids.mock.calls[0][1]?.measureAreas).toBe(false);
    },
  );

  it('measureAreas: true を渡すと、そのまま橋へ渡る', async () => {
    const recomputeSolids = recordSolids();
    const { document } = oneExtrude();
    await recomputePart(document, fakeBridge({ recomputeSolids }), { measureAreas: true });

    expect(recomputeSolids.mock.calls[0][1]?.measureAreas).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// カーネルへの詰め替え(kernelBridge.ts)
// ---------------------------------------------------------------------------

describe('段の詰め替え', () => {
  it('押し出しの欄をそのまま渡す(FR-401)', () => {
    const { step } = oneExtrude();
    const request = toSolidStepRequest(step);

    expect(request.id).toBe('extrude-1');
    expect(request.label).toBe('押し出し1');
    expect(request.key).toBe(step.key);
    expect(request.visible).toBe(true);
    expect(request.step).toEqual({
      kind: 'extrude',
      // 4 点の面は 4 本の線分の閉ループになる。
      profile: [
        { kind: 'segment', from: [0, 0, 0], to: [40, 0, 0] },
        { kind: 'segment', from: [40, 0, 0], to: [40, 30, 0] },
        { kind: 'segment', from: [40, 30, 0], to: [0, 30, 0] },
        { kind: 'segment', from: [0, 30, 0], to: [0, 0, 0] },
      ],
      // z = 0 の面の法線は +Z(docs/報告記録.md 2026-09-03 08:23 の②で実測)。
      direction: [0, 0, 1],
      distance: 10,
    });
  });

  it('回転は軸と角(ラジアン)を渡す(FR-402)', () => {
    const fixture = createFixture();
    const document = withSolids(
      fixture.document,
      revolveFeature('revolve-1', fixture.faceA, fixture.axisLine),
    );
    const request = toSolidStepRequest(resolvePart(document).steps[0]);

    expect(request.step.kind).toBe('revolve');
    if (request.step.kind === 'revolve') {
      expect(request.step.axisOrigin).toEqual([1, 2, 3]);
      // (4,6,3) − (1,2,3) = (3,4,0)、長さ 5 なので単位ベクトルは (0.6, 0.8, 0)。
      // 3 × (1/5) は double では 0.6000000000000001 になる(2026-09-03 実測)ので、
      // 座標の比較は許容誤差つきで行う(rules/04-設計の規律.md「double + 明示的な許容誤差」)。
      expect(request.step.axisDirection[0]).toBeCloseTo(0.6, 12);
      expect(request.step.axisDirection[1]).toBeCloseTo(0.8, 12);
      expect(request.step.axisDirection[2]).toBe(0);
      expect(request.step.angle).toBeCloseTo(Math.PI, 12);
      expect(request.step.profile).toHaveLength(4);
    }
  });

  it('縫合は面ごとの閉ループと許容量を渡す(FR-403)', () => {
    const fixture = createFixture();
    const document = withSolids(fixture.document, sewFeature('sew-1', [fixture.faceA, fixture.faceB]));
    const request = toSolidStepRequest(resolvePart(document).steps[0]);

    expect(request.step.kind).toBe('sew');
    if (request.step.kind === 'sew') {
      if (!('profiles' in request.step)) throw new Error('平面の縫合には profiles が必要です。');
      expect(request.step.profiles).toHaveLength(2);
      expect(request.step.profiles[0]).toHaveLength(4);
      expect(request.step.tolerance).toBe(0.01);
    }
  });

  it('ブーリアンは上流の鍵をそのまま渡す(FR-404)', () => {
    const fixture = createFixture();
    const document = withSolids(
      fixture.document,
      extrudeFeature('extrude-1', fixture.faceA),
      extrudeFeature('extrude-2', fixture.faceB, { distance: '20' }),
      booleanFeature('union-1', 'union', 'extrude-1', 'extrude-2'),
    );
    const steps = resolvePart(document).steps;
    const request = toSolidStepRequest(steps[2]);

    expect(request.step).toEqual({
      kind: 'boolean',
      operation: 'union',
      targetKey: steps[0].key,
      toolKey: steps[1].key,
    });
    expect(request.visible).toBe(true);
  });

  it('円弧はラジアンのまま渡す(FR-203)', () => {
    const request = toSolidStepRequest({
      featureId: 'extrude-9',
      name: '押し出し9',
      key: 'key-9',
      visible: true,
      plan: {
        kind: 'extrude',
        profile: [
          {
            kind: 'arc',
            featureId: 'a1',
            center: [1, 2, 3],
            normal: [0, 0, 1],
            xAxis: [1, 0, 0],
            radius: 5,
            startAngle: 0,
            endAngle: Math.PI,
          },
        ],
        direction: [0, 0, 1],
        distance: 4,
      },
    });

    expect(request.step).toEqual({
      kind: 'extrude',
      profile: [
        {
          kind: 'arc',
          center: [1, 2, 3],
          normal: [0, 0, 1],
          xAxis: [1, 0, 0],
          radius: 5,
          startAngle: 0,
          endAngle: Math.PI,
        },
      ],
      direction: [0, 0, 1],
      distance: 4,
    });
  });

  // -------------------------------------------------------------------------
  // 加工フィーチャーの詰め替え(P3 計画書 §2.4.2、§2.8、タスク17)。
  // -------------------------------------------------------------------------

  /** 面の指紋(SubShapeQueryPlan)を1つ組み立てる。bodyFeatureId は kernel へ渡らない。 */
  function faceRef(index: number): SubShapeQueryPlan {
    return {
      bodyFeatureId: 'extrude-1',
      index,
      fingerprint: {
        kind: 'face',
        surfaceKind: 'plane',
        area: 1200,
        position: [20, 15, 10],
        axis: [0, 0, 1],
        radius: null,
      },
    };
  }

  /** 辺の指紋を1つ組み立てる。番号だけを変えて並びの検査に使う。 */
  function edgeRef(index: number): SubShapeQueryPlan {
    return {
      bodyFeatureId: 'extrude-1',
      index,
      fingerprint: {
        kind: 'edge',
        curveKind: 'line',
        length: 10,
        position: [0, 0, index],
        axis: [0, 0, 1],
        radius: null,
      },
    };
  }

  it('穴の欄を詰め替える。指紋は bodyFeatureId を落として kernel の形へ写る(FR-405)', () => {
    const request = toSolidStepRequest({
      featureId: 'hole-1',
      name: '穴1',
      key: 'key-hole-1',
      visible: true,
      plan: {
        kind: 'hole',
        targetKey: 'key-extrude-1',
        face: faceRef(3),
        centers: [
          [10, 10, 10],
          [30, 10, 10],
        ],
        diameter: 6,
        depth: 8,
        tiltAngle: 0.1,
        tiltAzimuth: 0.2,
        transforms: [],
      },
    });

    expect(request.step).toEqual({
      kind: 'hole',
      targetKey: 'key-extrude-1',
      face: {
        kind: 'face',
        index: 3,
        surfaceKind: 'plane',
        area: 1200,
        position: [20, 15, 10],
        axis: [0, 0, 1],
        radius: null,
      },
      centers: [
        [10, 10, 10],
        [30, 10, 10],
      ],
      diameter: 6,
      depth: 8,
      tiltAngle: 0.1,
      tiltAzimuth: 0.2,
      transforms: [],
    });
  });

  it('ねじ穴の段は、下穴の名前の材料を計画にある時だけ載せる(無ければ欄を作らない)', () => {
    const anchors = [{ sketchId: 'sketch-1', producer: { kind: 'point' as const, featureId: 'point-1' } }];
    const named = toSolidStepRequest({ featureId: 'threadHole-1', name: 'ねじ穴1', key: 'key-thread-1', visible: true,
      plan: { kind: 'thread', centerAnchors: anchors, placementRoles: [], targetKey: 'key-extrude-1', face: faceRef(3),
        centers: [[10, 10, 10]], drillDiameter: 4.917468, pitch: 1, depth: null, tiltAngle: 0, tiltAzimuth: 0,
        transforms: [], thread: null, mark: { majorDiameter: 6, length: 10 } } });
    expect(named.step).toMatchObject({ kind: 'thread', centerAnchors: anchors, placementRoles: [] });
    const plain = toSolidStepRequest({ featureId: 'threadHole-1', name: 'ねじ穴1', key: 'key-thread-1', visible: true,
      plan: { kind: 'thread', targetKey: 'key-extrude-1', face: faceRef(3), centers: [[10, 10, 10]],
        drillDiameter: 4.917468, pitch: 1, depth: null, tiltAngle: 0, tiltAzimuth: 0, transforms: [],
        thread: null, mark: { majorDiameter: 6, length: 10 } } });
    expect('centerAnchors' in plain.step).toBe(false);
    expect('placementRoles' in plain.step).toBe(false);
  });

  it('貫通穴は depth が null のまま渡る(§0.a-0.12)', () => {
    const request = toSolidStepRequest({
      featureId: 'hole-2',
      name: '穴2',
      key: 'key-hole-2',
      visible: true,
      plan: {
        kind: 'hole',
        targetKey: 'key-extrude-1',
        face: faceRef(0),
        centers: [[0, 0, 0]],
        diameter: 6,
        depth: null,
        tiltAngle: 0,
        tiltAzimuth: 0,
        transforms: [],
      },
    });

    expect(request.step.kind).toBe('hole');
    if (request.step.kind === 'hole') {
      expect(request.step.depth).toBeNull();
    }
  });

  it('ねじ穴は thread と mark をそのまま渡し、鍵専用の pitch は kernel へ渡らない(FR-406)', () => {
    const request = toSolidStepRequest({
      featureId: 'thread-1',
      name: 'ねじ穴1',
      key: 'key-thread-1',
      visible: true,
      plan: {
        kind: 'thread',
        targetKey: 'key-extrude-1',
        face: faceRef(3),
        centers: [[10, 10, 10]],
        drillDiameter: 4.917468,
        pitch: 1,
        depth: null,
        tiltAngle: 0,
        tiltAzimuth: 0,
        transforms: [],
        thread: { majorDiameter: 6, pitch: 1, length: 10 },
        mark: { majorDiameter: 6, length: 10 },
      },
    });

    expect(request.step).toEqual({
      kind: 'thread',
      targetKey: 'key-extrude-1',
      face: {
        kind: 'face',
        index: 3,
        surfaceKind: 'plane',
        area: 1200,
        position: [20, 15, 10],
        axis: [0, 0, 1],
        radius: null,
      },
      centers: [[10, 10, 10]],
      drillDiameter: 4.917468,
      depth: null,
      tiltAngle: 0,
      tiltAzimuth: 0,
      transforms: [],
      thread: { majorDiameter: 6, pitch: 1, length: 10 },
      mark: { majorDiameter: 6, length: 10 },
    });
    // model 側だけが持つ pitch(鍵の材料用、resolvePart.ts の注釈)は kernel の欄に無い。
    expect('pitch' in request.step).toBe(false);
  });

  it('簡略表示のねじ穴は thread が null のまま渡る(§0.a-0.15)', () => {
    const request = toSolidStepRequest({
      featureId: 'thread-2',
      name: 'ねじ穴2',
      key: 'key-thread-2',
      visible: true,
      plan: {
        kind: 'thread',
        targetKey: 'key-extrude-1',
        face: faceRef(0),
        centers: [[0, 0, 0]],
        drillDiameter: 4.917468,
        pitch: 1,
        depth: 10,
        tiltAngle: 0,
        tiltAzimuth: 0,
        transforms: [],
        thread: null,
        mark: { majorDiameter: 6, length: 10 },
      },
    });

    expect(request.step.kind).toBe('thread');
    if (request.step.kind === 'thread') {
      expect(request.step.thread).toBeNull();
      expect(request.step.mark).toEqual({ majorDiameter: 6, length: 10 });
    }
  });

  it('R面取りは targets の並びを保ったまま詰め替える(FR-407)', () => {
    const request = toSolidStepRequest({
      featureId: 'fillet-1',
      name: 'R面取り1',
      key: 'key-fillet-1',
      visible: true,
      plan: {
        kind: 'fillet',
        targetKey: 'key-extrude-1',
        targets: [edgeRef(5), edgeRef(2), edgeRef(9)],
        radius: 2,
      },
    });

    expect(request.step.kind).toBe('fillet');
    if (request.step.kind === 'fillet') {
      expect(request.step.targets.map((target) => target.index)).toEqual([5, 2, 9]);
      expect(request.step.targets[0]).toEqual({
        kind: 'edge',
        index: 5,
        curveKind: 'line',
        length: 10,
        position: [0, 0, 5],
        axis: [0, 0, 1],
        radius: null,
      });
      expect(request.step.radius).toBe(2);
    }
  });

  it('C面取りは size と swapReferenceFace をそのまま渡す(FR-408)', () => {
    const request = toSolidStepRequest({
      featureId: 'chamfer-1',
      name: 'C面取り1',
      key: 'key-chamfer-1',
      visible: true,
      plan: {
        kind: 'chamfer',
        targetKey: 'key-extrude-1',
        targets: [edgeRef(1), edgeRef(4)],
        size: { kind: 'twoDistances', distance1: 1, distance2: 2 },
        swapReferenceFace: true,
      },
    });

    expect(request.step.kind).toBe('chamfer');
    if (request.step.kind === 'chamfer') {
      expect(request.step.targets.map((target) => target.index)).toEqual([1, 4]);
      expect(request.step.size).toEqual({ kind: 'twoDistances', distance1: 1, distance2: 2 });
      expect(request.step.swapReferenceFace).toBe(true);
    }
  });

  it('ばねは対象を持たないので targetKey が無い(§0.36)', () => {
    const request = toSolidStepRequest({
      featureId: 'spring-1',
      name: 'ばね1',
      key: 'key-spring-1',
      visible: true,
      plan: {
        kind: 'spring',
        origin: [0, 0, 0],
        direction: [0, 0, 1],
        coilDiameter: 20,
        wireDiameter: 2,
        pitch: 5,
        turns: 4,
        handedness: 'right',
      },
    });

    expect(request.step).toEqual({
      kind: 'spring',
      origin: [0, 0, 0],
      direction: [0, 0, 1],
      coilDiameter: 20,
      wireDiameter: 2,
      pitch: 5,
      turns: 4,
      handedness: 'right',
    });
    expect('targetKey' in request.step).toBe(false);
  });
});

describe('結果の詰め替え', () => {
  const visibleStep: ResolvedSolidStep = {
    featureId: 'extrude-1',
    name: '押し出し1',
    key: 'key-1',
    visible: true,
    plan: { kind: 'extrude', profile: [], direction: [0, 0, 1], distance: 10 },
  };
  const hiddenStep: ResolvedSolidStep = { ...visibleStep, featureId: 'extrude-2', visible: false };

  it('ボディの欄を model の言葉へ詰め替える(FR-105)', () => {
    const outcome = toSolidOutcome([visibleStep], {
      bodies: [kernelBody('extrude-1', 12000)],
      failures: [],
      cacheHits: 2,
      cancelled: false,
    });

    expect(outcome.bodies).toHaveLength(1);
    expect(outcome.bodies[0].featureId).toBe('extrude-1');
    expect(outcome.bodies[0].volume).toBe(12000);
    expect(outcome.bodies[0].isValid).toBe(true);
    expect(outcome.bodies[0].mesh.triangleCount).toBe(12);
    expect(outcome.bodies[0].mesh.indices).toEqual(new Uint32Array([0, 1, 2]));
    expect(outcome.cacheHits).toBe(2);
    expect(outcome.failures).toEqual([]);
  });

  it('体積が 0 のボディは isValid が false になる', () => {
    const outcome = toSolidOutcome([visibleStep], {
      bodies: [kernelBody('extrude-1', 0)],
      failures: [],
      cacheHits: 0,
      cancelled: false,
    });

    expect(outcome.bodies[0].isValid).toBe(false);
  });

  it('faces / edges / vertices / threadMarks を model の言葉へそのまま写す(§2.8、タスク17)', () => {
    const outcome = toSolidOutcome([visibleStep], {
      bodies: [
        {
          id: 'extrude-1',
          positions: new Float32Array([0, 0, 0, 40, 0, 0, 40, 30, 0]),
          normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
          indices: new Uint32Array([0, 1, 2]),
          edgePositions: new Float32Array([0, 0, 0, 40, 0, 0]),
          triangleCount: 1,
          // SolidBody.faces / edges の長さは kernel の faceCount / edgeCount と必ず一致する
          // (計画書 §2.8)。ここでは長さ1の一覧を渡して一致を確かめる。
          faceCount: 1,
          edgeCount: 1,
          volume: 12000,
          // 形の種類は §0.a-0.77(タスク42b)で必須の欄になった。閉じた立体の見本なので 'solid'。
          bodyKind: 'solid',
          faces: [
            {
              index: 0,
              surfaceKind: 'plane',
              area: 1200,
              centroid: [20, 15, 10],
              axis: [0, 0, 1],
              radius: null,
              triangleOffset: 0,
              triangleCount: 1,
            },
          ],
          edges: [
            {
              index: 0,
              curveKind: 'line',
              length: 40,
              midpoint: [20, 0, 0],
              start: [0, 0, 0],
              end: [40, 0, 0],
              axis: [1, 0, 0],
              radius: null,
              segmentOffset: 0,
              segmentCount: 1,
            },
          ],
          vertices: [{ index: 0, position: [0, 0, 0] }],
          threadMarks: [{ origin: [0, 0, 0], direction: [0, 0, 1], majorDiameter: 6, length: 10 }],
        },
      ],
      failures: [],
      cacheHits: 0,
      cancelled: false,
    });

    const body = outcome.bodies[0];
    expect(body.faces).toEqual([
      {
        index: 0,
        surfaceKind: 'plane',
        area: 1200,
        centroid: [20, 15, 10],
        axis: [0, 0, 1],
        radius: null,
        triangleOffset: 0,
        triangleCount: 1,
      },
    ]);
    expect(body.edges).toEqual([
      {
        index: 0,
        curveKind: 'line',
        length: 40,
        midpoint: [20, 0, 0],
        start: [0, 0, 0],
        end: [40, 0, 0],
        axis: [1, 0, 0],
        radius: null,
        segmentOffset: 0,
        segmentCount: 1,
      },
    ]);
    expect(body.vertices).toEqual([{ index: 0, position: [0, 0, 0] }]);
    expect(body.threadMarks).toEqual([
      { origin: [0, 0, 0], direction: [0, 0, 1], majorDiameter: 6, length: 10 },
    ]);
    // SolidBody の一覧の長さが kernel の faceCount / edgeCount と一致する(計画書 §2.8)。
    expect(body.faces).toHaveLength(1);
    expect(body.edges).toHaveLength(1);
  });

  it('ねじの印が無ければ threadMarks は空配列のまま(§0.a-0.15)', () => {
    const outcome = toSolidOutcome([visibleStep], {
      bodies: [kernelBody('extrude-1', 12000)],
      failures: [],
      cacheHits: 0,
      cancelled: false,
    });

    expect(outcome.bodies[0].threadMarks).toEqual([]);
  });

  it('カーネルの失敗を featureId つきで持ち回る(FR-504)', () => {
    const outcome = toSolidOutcome([visibleStep], {
      bodies: [],
      failures: [{ id: 'extrude-1', message: '押し出しても厚みが出ませんでした。' }],
      cacheHits: 0,
      cancelled: false,
    });

    expect(outcome.failures).toEqual([
      { featureId: 'extrude-1', message: '押し出しても厚みが出ませんでした。' },
    ]);
  });

  it('画面に出すはずの段の結果が返らなければ、理由を補って失敗にする(FR-504)', () => {
    const outcome = toSolidOutcome([visibleStep], {
      bodies: [],
      failures: [],
      cacheHits: 0,
      cancelled: false,
    });

    expect(outcome.failures).toEqual([
      { featureId: 'extrude-1', message: 'missingBodyResult', text: { key: 'partError.solidKernel.missingBody', parameters: {} } },
    ]);
  });

  it('消費された段(visible が false)の結果が無くても失敗にしない(§0.a-0.5)', () => {
    const outcome = toSolidOutcome([hiddenStep], {
      bodies: [],
      failures: [],
      cacheHits: 0,
      cancelled: false,
    });

    expect(outcome.failures).toEqual([]);
  });

  it('打ち切られたときは、計算していない段を失敗にしない(NFR-PF-4)', () => {
    const outcome = toSolidOutcome([visibleStep], {
      bodies: [],
      failures: [],
      cacheHits: 0,
      cancelled: true,
    });

    expect(outcome.failures).toEqual([]);
    expect(outcome.cancelled).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Worker の健康状態(kernelBridge.ts の createKernelHealth、§2.9、§0.a-0.19)。
// Worker そのものは Node で起動できないので、判断のロジックだけを検査する
// (docs/報告記録.md 2026-09-02 14:50 の④「Worker の実動作は Node では確かめられない」)。
// ---------------------------------------------------------------------------

describe('createKernelHealth(Worker が壊れたかどうかの状態機械)', () => {
  it('初期状態は壊れていない', () => {
    expect(createKernelHealth().broken).toBe(false);
  });

  it('markBroken を呼ぶと broken が true になる', () => {
    const health = createKernelHealth();
    health.markBroken();
    expect(health.broken).toBe(true);
  });

  it('reset を呼ぶと broken が false に戻る(Worker を作り直したことにする)', () => {
    const health = createKernelHealth();
    health.markBroken();
    health.reset();
    expect(health.broken).toBe(false);
  });

  it('reset の後にもう一度 markBroken すれば再び壊れた状態になる', () => {
    const health = createKernelHealth();
    health.markBroken();
    health.reset();
    health.markBroken();
    expect(health.broken).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// missingSubShape への詰め替え(recomputePart.ts の solidKernelFailed、§0.a-0.5、§2.2.5)。
// ---------------------------------------------------------------------------

/** 橋が、計算部(Worker)が止まった時に返す理由の名と、画面の文の鍵と値。 */
const WORKER_BROKEN = { message: 'workerBroken', text: { key: 'partError.sketchKernel.workerBroken', parameters: {} } } as const;

describe('missingSubShape への詰め替え(加工するもとの面・辺が見つからない失敗)', () => {
  it('Worker の破損の文でも、橋の符号が無ければ kernelFailed のまま(0b-1b。文では見分けない)', async () => {
    const { document } = oneExtrude();
    const result = await recomputePart(document, fakeBridge({
      recomputeSolids: () => Promise.resolve({
        bodies: [], failures: [{ featureId: 'extrude-1', ...WORKER_BROKEN }], cacheHits: 0, cancelled: false,
      }),
    }));
    expect(result.errors).toEqual([{ featureId: 'extrude-1', code: 'kernelFailed', text: WORKER_BROKEN.text }]);
  });

  it('語尾が「選び直してください」の文でも、符号が無ければ kernelFailed のまま(0b-1。文では見分けない)', async () => {
    const { document } = oneExtrude();
    const message = '穴をあけるもとの面が見つかりません。形が大きく変わったため、選び直してください。';
    const result = await recomputePart(document, fakeBridge({
      recomputeSolids: () => Promise.resolve({ bodies: [], failures: [{ featureId: 'extrude-1', message }], cacheHits: 0, cancelled: false }),
    }));
    expect(result.errors).toEqual([{ featureId: 'extrude-1', code: 'kernelFailed', text: plainText(message) }]);
  });

  it('立体が残らない符号 nothingLeft は kernelFailed のままで、理由(reason)にしない', async () => {
    const { document } = oneExtrude();
    const message = '穴をあけたらソリッドが残りませんでした。径か深さを小さくしてください。';
    const result = await recomputePart(document, fakeBridge({
      recomputeSolids: () => Promise.resolve({
        bodies: [], failures: [{ featureId: 'extrude-1', message, code: 'nothingLeft' }], cacheHits: 0, cancelled: false,
      }),
    }));
    expect(result.errors).toEqual([{ featureId: 'extrude-1', code: 'kernelFailed', text: plainText(message) }]);
  });

  it('穴が「もとの面が見つかりません」で失敗したら missingSubShape に詰め替える', async () => {
    const { document } = oneExtrude();
    const result = await recomputePart(
      document,
      fakeBridge({
        recomputeSolids: () =>
          Promise.resolve({
            bodies: [],
            failures: [
              {
                featureId: 'extrude-1',
                code: 'missingSubShape',
                message:
                  '穴をあけるもとの面が見つかりません。形が大きく変わったため、選び直してください。',
              },
            ],
            cacheHits: 0,
            cancelled: false,
          }),
      }),
    );

    expect(result.errors).toEqual([
      {
        featureId: 'extrude-1',
        code: 'missingSubShape',
        text: plainText('穴をあけるもとの面が見つかりません。形が大きく変わったため、選び直してください。'),
      },
    ]);
  });

  it('R面取りが「もとの辺が見つかりません」で失敗したら missingSubShape に詰め替える', async () => {
    const { document } = oneExtrude();
    const result = await recomputePart(
      document,
      fakeBridge({
        recomputeSolids: () =>
          Promise.resolve({
            bodies: [],
            failures: [
              {
                featureId: 'extrude-1',
                code: 'missingSubShape',
                message:
                  '丸めるもとの辺が見つかりません。形が大きく変わったため、選び直してください。',
              },
            ],
            cacheHits: 0,
            cancelled: false,
          }),
      }),
    );

    expect(result.errors[0].code).toBe('missingSubShape');
  });

  it('C面取りが「もとの辺が見つかりません」で失敗したら missingSubShape に詰め替える', async () => {
    const { document } = oneExtrude();
    const result = await recomputePart(
      document,
      fakeBridge({
        recomputeSolids: () =>
          Promise.resolve({
            bodies: [],
            failures: [
              {
                featureId: 'extrude-1',
                code: 'missingSubShape',
                message:
                  '面を取るもとの辺が見つかりません。形が大きく変わったため、選び直してください。',
              },
            ],
            cacheHits: 0,
            cancelled: false,
          }),
      }),
    );

    expect(result.errors[0].code).toBe('missingSubShape');
  });

  it('「見つかりません」を含んでいても missingSubShape の言い回しでなければ kernelFailed のまま(誤判定防止)', async () => {
    const { document } = oneExtrude();
    const result = await recomputePart(
      document,
      fakeBridge({
        recomputeSolids: () =>
          Promise.resolve({
            bodies: [],
            failures: [
              { featureId: 'extrude-1', message: 'もとになるソリッドが見つかりませんでした。' },
            ],
            cacheHits: 0,
            cancelled: false,
          }),
      }),
    );

    expect(result.errors).toEqual([
      {
        featureId: 'extrude-1',
        code: 'kernelFailed',
        text: plainText('もとになるソリッドが見つかりませんでした。'),
      },
    ]);
  });

  it('Worker が壊れたときの橋の符号 workerBroken は、PartError の code にそのまま写す(0b-1b。前は §2.9 で kernelFailed のままだった)', async () => {
    const { document } = oneExtrude();
    const result = await recomputePart(
      document,
      fakeBridge({
        recomputeSolids: () =>
          Promise.resolve({
            bodies: [],
            failures: [{ featureId: 'extrude-1', ...WORKER_BROKEN, code: 'workerBroken' }],
            cacheHits: 0,
            cancelled: false,
          }),
      }),
    );

    expect(result.errors).toEqual([
      { featureId: 'extrude-1', code: 'workerBroken', text: WORKER_BROKEN.text },
    ]);
  });
});

/*
 * 穴・ねじ穴・R/C面取り・くり抜きは対象のボディを消費するので、参照元(押し出し1)は表示ボディに残らない。
 * 面・辺はkernelが指紋で選び直すため作図のaskedSubShapesにも入らない。それでも参照の修復が現在形状と
 * 照合できるよう、同じ再計算のhidden読取りで参照元を返す(正常な加工で「参照元の現在形状を取得
 * できません」と出た手戻りの回帰検査。種類ごとの選び方は recomputePart.ts の kernelReselectedReferences)。
 *
 * 返り値の契約(readReferenceBodies.ts の現物): 187行目が現在の失敗していない段の表示bodyを最初に置き、
 * 192行目がhiddenで読んだ参照元を後ろへ足し、217行目が読めなかったidを除く。したがって referenceBodies は
 * 「表示 machined ＋ hidden extrude-1」の 2 つで、hidden だけの配列ではない。
 */
describe('参照の修復が照合する加工の参照元(kernelが選び直す面・辺)', () => {
  const face: SubShapeRef = {
    bodyFeatureId: 'extrude-1',
    index: 3,
    fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1200, position: [20, 15, 10], axis: [0, 0, 1], radius: null },
  };
  const edge: SubShapeRef = {
    bodyFeatureId: 'extrude-1',
    index: 0,
    fingerprint: { kind: 'edge', curveKind: 'line', length: 40, position: [20, 0, 10], axis: [1, 0, 0], radius: null },
  };
  const otherEdge: SubShapeRef = {
    bodyFeatureId: 'extrude-1',
    index: 1,
    fingerprint: { kind: 'edge', curveKind: 'line', length: 30, position: [40, 15, 10], axis: [0, 1, 0], radius: null },
  };

  type MachiningKind = 'hole' | 'threadHole' | 'fillet' | 'chamfer' | 'shell' | 'transform';

  function machined(kind: MachiningKind, targets: readonly SubShapeRef[] = [edge]): PartDocument {
    const { document } = oneExtrude();
    const sketch = document.sketches[0];
    const point = sketch.features.find((feature) => feature.kind === 'point');
    if (point === undefined) {
      throw new Error('テストの前提が壊れている: 中心にする点がありません');
    }
    const centers = [{ sketchId: sketch.id, pointFeatureId: point.id }];
    const base = { id: 'machined', name: kind, suppressed: false, targetFeatureId: 'extrude-1' };
    const feature: SolidFeature =
      kind === 'hole'
        ? { ...base, kind, face, centers, diameter: expr('6'), depth: { kind: 'through' },
          tiltAngle: expr('0'), tiltAzimuth: expr('0') }
        : kind === 'threadHole'
          ? { ...base, kind, face, centers, designation: 'M6', series: 'coarse', pitch: expr('1'),
            drillDiameter: expr('6-1.0825317547305482'), threadLength: expr('1'), representation: 'simplified',
            depth: { kind: 'through' }, tiltAngle: expr('0'), tiltAzimuth: expr('0') }
          : kind === 'fillet'
            ? { ...base, kind, targets, radius: expr('1') }
            : kind === 'chamfer'
              ? { ...base, kind, targets, size: { kind: 'equal', distance: expr('2') }, swapReferenceFace: false }
              : kind === 'shell'
                ? { ...base, kind, openFaces: [face], thickness: expr('1'), outward: false }
                : { ...base, kind, translation: [expr('5'), expr('0'), expr('0')], rotationAxis: null, rotationAngle: expr('0') };
    return withSolids(document, feature);
  }

  /**
   * hidden読取りの返り値の配列(同一性)にだけ所有者を発行し、解放を記録する偽の台帳の口。
   * ReferenceMeshScope は 4 口(meshLedgerOwner・captureCurrentMeshLedger・currentMeshLedgerReceipt・
   * releaseReferenceMeshLease)がそろうときだけ current になる(readReferenceBodies.ts の constructor)。
   */
  function ledgerKernel(reply: SolidRecomputeOutcome) {
    const display = solidBody('machined');
    const owner: MeshLedgerOwner = {
      dispatchId: 'hidden-read-1', partId: 'part:current', generation: 5, kind: 'hidden',
      steps: [{ id: 'extrude-1', key: 'extrude-1-step' }],
    };
    const readCachedBodies = vi.fn<NonNullable<KernelBridge['readCachedBodies']>>(() => Promise.resolve(reply));
    const meshLedgerOwner = vi.fn<NonNullable<KernelBridge['meshLedgerOwner']>>((bodies) =>
      bodies === reply.bodies ? owner : null);
    const releaseReferenceMeshLease = vi.fn<NonNullable<KernelBridge['releaseReferenceMeshLease']>>(() =>
      Promise.resolve({ released: true }));
    const bridge = fakeBridge({
      recomputeSolids: () => Promise.resolve({ ...EMPTY_SOLID_OUTCOME, bodies: [display] }),
      readCachedBodies,
      meshLedgerOwner,
      releaseReferenceMeshLease,
      captureCurrentMeshLedger: (input) =>
        Promise.resolve({ status: 'unknown' as const, observationId: input.observationId, reason: 'recompute does not capture' }),
      currentMeshLedgerReceipt: () => false,
    });
    return { bridge, display, owner, readCachedBodies, meshLedgerOwner, releaseReferenceMeshLease };
  }

  it.each(['hole', 'threadHole', 'fillet', 'chamfer', 'shell'] as const)(
    '作図参照の無い%sでも、消費した参照元を同じ再計算のhidden読取りで1回だけ読み、表示bodyの後ろに返す',
    async (kind) => {
      const source = solidBody('extrude-1');
      const reply: SolidRecomputeOutcome = { ...EMPTY_SOLID_OUTCOME, bodies: [source], cacheHits: 1 };
      const kernel = ledgerKernel(reply);
      const result = await recomputePart(machined(kind), kernel.bridge, { generation: 5 });
      const scope = result.referenceMeshScope;
      try {
        expect(result.errors).toEqual([]);
        expect(result.bodies).toHaveLength(1);
        expect(result.bodies[0]).toBe(kernel.display);
        expect(result.bodies).not.toContain(source);
        expect(kernel.readCachedBodies.mock.calls.map((call) => call[1])).toEqual([['extrude-1']]);
        // 表示(readReferenceBodies.ts:187)が先、hiddenの参照元(:192)が後。重複も欠落も無い。
        expect(result.referenceBodies?.map((body) => body.featureId)).toEqual(['machined', 'extrude-1']);
        expect(result.referenceBodies?.[0]).toBe(kernel.display);
        expect(result.referenceBodies?.[1]).toBe(source);
        // 所有者は読取りの返り値の配列にだけ発行され、表示bodyは hidden の控えとして登録されない。
        expect(kernel.meshLedgerOwner).toHaveBeenCalledTimes(1);
        expect(kernel.meshLedgerOwner.mock.calls[0][0]).toBe(reply.bodies);
        if (scope === undefined) {
          throw new Error('同じ再計算の hidden 読取りの Scope が結果に渡っていません');
        }
        expect(scope.current).toBe(true);
        expect(scope.owners).toHaveLength(1);
        expect(scope.owners[0]).toBe(kernel.owner);
        expect(scope.referenceBodyCurrent(source)).toBe(true);
        expect(scope.referenceBodyCurrent(kernel.display)).toBe(false);
        expect(kernel.releaseReferenceMeshLease).not.toHaveBeenCalled();
      } finally {
        await scope?.close();
      }
      // 解放は結果の持ち主が閉じたときに 1 回だけ、発行された所有者に対して行う。
      expect(kernel.releaseReferenceMeshLease).toHaveBeenCalledTimes(1);
      expect(kernel.releaseReferenceMeshLease.mock.calls[0][0]).toBe(kernel.owner);
      expect(scope?.owners).toEqual([]);
      expect(scope?.referenceBodyCurrent(source)).toBe(false);
    },
  );

  it('同じ参照元の辺を2本参照しても、hidden読取りは1回で、参照元は1つだけ返す', async () => {
    const source = solidBody('extrude-1');
    const reply: SolidRecomputeOutcome = { ...EMPTY_SOLID_OUTCOME, bodies: [source], cacheHits: 1 };
    const kernel = ledgerKernel(reply);
    const result = await recomputePart(machined('fillet', [edge, otherEdge]), kernel.bridge, { generation: 5 });
    const scope = result.referenceMeshScope;
    try {
      expect(result.errors).toEqual([]);
      expect(kernel.readCachedBodies.mock.calls.map((call) => call[1])).toEqual([['extrude-1']]);
      expect(result.referenceBodies?.map((body) => body.featureId)).toEqual(['machined', 'extrude-1']);
      expect(result.referenceBodies?.[0]).toBe(kernel.display);
      expect(result.referenceBodies?.[1]).toBe(source);
      expect(scope?.owners).toEqual([kernel.owner]);
    } finally {
      await scope?.close();
    }
    expect(kernel.releaseReferenceMeshLease).toHaveBeenCalledTimes(1);
  });

  it('参照元の読取りに失敗したら、参照元を作らず表示bodyだけを返し、発行された所有者は閉じるときに解放する', async () => {
    const reply: SolidRecomputeOutcome = {
      ...EMPTY_SOLID_OUTCOME,
      bodies: [],
      failures: [{ featureId: 'extrude-1', message: '形状キャッシュから読めませんでした。' }],
    };
    const kernel = ledgerKernel(reply);
    const result = await recomputePart(machined('chamfer'), kernel.bridge, { generation: 5 });
    const scope = result.referenceMeshScope;
    try {
      expect(result.errors).toEqual([]);
      expect(kernel.readCachedBodies.mock.calls.map((call) => call[1])).toEqual([['extrude-1']]);
      expect(result.referenceBodies).toHaveLength(1);
      expect(result.referenceBodies?.[0]).toBe(kernel.display);
      expect(kernel.meshLedgerOwner.mock.calls.map((call) => call[0])).toEqual([reply.bodies]);
    } finally {
      await scope?.close();
    }
    expect(kernel.meshLedgerOwner.mock.results).toEqual([{ type: 'return', value: kernel.owner }]);
    expect(kernel.releaseReferenceMeshLease).toHaveBeenCalledTimes(1);
    expect(kernel.releaseReferenceMeshLease.mock.calls[0][0]).toBe(kernel.owner);
    expect(scope?.owners).toEqual([]);
  });

  it('面・辺を参照しない移動では、消費した参照元を読まない(全bodyを読まない)', async () => {
    const kernel = ledgerKernel({ ...EMPTY_SOLID_OUTCOME, bodies: [solidBody('extrude-1')] });
    const result = await recomputePart(machined('transform'), kernel.bridge, { generation: 5 });
    const scope = result.referenceMeshScope;
    try {
      expect(result.errors).toEqual([]);
      expect(kernel.readCachedBodies).not.toHaveBeenCalled();
      expect(kernel.meshLedgerOwner).not.toHaveBeenCalled();
      expect(result.referenceBodies).toHaveLength(1);
      expect(result.referenceBodies?.[0]).toBe(kernel.display);
      expect(scope?.owners).toEqual([]);
    } finally {
      await scope?.close();
    }
    expect(kernel.releaseReferenceMeshLease).not.toHaveBeenCalled();
  });
});

/*
 * オフセット(FR-321、タスク15・21)は resolvePart 単体では完結せず、`recomputePart` が
 * `resolvePart` → カーネルで形を作る → `resolvePart` をやり直す、の2段で埋める
 * (`recomputeSketch.ts` の同名の2段構成と同じ考え方)。resolvePart / recomputeSketch は
 * それぞれ単体の検査で固定済みなので、ここでは「部品全体を通したときに、この配線が
 * 実際に効くこと」だけを確かめる(統括の目視検査 2026-09-04 で見つかった配線もれの回帰検査)。
 */
describe('部品を通したオフセットの解決(FR-321、タスク21)', () => {
  const RECTANGLE: SketchFeature = {
    id: 'r1',
    name: '矩形1',
    planeId: DEFAULT_WORK_PLANE_ID,
    kind: 'rectangle',
    corner1: absoluteCoordinate(0, 0, 0),
    corner2: absoluteCoordinate(40, 30, 0),
    construction: false,
  };

  const OFFSET: SketchFeature = {
    id: 'of1',
    name: 'オフセット1',
    planeId: DEFAULT_WORK_PLANE_ID,
    kind: 'offset',
    source: [{ featureId: 'r1' }],
    distance: expr('5'),
    side: 'outside',
    corner: 'sharp',
    construction: false,
  };

  /** 50×40 の閉じた輪郭(40×30 を外へ 5、尖った角。recomputeSketch.test.ts と同じ形)。 */
  const OUTSIDE_RECTANGLE: SketchOffsetContour = {
    closed: true,
    curves: [
      { kind: 'segment', featureId: 'of1', from: [-5, -5, 0], to: [45, -5, 0] },
      { kind: 'segment', featureId: 'of1', from: [45, -5, 0], to: [45, 35, 0] },
      { kind: 'segment', featureId: 'of1', from: [45, 35, 0], to: [-5, 35, 0] },
      { kind: 'segment', featureId: 'of1', from: [-5, 35, 0], to: [-5, -5, 0] },
    ],
  };

  function partWithRectangleAndOffset(): PartDocument {
    const base = createEmptyPartDocument();
    const sketch = appendFeature(appendFeature(base.sketches[0], RECTANGLE), OFFSET);
    return replaceSketch(base, sketch);
  }

  it('resolvePart はカーネルを呼べないので pendingOffsets へ積んだままになる(回帰検査)', () => {
    const resolved = resolvePart(partWithRectangleAndOffset());
    expect(resolved.sketches[0].resolved.pendingOffsets).toHaveLength(1);
    expect(resolved.sketches[0].resolved.segments.filter((s) => s.featureId === 'of1')).toEqual([]);
  });

  it('recomputePart はカーネルへ頼んでオフセットの曲線を解決に差し込む', async () => {
    const offsetSketchCurves = vi.fn<KernelBridge['offsetSketchCurves']>(() =>
      Promise.resolve({ results: [{ featureId: 'of1', contours: [OUTSIDE_RECTANGLE] }], failures: [] }),
    );
    const result = await recomputePart(
      partWithRectangleAndOffset(),
      fakeBridge({ offsetSketchCurves }),
    );

    expect(offsetSketchCurves).toHaveBeenCalledTimes(1);
    expect(result.errors).toEqual([]);
    const resolvedSketch = result.sketches[0].resolved;
    expect(resolvedSketch.pendingOffsets).toEqual([]);
    expect(resolvedSketch.segments.filter((s) => s.featureId === 'of1')).toHaveLength(4);
  });

  it('オフセットの結果は面の境界にも使える(このタスクの完了条件)', async () => {
    const offsetSketchCurves = () =>
      Promise.resolve<SketchOffsetResult>({
        results: [{ featureId: 'of1', contours: [OUTSIDE_RECTANGLE] }],
        failures: [],
      });
    const withFace = (() => {
      const base = partWithRectangleAndOffset();
      const sketch = appendFeature(base.sketches[0], {
        id: 'face1',
        name: '面1',
        planeId: DEFAULT_WORK_PLANE_ID,
        kind: 'face',
        boundary: [{ featureId: 'of1' }],
        color: DEFAULT_FACE_COLOR,
      });
      return replaceSketch(base, sketch);
    })();

    const result = await recomputePart(withFace, fakeBridge({ offsetSketchCurves }));
    expect(result.errors).toEqual([]);
    expect(result.sketches[0].resolved.faces).toHaveLength(1);
  });

  it('計算済みのオフセットを覚え書きで渡すと、2 回目はカーネルへ頼まない(NFR-PF-2)', async () => {
    const offsetSketchCurves = vi.fn<KernelBridge['offsetSketchCurves']>(() =>
      Promise.resolve({ results: [{ featureId: 'of1', contours: [OUTSIDE_RECTANGLE] }], failures: [] }),
    );
    const offsets = createOffsetCache();
    const document = partWithRectangleAndOffset();
    await recomputePart(document, fakeBridge({ offsetSketchCurves }), { offsets });
    await recomputePart(document, fakeBridge({ offsetSketchCurves }), { offsets });
    expect(offsetSketchCurves).toHaveBeenCalledTimes(1);
  });
});

describe('部品を通した投影・交差の解決(FR-325、タスク25)', () => {
  const FACE_REF: SubShapeRef = {
    bodyFeatureId: 'extrude-1',
    index: 4,
    fingerprint: {
      kind: 'face',
      surfaceKind: 'plane',
      area: 1200,
      position: [20, 15, 10],
      axis: [0, 0, 1],
      radius: null,
    },
  };

  /** カーネルが返したことにする 40×30 の輪郭(線分 4 本)。 */
  const RECTANGLE: readonly ResolvedCurve[] = [
    { kind: 'segment', featureId: 'pj1', from: [0, 0, 0], to: [40, 0, 0] },
    { kind: 'segment', featureId: 'pj1', from: [40, 0, 0], to: [40, 30, 0] },
    { kind: 'segment', featureId: 'pj1', from: [40, 30, 0], to: [0, 30, 0] },
    { kind: 'segment', featureId: 'pj1', from: [0, 30, 0], to: [0, 0, 0] },
  ];

  /**
   * 面Aを押し出した立体と、その面を投影(または交差)して面を張るスケッチ2 を持つ文書。
   * `sketch-2` の面はどの立体も使わないので、順序の制約には引っかからない。
   */
  function partWithProjection(kind: 'projectedCurve' | 'planeSection'): PartDocument {
    const fixture = createFixture();
    const source: SketchFeature =
      kind === 'projectedCurve'
        ? {
            id: 'pj1',
            name: '投影1',
            planeId: DEFAULT_WORK_PLANE_ID,
            kind: 'projectedCurve',
            source: FACE_REF,
            construction: false,
          }
        : {
            id: 'pj1',
            name: '断面1',
            planeId: DEFAULT_WORK_PLANE_ID,
            kind: 'planeSection',
            targetFeatureId: 'extrude-1',
            construction: false,
          };
    const document = addSketch(fixture.document, {
      id: 'sketch-2',
      name: 'スケッチ2',
      features: [
        source,
        {
          id: 'face-pj',
          name: '面-投影',
          planeId: DEFAULT_WORK_PLANE_ID,
          kind: 'face',
          boundary: [{ featureId: 'pj1' }],
          color: DEFAULT_FACE_COLOR,
        },
      ],
    });
    return withSolids(document, extrudeFeature('extrude-1', fixture.faceA));
  }

  /** 立体を 1 つ返す偽のカーネル(投影のもとになる立体が出来たことにする)。 */
  function bridgeWithBody(overrides: Partial<KernelBridge> = {}): KernelBridge {
    return fakeBridge({
      recomputeSolids: () =>
        Promise.resolve({
          bodies: [solidBody('extrude-1')],
          failures: [],
          cacheHits: 0,
          cancelled: false,
        }),
      ...overrides,
    });
  }

  /** A → 投影 → B → 投影 → C。各投影は直前の立体だけを参照する。 */
  function projectionChain(count = 3): PartDocument {
    const fixture = createFixture();
    let document = withSolids(fixture.document, extrudeFeature('extrude-1', fixture.faceA));
    for (let index = 2; index <= count; index += 1) {
      const sketchId = `sketch-${index}`;
      const projectionId = `pj${index - 1}`;
      const faceId = `face-pj${index - 1}`;
      document = addSketch(document, {
        id: sketchId, name: sketchId,
        features: [
          {
            id: projectionId, name: projectionId, kind: 'projectedCurve',
            planeId: DEFAULT_WORK_PLANE_ID, construction: false,
            source: { ...FACE_REF, bodyFeatureId: `extrude-${index - 1}` },
          },
          {
            id: faceId, name: faceId, kind: 'face', planeId: DEFAULT_WORK_PLANE_ID,
            boundary: [{ featureId: projectionId }], color: DEFAULT_FACE_COLOR,
          },
        ],
      });
      document = appendSolid(document, extrudeFeature(`extrude-${index}`, {
        sketchId, faceFeatureId: faceId,
      }, { distance: String(index * 10) }));
    }
    return document;
  }

  /** 実際に頼まれた段の鍵だけを覚える。空のキャッシュに無い元への投影は必ず失敗させる。 */
  function bridgeWithShapeCache() {
    const shapes = new Map<string, readonly ResolvedCurve[]>();
    const recomputeSolids = vi.fn<KernelBridge['recomputeSolids']>((steps) => {
      let cacheHits = 0;
      for (const step of steps) {
        if (shapes.has(step.key)) {
          cacheHits += 1;
        }
        if (step.plan.kind === 'extrude') {
          shapes.set(step.key, step.plan.profile);
        }
      }
      return Promise.resolve({
        bodies: steps.filter((step) => step.visible).map((step) => solidBody(step.featureId)),
        failures: [], cacheHits, cancelled: false,
      });
    });
    const projectSketchCurves = vi.fn<KernelBridge['projectSketchCurves']>((requests) => {
      const results: SketchProjectionResult['results'][number][] = [];
      const failures: SketchProjectionResult['failures'][number][] = [];
      for (const request of requests) {
        const curves = shapes.get(request.bodyKey);
        if (curves === undefined) {
          failures.push({ featureId: request.featureId, message: '元の形はまだ作られていません。' });
        } else {
          results.push({ featureId: request.featureId, curves });
        }
      }
      return Promise.resolve({ results, failures });
    });
    return {
      bridge: fakeBridge({ recomputeSolids, projectSketchCurves }),
      recomputeSolids, projectSketchCurves,
    };
  }

  it('returns only the final receipt from two solid passes and never adds their reservations', async () => {
    const document = projectionChain(2);
    const cached = bridgeWithShapeCache();
    let calls = 0;
    const final = { status: 'known' as const, limitBytes: 1000, cacheActiveBytes: 130,
      cacheRetiredBytes: 110, cacheProtectedBytes: 240, retainedReplyBytes: 300, requestPeakReservedBytes: 1000 };
    const recomputeSolids = vi.fn<KernelBridge['recomputeSolids']>(async (steps, options) => {
      const outcome = await cached.bridge.recomputeSolids(steps, options);
      calls += 1;
      return { ...outcome, meshJsAccounting: { partId: 'chain', generation: 7,
        reading: calls === 1 ? { ...final, cacheActiveBytes: 13, cacheRetiredBytes: 11,
          cacheProtectedBytes: 24, retainedReplyBytes: 30, requestPeakReservedBytes: 100 } : final } };
    });
    const result = await recomputePart(document, fakeBridge({ ...cached.bridge, recomputeSolids }), {
      partId: 'chain', generation: 7,
      localMesh: { maximumFloat32ErrorMm: 0.01, maximumLiveMeshBytes: 1000 },
    });
    expect(recomputeSolids).toHaveBeenCalledTimes(2);
    expect(result.errors).toEqual([]);
    expect(result.meshJsAccounting).toEqual({ documentId: document.id, partId: 'chain', generation: 7, reading: final });
  });

  it('三段連鎖を空のキャッシュから1回で解決し、温かいキャッシュと同じ形・エラーになる', async () => {
    const document = projectionChain();
    const { bridge, recomputeSolids, projectSketchCurves } = bridgeWithShapeCache();
    const cold = await recomputePart(document, bridge);
    expect(recomputeSolids).toHaveBeenCalledTimes(3);
    expect(recomputeSolids.mock.calls.map(([steps]) => steps.map((step) => step.featureId)))
      .toEqual([['extrude-1'], ['extrude-1', 'extrude-2'], ['extrude-1', 'extrude-2', 'extrude-3']]);
    expect(projectSketchCurves).toHaveBeenCalledTimes(2);
    expect(cold.bodies.map((body) => body.featureId)).toEqual(['extrude-1', 'extrude-2', 'extrude-3']);
    expect(cold.sketches.flatMap((sketch) => sketch.resolved.pendingProjections)).toEqual([]);
    expect(cold.sketches.slice(1).map((sketch) => sketch.resolved.faces.length)).toEqual([1, 1]);
    expect(cold.errors).toEqual([]);

    const warm = await recomputePart(document, bridge);
    expect(warm.bodies).toEqual(cold.bodies);
    expect(warm.sketches).toEqual(cold.sketches);
    expect(warm.errors).toEqual(cold.errors);
    expect(warm.cacheHits).toBe(3);
  });

  it('七段の投影連鎖でも依存が解けた巡だけ進む', async () => {
    const { bridge, recomputeSolids, projectSketchCurves } = bridgeWithShapeCache();
    const result = await recomputePart(projectionChain(7), bridge);
    expect(result.bodies).toHaveLength(7);
    expect(result.errors).toEqual([]);
    expect(recomputeSolids).toHaveBeenCalledTimes(7);
    expect(projectSketchCurves).toHaveBeenCalledTimes(6);
  });

  it('面の選び直しが連鎖しても最終の位置まで解決し、温かい参照キャッシュと一致する', async () => {
    const fixture = createFixture();
    let document = withSolids(fixture.document, extrudeFeature('extrude-1', fixture.faceA, {
      distance: '11',
    }));
    for (let index = 2; index <= 4; index += 1) {
      const planeId = `plane-${index}`;
      const sketchId = `sketch-${index}`;
      const rectangleId = `rectangle-${index}`;
      const faceId = `face-${index}`;
      document = {
        ...document,
        references: [...document.references, {
          id: planeId, name: planeId, kind: 'referencePlane', visible: true,
          plane: { kind: 'face', offset: expr('0'), face: {
            ...FACE_REF, bodyFeatureId: `extrude-${index - 1}`,
            fingerprint: {
              kind: 'face', surfaceKind: 'plane', area: 1200,
              position: [20, 15, 10 * (index - 1)], axis: [0, 0, 1], radius: null,
            },
          } },
        }],
      };
      document = addSketch(document, {
        id: sketchId, name: sketchId,
        features: [
          {
            id: rectangleId, name: rectangleId, kind: 'rectangle', planeId,
            corner1: absoluteCoordinate(-20, -15, 0), corner2: absoluteCoordinate(20, 15, 0),
            construction: false,
          },
          {
            id: faceId, name: faceId, kind: 'face', planeId,
            boundary: [{ featureId: rectangleId }], color: DEFAULT_FACE_COLOR,
          },
        ],
      });
      document = appendSolid(document, extrudeFeature(`extrude-${index}`, {
        sketchId, faceFeatureId: faceId,
      }));
    }
    const recomputeSolids = vi.fn<KernelBridge['recomputeSolids']>((steps) => {
      const bodies: SolidBody[] = [];
      for (const step of steps) {
        if (step.plan.kind !== 'extrude') {
          continue;
        }
        const first = step.plan.profile[0];
        if (first.kind !== 'segment') {
          throw new Error('検査の断面は矩形のはずです。');
        }
        const height = first.from[2] + step.plan.distance;
        bodies.push({
          ...solidBody(step.featureId),
          faces: [{
            index: 4, surfaceKind: 'plane', area: 1200, centroid: [20, 15, height],
            axis: [0, 0, 1], radius: null, triangleOffset: 0, triangleCount: 1,
          }],
        });
      }
      return Promise.resolve({ bodies, failures: [], cacheHits: 0, cancelled: false });
    });
    const bridge = fakeBridge({ recomputeSolids });
    const subShapes = createSubShapeCache();
    const cold = await recomputePart(document, bridge, { subShapes });
    expect(cold.errors).toEqual([]);
    expect(cold.bodies.map((body) => body.faces[0].centroid[2])).toEqual([11, 21, 31, 41]);
    expect(recomputeSolids).toHaveBeenCalledTimes(4);
    const warm = await recomputePart(document, bridge, { subShapes });
    expect(warm.bodies).toEqual(cold.bodies);
    expect(warm.sketches).toEqual(cold.sketches);
    expect(warm.errors).toEqual(cold.errors);
    expect(recomputeSolids).toHaveBeenCalledTimes(5);
  });

  it('投影の作図面を選び直した後の位置で投影を取り、古い平面の曲線を残さない', async () => {
    const base = partWithProjection('projectedCurve');
    const sketch = base.sketches[1];
    const withPlane: PartDocument = {
      ...base,
      references: [{
        id: 'plane-top', name: '上面', kind: 'referencePlane', visible: true,
        plane: { kind: 'face', face: FACE_REF, offset: expr('0') },
      }],
    };
    const document = replaceSketch(withPlane, {
      ...sketch, features: sketch.features.map((feature) => ({ ...feature, planeId: 'plane-top' })),
    });
    const recomputeSolids = recordSolids({
      bodies: [{
        ...solidBody('extrude-1'),
        faces: [{
          index: 4, surfaceKind: 'plane', area: 1200, centroid: [20, 15, 20],
          axis: [0, 0, 1], radius: null, triangleOffset: 0, triangleCount: 1,
        }],
      }], failures: [], cacheHits: 0, cancelled: false,
    });
    const projectSketchCurves = vi.fn<KernelBridge['projectSketchCurves']>((requests) =>
      Promise.resolve({
        results: requests.map((request) => ({
          featureId: request.featureId,
          curves: RECTANGLE.map((curve): ResolvedCurve => curve.kind === 'segment' ? {
            ...curve,
            from: [curve.from[0], curve.from[1], request.plane.origin[2]],
            to: [curve.to[0], curve.to[1], request.plane.origin[2]],
          } : curve),
        })), failures: [],
      }),
    );
    const result = await recomputePart(document, fakeBridge({ recomputeSolids, projectSketchCurves }));
    expect(result.errors).toEqual([]);
    expect(projectSketchCurves).toHaveBeenCalledTimes(1);
    expect(projectSketchCurves.mock.calls[0][0][0].plane.origin[2]).toBe(20);
    expect(result.sketches[1].resolved.segments).toHaveLength(4);
    expect(result.sketches[1].resolved.segments.every((segment) =>
      segment.from[2] === 20 && segment.to[2] === 20)).toBe(true);
  });

  it('応答に結果も失敗も無い投影は1巡で停止し、対象IDつきの未解決診断を返す', async () => {
    const projectSketchCurves = vi.fn<KernelBridge['projectSketchCurves']>(() =>
      Promise.resolve(EMPTY_PROJECTION_RESULT));
    const recomputeSolids = recordSolids({
      ...EMPTY_SOLID_OUTCOME, bodies: [solidBody('extrude-1')],
    });
    const result = await recomputePart(partWithProjection('projectedCurve'), fakeBridge({
      recomputeSolids, projectSketchCurves,
    }));
    expect(recomputeSolids).toHaveBeenCalledTimes(1);
    expect(projectSketchCurves).toHaveBeenCalledTimes(1);
    expect(result.errors).toContainEqual({
      featureId: 'pj1', code: 'missingBody',
      text: { key: 'partError.dependencyStopped', parameters: { id: 'pj1', reason: '' } },
    });
  });

  it('循環する2つの投影は進展なしで止まり、両方のIDを診断して独立の立体を返す', async () => {
    const chain = projectionChain();
    const sketch = chain.sketches[1];
    const document = replaceSketch(chain, {
      ...sketch,
      features: sketch.features.map((feature) => feature.kind === 'projectedCurve'
        ? { ...feature, source: { ...feature.source, bodyFeatureId: 'extrude-3' } }
        : feature),
    });
    const { bridge, recomputeSolids, projectSketchCurves } = bridgeWithShapeCache();
    const result = await recomputePart(document, bridge);
    expect(recomputeSolids).toHaveBeenCalledTimes(1);
    expect(projectSketchCurves).not.toHaveBeenCalled();
    expect(result.bodies.map((body) => body.featureId)).toEqual(['extrude-1']);
    const cycles = result.errors.filter((error) => error.code === 'circularReference');
    expect(cycles.map((error) => error.featureId)).toEqual(expect.arrayContaining(['pj1', 'pj2']));
    expect(cycles.every((error) => error.text.key === 'partError.circularDependency' && typeof error.text.parameters.ids === 'string'
      && error.text.parameters.ids.includes('pj1') && error.text.parameters.ids.includes('pj2')))
      .toBe(true);
  });

  it('途中の巡で取消が真になったら開始時の世代だけ添え、途中の形を適用させない', async () => {
    let cancelled = false;
    const cached = bridgeWithShapeCache();
    const projectSketchCurves = vi.fn<KernelBridge['projectSketchCurves']>(async (requests) => {
      const outcome = await cached.projectSketchCurves(requests);
      if (requests.some((request) => request.featureId === 'pj2')) {
        cancelled = true;
      }
      return outcome;
    });
    const tessellateSketchFaces = vi.fn<KernelBridge['tessellateSketchFaces']>();
    const shouldCancel = (): boolean => cancelled;
    const result = await recomputePart(projectionChain(), {
      ...cached.bridge, projectSketchCurves, tessellateSketchFaces,
    }, { shouldCancel, generation: 12 });

    expect(cached.recomputeSolids).toHaveBeenCalledTimes(2);
    expect(projectSketchCurves).toHaveBeenCalledTimes(2);
    expect(cached.recomputeSolids.mock.calls.every(([, options]) =>
      options?.shouldCancel === shouldCancel && options.generation === 12)).toBe(true);
    expect(tessellateSketchFaces).not.toHaveBeenCalled();
    expect(result).toEqual({
      sketches: [], bodies: [], errors: [], cacheHits: 0,
      cancelled: true, generation: 12, appearanceMatches: [],
    });
  });

  it('resolvePart はカーネルを呼べないので pendingProjections へ積んだままになる(回帰検査)', () => {
    const resolved = resolvePart(partWithProjection('projectedCurve'));
    expect(resolved.sketches[1].resolved.pendingProjections).toHaveLength(1);
    expect(resolved.projections).toHaveLength(1);
  });

  it('recomputePart は投影をカーネルへ頼み、結果を解決へ差し込む(配線の検査)', async () => {
    const projectSketchCurves = vi.fn<KernelBridge['projectSketchCurves']>(() =>
      Promise.resolve({ results: [{ featureId: 'pj1', curves: RECTANGLE }], failures: [] }),
    );
    const result = await recomputePart(
      partWithProjection('projectedCurve'),
      bridgeWithBody({ projectSketchCurves }),
    );

    expect(projectSketchCurves).toHaveBeenCalledTimes(1);
    // 依頼にはもとの立体の段の鍵が乗る(カーネルが形状キャッシュから引くため)。
    const request = projectSketchCurves.mock.calls[0][0][0];
    expect(request.featureId).toBe('pj1');
    expect(request.bodyKey.length).toBeGreaterThan(0);
    expect(request.source).toEqual(FACE_REF);
    expect(result.errors).toEqual([]);
    const sketch2 = result.sketches[1].resolved;
    expect(sketch2.pendingProjections).toEqual([]);
    expect(sketch2.curvesByFeature.get('pj1')).toHaveLength(4);
    // 取り込んだ輪郭は面の境界にそのまま使える(FR-325)。
    expect(sketch2.faces).toHaveLength(1);
  });

  it('交差は sectionSketchCurves へ頼み、立体の指定に指紋を渡さない', async () => {
    const sectionSketchCurves = vi.fn<KernelBridge['sectionSketchCurves']>(() =>
      Promise.resolve({ results: [{ featureId: 'pj1', curves: RECTANGLE }], failures: [] }),
    );
    const projectSketchCurves = vi.fn<KernelBridge['projectSketchCurves']>(() =>
      Promise.resolve(EMPTY_PROJECTION_RESULT),
    );
    const result = await recomputePart(
      partWithProjection('planeSection'),
      bridgeWithBody({ sectionSketchCurves, projectSketchCurves }),
    );

    expect(projectSketchCurves).not.toHaveBeenCalled();
    expect(sectionSketchCurves).toHaveBeenCalledTimes(1);
    expect(sectionSketchCurves.mock.calls[0][0][0].source).toBeNull();
    expect(result.errors).toEqual([]);
    expect(result.sketches[1].resolved.curvesByFeature.get('pj1')).toHaveLength(4);
  });

  it('曲線が入ると立体の再計算をもう一度行う(投影の面を使う下流のため)', async () => {
    const recomputeSolids = vi.fn<KernelBridge['recomputeSolids']>(() =>
      Promise.resolve({
        bodies: [solidBody('extrude-1')],
        failures: [],
        cacheHits: 0,
        cancelled: false,
      }),
    );
    await recomputePart(
      partWithProjection('projectedCurve'),
      fakeBridge({
        recomputeSolids,
        projectSketchCurves: () =>
          Promise.resolve({ results: [{ featureId: 'pj1', curves: RECTANGLE }], failures: [] }),
      }),
    );

    expect(recomputeSolids).toHaveBeenCalledTimes(2);
  });

  it('投影を持たない部品では 2 巡目が起きない(費用を増やさない、NFR-PF-3)', async () => {
    const fixture = createFixture();
    const document = withSolids(fixture.document, extrudeFeature('extrude-1', fixture.faceA));
    const recomputeSolids = vi.fn<KernelBridge['recomputeSolids']>(() =>
      Promise.resolve({
        bodies: [solidBody('extrude-1')],
        failures: [],
        cacheHits: 0,
        cancelled: false,
      }),
    );

    await recomputePart(document, fakeBridge({ recomputeSolids }));

    expect(recomputeSolids).toHaveBeenCalledTimes(1);
  });

  it('カーネルが断ったときは理由を持ち回り、文書は壊れない(FR-504)', async () => {
    const result = await recomputePart(
      partWithProjection('projectedCurve'),
      bridgeWithBody({
        projectSketchCurves: () =>
          Promise.resolve({
            results: [],
            failures: [{ featureId: 'pj1', message: '投影できる辺がありません。' }],
          }),
      }),
    );

    const failure = result.errors.find((error) => error.featureId === 'pj1');
    expect(failure?.code).toBe('kernelFailed');
    expect(failure?.text).toEqual({ key: 'partError.projectionFailedWithReason', parameters: { reason: '投影できる辺がありません。' } });
    // もとの立体は返っている(止めずに警告する)。
    expect(result.bodies.map((body) => body.featureId)).toEqual(['extrude-1']);
  });

  it('選び直せなかった面の断りは missingSubShape へ詰め替える', async () => {
    const result = await recomputePart(
      partWithProjection('projectedCurve'),
      bridgeWithBody({
        projectSketchCurves: () =>
          Promise.resolve({
            results: [],
            failures: [
              {
                featureId: 'pj1',
                code: 'missingSubShape',
                message: '選んだ面(辺)が見つかりません。形が大きく変わったため、選び直してください。',
              },
            ],
          }),
      }),
    );

    expect(result.errors.find((error) => error.featureId === 'pj1')?.code).toBe('missingSubShape');
  });

  it('Worker との通信ごと失敗しても例外にせず、理由を持ち回る(NFR-RE-1)', async () => {
    const result = await recomputePart(
      partWithProjection('projectedCurve'),
      bridgeWithBody({
        projectSketchCurves: () => Promise.reject(new Error('worker が応答しません')),
      }),
    );

    const failure = result.errors.find((error) => error.featureId === 'pj1');
    expect(failure?.text).toEqual({ key: 'partError.projectionFailedWithReason', parameters: { reason: 'worker が応答しません' } });
  });

  it('計算済みの投影を覚え書きで渡すと、2 回目はカーネルへ頼まない(NFR-PF-2)', async () => {
    const projectSketchCurves = vi.fn<KernelBridge['projectSketchCurves']>(() =>
      Promise.resolve({ results: [{ featureId: 'pj1', curves: RECTANGLE }], failures: [] }),
    );
    const projections = createProjectionCache();
    const document = partWithProjection('projectedCurve');
    await recomputePart(document, bridgeWithBody({ projectSketchCurves }), { projections });
    await recomputePart(document, bridgeWithBody({ projectSketchCurves }), { projections });

    expect(projectSketchCurves).toHaveBeenCalledTimes(1);
  });

  it('途中で打ち切られたときは投影を頼まない(NFR-PF-4)', async () => {
    const projectSketchCurves = vi.fn<KernelBridge['projectSketchCurves']>(() =>
      Promise.resolve(EMPTY_PROJECTION_RESULT),
    );
    await recomputePart(
      partWithProjection('projectedCurve'),
      fakeBridge({
        recomputeSolids: () =>
          Promise.resolve({ bodies: [], failures: [], cacheHits: 0, cancelled: true }),
        projectSketchCurves,
      }),
    );

    expect(projectSketchCurves).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// 外観の橋渡し(FR-1106、FR-428、P5 §2.2.3、タスク4)。
//
// 面に付けた色は指紋で覚えているだけなので、形を作り直すと面の通し番号がずれる。
// 選び直しの採点はカーネルにしか無い(§0.a-0.2)ので、model は「依頼を組み立てて渡し、
// 返った結果を詰め替える」だけを受け持つ。ここで固定するのはその詰め替えの規約である。
// ---------------------------------------------------------------------------

describe('外観の橋渡し(FR-1106、タスク4)', () => {
  const stepA: ResolvedSolidStep = {
    featureId: 'extrude-1',
    name: '押し出し1',
    key: 'key-extrude-1',
    visible: true,
    plan: { kind: 'extrude', profile: [], direction: [0, 0, 1], distance: 10 },
  };
  const stepB: ResolvedSolidStep = {
    ...stepA,
    featureId: 'extrude-2',
    name: '押し出し2',
    key: 'key-extrude-2',
  };

  /** 面の指紋(外観の割り当て先)。番号だけを変えて並びの検査に使う。 */
  function faceRefOf(bodyFeatureId: string, index: number): SubShapeRef {
    return {
      bodyFeatureId,
      index,
      fingerprint: {
        kind: 'face',
        surfaceKind: 'plane',
        area: 1200,
        position: [20, 15, 10],
        axis: [0, 0, 1],
        radius: null,
      },
    };
  }

  /** 辺の指紋。外観は面にしか付かないので、依頼から落ちることの検査に使う。 */
  function edgeRefOf(bodyFeatureId: string, index: number): SubShapeRef {
    return {
      bodyFeatureId,
      index,
      fingerprint: {
        kind: 'edge',
        curveKind: 'line',
        length: 40,
        position: [20, 0, 10],
        axis: [1, 0, 0],
        radius: null,
      },
    };
  }

  function faceRequest(id: string, bodyFeatureId: string, index: number): AppearanceFaceRequest {
    return { id, bodyFeatureId, ref: faceRefOf(bodyFeatureId, index) };
  }

  // -------------------------------------------------------------------------
  // 依頼の組み立て(toAppearanceQueries)
  // -------------------------------------------------------------------------

  it('割り当てが 1 件も無ければ依頼は空になる(カーネルに費用を払わせない、§0.a-0.54)', () => {
    expect(toAppearanceQueries([stepA, stepB], [])).toEqual([]);
  });

  it('面の割り当て 3 件は依頼 3 件になり、段の鍵とともに渡る', () => {
    const queries = toAppearanceQueries(
      [stepA, stepB],
      [
        faceRequest('appearance-1', 'extrude-1', 0),
        faceRequest('appearance-2', 'extrude-1', 4),
        faceRequest('appearance-3', 'extrude-2', 2),
      ],
    );

    expect(queries).toHaveLength(3);
    expect(queries.map((query) => query.id)).toEqual([
      'appearance-1',
      'appearance-2',
      'appearance-3',
    ]);
    expect(queries.map((query) => query.bodyKey)).toEqual([
      'key-extrude-1',
      'key-extrude-1',
      'key-extrude-2',
    ]);
    // 指紋は kernel の平らな形へ展開され、bodyFeatureId は落ちる(§2.4.2 の詰め替え)。
    expect(queries[1].query).toEqual({
      kind: 'face',
      index: 4,
      surfaceKind: 'plane',
      area: 1200,
      position: [20, 15, 10],
      axis: [0, 0, 1],
      radius: null,
    });
  });

  it('段が見つからない割り当ては依頼に乗らない(消えた・抑制された・消費された段)', () => {
    const queries = toAppearanceQueries(
      [stepA],
      [faceRequest('appearance-1', 'extrude-1', 0), faceRequest('appearance-2', 'extrude-404', 1)],
    );

    expect(queries.map((query) => query.id)).toEqual(['appearance-1']);
  });

  it('面以外の指紋は依頼に乗らない(外観は面にしか付かない)', () => {
    const queries = toAppearanceQueries(
      [stepA],
      [{ id: 'appearance-1', bodyFeatureId: 'extrude-1', ref: edgeRefOf('extrude-1', 3) }],
    );

    expect(queries).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // 結果の詰め替え(toAppearanceMatches)
  // -------------------------------------------------------------------------

  it('照合の結果は依頼と同じ並び・同じ件数で返る', () => {
    const requests = [
      faceRequest('appearance-1', 'extrude-1', 0),
      faceRequest('appearance-2', 'extrude-2', 5),
    ];
    const matches = toAppearanceMatches(requests, [
      { id: 'appearance-2', bodyId: 'extrude-2', faceIndex: 3 },
      { id: 'appearance-1', bodyId: 'extrude-1', faceIndex: 1 },
    ]);

    expect(matches).toEqual([
      { id: 'appearance-1', bodyFeatureId: 'extrude-1', faceIndex: 1 },
      { id: 'appearance-2', bodyFeatureId: 'extrude-2', faceIndex: 3 },
    ]);
  });

  it('選び直せなかった割り当ては faceIndex が null で返る(FR-1106 の「警告して既定へ」)', () => {
    const requests = [faceRequest('appearance-1', 'extrude-1', 0)];
    const matches = toAppearanceMatches(requests, [
      { id: 'appearance-1', bodyId: 'extrude-1', faceIndex: null },
    ]);

    expect(matches).toEqual([{ id: 'appearance-1', bodyFeatureId: 'extrude-1', faceIndex: null }]);
  });

  it('カーネルが返さなかった割り当ても null で補い、件数を合わせる', () => {
    const requests = [
      faceRequest('appearance-1', 'extrude-1', 0),
      faceRequest('appearance-2', 'extrude-404', 1),
    ];
    const matches = toAppearanceMatches(requests, [
      { id: 'appearance-1', bodyId: 'extrude-1', faceIndex: 2 },
    ]);

    expect(matches).toEqual([
      { id: 'appearance-1', bodyFeatureId: 'extrude-1', faceIndex: 2 },
      // 段が無いので照合しようがない。ボディの id は文書側の値をそのまま見せる。
      { id: 'appearance-2', bodyFeatureId: 'extrude-404', faceIndex: null },
    ]);
  });

  it('カーネルが照合の欄そのものを返さなくても落ちない(欄が任意のあいだの守り)', () => {
    const requests = [faceRequest('appearance-1', 'extrude-1', 0)];

    expect(toAppearanceMatches(requests, undefined)).toEqual([
      { id: 'appearance-1', bodyFeatureId: 'extrude-1', faceIndex: null },
    ]);
  });

  it('依頼が空なら結果も空(頼んでいないものを勝手に返さない)', () => {
    expect(
      toAppearanceMatches([], [{ id: 'appearance-1', bodyId: 'extrude-1', faceIndex: 0 }]),
    ).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // ボディの表面積と形の種類(FR-1102、FR-428)
  // -------------------------------------------------------------------------

  it('表面積と形の種類をカーネルの値のまま持ち回る', () => {
    const outcome = toSolidOutcome([stepA], {
      bodies: [kernelBody('extrude-1', 12000, 12, { area: 3800, bodyKind: 'solid' })],
      failures: [],
      cacheHits: 0,
      cancelled: false,
    });

    // 40×30×10 の箱の表面積 = 2(40×30 + 40×10 + 30×10) = 2(1200+400+300) = 3800。
    expect(outcome.bodies[0].area).toBe(3800);
    expect(outcome.bodies[0].bodyKind).toBe('solid');
  });

  it('面だけのボディは bodyKind が shell のまま届く(FR-428、タスク41 の下ごしらえ)', () => {
    const outcome = toSolidOutcome([stepA], {
      bodies: [kernelBody('extrude-1', 12000, 12, { area: 400, bodyKind: 'shell' })],
      failures: [],
      cacheHits: 0,
      cancelled: false,
    });

    expect(outcome.bodies[0].bodyKind).toBe('shell');
  });

  // 検査名の直し(P5 タスク46): 「形の種類が来なければ solid として読み」は
  // `bodyKind` が任意の欄だったころの言い方で、タスク42b(§0.a-0.77)で必須になった
  // いまは**カーネルは必ず種類を返す**(見本の `kernelBody` も既定で 'solid' を入れる)。
  // 確かめている中身は変えず、名前だけを実際のふるまいへ合わせる。
  it('閉じた立体のボディは solid のまま届き、測っていない表面積は空のまま残す', () => {
    const outcome = toSolidOutcome([stepA], {
      bodies: [kernelBody('extrude-1', 12000)],
      failures: [],
      cacheHits: 0,
      cancelled: false,
    });

    expect(outcome.bodies[0].bodyKind).toBe('solid');
    // 表面積は依頼が求めたときだけ測る(統括の決定 2026-09-05 07:28)。0 と偽らない。
    expect(outcome.bodies[0].area).toBeUndefined();
  });

  it('外観を頼まなければ照合の結果は空(既存の詰め替えの振る舞いを変えない)', () => {
    const outcome = toSolidOutcome([stepA], {
      bodies: [kernelBody('extrude-1', 12000)],
      failures: [],
      cacheHits: 0,
      cancelled: false,
    });

    expect(outcome.appearanceMatches).toEqual([]);
  });

  it('カーネルの照合の結果を詰め替えて outcome に載せる', () => {
    const requests = [faceRequest('appearance-1', 'extrude-1', 0)];
    const outcome = toSolidOutcome(
      [stepA],
      {
        bodies: [kernelBody('extrude-1', 12000)],
        failures: [],
        cacheHits: 0,
        cancelled: false,
        appearanceMatches: [{ id: 'appearance-1', bodyId: 'extrude-1', faceIndex: 4 }],
      },
      requests,
    );

    expect(outcome.appearanceMatches).toEqual([
      { id: 'appearance-1', bodyFeatureId: 'extrude-1', faceIndex: 4 },
    ]);
  });

  // -------------------------------------------------------------------------
  // recomputePart を通した配線(FR-1106)
  // -------------------------------------------------------------------------

  it('割り当てが 1 つも無ければ、橋へ渡す外観の一覧は空(費用ゼロ)', async () => {
    const recomputeSolids = recordSolids();
    const { document } = oneExtrude();
    await recomputePart(document, fakeBridge({ recomputeSolids }));

    expect(recomputeSolids.mock.calls[0][1]?.appearance).toEqual([]);
  });

  it('面へ割り当てた外観を橋へ渡す(立体への割り当ては指紋が無いので渡らない、§2.2.2)', async () => {
    const recomputeSolids = recordSolids();
    const { document } = oneExtrude();
    const painted = assignFaceAppearance(document, faceRefOf('extrude-1', 2), DEFAULT_APPEARANCE);
    await recomputePart(painted, fakeBridge({ recomputeSolids }));

    const appearance = recomputeSolids.mock.calls[0][1]?.appearance;
    expect(appearance).toHaveLength(1);
    expect(appearance?.[0].bodyFeatureId).toBe('extrude-1');
    expect(appearance?.[0].ref.index).toBe(2);
  });

  it('照合の結果を PartRecomputeResult に載せる', async () => {
    const { document } = oneExtrude();
    const painted = assignFaceAppearance(document, faceRefOf('extrude-1', 2), DEFAULT_APPEARANCE);
    const entryId = appearanceOf(painted).entries[0].id;
    const result = await recomputePart(
      painted,
      fakeBridge({
        recomputeSolids: (steps, options) =>
          Promise.resolve(
            toSolidOutcome(
              steps,
              {
                bodies: [kernelBody('extrude-1', 12000)],
                failures: [],
                cacheHits: 0,
                cancelled: false,
                appearanceMatches: [{ id: entryId, bodyId: 'extrude-1', faceIndex: 5 }],
              },
              options?.appearance ?? [],
            ),
          ),
      }),
    );

    expect(result.appearanceMatches).toEqual([
      { id: entryId, bodyFeatureId: 'extrude-1', faceIndex: 5 },
    ]);
  });

  it('カーネルの呼び出しごと失敗したときは照合の結果を空で返す(警告を重ねない)', async () => {
    const { document } = oneExtrude();
    const painted = assignFaceAppearance(document, faceRefOf('extrude-1', 2), DEFAULT_APPEARANCE);
    const result = await recomputePart(
      painted,
      fakeBridge({ recomputeSolids: () => Promise.reject(new Error('通信が切れました')) }),
    );

    expect(result.appearanceMatches).toEqual([]);
    expect(result.errors).toHaveLength(1);
  });

  it('外観だけを変えても形に影響せず、段の鍵も変わらない(全段がキャッシュに当たる)', async () => {
    const recomputeSolids = recordSolids();
    const { document } = oneExtrude();
    const painted = assignFaceAppearance(document, faceRefOf('extrude-1', 2), DEFAULT_APPEARANCE);

    // ①そもそも再計算を起こさない判定(画面側はここを見て呼ばない、§2.3.2)。
    expect(affectsShape(document, painted)).toBe(false);

    // ②仮に呼んでも、段の鍵は 1 つも変わらない(cacheKeyFor が外観を見ない、§2.2.3)。
    await recomputePart(document, fakeBridge({ recomputeSolids }));
    await recomputePart(painted, fakeBridge({ recomputeSolids }));

    const before = recomputeSolids.mock.calls[0][0].map((step) => step.key);
    const after = recomputeSolids.mock.calls[1][0].map((step) => step.key);
    expect(before).toHaveLength(1);
    expect(after).toEqual(before);
  });
});

describe('request-local JS accounting follows only the completed solid pass', () => {
  const budget = { maximumFloat32ErrorMm: 0.01, maximumLiveMeshBytes: 1000 };
  const reading: NonNullable<SolidRecomputeOutcome['meshJsAccounting']>['reading'] = {
    status: 'known', limitBytes: 1000, cacheActiveBytes: 130, cacheRetiredBytes: 110,
    cacheProtectedBytes: 240, retainedReplyBytes: 300, requestPeakReservedBytes: 1000,
  };
  const receipt = { partId: 'part:A', generation: 7, reading };

  it('forwards an explicit budget and stamps the document without adding clone or cache terms', async () => {
    const { document } = oneExtrude();
    const recomputeSolids = vi.fn<KernelBridge['recomputeSolids']>(() => Promise.resolve({
      ...EMPTY_SOLID_OUTCOME, meshJsAccounting: { ...receipt, partId: document.id },
    }));
    const result = await recomputePart(document, fakeBridge({ recomputeSolids }), {
      partId: document.id, generation: 7, localMesh: budget,
    });
    expect(recomputeSolids.mock.calls[0][1]).toMatchObject({
      partId: document.id, generation: 7, localMesh: budget,
    });
    expect(result.meshJsAccounting).toEqual({ ...receipt, partId: document.id, documentId: document.id });
    expect(result.meshJsAccounting?.reading).toBe(reading);
    expect(result.kernelMemory).toBeUndefined();
  });

  it('carries the post-token final union with the receipt unchanged and unsummed', async () => {
    const { document } = oneExtrude();
    const final = { status: 'known' as const, limitBytes: 1000, cacheActiveBytes: 130,
      cacheRetiredBytes: 0, cacheProtectedBytes: 130, hiddenBackingBytes: 0, displayBackingBytes: 60, replyBackingBytes: 60,
      retainedBackingBytes: 190, replyCloneReservedBytes: 60 };
    const result = await recomputePart(document, fakeBridge({ recomputeSolids: () => Promise.resolve({
      ...EMPTY_SOLID_OUTCOME, meshJsAccounting: { ...receipt, partId: document.id, final },
    }) }), { partId: document.id, generation: 7, localMesh: budget });
    expect(result.meshJsAccounting).toEqual({ ...receipt, partId: document.id, documentId: document.id, final });
    expect(result.meshJsAccounting?.final).toBe(final);
    expect(result.meshJsAccounting?.reading).toBe(reading);
    expect(Object.isFrozen(result.meshJsAccounting)).toBe(true);
  });

  it('requests accounting for an empty local part while the world empty shortcut stays intact', async () => {
    const document = createEmptyPartDocument();
    const recomputeSolids = vi.fn<KernelBridge['recomputeSolids']>(() => Promise.resolve({
      ...EMPTY_SOLID_OUTCOME, meshJsAccounting: { ...receipt, partId: document.id },
    }));
    const bridge = fakeBridge({ recomputeSolids });
    const world = await recomputePart(document, bridge);
    expect(recomputeSolids).not.toHaveBeenCalled();
    expect(world.meshJsAccounting).toBeUndefined();
    const local = await recomputePart(document, bridge, { partId: document.id, generation: 7, localMesh: budget });
    expect(recomputeSolids).toHaveBeenCalledTimes(1);
    expect(recomputeSolids.mock.calls[0][0]).toEqual([]);
    expect(local.meshJsAccounting?.documentId).toBe(document.id);
  });

  it('discards a cancelled receipt while preserving the existing WASM cancellation contract', async () => {
    const { document } = oneExtrude();
    const kernelMemory = { usedBytes: 91, limitBytes: 100 };
    const result = await recomputePart(document, fakeBridge({
      recomputeSolids: () => Promise.resolve({ ...EMPTY_SOLID_OUTCOME, cancelled: true,
        kernelMemory, meshJsAccounting: receipt }),
    }), { partId: document.id, generation: 7, localMesh: budget });
    expect(result.cancelled).toBe(true);
    expect(result.meshJsAccounting).toBeUndefined();
    expect(result.kernelMemory).toEqual(kernelMemory);
  });

  it('keeps a session partId independent of documentId and captures options before asynchronous work', async () => {
    const { document } = oneExtrude();
    const options = { partId: 'session:A', generation: 7, localMesh: { ...budget } };
    let announce: () => void = () => { throw new Error('dispatch wait not initialized'); };
    const reached = new Promise<void>(resolve => { announce = resolve; });
    let settle: ((outcome: SolidRecomputeOutcome) => void) | undefined;
    const recomputeSolids = vi.fn<KernelBridge['recomputeSolids']>(() => {
      announce();
      return new Promise<SolidRecomputeOutcome>(resolve => { settle = resolve; });
    });
    const pending = recomputePart(document, fakeBridge({ recomputeSolids }), options);
    await reached;
    options.partId = 'session:B'; options.generation = 8; options.localMesh.maximumLiveMeshBytes = 999;
    expect(recomputeSolids.mock.calls[0][1]).toMatchObject({ partId: 'session:A', generation: 7, localMesh: budget });
    if (settle === undefined) throw new Error('dispatch resolver missing');
    settle({ ...EMPTY_SOLID_OUTCOME, meshJsAccounting: { ...receipt, partId: 'session:A' } });
    const result = await pending;
    expect(result.meshJsAccounting?.partId).toBe('session:A');
    expect(result.meshJsAccounting?.generation).toBe(7);
    expect(result.meshJsAccounting?.documentId).toBe(document.id);
    const empty = createEmptyPartDocument();
    const defaultPart = await recomputePart(empty, fakeBridge({ recomputeSolids: () => Promise.resolve({
      ...EMPTY_SOLID_OUTCOME, meshJsAccounting: { ...receipt, partId: 'part:current' },
    }) }), { generation: 7, localMesh: budget });
    expect(defaultPart.meshJsAccounting?.partId).toBe('part:current');
    expect(defaultPart.meshJsAccounting?.documentId).toBe(empty.id);
  });

  it.each(['part', 'generation', 'unknown', 'failure'] as const)('rejects a final %s receipt before document stamping', async scenario => {
    const { document } = oneExtrude();
    const candidate: NonNullable<SolidRecomputeOutcome['meshJsAccounting']> = {
      ...receipt, partId: scenario === 'part' ? 'other' : document.id,
      generation: scenario === 'generation' ? 6 : 7,
      reading: scenario === 'unknown' ? { status: 'unknown', limitBytes: 1000, reason: 'missing-counts' } : reading,
    };
    const result = await recomputePart(document, fakeBridge({
      recomputeSolids: () => Promise.resolve({ ...EMPTY_SOLID_OUTCOME, meshJsAccounting: candidate,
        failures: scenario === 'failure' ? [{ featureId: 'extrude-1', message: 'failed' }] : [] }),
    }), { partId: document.id, generation: 7, localMesh: budget });
    expect(result.meshJsAccounting).toBeUndefined();
  });

  it('does not synthesize a zero receipt for missing, rejected or pre-cancelled results', async () => {
    const { document } = oneExtrude();
    const plain = await recomputePart(document, fakeBridge(), { localMesh: budget });
    const failed = await recomputePart(document, fakeBridge({
      recomputeSolids: () => Promise.reject(new Error('invalid accounting')),
    }), { localMesh: budget });
    const neverCalled = vi.fn<KernelBridge['recomputeSolids']>(() => Promise.resolve(EMPTY_SOLID_OUTCOME));
    const cancelled = await recomputePart(document, fakeBridge({ recomputeSolids: neverCalled }), {
      localMesh: budget, shouldCancel: () => true,
    });
    expect(plain.meshJsAccounting).toBeUndefined();
    expect(failed.meshJsAccounting).toBeUndefined();
    expect(failed.errors).toHaveLength(1);
    expect(cancelled.meshJsAccounting).toBeUndefined();
    expect(neverCalled).not.toHaveBeenCalled();
  });

  it('returns no receipt when the mathematical input stage stops before solids', async () => {
    const fixture = oneExtrude();
    const document: PartDocument = { ...fixture.document, parameters: [{ name: 'input', unit: 'mm',
      description: '', value: { ...expr('1'), mathDefinition: { format: 'pointercad-math/1', source: '1',
        inputNotation: 'text', angleUnit: 'degree', expression: { kind: 'number', decimal: '1' } } } }] };
    const recomputeSolids = vi.fn<KernelBridge['recomputeSolids']>(() => Promise.resolve(EMPTY_SOLID_OUTCOME));
    const result = await recomputePart(document, fakeBridge({ recomputeSolids }), { generation: 7, localMesh: budget });
    expect(result.cancelled).toBe(false);
    expect(result.errors).toEqual([{ featureId: document.id, code: 'invalidValue',
      text: { key: 'partError.mathUnavailable', parameters: {} } }]);
    expect(result.meshJsAccounting).toBeUndefined();
    expect(recomputeSolids).not.toHaveBeenCalled();
  });
});

describe('形状計算部のメモリの量を素通しする(NFR-PF-6、P12-28)', () => {
  /** 上限(約 4GB)の 4 分の 3 を超えた量を模擬する。実物の量は kernel の検査で確かめる。 */
  const memory = { wasmHeapBytes: 3_300_000_000, wasmHeapLimitBytes: 4_294_901_760 };
  const reading = { usedBytes: 3_300_000_000, limitBytes: 4_294_901_760 };

  it('カーネルが添えたメモリの量を model の言葉へ写し、無ければ欄を作らない', () => {
    const base = { bodies: [], failures: [], cacheHits: 0, cancelled: false };
    const outcome = toSolidOutcome([], { ...base, memory });
    expect(outcome.kernelMemory).toEqual(reading);
    expect(outcome.cacheHits).toBe(0);
    expect(outcome.cancelled).toBe(false);
    expect('kernelMemory' in toSolidOutcome([], base)).toBe(false);
  });

  it('計算を終えた部品の結果へメモリの量を渡す', async () => {
    const { document } = oneExtrude();
    const result = await recomputePart(document, fakeBridge({
      recomputeSolids: () => Promise.resolve({ ...EMPTY_SOLID_OUTCOME, kernelMemory: reading }),
    }));
    expect(result.cancelled).toBe(false);
    expect(result.kernelMemory).toEqual(reading);
  });

  it('ソリッドの段で取り消された結果にもメモリの量を渡す(形は渡さない)', async () => {
    const { document } = oneExtrude();
    const result = await recomputePart(document, fakeBridge({
      recomputeSolids: () => Promise.resolve({ ...EMPTY_SOLID_OUTCOME, cancelled: true, kernelMemory: reading }),
    }));
    expect(result.cancelled).toBe(true);
    expect(result.bodies).toEqual([]);
    expect(result.kernelMemory).toEqual(reading);
  });

  it('量が添えられない・呼び出しごと失敗したときは欄を作らない(画面は前の量を持ち続ける)', async () => {
    const { document } = oneExtrude();
    const plain = await recomputePart(document, fakeBridge());
    expect('kernelMemory' in plain).toBe(false);
    const failed = await recomputePart(
      document,
      fakeBridge({ recomputeSolids: () => Promise.reject(new Error('通信が切れました')) }),
    );
    expect(failed.errors).toHaveLength(1);
    expect('kernelMemory' in failed).toBe(false);
  });
});

describe('imported triangle display bodies', () => {
  function cube() {
    return { positions: new Float32Array([0, 0, 0, 20, 0, 0, 20, 20, 0, 0, 20, 0,
      0, 0, 20, 20, 0, 20, 20, 20, 20, 0, 20, 20]), normals: new Float32Array(24),
      indices: new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4,
        1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]) };
  }
  function importedDocument(): PartDocument {
    return { ...createEmptyPartDocument(), solids: [{ id: 'mesh-1', name: 'cube', kind: 'importedMesh',
      meshRef: 'payload', suppressed: false, triangleCount: 12, volume: 123,
      source: { format: 'stl', fileName: 'cube.stl', unit: 'mm', byteLength: 684 } }] };
  }
  it('derives the independent 20 cubed volume from real triangles, not saved volume', async () => {
    const source = cube();
    const result = await recomputePart(importedDocument(), fakeBridge(), { importedMeshes: new Map([['payload', source]]) });
    expect(result.errors).toEqual([]);
    expect(result.bodies).toHaveLength(1);
    expect(result.bodies[0].bodyKind).toBe('mesh');
    expect(result.bodies[0].mesh.triangleCount).toBe(12);
    expect(result.bodies[0].volume).toBe(8000);
    expect(result.bodies[0].mesh.positions).toEqual(source.positions);
    expect(result.bodies[0].mesh.positions).not.toBe(source.positions);
    expect(result.mainMeshBacking?.retainedBackingBytes).toBe(672);
  });
  it.each(['missing', 'index', 'normal', 'coordinate', 'count'] as const)('refuses %s attachment without a fabricated body', async kind => {
    const source = cube();
    if (kind === 'index') source.indices[0] = 99;
    if (kind === 'normal') source.normals[0] = Number.NaN;
    if (kind === 'coordinate') source.positions[0] = Number.POSITIVE_INFINITY;
    const document = importedDocument();
    const actual = kind === 'count' ? { ...document, solids: document.solids.map(feature =>
      feature.kind === 'importedMesh' ? { ...feature, triangleCount: 11 } : feature) } : document;
    const result = await recomputePart(actual, fakeBridge(), {
      importedMeshes: kind === 'missing' ? new Map() : new Map([['payload', source]]),
    });
    expect(result.bodies).toEqual([]);
    expect(result.errors).toHaveLength(1);
  });
  it('captures values before awaiting the real recompute boundary and reserves separate main bytes', async () => {
    const source = cube();
    let dispatch: SolidRecomputeOutcome | undefined;
    const bridge = fakeBridge({ recomputeSolids: (_steps, options) => {
      expect(options?.localMesh?.maximumLiveMeshBytes).toBe(10000 - 672);
      source.positions.fill(0);
      dispatch = EMPTY_SOLID_OUTCOME;
      return Promise.resolve(dispatch);
    } });
    const result = await recomputePart(importedDocument(), bridge, { importedMeshes: new Map([['payload', source]]),
      localMesh: { maximumFloat32ErrorMm: 0.005, maximumLiveMeshBytes: 10000 } });
    expect(dispatch).toBe(EMPTY_SOLID_OUTCOME);
    expect(result.bodies[0].volume).toBe(8000);
    expect(result.mainMeshBacking?.limitBytes).toBe(10000);
  });
  it('deduplicates shared input backings and repeated references before reserving copies', async () => {
    const original = cube();
    const backing = new ArrayBuffer(336);
    const source = { positions: new Float32Array(backing, 0, 24), normals: new Float32Array(backing, 96, 24),
      indices: new Uint32Array(backing, 192, 36) };
    source.positions.set(original.positions); source.indices.set(original.indices);
    const document = importedDocument();
    const feature = document.solids[0];
    const result = await recomputePart({ ...document, solids: [feature, { ...feature, id: 'mesh-2' }] },
      fakeBridge(), { importedMeshes: new Map([['payload', source]]) });
    expect(result.bodies.map(body => body.volume)).toEqual([8000, 8000]);
    expect(result.mainMeshBacking?.retainedBackingBytes).toBe(672);
    expect(result.mainMeshBacking?.buffers).toHaveLength(4);
    expect(result.bodies[0].mesh.positions).toBe(result.bodies[1].mesh.positions);
  });
  it('refuses the main reservation before allocating or issuing a zero Worker allowance', async () => {
    const result = await recomputePart(importedDocument(), fakeBridge(), {
      importedMeshes: new Map([['payload', cube()]]),
      localMesh: { maximumFloat32ErrorMm: 0.005, maximumLiveMeshBytes: 672 } });
    expect(result.bodies).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.mainMeshBacking).toBeUndefined();
  });
  it('keeps a separately returned native body alongside an imported mesh', async () => {
    const native = solidBody('native', 12000);
    const document = importedDocument();
    const mixed: PartDocument = { ...document, solids: [...document.solids, { id: 'native', name: 'native',
      kind: 'importedSolid', suppressed: false, shapeRef: 'brep', bodyKind: 'solid',
      source: { format: 'step', fileName: 'native.step', unit: 'mm', byteLength: 1 } }] };
    const result = await recomputePart(mixed, fakeBridge({ recomputeSolids: () =>
      Promise.resolve({ ...EMPTY_SOLID_OUTCOME, bodies: [native] }) }), {
      importedShapes: new Map([['brep', Uint8Array.of(1)]]), importedMeshes: new Map([['payload', cube()]]) });
    expect(result.errors).toEqual([]);
    expect(result.bodies).toHaveLength(2);
    expect(result.bodies[0]).toBe(native);
    expect(result.bodies[1].bodyKind).toBe('mesh');
    expect(result.bodies[1].volume).toBe(8000);
  });
  it('does not publish imported geometry after cancellation', async () => {
    let cancelled = false;
    const result = await recomputePart(importedDocument(), fakeBridge({ recomputeSolids: () => {
      cancelled = true; return Promise.resolve(EMPTY_SOLID_OUTCOME);
    } }), { importedMeshes: new Map([['payload', cube()]]), shouldCancel: () => cancelled,
      localMesh: { maximumFloat32ErrorMm: 0.005, maximumLiveMeshBytes: 10000 } });
    expect(result.cancelled).toBe(true);
    expect(result.bodies).toEqual([]);
    expect(result.mainMeshBacking).toBeUndefined();
  });
});

describe('FR330 same-sketch current-body dependency closure', () => {
  const top = [[0, 0, 10], [40, 0, 10], [40, 30, 10]] as const;
  function fixture() {
    const original = createFixture();
    const sketch = original.document.sketches[0];
    const faceIndex = sketch.features.findIndex(feature => feature.id === original.faceA.faceFeatureId);
    const points: SketchFeature[] = top.map((position, index) => ({
      id: `top-point-${String(index)}`, name: `top-point-${String(index)}`, kind: 'point', planeId: 'free',
      at: { mode: 'relative', base: { kind: 'subShape', ref: { bodyFeatureId: 'extrude-1', index,
        fingerprint: { kind: 'vertex', position } } }, dx: expr('0'), dy: expr('0'), dz: expr('0') },
    }));
    const face: SketchFaceFeature = { id: 'top-face', name: 'top-face', kind: 'face', planeId: 'free',
      boundary: points.map(point => ({ featureId: point.id })), color: DEFAULT_FACE_COLOR };
    const document = withSolids(replaceSketch(original.document, { ...sketch,
      features: [...sketch.features.slice(0, faceIndex + 1), ...points, face] }),
    extrudeFeature('extrude-1', original.faceA),
    extrudeFeature('extrude-2', { sketchId: sketch.id, faceFeatureId: face.id }, { distance: '5' }));
    return { document, original };
  }
  function bridge(mode: 'current' | 'missing' | 'ambiguous' = 'current') {
    const recomputeSolids = vi.fn<KernelBridge['recomputeSolids']>(steps => Promise.resolve({
      ...EMPTY_SOLID_OUTCOME, bodies: steps.map(step => ({ ...solidBody(step.featureId,
        step.featureId === 'extrude-1' ? 12000 : 3000), vertices: step.featureId !== 'extrude-1' || mode === 'missing' ? []
          : [...top.map((position, index) => ({ index, position: mode === 'ambiguous' && index === 0 ? [0, -1, 10] as const : position })),
            ...(mode === 'ambiguous' ? [{ index: 0, position: [0, 1, 10] as const }] : [])] })),
    }));
    return { kernel: fakeBridge({ recomputeSolids }), recomputeSolids };
  }
  it('does not make an unused later section a dependency of the original profile', async () => {
    const { document } = fixture(), sketch = document.sketches[0], b = bridge();
    const changed = replaceSketch(document, { ...sketch, features: [...sketch.features,
      { id: 'unused-section', name: 'section', kind: 'planeSection', planeId: 'xy',
        targetFeatureId: 'extrude-1', construction: false }] });
    const result = await recomputePart(changed, b.kernel);
    expect(result.errors.filter(error => error.code === 'circularReference')).toEqual([]);
    expect(result.bodies.map(body => body.featureId)).toEqual(['extrude-1', 'extrude-2']);
    expect(historyDependencies(changed, { includeSelf: true }).get('extrude-1')).toContain('extrude-1');
    expect(recomputeHistoryDependencies(changed).get('extrude-1')).toEqual([]);
  });
  it('retains offset, copy and constraint-connected construction dependencies transitively', () => {
    const { document } = fixture(), sketch = document.sketches[0];
    const features: SketchFeature[] = [
      { id: 'section', name: 'section', kind: 'planeSection', planeId: 'xy', targetFeatureId: 'extrude-1', construction: false },
      { id: 'offset', name: 'offset', kind: 'offset', planeId: 'xy', source: [{ featureId: 'section' }],
        distance: expr('1'), side: 'outside', corner: 'sharp', construction: false },
      { id: 'copy', name: 'copy', kind: 'copy', planeId: 'xy', source: [{ featureId: 'offset' }],
        placement: { kind: 'translate', delta: absoluteCoordinate(1, 0, 0) }, construction: false },
      { id: 'face', name: 'face', kind: 'face', planeId: 'xy', boundary: [{ featureId: 'copy' }], color: DEFAULT_FACE_COLOR },
      { id: 'connected', name: 'connected', kind: 'point', planeId: 'xy', at: absoluteCoordinate(0, 0, 0) },
      { id: 'unrelated', name: 'unrelated', kind: 'point', planeId: 'xy', at: absoluteCoordinate(9, 9, 0) },
    ];
    const linked = { ...sketch, features, constraints: [{ id: 'link', name: 'link', kind: 'pointOnCurve' as const,
      a: { kind: 'point' as const, pointId: 'connected' }, b: { kind: 'curve' as const, element: { featureId: 'copy' } } }] };
    expect([...sketchProfileFeatureIds(linked, 'face')].sort()).toEqual(['connected', 'copy', 'face', 'offset', 'section']);
    const changed = withSolids(replaceSketch({ ...document, solids: [] }, linked), extrudeFeature('extrude-1', { sketchId: sketch.id, faceFeatureId: 'face' }));
    expect(recomputeHistoryDependencies(changed).get('extrude-1')).toEqual(['section', 'extrude-1']);
  });
  it('retains an external previous base but not the internal second coordinate of a line', () => {
    const { document } = fixture(), sketch = document.sketches[0];
    const previous = { mode: 'relative' as const, base: { kind: 'previous' as const }, dx: expr('1'), dy: expr('0'), dz: expr('0') };
    const features: SketchFeature[] = [
      { id: 'prior', name: 'prior', kind: 'point', planeId: 'free', at: absoluteCoordinate(0, 0, 0) },
      { id: 'line', name: 'line', kind: 'line', planeId: 'free', from: absoluteCoordinate(0, 0, 0), to: previous, construction: false },
      { id: 'point', name: 'point', kind: 'point', planeId: 'free', at: previous },
    ];
    expect([...sketchProfileFeatureIds({ ...sketch, features }, 'line')]).toEqual(['line']);
    expect([...sketchProfileFeatureIds({ ...sketch, features }, 'point')].sort()).toEqual(['line', 'point', 'prior']);
  });
  it('keeps the original 40x30x10 body and resolves three current top vertices into the 5mm triangular extrusion', async () => {
    const { document } = fixture(), original = JSON.stringify(document), b = bridge();
    const result = await recomputePart(document, b.kernel);
    expect(result.errors).toEqual([]);
    expect(result.bodies.map(body => body.featureId)).toEqual(['extrude-1', 'extrude-2']);
    const steps = b.recomputeSolids.mock.calls.at(-1)?.[0];
    expect(steps?.map(step => step.featureId)).toEqual(['extrude-1', 'extrude-2']);
    const first = steps?.[0].plan, second = steps?.[1].plan;
    if (first?.kind !== 'extrude' || second?.kind !== 'extrude') throw new Error('missing extrusion plans');
    expect(first.distance).toBe(10); expect(second.distance).toBe(5);
    expect(first.profile).toHaveLength(4); expect(second.profile).toHaveLength(3);
    expect(first.profile.map(curve => curve.kind === 'segment' ? curve.from : null))
      .toEqual([[0, 0, 0], [40, 0, 0], [40, 30, 0], [0, 30, 0]]);
    expect(second.profile.map(curve => curve.kind === 'segment' ? curve.from : null)).toEqual(top);
    // Analytic plan expectations; the fake bridge is not evidence of native volume.
    expect(40 * 30 * first.distance).toBe(12000);
    expect(40 * 30 / 2 * second.distance).toBe(3000);
    expect(JSON.stringify(document)).toBe(original);
  });
  it.each(['missing', 'ambiguous'] as const)('does not substitute saved coordinates for a %s current vertex', async mode => {
    const b = bridge(mode), result = await recomputePart(fixture().document, b.kernel);
    expect(result.errors.some(error => error.featureId === 'top-point-0')).toBe(true);
    expect(result.bodies.map(body => body.featureId)).toEqual(['extrude-1']);
    expect(b.recomputeSolids.mock.calls.at(-1)?.[0].map(step => step.featureId)).toEqual(['extrude-1']);
  });
  it.each(['self', 'mutual'] as const)('still blocks a real %s cycle and its downstream body', async mode => {
    const { document } = fixture(), sketch = document.sketches[0];
    const changed = replaceSketch(document, { ...sketch, features: sketch.features.map((feature, index) =>
      index === 0 && feature.kind === 'point' ? { ...feature, at: { mode: 'relative',
        base: { kind: 'subShape', ref: { bodyFeatureId: mode === 'self' ? 'extrude-1' : 'extrude-2', index: 0,
          fingerprint: { kind: 'vertex', position: [0, 0, 0] } } }, dx: expr('0'), dy: expr('0'), dz: expr('0') } } : feature) });
    const downstream = appendSolid(changed, extrudeFeature('extrude-3', { sketchId: sketch.id, faceFeatureId: 'top-face' }));
    const b = bridge(), result = await recomputePart(downstream, b.kernel);
    expect(result.errors.filter(error => error.code === 'circularReference').map(error => error.featureId))
      .toEqual(expect.arrayContaining(mode === 'self' ? ['extrude-1'] : ['extrude-1', 'extrude-2']));
    expect(result.bodies).toEqual([]);
    expect(b.recomputeSolids.mock.calls.every(([steps]) => steps.length === 0)).toBe(true);
  });
});

describe('revolve profile current-body dependency closure', () => {
  function unusedFixture(kind: 'point' | 'section') {
    const fixture = createFixture();
    const sketch = fixture.document.sketches[0];
    const unused: SketchFeature = kind === 'point'
      ? { id: 'later-point', name: 'later-point', kind: 'point', planeId: 'free',
        at: { mode: 'relative', base: { kind: 'subShape', ref: { bodyFeatureId: 'revolve-1', index: 0,
          fingerprint: { kind: 'vertex', position: [1, 2, 3] } } }, dx: expr('0'), dy: expr('0'), dz: expr('0') } }
      : { id: 'later-section', name: 'later-section', kind: 'planeSection', planeId: 'xy',
        targetFeatureId: 'revolve-1', construction: false };
    const document = withSolids(replaceSketch(fixture.document, { ...sketch, features: [...sketch.features, unused] }),
      revolveFeature('revolve-1', fixture.faceA, fixture.axisLine));
    return { document, fixture };
  }
  function fakeCurrentBridge() {
    const recomputeSolids = vi.fn<KernelBridge['recomputeSolids']>(steps => Promise.resolve({
      ...EMPTY_SOLID_OUTCOME, bodies: steps.map(step => ({ ...solidBody(step.featureId),
        vertices: [{ index: 0, position: [1, 2, 3] as const }] })),
    }));
    return { kernel: fakeBridge({ recomputeSolids }), recomputeSolids };
  }
  it.each(['point', 'section'] as const)('does not cycle the existing revolve on a later unused %s', async kind => {
    const { document } = unusedFixture(kind), before = JSON.stringify(document), b = fakeCurrentBridge();
    const result = await recomputePart(document, b.kernel);
    expect(result.errors.filter(error => error.code === 'circularReference')).toEqual([]);
    expect(result.bodies.map(body => body.featureId)).toEqual(['revolve-1']);
    expect(recomputeHistoryDependencies(document).get('revolve-1')).not.toContain('revolve-1');
    expect(historyDependencies(document, { includeSelf: true }).get('revolve-1')).toContain('revolve-1');
    expect(JSON.stringify(document)).toBe(before);
  });
  const SOURCE_FACE: SubShapeRef = { bodyFeatureId: 'source-body', index: 4,
    fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1200, position: [20, 15, 10], axis: [0, 0, 1], radius: null } };
  it('preserves the exact profile and axis plan with a separate axis sketch and unused later references', async () => {
    const { document, fixture } = unusedFixture('point');
    const sketch = document.sketches[0];
    const axis = sketch.features.find(feature => feature.id === fixture.axisLine.lineFeatureId);
    if (axis?.kind !== 'line') throw new Error('axis fixture is missing');
    const axisSketch: SketchDocument = { ...sketch, id: 'axis-sketch', name: 'axis-sketch',
      features: [{ ...axis, id: 'axis-other' }, { id: 'axis-unused', name: 'axis-unused', kind: 'planeSection',
        planeId: 'xy', targetFeatureId: 'revolve-1', construction: false }], constraints: [] };
    const feature = revolveFeature('revolve-1', fixture.faceA, { sketchId: 'axis-sketch', lineFeatureId: 'axis-other' });
    const changed = withSolids(addSketch({ ...document, solids: [] }, axisSketch), feature), b = fakeCurrentBridge();
    const result = await recomputePart(changed, b.kernel);
    expect(result.errors.filter(error => error.code === 'circularReference')).toEqual([]);
    expect(result.bodies.map(body => body.featureId)).toEqual(['revolve-1']);
    const plan = b.recomputeSolids.mock.calls.at(-1)?.[0].find(step => step.featureId === 'revolve-1')?.plan;
    if (plan?.kind !== 'revolve') throw new Error('missing revolve plan');
    expect(plan.profile).toHaveLength(4);
    expect(plan.axisOrigin).toEqual([1, 2, 3]);
    expect(plan.axisDirection[0]).toBeCloseTo(0.6, 12);
    expect(plan.axisDirection[1]).toBeCloseTo(0.8, 12);
    expect(plan.angle).toBeCloseTo(Math.PI, 12);
  });
  it.each(['same', 'separate'] as const)('tracks a used projected curve in the %s sketch axis closure', mode => {
    const fixture = createFixture(), sketch = fixture.document.sketches[0];
    const axis = sketch.features.find(feature => feature.id === fixture.axisLine.lineFeatureId);
    if (axis?.kind !== 'line') throw new Error('axis fixture is missing');
    const projection: SketchFeature = { id: 'axis-projection', name: 'axis-projection', kind: 'projectedCurve',
      planeId: 'xy', construction: false, source: SOURCE_FACE };
    const axisLine: SketchLineFeature = { ...axis, id: 'selected-axis', from: { mode: 'relative',
      base: { kind: 'vertex', featureId: projection.id, vertex: 'start' }, dx: expr('0'), dy: expr('0'), dz: expr('0') } };
    const extra = [projection, axisLine];
    const axisSketch = mode === 'same' ? { ...sketch, features: [...sketch.features, ...extra] }
      : { ...sketch, id: 'axis-sketch', name: 'axis-sketch', features: extra, constraints: [] };
    const document = mode === 'same' ? replaceSketch(fixture.document, axisSketch) : addSketch(fixture.document, axisSketch);
    const feature = revolveFeature('revolve-1', fixture.faceA, { sketchId: axisSketch.id, lineFeatureId: axisLine.id });
    const changed = withSolids(document, extrudeFeature('source-body', fixture.faceB), feature);
    expect(recomputeHistoryDependencies(changed).get('revolve-1')).toEqual(expect.arrayContaining(['axis-projection', 'source-body']));
  });
  it('tracks a used projected curve in the profile closure', () => {
    const fixture = createFixture(), sketch = fixture.document.sketches[0];
    const projection: SketchFeature = { id: 'profile-projection', name: 'profile-projection', kind: 'projectedCurve',
      planeId: 'xy', construction: false, source: SOURCE_FACE };
    const face: SketchFaceFeature = { id: 'projected-face', name: 'projected-face', kind: 'face', planeId: 'xy',
      boundary: [{ featureId: projection.id }], color: DEFAULT_FACE_COLOR };
    const changed = withSolids(replaceSketch(fixture.document, { ...sketch, features: [...sketch.features, projection, face] }),
      extrudeFeature('source-body', fixture.faceB), revolveFeature('revolve-1', { sketchId: sketch.id, faceFeatureId: face.id }, fixture.axisLine));
    expect(recomputeHistoryDependencies(changed).get('revolve-1')).toEqual(expect.arrayContaining(['profile-projection', 'source-body']));
  });
  it.each(['current', 'missing', 'ambiguous'] as const)('resolves the axis from the %s current body without saved-coordinate fallback', async mode => {
    const fixture = createFixture(), sketch = fixture.document.sketches[0];
    const features = sketch.features.map(feature => feature.id === fixture.axisLine.lineFeatureId && feature.kind === 'line'
      ? { ...feature, from: { mode: 'relative' as const, base: { kind: 'subShape' as const,
        ref: { bodyFeatureId: 'source-body', index: 0,
          fingerprint: { kind: 'vertex' as const, position: [0, 0, 10] as const } } },
        dx: expr('0'), dy: expr('0'), dz: expr('0') } } : feature);
    const document = withSolids(replaceSketch(fixture.document, { ...sketch, features }),
      extrudeFeature('source-body', fixture.faceB), revolveFeature('revolve-1', fixture.faceA, fixture.axisLine));
    const recomputeSolids = vi.fn<KernelBridge['recomputeSolids']>(steps => Promise.resolve({
      ...EMPTY_SOLID_OUTCOME, bodies: steps.map(step => ({ ...solidBody(step.featureId),
        vertices: step.featureId !== 'source-body' || mode === 'missing' ? []
          : mode === 'current' ? [{ index: 0, position: [0, 0, 10] as const }]
            : [{ index: 0, position: [0, -1, 10] as const }, { index: 0, position: [0, 1, 10] as const }] })),
    }));
    const result = await recomputePart(document, fakeBridge({ recomputeSolids }));
    if (mode === 'current') {
      expect(result.bodies.map(body => body.featureId)).toEqual(['source-body', 'revolve-1']);
      const plan = recomputeSolids.mock.calls.at(-1)?.[0].find(step => step.featureId === 'revolve-1')?.plan;
      if (plan?.kind !== 'revolve') throw new Error('missing revolve plan');
      expect(plan.axisOrigin).toEqual([0, 0, 10]);
    } else {
      expect(result.errors.some(error => error.featureId === fixture.axisLine.lineFeatureId)).toBe(true);
      expect(result.bodies.map(body => body.featureId)).toEqual(['source-body']);
    }
  });
  it.each(['self', 'mutual'] as const)('still rejects a real %s cycle', async mode => {
    const fixture = createFixture(), sketch = fixture.document.sketches[0];
    const firstFace = sketch.features.find(feature => feature.id === fixture.faceA.faceFeatureId);
    if (firstFace?.kind !== 'face') throw new Error('face fixture is missing');
    const pointId = firstFace.boundary[0].featureId;
    const features = sketch.features.map(feature => feature.id === pointId && feature.kind === 'point'
      ? { ...feature, at: { mode: 'relative' as const, base: { kind: 'subShape' as const,
        ref: { bodyFeatureId: mode === 'self' ? 'revolve-1' : 'extrude-2', index: 0,
          fingerprint: { kind: 'vertex' as const, position: [1, 2, 3] as const } } },
        dx: expr('0'), dy: expr('0'), dz: expr('0') } } : feature);
    const axis = revolveFeature('revolve-1', fixture.faceA, fixture.axisLine);
    const point: SketchFeature = { id: 'dependent-point', name: 'dependent-point', kind: 'point', planeId: 'free',
      at: { mode: 'relative', base: { kind: 'subShape', ref: { bodyFeatureId: 'revolve-1', index: 0,
        fingerprint: { kind: 'vertex', position: [1, 2, 3] } } }, dx: expr('0'), dy: expr('0'), dz: expr('0') } };
    const face: SketchFaceFeature = { id: 'dependent-face', name: 'dependent-face', kind: 'face', planeId: 'free',
      boundary: [{ featureId: point.id }], color: DEFAULT_FACE_COLOR };
    const document = withSolids(replaceSketch(fixture.document, { ...sketch, features: [...features, point, face] }),
      axis, extrudeFeature('extrude-2', { sketchId: sketch.id, faceFeatureId: face.id }));
    const b = fakeCurrentBridge(), result = await recomputePart(document, b.kernel);
    expect(result.errors.filter(error => error.code === 'circularReference').map(error => error.featureId))
      .toEqual(expect.arrayContaining(mode === 'self' ? ['revolve-1'] : ['revolve-1', 'extrude-2']));
    expect(result.bodies).toEqual([]);
  });
});
