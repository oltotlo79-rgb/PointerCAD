/**
 * ねじの図示で、出せない形を数えて図に残す(S-03 の「出せない形は理由を出す」)。
 *
 * ねじは手で置く: 起点 (0, 0, 0)・長さ 10・外径 8・谷の径 6 のおねじ。正面図(見る向き +Z・横 +X)では、
 * X 向きのねじは図に直角で、輪郭は図の上で軸から ±4(外径の半分)の線、細線は ±3(谷の径の半分)の線になる。
 * 輪郭の線も手で置く。期待は、この置き方から決まる数と位置(製品の計算を写さない)。
 * 軸の向きのめねじの細線の円は末尾で見る(作者の threadDrawingOverlay.test.ts も見る)。端の円が 2 つで決まらない時は、ここでは見ない。
 */
import type { DrawingView } from '@pointercad/drawing';
import { describe, expect, it } from 'vitest';

import { IDENTITY_PLACEMENT } from '../assembly/placementMath.js';
import { createDrawingDocument } from './createDrawingDocument.js';
import type { DrawingDimensionInstance } from './dimensionTarget.js';
import { resolveDrawing, type DrawingProjectionCurve, type DrawingResolveKernel } from './resolveDrawing.js';
import { drawingThreadOverlay } from './threadDrawingOverlay.js';

type Body = DrawingDimensionInstance['body'];
type Mark = Body['threadMarks'][number];
type Edge = Body['edges'][number];

const FRONT: DrawingView = { id: 'front', name: '正面図', kind: 'front', position: [0, 0], scale: 1,
  direction: [0, 0, 1], xDir: [1, 0, 0], showHidden: true, showCenterLines: false, layerId: 'visible' };

/** 長さ 10・外径 8・谷の径 6 のおねじ。向きと欄は差し替えられる。 */
function screw(direction: Mark['direction'] = [1, 0, 0], change: Partial<Mark> = {}): Mark {
  return { origin: [0, 0, 0], direction, majorDiameter: 8, length: 10, drawing: { kind: 'external', minorDiameter: 6 }, ...change };
}
function instance(marks: readonly Mark[], componentId = 'c', edges: readonly Edge[] = []): DrawingDimensionInstance {
  return { sourceRef: 's', bodyId: 'b', componentId, placement: IDENTITY_PLACEMENT,
    body: { featureId: 'screw', isValid: true, volume: 1, faces: [], edges: [...edges], vertices: [],
      mesh: { positions: new Float32Array(), normals: new Float32Array(), indices: new Uint32Array(),
        edgePositions: new Float32Array(), triangleCount: 0 },
      threadMarks: [...marks] } };
}
/** 図の上の輪郭の線(横 0 から to まで、高さ y)。 */
function silhouette(y: number, to = 10, componentId = 'c'): DrawingProjectionCurve {
  return { provenance: { bodyId: 'b', occurrenceId: componentId }, curve: { kind: 'segment', from: [0, y], to: [to, y] } };
}
const BOTH_SIDES = [silhouette(4), silhouette(-4)];

/** めねじ(谷の径 6 の下穴)の口の円の辺。軸の向きの図で、端の円の候補になる。 */
const RIM: Edge = { index: 0, curveKind: 'circle', length: 6 * Math.PI, midpoint: [-3, 0, 0], start: [3, 0, 0], end: [3, 0, 0],
  axis: [0, 0, 1], axisOrigin: [0, 0, 0], radius: 3, segmentOffset: 0, segmentCount: 0 };
const RIM_ARC: DrawingProjectionCurve = {
  provenance: { kind: 'edge', bodyId: 'b', occurrenceId: 'c', edgeIndex: 0, dimensionTarget: true },
  curve: { kind: 'arc', center: [0, 0], radius: 3, startAngle: 0, endAngle: 2 * Math.PI },
};
const NUT = screw([0, 0, 1], { drawing: { kind: 'internal', minorDiameter: 6 } });

describe('ねじの図示: 図に直角なねじの細線(S-03 の比べ)', () => {
  it('輪郭の線が両側とも見えていれば、谷の径の細線 2 本を ±3 に引き、出せない数は 0', () => {
    const drawn = drawingThreadOverlay(FRONT, [instance([screw()])], BOTH_SIDES, []);
    expect(drawn.hidden).toEqual([]);
    expect(drawn.omitted).toBe(0);
    expect(drawn.visible).toHaveLength(2);
    const sides = drawn.visible.map(({ curve }) => {
      if (curve.kind !== 'segment') throw new Error('線ではありません。');
      expect([curve.from[0], Math.abs(curve.from[1]), curve.to[0], Math.abs(curve.to[1])].map((value) => Number(value.toFixed(9))))
        .toEqual([0, 3, 10, 3]);
      return Math.sign(curve.from[1]);
    });
    expect(new Set(sides)).toEqual(new Set([-1, 1]));
  });

  it('輪郭の線が両側とも隠れ線なら、細線 2 本は隠れ線の側に入り、出せない数は 0', () => {
    const drawn = drawingThreadOverlay(FRONT, [instance([screw()])], [], BOTH_SIDES);
    expect(drawn.visible).toEqual([]);
    expect(drawn.omitted).toBe(0);
    expect(drawn.hidden).toHaveLength(2);
  });
});

/*
 * 作者の単体が見ない向き(JIS の図示: 谷の径の細線。軸の向きから見ると 3/4 の円、軸に直角に見ると線)。
 * - おねじを軸の向きから: 端の輪郭は外径の円(半径 4)。細線は谷の径の 3/4 の円(半径 3)。
 * - めねじを軸に直角に: 下穴の輪郭は谷の径の線(±3。外から見れば隠れ線)。細線は外径の線(±4)で、隠れ線の側。
 */
describe('ねじの図示: おねじの端の円と、めねじの直角の図(S-03)', () => {
  it('おねじを軸の向きから見ると、端の外径の円(半径 4)が見えていれば、谷の径の 3/4 の細線の円(半径 3)を 1 つ出す', () => {
    const shaftEnd: Edge = { ...RIM, radius: 4, midpoint: [-4, 0, 0], start: [4, 0, 0], end: [4, 0, 0], length: 8 * Math.PI };
    const endArc: DrawingProjectionCurve = { ...RIM_ARC, curve: { kind: 'arc', center: [0, 0], radius: 4, startAngle: 0, endAngle: 2 * Math.PI } };
    const drawn = drawingThreadOverlay(FRONT, [instance([screw([0, 0, 1])], 'c', [shaftEnd])], [endArc], []);
    expect(drawn.omitted).toBe(0);
    expect(drawn.hidden).toEqual([]);
    expect(drawn.visible).toHaveLength(1);
    const { curve } = drawn.visible[0];
    if (curve.kind !== 'arc') throw new Error('円弧ではありません。');
    expect([curve.center[0], curve.center[1], curve.radius].map((value) => Number(value.toFixed(9)))).toEqual([0, 0, 3]);
    expect(Math.abs(curve.endAngle - curve.startAngle)).toBeCloseTo(1.5 * Math.PI, 9);
  });

  it('めねじを軸に直角に見ると、谷の径の輪郭(±3)が隠れ線なら、外径の細線 2 本(±4・横 0〜10)を隠れ線の側に出す', () => {
    const tapped = screw([1, 0, 0], { drawing: { kind: 'internal', minorDiameter: 6 } });
    const drawn = drawingThreadOverlay(FRONT, [instance([tapped])], [], [silhouette(3), silhouette(-3)]);
    expect(drawn.omitted).toBe(0);
    expect(drawn.visible).toEqual([]);
    expect(drawn.hidden).toHaveLength(2);
    const sides = drawn.hidden.map(({ curve }) => {
      if (curve.kind !== 'segment') throw new Error('線ではありません。');
      expect([curve.from[0], Math.abs(curve.from[1]), curve.to[0], Math.abs(curve.to[1])].map((value) => Number(value.toFixed(9))))
        .toEqual([0, 4, 10, 4]);
      return Math.sign(curve.from[1]);
    });
    expect(new Set(sides)).toEqual(new Set([-1, 1]));
  });
});

describe('ねじの図示: 出せない形を 1 つずつ数える(S-03)', () => {
  const cases: [string, DrawingDimensionInstance, DrawingProjectionCurve[], DrawingProjectionCurve[]][] = [
    ['図に直角で、輪郭の線が見えも隠れもしない', instance([screw()]), [], []],
    ['図に直角で、輪郭の線がねじの長さ 10 の途中 6 までしか無い', instance([screw()]), [silhouette(4, 6), silhouette(-4, 6)], []],
    ['図に直角で、輪郭の線が別の部品の物', instance([screw()]), [silhouette(4, 10, 'other'), silhouette(-4, 10, 'other')], []],
    ['ねじの軸が図に斜め(45°)', instance([screw([1, 0, 1])]), BOTH_SIDES, []],
    ['ねじの向きの長さが 0', instance([screw([0, 0, 0])]), BOTH_SIDES, []],
    ['谷の径が外径と同じ', instance([screw([1, 0, 0], { drawing: { kind: 'external', minorDiameter: 8 } })]), BOTH_SIDES, []],
    ['ねじの長さが 0', instance([screw([1, 0, 0], { length: 0 })]), BOTH_SIDES, []],
    ['外径が数でない', instance([screw([1, 0, 0], { majorDiameter: Number.NaN })]), BOTH_SIDES, []],
    ['軸の向きの図で、めねじの口の円が隠れ線にしか無い', instance([NUT], 'c', [RIM]), [], [RIM_ARC]],
  ];
  it.each(cases)('%s時は、細線を出さずに 1 と数える', (_name, placed, visible, hidden) => {
    expect(drawingThreadOverlay(FRONT, [placed], visible, hidden)).toEqual({ visible: [], hidden: [], omitted: 1 });
  });

  it('めねじの口の円が見えていれば、同じ置き方で数えない(上の最後の行の比べ)', () => {
    expect(drawingThreadOverlay(FRONT, [instance([NUT], 'c', [RIM])], [RIM_ARC], []).omitted).toBe(0);
  });

  it('数えるのは印ごとで、部品をまたいで足す(出せない 3・出せる 1)', () => {
    const first = instance([screw(), screw([1, 0, 0], { length: 0 }), screw([0, 0, 0])]);
    const second = instance([screw([1, 0, 1])], 'd');
    const drawn = drawingThreadOverlay(FRONT, [first, second], BOTH_SIDES, []);
    expect(drawn.omitted).toBe(3);
    expect(drawn.visible).toHaveLength(2);
  });
});

describe('ねじの図示: 出せない数を図に残す(S-03)', () => {
  const source = { sourceRef: 's', sourceKind: 'part', fileName: 'screw.pcad', path: '', contentHash: 'hash',
    importedAt: '2026-12-13T00:00:00.000Z' } as const;
  const drawing = { ...createDrawingDocument('図面', source), views: [FRONT] };
  function kernelWith(instances: readonly DrawingDimensionInstance[]): DrawingResolveKernel {
    return {
      prepareDrawingSource: () => Promise.resolve({ bodyIds: ['b'], center: [0, 0, 0], dimensionInstances: instances }),
      sectionViews: (request) => Promise.resolve({ viewId: request.view.id, visible: [], hidden: [], cuttingCurves: [],
        failures: [], cancelled: false, sectionStatus: 'cut' }),
      hiddenLineViews: (request) => Promise.resolve({ cancelled: false, failures: [],
        views: request.views.map((view) => ({ viewId: view.id, visible: [], hidden: [] })) }),
    };
  }

  it('出せない形が 2 つの図は threadOmitted が 2、ねじの無い図には欄が無い', async () => {
    const omitted = await resolveDrawing(drawing, kernelWith([instance([screw([1, 0, 0], { length: 0 })]), instance([screw([0, 0, 0])], 'd')]));
    if (!omitted.ok) throw new Error(omitted.message);
    expect(omitted.views.map((view) => view.threadOmitted)).toEqual([2]);
    const plain = await resolveDrawing(drawing, kernelWith([instance([])]));
    if (!plain.ok) throw new Error(plain.message);
    expect(plain.views).toHaveLength(1);
    expect(plain.views[0]).not.toHaveProperty('threadOmitted');
  });
});

describe('ねじの図示: めねじを軸の向きから見た細線の円(S-03)', () => {
  it('谷の径 6 の口の円(半径 3)が見えていれば、外径の細線の円(半径 4)を 3/4 だけ 1 つ見える側に出す', () => {
    // 上の「めねじの口の円が見えていれば、同じ置き方で数えない」と同じ置き方。めねじの細線は外径の側で、半径は外径 8 の半分の 4。
    // おねじの端の円(1 つ目の describe)と同じく、1/4 を欠いた 3/4 の円(開きの角 270°)。中心はねじの起点 (0, 0, 0) を図に移した (0, 0)。
    const drawn = drawingThreadOverlay(FRONT, [instance([NUT], 'c', [RIM])], [RIM_ARC], []);
    expect(drawn.omitted).toBe(0);
    expect(drawn.hidden).toEqual([]);
    expect(drawn.visible).toHaveLength(1);
    const { curve } = drawn.visible[0];
    if (curve.kind !== 'arc') throw new Error('円弧ではありません。');
    expect([curve.center[0], curve.center[1], curve.radius].map((value) => Number(value.toFixed(9)))).toEqual([0, 0, 4]);
    expect(Math.abs(curve.endAngle - curve.startAngle)).toBeCloseTo(1.5 * Math.PI, 9);
  });
});
