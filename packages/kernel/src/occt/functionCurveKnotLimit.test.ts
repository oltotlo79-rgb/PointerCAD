import { describe, expect, it, vi } from 'vitest';

import type { OpenCascadeInstance } from 'opencascade.js/dist/opencascade.full.js';
import { functionCurvePolylines } from './functionCurvePolylines.js';
import type * as ImportedMakeFunctionCurve from './makeFunctionCurve.js';

/**
 * 切断後の折れ線の節点数の断り(元の条件 `!Number.isSafeInteger(count) || count > 200_000` と元の文)が、
 * 符号 knotLimit の失敗の結果になる事。実 OCCT では正しい入力からこの数に届かない(点数の上限が先に断る)ので、
 * 関数曲線の作り方だけを差し替え、読み取りに使う OCCT の口は最小の偽物で与える。
 */
vi.mock('./makeFunctionCurve.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ImportedMakeFunctionCurve>();
  return { ...actual, makeFunctionCurve: () => ({ status: 'shape', shape: {}, delete: () => undefined }) };
});

const BSPLINE = 7, EDGE = 6;

function fakeOcct(knotCount: number): OpenCascadeInstance {
  const deletable = <T extends object>(value: T): T & { delete(): void } => ({ ...value, delete: () => undefined });
  const spline = { NbKnots: () => knotCount, Knot: () => 0 };
  const fake = {
    GeomAbs_CurveType: { GeomAbs_BSplineCurve: BSPLINE, GeomAbs_Line: 0 },
    TopAbs_ShapeEnum: { TopAbs_EDGE: EDGE },
    TopAbs_Orientation: { TopAbs_REVERSED: 1 },
    TopExp: { MapShapes_2: () => undefined },
    TopoDS: { Edge_1: () => deletable({ Orientation_1: () => 0 }) },
    TopTools_IndexedMapOfShape_1: class { Size() { return 1; } FindKey() { return deletable({ ShapeType: () => EDGE }); } delete() {} },
    BRepAdaptor_Curve_2: class {
      FirstParameter() { return 0; } LastParameter() { return 1; } GetType() { return BSPLINE; }
      Degree() { return 1; } IsRational() { return false; } BSpline() { return deletable({ get: () => spline }); } delete() {}
    },
  };
  return fake as unknown as OpenCascadeInstance;
}

const spec = { components: [[[0, 0, 0], [1, 0, 0]]], bounds: { minimum: [-1, -1, -1], maximum: [2, 2, 2] } } as const;

describe('切断後の関数曲線の節点数の断り(符号 knotLimit)', () => {
  it.each([200_001, Number.NaN, 2.5, Number.MAX_SAFE_INTEGER + 2])('節点数 %s は元の文のまま符号 knotLimit の失敗になる', (count) => {
    expect(functionCurvePolylines(fakeOcct(count), spec)).toEqual({
      status: 'failed', message: '関数曲線の節点数が上限を超えています。', diagnostic: 'knotLimit',
    });
  });
});
