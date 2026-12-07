import { describe, expect, it } from 'vitest';

import type { Vec3 } from '../../sketch/vec3.js';
import type { DriveKind, DrivePlan, DrivePlanInput, DrivePlanResult, DriveWheelSize } from './driveTypes.js';
import { planDrive } from './planDrive.js';

/**
 * 期待値は、閉じた式と接線の幾何の 2 通り(長さ・巻き付け角)と、Newton 法の解き戻し(中心距離)で出した全桁。
 * 製品と同じ順の式を写した計算とも 2.3e-13 以内で合う。長さ・リンク数は 10 桁、解き戻しの中心距離は 9 桁、角は 12 桁で比べる。
 */
const LENGTH_DIGITS = 10;
const CENTER_DIGITS = 9;
const ANGLE_DIGITS = 12;

const Z: Vec3 = [0, 0, 1];

function pulley(toothCount: number, pitch = 5.08): DriveWheelSize {
  return { type: 'toothedPulley', toothCount, pitch };
}

function sprocket(toothCount: number, pitch = 12.7): DriveWheelSize {
  return { type: 'sprocket', toothCount, pitch };
}

function disc(diameter: number, lineOffset?: number): DriveWheelSize {
  return lineOffset === undefined ? { type: 'referenceDiameter', diameter } : { type: 'referenceDiameter', diameter, lineOffset };
}

function input(
  kind: DriveKind, sizes: readonly [DriveWheelSize, DriveWheelSize], centerDistance: number,
  options: Partial<Omit<DrivePlanInput, 'kind' | 'wheels'>> = {},
): DrivePlanInput {
  return {
    kind,
    wheels: [{ center: [0, 0, 0], axis: Z, size: sizes[0] }, { center: [centerDistance, 0, 0], axis: Z, size: sizes[1] }],
    crossed: false,
    ...options,
  };
}

function requirePlan(result: DrivePlanResult): DrivePlan {
  if (!result.ok) throw new Error(`expected a plan, got ${result.failure.code}`);
  return result.plan;
}

describe('歯付きベルト(ピッチ 5.08、歯数 20 と 40)', () => {
  it('中心距離 150 で歯数 89.40、短い方 89・長い方 90 とそれぞれの中心距離', () => {
    const plan = requirePlan(planDrive(input('timingBelt', [pulley(20), pulley(40)], 150)));
    expect(plan.radii[0]).toBeCloseTo(16.170142218136565, ANGLE_DIGITS);
    expect(plan.path.length).toBeCloseTo(454.14485068678357, LENGTH_DIGITS);
    expect(plan.path.wrapAngleRadians[0]).toBeCloseTo(2.9255709718301564, ANGLE_DIGITS);
    expect(plan.path.wrapAngleRadians[1]).toBeCloseTo(3.35761433534943, ANGLE_DIGITS);
    expect(plan.rawCount).toBeCloseTo(89.39859265487866, LENGTH_DIGITS);
    expect(plan.shorter?.count).toBe(89);
    expect(plan.shorter?.length).toBeCloseTo(89 * 5.08, LENGTH_DIGITS);
    expect(plan.shorter?.centerDistance).toBeCloseTo(148.98159923568625, CENTER_DIGITS);
    expect(plan.shorter?.inSeries).toBe(true);
    expect(plan.longer?.count).toBe(90);
    expect(plan.longer?.centerDistance).toBeCloseTo(151.53643720417708, CENTER_DIGITS);
    expect(plan.selected).toBeNull();
    expect(plan.notices).toEqual([]);
  });

  it('選んだ歯数 95 の中心距離。今の中心距離では合わない', () => {
    const plan = requirePlan(planDrive(input('timingBelt', [pulley(20), pulley(40)], 150, { selection: 95 })));
    expect(plan.selected?.count).toBe(95);
    expect(plan.selected?.centerDistance).toBeCloseTo(164.30365385564764, CENTER_DIGITS);
    expect(plan.selected?.matchesCurrentCenter).toBe(false);
  });

  it('歯数 90 に合う中心距離に置くと、歯数は 90 と読み、短い方・長い方とも 90 で今の中心距離に合う', () => {
    const plan = requirePlan(planDrive(input('timingBelt', [pulley(20), pulley(40)], 151.53643720417708, { selection: 90 })));
    expect(plan.rawCount).toBeCloseTo(90, LENGTH_DIGITS);
    expect(plan.shorter?.count).toBe(90);
    expect(plan.longer?.count).toBe(90);
    expect(plan.selected?.matchesCurrentCenter).toBe(true);
  });

  it('渡した系列の中の短い方・長い方。系列に無い歯数を選ぶと知らせる', () => {
    const plan = requirePlan(planDrive(input('timingBelt', [pulley(20), pulley(40)], 150, {
      series: [100, 80, 95, 85], selection: 90,
    })));
    expect(plan.shorter?.count).toBe(85);
    expect(plan.shorter?.centerDistance).toBeCloseTo(138.75672816689223, CENTER_DIGITS);
    expect(plan.longer?.count).toBe(95);
    expect(plan.selected?.inSeries).toBe(false);
    expect(plan.notices).toEqual([{ code: 'lengthNotInSeries', detail: { selection: 90 } }]);
  });

  it('最短より短い歯数を選ぶと断る', () => {
    expect(planDrive(input('timingBelt', [pulley(20), pulley(40)], 150, { selection: 30 })))
      .toEqual({ ok: false, failure: { code: 'selectionTooShort', detail: { selection: 30 } } });
  });
});

describe('ローラチェーン(ピッチ 12.7)', () => {
  it('歯数 15 と 30、中心距離 300 でリンク数 69.99、短い方 68・長い方 70(偶数)', () => {
    const plan = requirePlan(planDrive(input('rollerChain', [sprocket(15), sprocket(30)], 300)));
    expect(plan.radii[0]).toBeCloseTo(30.54181308912523, ANGLE_DIGITS);
    expect(plan.radii[1]).toBeCloseTo(60.74900368276073, ANGLE_DIGITS);
    expect(plan.rawCount).toBeCloseTo(69.98536555673729, LENGTH_DIGITS);
    expect(plan.shorter?.count).toBe(68);
    expect(plan.shorter?.length).toBeCloseTo(68 * 12.7, LENGTH_DIGITS);
    expect(plan.shorter?.centerDistance).toBeCloseTo(287.32534513709453, LENGTH_DIGITS);
    expect(plan.longer?.count).toBe(70);
    expect(plan.longer?.centerDistance).toBeCloseTo(300.09340557959996, LENGTH_DIGITS);
    expect(plan.notices).toEqual([]);
  });

  it('奇数のリンク数を選ぶとオフセットリンクが要ると知らせる。系列に無ければそれも知らせる', () => {
    const odd = requirePlan(planDrive(input('rollerChain', [sprocket(15), sprocket(30)], 300, { selection: 71 })));
    expect(odd.selected?.centerDistance).toBeCloseTo(306.4752987599843, LENGTH_DIGITS);
    expect(odd.selected?.inSeries).toBe(true);
    expect(odd.notices).toEqual([{ code: 'offsetLinkRequired', detail: { selection: 71 } }]);
    const listed = requirePlan(planDrive(input('rollerChain', [sprocket(15), sprocket(30)], 300, {
      series: [60, 64, 70, 80], selection: 71,
    })));
    expect(listed.notices).toEqual([
      { code: 'lengthNotInSeries', detail: { selection: 71 } },
      { code: 'offsetLinkRequired', detail: { selection: 71 } },
    ]);
  });

  it('解の無いリンク数と、解が中心距離の下限より内側になるリンク数は断る', () => {
    expect(planDrive(input('rollerChain', [sprocket(15), sprocket(30)], 300, { selection: 29 })))
      .toEqual({ ok: false, failure: { code: 'selectionTooShort', detail: { selection: 29 } } });
    expect(requirePlan(planDrive(input('rollerChain', [sprocket(15), sprocket(30)], 300, { selection: 30 })))
      .selected?.centerDistance).toBeCloseTo(34.17656149467748, LENGTH_DIGITS);
    // 歯数 15 と 60: 58 リンクの解 75.08 は下限 90.79 より内側、59 リンクの解 91.14 は外側。
    expect(planDrive(input('rollerChain', [sprocket(15), sprocket(60)], 200, { selection: 58 })))
      .toEqual({ ok: false, failure: { code: 'selectionTooShort', detail: { selection: 58 } } });
    expect(requirePlan(planDrive(input('rollerChain', [sprocket(15), sprocket(60)], 200, { selection: 59 })))
      .selected?.centerDistance).toBeCloseTo(91.13555043034503, LENGTH_DIGITS);
  });
});

describe('V ベルト・V リブドベルト・平ベルト', () => {
  it('基準の径 100 と 200、中心距離 380、系列 1200・1250・1300 の短い方・長い方', () => {
    const plan = requirePlan(planDrive(input('vBelt', [disc(100), disc(200)], 380, { series: [1200, 1250, 1300] })));
    expect(plan.rawCount).toBeNull();
    expect(plan.path.length).toBeCloseTo(1237.827386877951, LENGTH_DIGITS);
    expect(plan.shorter?.count).toBeNull();
    expect(plan.shorter?.length).toBe(1200);
    expect(plan.shorter?.centerDistance).toBeCloseTo(360.9115266650921, CENTER_DIGITS);
    expect(plan.shorter?.inSeries).toBe(true);
    expect(plan.longer?.length).toBe(1250);
    expect(plan.longer?.centerDistance).toBeCloseTo(386.13882723633355, CENTER_DIGITS);
  });

  it('選んだ長さ 1300 の中心距離。系列を渡さない時は短い方・長い方を出さない', () => {
    const plan = requirePlan(planDrive(input('vRibbedBelt', [disc(100), disc(200)], 380, { selection: 1300 })));
    expect(plan.selected?.centerDistance).toBeCloseTo(411.3379286102985, CENTER_DIGITS);
    expect(plan.selected?.inSeries).toBe(true);
    expect(plan.shorter).toBeNull();
    expect(plan.longer).toBeNull();
  });

  it('線のずれは半径へ足し、両方に同じずれを足すと長さは 2π × ずれ だけ増える', () => {
    const shifted = requirePlan(planDrive(input('vBelt', [disc(97, 1.5), disc(197, 1.5)], 400)));
    expect(shifted.radii).toEqual([50, 100]);
    expect(shifted.path.length).toBeCloseTo(1277.4970744746527, LENGTH_DIGITS);
    const outer = requirePlan(planDrive(input('vBelt', [disc(100, 1.5), disc(200, 1.5)], 400)));
    expect(outer.path.length).toBeCloseTo(1286.921852435422, LENGTH_DIGITS);
    expect(outer.path.length - shifted.path.length).toBeCloseTo(3 * Math.PI, LENGTH_DIGITS);
  });

  it('小さい方の巻き付け角が下限より小さいと知らせる', () => {
    const below = requirePlan(planDrive(input('vBelt', [disc(100), disc(200)], 380, { minimumWrapAngleRadians: 2.9 })));
    expect(below.notices.map(item => item.code)).toEqual(['wrapTooSmall']);
    expect(below.notices[0]?.detail.wheel).toBe(0);
    expect(below.notices[0]?.detail.wrapAngleRadians).toBeCloseTo(2.877669438270042, ANGLE_DIGITS);
    expect(below.notices[0]?.detail.minimumWrapAngleRadians).toBe(2.9);
    const above = requirePlan(planDrive(input('vBelt', [disc(100), disc(200)], 380, { minimumWrapAngleRadians: 2.8 })));
    expect(above.notices).toEqual([]);
  });

  it('平ベルトの十字掛けの長さと、長さ 700 に合う中心距離', () => {
    const plan = requirePlan(planDrive(input('flatBelt', [disc(100), disc(50)], 200, { crossed: true, selection: 700 })));
    expect(plan.crossed).toBe(true);
    expect(plan.path.length).toBeCloseTo(664.0888895483636, LENGTH_DIGITS);
    expect(plan.path.wrapAngleRadians[1]).toBeCloseTo(3.910386202581071, ANGLE_DIGITS);
    expect(plan.selected?.centerDistance).toBeCloseTo(219.2316203559768, CENTER_DIGITS);
    expect(plan.notices).toEqual([]);
  });

  it('枠は輪 0 の中心が原点で、x 軸は輪 1 へ向かう', () => {
    // 中心距離 256 は 1/256 が倍精度でちょうど表せるので、x 軸の成分がちょうど 1 になる。
    const plan = requirePlan(planDrive(input('vBelt', [disc(100), disc(200)], 256)));
    expect(plan.frame).toEqual({ origin: [0, 0, 0], xAxis: [1, 0, 0], yAxis: [0, 1, 0], normal: [0, 0, 1] });
    expect(plan.centerDistance).toBe(256);
  });
});

describe('中心距離の下限とピッチ円の重なり(開き掛け、基準の径 100 と 50)', () => {
  it('内側で接する・中に入る・同心と、許容以内で接する手前は断る', () => {
    for (const centerDistance of [25, 10, 0, 25 + 5e-7]) {
      expect(planDrive(input('vBelt', [disc(100), disc(50)], centerDistance))).toEqual({
        ok: false, failure: { code: 'centerTooShort', detail: { centerDistance, minimumCenterDistance: 25 } },
      });
    }
  });

  it('十字掛けは 2 つの円が外で接すると断る', () => {
    expect(planDrive(input('flatBelt', [disc(100), disc(50)], 75, { crossed: true }))).toEqual({
      ok: false, failure: { code: 'centerTooShort', detail: { centerDistance: 75, minimumCenterDistance: 75 } },
    });
  });

  it('ピッチ円が交わる・外で接する時は形を作り、重なりを知らせる', () => {
    const crossing = requirePlan(planDrive(input('vBelt', [disc(100), disc(50)], 60)));
    expect(crossing.path.length).toBeCloseTo(366.19534173081803, LENGTH_DIGITS);
    expect(crossing.notices).toEqual([{ code: 'pitchCirclesOverlap', detail: { centerDistance: 60, pitchRadiusSum: 75 } }]);
    const touching = requirePlan(planDrive(input('vBelt', [disc(100), disc(50)], 75 + 5e-7)));
    expect(touching.notices.map(item => item.code)).toEqual(['pitchCirclesOverlap']);
    const clear = requirePlan(planDrive(input('vBelt', [disc(100), disc(50)], 75.00001)));
    expect(clear.notices).toEqual([]);
    const justOutside = requirePlan(planDrive(input('vBelt', [disc(100), disc(50)], 25.000002)));
    expect(justOutside.path.wrapAngleRadians[0]).toBeGreaterThan(6.28);
  });
});

describe('断る理由の符号(最初に当たった 1 つ)', () => {
  const cases: readonly (readonly [string, DrivePlanInput, string, Readonly<Record<string, number>>])[] = [
    ['輪の種類が掛け方に合わない', input('timingBelt', [pulley(20), disc(50)], 150), 'wheelKindMismatch', { wheel: 1 }],
    ['歯数が 3 より小さい', input('timingBelt', [pulley(2), pulley(40)], 150), 'invalidWheelSize', { wheel: 0 }],
    ['ピッチが違う', input('timingBelt', [pulley(20, 5.08), pulley(40, 9.525)], 150), 'pitchMismatch', { pitch0: 5.08, pitch1: 9.525 }],
    ['歯付きの十字掛け', input('timingBelt', [pulley(20), pulley(40)], 150, { crossed: true }), 'crossedNotAllowed', {}],
    ['V ベルトの十字掛け', input('vBelt', [disc(100), disc(50)], 150, { crossed: true }), 'crossedNotAllowed', {}],
    ['空の系列', input('timingBelt', [pulley(20), pulley(40)], 150, { series: [] }), 'invalidSeries', { valueCount: 0 }],
    ['歯数の系列に整数でない値', input('timingBelt', [pulley(20), pulley(40)], 150, { series: [90, 90.5] }), 'invalidSeries', { index: 1 }],
    ['長さの系列に負の値', input('vBelt', [disc(100), disc(50)], 150, { series: [1200, -5] }), 'invalidSeries', { index: 1 }],
    ['整数でない歯数を選んだ', input('timingBelt', [pulley(20), pulley(40)], 150, { selection: 90.5 }), 'invalidSelection', { selection: 90.5 }],
    ['長さ 0 を選んだ', input('vBelt', [disc(100), disc(50)], 150, { selection: 0 }), 'invalidSelection', { selection: 0 }],
    ['巻き付け角の下限が 0', input('vBelt', [disc(100), disc(50)], 150, { minimumWrapAngleRadians: 0 }), 'invalidWrapLimit', { minimumWrapAngleRadians: 0 }],
    ['巻き付け角の下限が 2π', input('vBelt', [disc(100), disc(50)], 150, { minimumWrapAngleRadians: 2 * Math.PI }), 'invalidWrapLimit', { minimumWrapAngleRadians: 2 * Math.PI }],
    ['V ベルトの長さを選んで最短より短い', input('vBelt', [disc(200), disc(100)], 380, { selection: 600 }), 'selectionTooShort', { selection: 600 }],
  ];

  it.each(cases)('%s', (_title, request, code, detail) => {
    expect(planDrive(request)).toEqual({ ok: false, failure: { code, detail } });
  });

  it('軸の符号(長さ 0 の軸・傾いた軸・面のずれ)', () => {
    const base = input('vBelt', [disc(100), disc(50)], 150);
    const withWheel1 = (center: Vec3, axis: Vec3): DrivePlanInput => ({
      ...base, wheels: [base.wheels[0], { ...base.wheels[1], center, axis }],
    });
    expect(planDrive(withWheel1([150, 0, 0], [0, 0, 0]))).toEqual({ ok: false, failure: { code: 'invalidAxis', detail: { wheel: 1 } } });
    const tilted = planDrive(withWheel1([150, 0, 0], [0, Math.sin(0.01), Math.cos(0.01)]));
    expect(tilted.ok ? null : tilted.failure.code).toBe('axesNotParallel');
    expect(planDrive(withWheel1([150, 0, 0.5], Z))).toEqual({ ok: false, failure: { code: 'notCoplanar', detail: { offset: 0.5 } } });
  });

  it('ピッチの差が長さの許容以内なら同じピッチとして通す', () => {
    expect(planDrive(input('timingBelt', [pulley(20, 5.08), pulley(40, 5.0800005)], 150)).ok).toBe(true);
  });

  it('輪の種類の符号は、十字掛けより先に返す', () => {
    expect(planDrive(input('rollerChain', [disc(100), sprocket(30)], 300, { crossed: true })))
      .toEqual({ ok: false, failure: { code: 'wheelKindMismatch', detail: { wheel: 0 } } });
  });
});
