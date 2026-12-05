import { describe, expect, it } from 'vitest';

import { expressionValueFromNumber as number } from '@pointercad/expression';
import { absoluteCoordinate, appendFeature, createEmptyPartDocument, createPointFeature, replaceSketch,
  resolveSketch, type MeasureOutcome, type PartDocument, type SketchPointArrayFeature } from '@pointercad/model';

import {
  defaultDensityMaterialId,
  densityOf,
  describeMeasureKinds,
  describeMeasureTargets,
  formatMeasurePoint,
  formatMeasureValue,
  formatMoments,
  isValidDensity,
  massPropertiesView,
  measureTargetNames,
  measurementFromDistance,
  measurementOf,
  measureToolReadiness,
  runMeasure,
  toModelMeasureTargets,
  type MassPropertiesResult,
  type PartMeasurer,
  shortNumber,
} from './measureCommands.js';
import { formatArea, formatVolume } from './measureFormatting.js';
import {
  measureLocally,
  measureReadiness,
  type LocalMeasureResult,
  type MeasureBody,
  type MeasureKind,
  type MeasureTarget,
} from './measure.js';
import type { SolidEdgeEntry, SolidFaceEntry, SolidVertexEntry } from './subShapeSelection.js';

/*
  検査に使う立体は `measure.test.ts` と同じ 40×30×10 の板(角を原点に置く)と、
  そこから 50mm 離した同じ大きさの板の 2 つ。期待値はすべて手で出す。

    体積          40 × 30 × 10 = 12000 mm³
    上下の面      1200 mm²、間の距離 10 mm
    隣り合う面    なす角 90 度
    2 つの板の隙間 x=40 の面と x=90 の面で 50 mm
*/

const NO_MESH = { edgePositions: new Float32Array() };

function planeFace(
  index: number,
  area: number,
  centroid: readonly [number, number, number],
  normal: readonly [number, number, number],
): SolidFaceEntry {
  return {
    index,
    surfaceKind: 'plane',
    area,
    centroid,
    axis: normal,
    radius: null,
    triangleOffset: index * 2,
    triangleCount: 2,
  };
}

function lineEdge(
  index: number,
  start: readonly [number, number, number],
  end: readonly [number, number, number],
): SolidEdgeEntry {
  const delta: readonly [number, number, number] = [
    end[0] - start[0],
    end[1] - start[1],
    end[2] - start[2],
  ];
  const length = Math.hypot(delta[0], delta[1], delta[2]);
  return {
    index,
    curveKind: 'line',
    length,
    midpoint: [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2, (start[2] + end[2]) / 2],
    start,
    end,
    axis: [delta[0] / length, delta[1] / length, delta[2] / length],
    radius: null,
    segmentOffset: index,
    segmentCount: 1,
  };
}

function vertexAt(index: number, position: readonly [number, number, number]): SolidVertexEntry {
  return { index, position };
}

/** 40×30×10 の板を、原点から `offsetX` だけずらして作る。 */
function board(featureId: string, offsetX: number): MeasureBody {
  const x = (value: number): number => value + offsetX;
  return {
    featureId,
    mesh: NO_MESH,
    volume: 12000,
    faces: [
      planeFace(0, 1200, [x(20), 15, 0], [0, 0, -1]),
      planeFace(1, 1200, [x(20), 15, 10], [0, 0, 1]),
      planeFace(2, 400, [x(20), 0, 5], [0, -1, 0]),
      planeFace(3, 400, [x(20), 30, 5], [0, 1, 0]),
      planeFace(4, 300, [x(0), 15, 5], [-1, 0, 0]),
      planeFace(5, 300, [x(40), 15, 5], [1, 0, 0]),
    ],
    edges: [
      lineEdge(0, [x(0), 0, 0], [x(40), 0, 0]),
      lineEdge(1, [x(40), 0, 0], [x(40), 30, 0]),
      lineEdge(2, [x(0), 0, 0], [x(0), 0, 10]),
    ],
    vertices: [
      vertexAt(0, [x(0), 0, 0]),
      vertexAt(1, [x(40), 0, 0]),
      vertexAt(2, [x(40), 30, 0]),
      vertexAt(3, [x(0), 30, 0]),
      vertexAt(4, [x(0), 0, 10]),
      vertexAt(5, [x(40), 0, 10]),
      vertexAt(6, [x(40), 30, 10]),
      vertexAt(7, [x(0), 30, 10]),
    ],
  };
}

const FIRST = board('extrude-1', 0);
/** 50mm 離した 2 枚目(x=90〜130)。1 枚目の右の面(x=40)との隙間は 50mm。 */
const SECOND = board('extrude-2', 90);
const BODIES: readonly MeasureBody[] = [FIRST, SECOND];

const DOCUMENT: PartDocument = createEmptyPartDocument();

/** 何を聞かれたかを覚えるカーネルの偽物。往復の回数まで検査で固定する。 */
function fakeMeasurer(outcome: MeasureOutcome): {
  readonly measurer: PartMeasurer;
  readonly calls: { kind: string; count: number }[];
} {
  const calls: { kind: string; count: number }[] = [];
  const measurer: PartMeasurer = (_document, _targets, kind) => {
    calls.push({ kind, count: calls.length + 1 });
    return Promise.resolve(outcome);
  };
  return { measurer, calls };
}

/** その選択で測る相手を引く(`runMeasure` と同じ手順)。 */
function targetsOf(selection: readonly string[]): readonly MeasureTarget[] {
  return measureReadiness(selection, BODIES).targets;
}

/**
 * 一覧から測った結果。出せないときはテストの前提が壊れているので落とす
 * (`resolvePart.test.ts` の `extrudePlan` と同じ流儀)。
 */
function localOf(kind: MeasureKind, targets: readonly MeasureTarget[]): LocalMeasureResult {
  const result = measureLocally(kind, targets, BODIES);
  if (result === null) {
    throw new Error(`テストの前提が壊れている: ${kind} を一覧から測れない`);
  }
  return result;
}

describe('「測る」の押せる条件(NFR-UX-5、タスク32)', () => {
  it('何も選んでいなければ押せず、理由は「1 つか 2 つ選んでください」', () => {
    const readiness = measureToolReadiness([], BODIES);
    expect(readiness.ready).toBe(false);
    expect(readiness.reasonKey).toBe('measureError.nothingSelected');
  });

  it('頂点 2 つ・面 2 枚・立体 2 つはどれも押せる', () => {
    expect(
      measureToolReadiness(['extrude-1#vertex:0', 'extrude-1#vertex:6'], BODIES).ready,
    ).toBe(true);
    expect(measureToolReadiness(['extrude-1#face:0', 'extrude-1#face:1'], BODIES).ready).toBe(true);
    expect(measureToolReadiness(['extrude-1', 'extrude-2'], BODIES).ready).toBe(true);
  });

  it('3 つ以上選んでいたら押せず、理由は「2 つまで」', () => {
    const readiness = measureToolReadiness(
      ['extrude-1#vertex:0', 'extrude-1#vertex:1', 'extrude-1#vertex:2'],
      BODIES,
    );
    expect(readiness.ready).toBe(false);
    expect(readiness.reasonKey).toBe('measureError.tooMany');
  });

  it('押せるときは理由を持たない(押せる/押せないの表し方を 1 つにする)', () => {
    expect(measureToolReadiness(['extrude-1'], BODIES).reasonKey).toBeNull();
  });
});

describe('FIX-02 display conversion and density bounds', () => {
  it('converts lengths, squared/cubed units and centroid without mutating the result', () => {
    const distance: LocalMeasureResult = { kind: 'pointDistance', value: 25.4, unit: 'mm', segment: null };
    expect(formatMeasureValue(distance, 'inch')).toBe('1.000 in');
    expect(formatMeasureValue({ ...distance, unit: 'mm2', value: 25.4 ** 2 }, 'inch')).toBe('1.000 in²');
    expect(formatMeasureValue({ ...distance, unit: 'mm3', value: 25.4 ** 3 }, 'inch')).toBe('1.000 in³');
    expect(formatMeasurePoint([25.4, -25.4, -1e-18], 'inch')).toBe('1.000, -1.000, 0.000 in');
    // 画面は有効 6 桁(UI の点検の指摘 26、利用者の決定 2026-11-14)。全桁は digits='full' で説明へ。
    expect(formatMeasurePoint([1.23456789, 0, 0])).toBe('1.23457, 0, 0 mm');
    expect(formatMeasurePoint([1.23456789, 0, 0], 'mm', 'full')).toBe('1.234568, 0, 0 mm');
    expect(distance.value).toBe(25.4);
  });

  it.each([0, -1, -0.5, Infinity, -Infinity, NaN])('rejects a nonphysical density of %s at the view boundary', density => {
    expect(isValidDensity(density)).toBe(false);
    expect(() => massPropertiesView({ bodyFeatureId: 'box', volume: 1000, area: 600,
      centreOfMass: [0, 0, 0], principalMoments: [1, 2, 3] }, density)).toThrow(RangeError);
  });

  it('captures distinct subshape labels even on the same named body', () => {
    const names = measureTargetNames(DOCUMENT, ['extrude-1#vertex:0', 'extrude-1#vertex:1']);
    expect(names).toEqual(['extrude-1 / 頂点 1', 'extrude-1 / 頂点 2']);
  });

  it('captures the names of actual sketch points and distinguishes members of a point array', async () => {
    const empty = createEmptyPartDocument();
    const array: SketchPointArrayFeature = { id: 'pointArray-1', name: '測定用の点列', kind: 'pointArray',
      planeId: 'xy', layout: { kind: 'linear', base: absoluteCoordinate(0, 0, 0),
        azimuth: number(0), spacing: number(25.4), count: number(2) } };
    const sketchDocument = appendFeature(appendFeature(empty.sketches[0], array),
      createPointFeature(empty.sketches[0], absoluteCoordinate(50.8, 0, 0)));
    const document = replaceSketch(empty, sketchDocument);
    const sketch = resolveSketch(sketchDocument);
    const result = await runMeasure({ document, sketch, selection: ['pointArray-1#0', 'pointArray-1#1'], bodies: [], measurer: null });
    expect(result).toMatchObject({ ok: true, measurement: {
      targetNames: ['測定用の点列 / 1番目', '測定用の点列 / 2番目'],
      result: { value: 25.4, segment: [[0, 0, 0], [25.4, 0, 0]] },
    } });
    const mixed = await runMeasure({ document, sketch, selection: ['point-1', 'extrude-1#vertex:0'], bodies: BODIES, measurer: null });
    expect(mixed).toMatchObject({ ok: true, measurement: {
      targetNames: ['点1', 'extrude-1 / 頂点 1'], result: { value: 50.8 },
    } });
  });
});

describe('選んでいるものと測れるものの要約(プロパティ欄)', () => {
  it('選んだ順に種類の札を並べる', () => {
    expect(describeMeasureTargets(targetsOf(['extrude-1#face:0', 'extrude-1#face:1']))).toBe(
      '面 / 面',
    );
    expect(describeMeasureTargets(targetsOf(['extrude-1', 'extrude-2']))).toBe('ソリッド / ソリッド');
  });

  it('測れる種類は見出しで並べ、先頭が既定', () => {
    const kinds = measureReadiness(['extrude-1#face:0', 'extrude-1#face:1'], BODIES).kinds;
    expect(describeMeasureKinds(kinds)).toBe('面と面の距離 / 面と面の角度');
  });
});

describe('プロパティ欄の値の書式(統括の指示: 距離・角度・面積・体積)', () => {
  it('距離は formatLength(1000mm 以上は m)', () => {
    expect(formatMeasureValue({ kind: 'pointDistance', value: 10, unit: 'mm', segment: null })).toBe(
      '10 mm',
    );
    expect(
      formatMeasureValue({ kind: 'pointDistance', value: 1500, unit: 'mm', segment: null }),
    ).toBe('1.5 m');
  });

  it('角度は度で小数 2 桁', () => {
    expect(formatMeasureValue({ kind: 'faceAngle', value: 90, unit: 'degree', segment: null })).toBe(
      '90.00 度',
    );
    expect(
      formatMeasureValue({ kind: 'faceAngle', value: 45.678, unit: 'degree', segment: null }),
    ).toBe('45.68 度');
  });

  it('面積は mm²、体積は mm³', () => {
    expect(formatMeasureValue({ kind: 'faceArea', value: 1200, unit: 'mm2', segment: null })).toBe(
      '1200 mm²',
    );
    expect(
      formatMeasureValue({ kind: 'bodyVolume', value: 12000, unit: 'mm3', segment: null }),
    ).toBe('12000 mm³');
  });

  it('体積・面積・重心・慣性は画面に有効 6 桁、全桁は説明へ、許容差以内は 0、渡した値は変えない(指摘 26)', () => {
    const volume = 18571.68146928204;
    const before = volume;
    expect(formatMeasureValue({ kind: 'bodyVolume', value: volume, unit: 'mm3', segment: null })).toBe('18571.7 mm³');
    expect(formatMeasureValue({ kind: 'faceArea', value: 1234.5678912, unit: 'mm2', segment: null })).toBe('1234.57 mm²');
    // 値・単位の担当は渡されなければ全桁、表示の側が短い数(有効 6 桁)を渡す。
    expect(formatVolume(volume)).toBe('18571.6814693');
    expect(formatArea(0.0729868291265)).toBe('0.0729868291265');
    expect(formatVolume(0.0729868291265, 'mm', shortNumber)).toBe('0.0729868');
    expect(formatVolume(4e-7, 'mm', shortNumber)).toBe('0');
    expect(volume).toBe(before);
    expect(formatMoments([4186.666666666667, 1, 2])).toBe('4186.67, 1, 2 g·mm²');
    expect(formatMoments([4186.666666666667, 1, 2], 'full')).toBe('4186.66666667, 1, 2 g·mm²');
    // inch の表示は今の決まり(小数 3 桁)のまま。
    expect(formatVolume(25.4 ** 3, 'inch')).toBe('1.000');
  });

  it.each([
    {
      kind: 'bodyVolume', value: 8, unit: 'mm3', // 独立評価 B の 2 mm 角の立方体
      mm: ['8 mm³', '8 mm³'],
      inch: ['0.000 in³', '0.000488189952758 in³'],
    },
    {
      kind: 'bodyVolume', value: 4e-7, unit: 'mm3',
      mm: ['0 mm³', '0.0000004 mm³'],
      inch: ['0.000 in³', '0.0000000000244094976379 in³'],
    },
    {
      kind: 'faceArea', value: 0.24, unit: 'mm2',
      mm: ['0.24 mm²', '0.24 mm²'],
      inch: ['0.000 in²', '0.000372000744001 in²'],
    },
    {
      kind: 'faceArea', value: 1234.5678912345, unit: 'mm2',
      mm: ['1234.57 mm²', '1234.56789123 mm²'],
      inch: ['1.914 in²', '1.91358405858 in²'],
    },
    {
      kind: 'pointDistance', value: -0.0012345678901234, unit: 'mm',
      mm: ['-0.00123456789012 mm', '-0.00123456789012 mm'],
      inch: ['-0.000 in', '-0.0000486050350442 in'],
    },
    {
      kind: 'edgeLength', value: 1500.123456789, unit: 'mm',
      mm: ['1.50012345679 m', '1.50012345679 m'],
      inch: ['59.060 in', '59.0599786137 in'],
    },
    {
      kind: 'faceAngle', value: 0.0012345678901234, unit: 'degree',
      mm: ['0.00 度', '0.00123456789012 度'],
      inch: ['0.00 度', '0.00123456789012 度'],
    },
  ] as const)('$kind $value の本文と詳細を mm・inch で表示する(FR-811、FR-1122)', ({ kind, value, unit, mm, inch }) => {
    const result: LocalMeasureResult = { kind, value, unit, segment: null };
    expect(formatMeasureValue(result, 'mm')).toBe(mm[0]);
    expect(formatMeasureValue(result, 'mm', 'full')).toBe(mm[1]);
    expect(formatMeasureValue(result, 'inch')).toBe(inch[0]);
    expect(formatMeasureValue(result, 'inch', 'full')).toBe(inch[1]);
    expect(result.value).toBe(value);
  });

  it('重心と慣性モーメントは 3 つ並べて単位を添える', () => {
    expect(formatMeasurePoint([10, 10, 10])).toBe('10, 10, 10 mm');
    expect(formatMoments([1, 2, 3])).toBe('1, 2, 3 g·mm²');
  });

  it('重心の表示だけは 1nm まで丸める(積分の誤差を「0」と書く)', () => {
    /*
      左右対称な箱の重心でも、カーネルの積分は 1.22e-17 のような誤差を残す
      (2026-09-05 のヘッドレスで実測)。12 桁の表示規則をそのまま当てると
      「0.0000000000000000122124532709」になり、真ん中にあることが読み取れない。
    */
    expect(formatMeasurePoint([1.2212453270876722e-17, 1.7763568394002505e-17, 0])).toBe(
      '0, 0, 0 mm',
    );
    // 1nm より大きいずれは残す(測った値をむやみに丸めない)。
    expect(formatMeasurePoint([0.0000015, 0, 0])).toBe('0.000002, 0, 0 mm');
    // −0 は「0」と書く。
    expect(formatMeasurePoint([-1e-18, 0, 0])).toBe('0, 0, 0 mm');
  });
});

describe('画面へ出す 1 件の組み立て(タスク31 の入れ物へ渡す形)', () => {
  it('2 点の距離は線 1 本。札は小数 3 桁のまま(画面とプロパティで書式が違う)', () => {
    const targets = targetsOf(['extrude-1#vertex:0', 'extrude-1#vertex:6']);
    const measurement = measurementOf(localOf('pointDistance', targets), targets, BODIES);
    expect(measurement.text).toBe('50.990 mm');
    expect(measurement.angle).toBeNull();
    expect(measurement.result.segment).toEqual([
      [0, 0, 0],
      [40, 30, 10],
    ]);
  });

  it('面 2 枚の角度は弧の描き方を添える(頂は重心の中点、向きは鋭角側へそろえる)', () => {
    const targets = targetsOf(['extrude-1#face:1', 'extrude-1#face:5']);
    const measurement = measurementOf(localOf('faceAngle', targets), targets, BODIES);
    expect(measurement.result.value).toBeCloseTo(90, 9);
    expect(measurement.angle).not.toBeNull();
    // 上面の重心 [20,15,10] と右面の重心 [40,15,5] の中点。
    expect(measurement.angle?.apex).toEqual([30, 15, 7.5]);
    expect(measurement.angle?.from).toEqual([0, 0, 1]);
    expect(measurement.angle?.to).toEqual([1, 0, 0]);
    expect(measurement.angle?.radius).toBeGreaterThan(0);
  });

  it('向かい合う面どうしは 2 枚目の法線を鋭角側へ裏返す(逆向きの 2 本を描かない)', () => {
    const targets = targetsOf(['extrude-1#face:0', 'extrude-1#face:1']);
    const measurement = measurementOf(localOf('faceAngle', targets), targets, BODIES);
    // 下面 [0,0,-1] と上面 [0,0,1] は逆向き。上面の側を裏返すので 2 本は同じ向きになる。
    expect(measurement.angle?.from[2]).toBeCloseTo(-1, 9);
    expect(measurement.angle?.to[2]).toBeCloseTo(-1, 9);
    // なす角は 0 度(面の裏表を区別しない、`measure.ts` と同じ扱い)。
    expect(measurement.result.value).toBeCloseTo(0, 9);
  });

  it('辺 2 本の角度は共有する角を頂にする', () => {
    const targets = targetsOf(['extrude-1#edge:0', 'extrude-1#edge:2']);
    const measurement = measurementOf(localOf('edgeAngle', targets), targets, BODIES);
    expect(measurement.result.value).toBeCloseTo(90, 9);
    // 辺0 は [0,0,0]→[40,0,0]、辺2 は [0,0,0]→[0,0,10]。共有する角は原点。
    expect(measurement.angle?.apex).toEqual([0, 0, 0]);
    expect(measurement.angle?.from).toEqual([40, 0, 0]);
    expect(measurement.angle?.to).toEqual([0, 0, 10]);
  });

  it('面積は面の重心に、体積は立体の真ん中に札だけを置く', () => {
    const faceTargets = targetsOf(['extrude-1#face:1']);
    const face = measurementOf(localOf('faceArea', faceTargets), faceTargets, BODIES);
    expect(face.anchor).toEqual([20, 15, 10]);
    expect(face.result.segment).toBeNull();

    const bodyTargets = targetsOf(['extrude-1']);
    const body = measurementOf(localOf('bodyVolume', bodyTargets), bodyTargets, BODIES);
    // 8 頂点の平均。
    expect(body.anchor).toEqual([20, 15, 5]);
  });

  it('カーネルの最短距離は 2 つの最近点を結ぶ線になる', () => {
    const measurement = measurementFromDistance('bodyDistance', 50, [40, 15, 5], [90, 15, 5]);
    expect(measurement.text).toBe('50.000 mm');
    expect(measurement.result.kind).toBe('bodyDistance');
    expect(measurement.result.segment).toEqual([
      [40, 15, 5],
      [90, 15, 5],
    ]);
    expect(measurement.anchor).toBeNull();
  });
});

describe('model の橋渡しへ渡す形(タスク29 の MeasureTarget)', () => {
  it('立体そのものは指紋を持たず、部分形状は指紋つきの参照を持つ', () => {
    const bodies = toModelMeasureTargets(targetsOf(['extrude-1', 'extrude-2']));
    expect(bodies.map((target) => target.bodyFeatureId)).toEqual(['extrude-1', 'extrude-2']);
    expect(bodies.every((target) => target.subShape === null)).toBe(true);

    const faces = toModelMeasureTargets(targetsOf(['extrude-1#face:0', 'extrude-1#face:1']));
    expect(faces[0].subShape?.index).toBe(0);
    expect(faces[0].subShape?.fingerprint.kind).toBe('face');
  });
});

describe('測る 1 手(§2.10.2 の往復の切り分け)', () => {
  it('2 点の距離はカーネルを呼ばずに測れる', async () => {
    const { measurer, calls } = fakeMeasurer({ kind: 'failed', message: '呼ばれないはず' });
    const outcome = await runMeasure({
      document: DOCUMENT,
      selection: ['extrude-1#vertex:0', 'extrude-1#vertex:6'],
      bodies: BODIES,
      measurer,
    });
    expect(outcome.ok).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('立体 2 つの隙間はカーネルへ 1 往復だけ(§0.a-0.69)', async () => {
    const { measurer, calls } = fakeMeasurer({
      kind: 'distance',
      distance: 50,
      pointA: [40, 15, 5],
      pointB: [90, 15, 5],
      inner: false,
    });
    const outcome = await runMeasure({
      document: DOCUMENT,
      selection: ['extrude-1', 'extrude-2'],
      bodies: BODIES,
      measurer,
    });
    expect(outcome.ok && outcome.measurement.result.kind).toBe('bodyDistance');
    expect(outcome.ok && outcome.measurement.result.value).toBe(50);
    expect(calls.map((call) => call.kind)).toEqual(['distance']);
  });

  it('立体 1 つは体積を一覧から出し、質量特性だけをカーネルへ聞く(FR-1101)', async () => {
    const { measurer, calls } = fakeMeasurer({
      kind: 'massProperties',
      volume: 12000,
      area: 3400,
      centreOfMass: [20, 15, 5],
      principalMoments: [1, 2, 3],
      principalAxes: [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
    });
    const outcome = await runMeasure({
      document: DOCUMENT,
      selection: ['extrude-1'],
      bodies: BODIES,
      measurer,
    });
    expect(outcome.ok && outcome.measurement.result.kind).toBe('bodyVolume');
    expect(outcome.ok && outcome.measurement.result.value).toBe(12000);
    expect(outcome.ok && outcome.massProperties?.centreOfMass).toEqual([20, 15, 5]);
    expect(calls.map((call) => call.kind)).toEqual(['massProperties']);
  });

  it('何も選んでいなければ測らず、日本語の理由を返す(NFR-UX-5)', async () => {
    const outcome = await runMeasure({
      document: DOCUMENT,
      selection: [],
      bodies: BODIES,
      measurer: null,
    });
    expect(outcome.ok).toBe(false);
    expect(!outcome.ok && outcome.reasonKey).toBe('measureError.nothingSelected');
  });

  it('カーネルが無いときは往復の要る測定だけを断る', async () => {
    const outcome = await runMeasure({
      document: DOCUMENT,
      selection: ['extrude-1', 'extrude-2'],
      bodies: BODIES,
      measurer: null,
    });
    expect(!outcome.ok && outcome.reasonKey).toBe('measureError.failed');
  });

  it('カーネルが投げても落ちず、断りに変える(NFR-RE-1)', async () => {
    const measurer: PartMeasurer = () => Promise.reject(new Error('Worker が落ちた'));
    const outcome = await runMeasure({
      document: DOCUMENT,
      selection: ['extrude-1', 'extrude-2'],
      bodies: BODIES,
      measurer,
    });
    expect(!outcome.ok && outcome.reasonKey).toBe('measureError.failed');
  });

  it('Workerが返した選び直しの理由を距離測定へ渡す', async () => {
    const { measurer } = fakeMeasurer({ kind: 'failed', message: '旧理由', diagnostic: 'missingSubShape' });
    expect(await runMeasure({ document: DOCUMENT, selection: ['extrude-1', 'extrude-2'], bodies: BODIES, measurer }))
      .toEqual({ ok: false, reasonKey: 'measureError.missingSubShape' });
  });

  it('体積を表示したまま、質量特性の失敗理由を渡す', async () => {
    const { measurer } = fakeMeasurer({ kind: 'failed', message: '旧理由', diagnostic: 'massUnavailable' });
    expect(await runMeasure({ document: DOCUMENT, selection: ['extrude-1'], bodies: BODIES, measurer }))
      .toMatchObject({ ok: true, measurement: { result: { kind: 'bodyVolume' } },
        massProperties: null, massPropertiesErrorKey: 'measureError.massUnavailable' });
  });

  it('質量特性が測れなくても、体積の測定そのものは断らない', async () => {
    const { measurer } = fakeMeasurer({ kind: 'failed', message: '測れませんでした' });
    const outcome = await runMeasure({
      document: DOCUMENT,
      selection: ['extrude-1'],
      bodies: BODIES,
      measurer,
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.ok && outcome.massProperties).toBeNull();
  });
});

describe('質量特性(FR-1101、§0.a-0.31、§0.a-0.32)', () => {
  /** 10×20×30 の箱。X 軸まわりの体積の 2 次モーメントは V(b²+c²)/12 = 650000 mm⁵。 */
  const BOX_10_20_30: MassPropertiesResult = {
    bodyFeatureId: 'box-1',
    volume: 6000,
    area: 2200,
    centreOfMass: [5, 10, 15],
    principalMoments: [650000, 500000, 250000],
  };

  it('100×100×10 の板を鋼(7.85)で 785 g(計画書 §2.10.3)', () => {
    const plate: MassPropertiesResult = {
      bodyFeatureId: 'extrude-1',
      volume: 100000,
      area: 24000,
      centreOfMass: [0, 0, 0],
      principalMoments: [0, 0, 0],
    };
    expect(massPropertiesView(plate, 7.85).mass).toBeCloseTo(785, 9);
  });

  it('箱 10×20×30 を鋼で 47.1 g、X 軸まわりの慣性は 5102.5 g·mm²(計画書 §2.10.3)', () => {
    const view = massPropertiesView(BOX_10_20_30, 7.85);
    expect(view.mass).toBeCloseTo(47.1, 9);
    expect(view.moments[0]).toBeCloseTo(5102.5, 6);
  });

  it('材料をアルミ(2.68)にすると質量が変わる', () => {
    const steel = massPropertiesView(BOX_10_20_30, densityOf('steel')).mass;
    const aluminum = massPropertiesView(BOX_10_20_30, densityOf('aluminum')).mass;
    expect(steel).toBeCloseTo(47.1, 9);
    expect(aluminum).toBeCloseTo(16.08, 9);
    expect(aluminum).toBeLessThan(steel);
  });

  it('既定の材料は外観のプリセットから決まる(§0.a-0.31)', () => {
    expect(defaultDensityMaterialId('aluminum', null)).toBe('aluminum');
    expect(defaultDensityMaterialId('stainless', null)).toBe('stainless');
    expect(defaultDensityMaterialId('wood', 'oak')).toBe('wood-oak');
    // 対応の無い外観(既定・鏡)は鋼にする。
    expect(defaultDensityMaterialId('default', null)).toBe('steel');
    expect(defaultDensityMaterialId('mirror', null)).toBe('steel');
  });

  it('知らない材料の密度は既定の材料(鋼 7.85)へ落とす', () => {
    expect(densityOf('steel')).toBe(7.85);
    expect(densityOf('aluminum')).toBe(2.68);
    expect(densityOf('この材料はない')).toBe(7.85);
  });

  it('密度は掛けるだけで丸めない(rules/04 の数値精度)', () => {
    const view = massPropertiesView(BOX_10_20_30, 1.234_567_891_234);
    expect(view.mass).toBe(6000 * 1.234_567_891_234 * 1e-3);
  });
});

describe('測る手立ての差し込み(タスク32 の配線)', () => {
  it('カーネルが「形が見つからない」と断ったら、そのまま断りに変える(§0.a-0.30)', async () => {
    const { measurer, calls } = fakeMeasurer({
      kind: 'failed',
      message: '測れませんでした。もう一度お試しください。',
    });
    const outcome = await runMeasure({
      document: DOCUMENT,
      selection: ['extrude-1', 'extrude-2'],
      bodies: BODIES,
      measurer,
    });
    expect(calls).toHaveLength(1);
    expect(!outcome.ok && outcome.reasonKey).toBe('measureError.failed');
  });
});

describe('測定の札が表示の単位で出る(P6 タスク3 の配線、FR-811)', () => {
  it('一覧から出せた測定の札は inch で出る(値は mm のまま)', () => {
    const targets = targetsOf(['extrude-1#vertex:0', 'extrude-1#vertex:6']);
    const local = localOf('pointDistance', targets);
    expect(measurementOf(local, targets, BODIES, 'inch').text).toBe('2.007 in');
    // 単位を省いたとき・mm を渡したときは P5 までと 1 文字も変わらない。
    expect(measurementOf(local, targets, BODIES).text).toBe('50.990 mm');
    expect(measurementOf(local, targets, BODIES, 'mm').text).toBe('50.990 mm');
    // 測った値そのものは mm のまま(NFR-RE-3)。
    expect(measurementOf(local, targets, BODIES, 'inch').result.value).toBe(local.value);
  });

  it('カーネルの最短距離の札も inch で出る', () => {
    expect(measurementFromDistance('bodyDistance', 50.8, [0, 0, 0], [50.8, 0, 0], 'inch').text).toBe(
      '2.000 in',
    );
    expect(measurementFromDistance('bodyDistance', 50.8, [0, 0, 0], [50.8, 0, 0]).text).toBe(
      '50.800 mm',
    );
  });

  it('角度の札は表示の単位に影響されない(FR-205)', () => {
    const targets = targetsOf(['extrude-1#face:1', 'extrude-1#face:5']);
    const local = localOf('faceAngle', targets);
    expect(measurementOf(local, targets, BODIES, 'inch').text).toBe(
      measurementOf(local, targets, BODIES, 'mm').text,
    );
  });
});


describe('R21 provenance captured by the actual measurement branch', () => {
  it.each([
    ['mesh', 'triangles'], ['solid', 'brep'], ['shell', 'brep'], ['mixed', 'brep'], [undefined, undefined],
  ] as const)('records the actual volume source for bodyKind %s', async (bodyKind, provenance) => {
    const body: MeasureBody = { featureId: 'imported-1', mesh: NO_MESH, volume: 16387.064,
      faces: [], edges: [], vertices: [], ...(bodyKind === undefined ? {} : { bodyKind }) };
    const outcome = await runMeasure({ document: DOCUMENT, selection: ['imported-1'],
      bodies: [body], measurer: null, lengthUnit: 'inch' });
    expect(outcome).toMatchObject({ ok: true, measurement: { result: { value: 16387.064 }, text: '1.000 in³' } });
    expect(outcome.ok && outcome.measurement.result.provenance).toBe(provenance);
  });
  it('keeps the kernel distance source through display-unit conversion', async () => {
    const { measurer, calls } = fakeMeasurer({ kind: 'distance', distance: 50.8,
      pointA: [0, 0, 0], pointB: [50.8, 0, 0], inner: false });
    const outcome = await runMeasure({ document: DOCUMENT, selection: ['extrude-1', 'extrude-2'],
      bodies: BODIES, measurer, lengthUnit: 'inch' });
    expect(outcome).toMatchObject({ ok: true, measurement: {
      result: { value: 50.8, provenance: 'brep' }, text: '2.000 in',
    } });
    expect(calls.map(call => call.kind)).toEqual(['distance']);
  });

  it('records B-rep mass properties without altering the returned values', async () => {
    const { measurer, calls } = fakeMeasurer({ kind: 'massProperties', volume: 12000, area: 3400,
      centreOfMass: [20, 15, 5], principalMoments: [1, 2, 3],
      principalAxes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] });
    const outcome = await runMeasure({ document: DOCUMENT, selection: ['extrude-1'],
      bodies: BODIES.map(body => ({ ...body, bodyKind: 'solid' })), measurer });
    expect(outcome).toMatchObject({ ok: true, measurement: { result: { value: 12000, provenance: 'brep' } },
      massProperties: { provenance: 'brep', volume: 12000, area: 3400,
        centreOfMass: [20, 15, 5], principalMoments: [1, 2, 3] } });
    expect(calls.map(call => call.kind)).toEqual(['massProperties']);
  });

  it('distinguishes sketch-only coordinates from a sketch and B-rep vertex pair', async () => {
    const empty = createEmptyPartDocument();
    const first = createPointFeature(empty.sketches[0], absoluteCoordinate(0, 0, 0));
    const onePoint = appendFeature(empty.sketches[0], first);
    const second = createPointFeature(onePoint, absoluteCoordinate(25.4, 0, 0));
    const sketchDocument = appendFeature(onePoint, second);
    const sketch = resolveSketch(sketchDocument), document = replaceSketch(empty, sketchDocument);
    const pure = await runMeasure({ document, sketch, selection: [first.id, second.id], bodies: BODIES, measurer: null });
    expect(pure).toMatchObject({ ok: true, measurement: { result: { value: 25.4, provenance: 'sketch' } } });
    const mixed = await runMeasure({ document, sketch, selection: [second.id, 'extrude-1#vertex:0'], bodies: BODIES, measurer: null });
    expect(mixed).toMatchObject({ ok: true, measurement: { result: { value: 25.4, provenance: 'sketch-brep' } } });
    expect(pure.ok && pure.measurement.result.provenance).toBe('sketch');
  });
});
