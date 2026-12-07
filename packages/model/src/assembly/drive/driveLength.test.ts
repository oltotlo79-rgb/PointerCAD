import { describe, expect, it } from 'vitest';

import { beltPath } from './beltPath.js';
import {
  chainLinkCount, seriesContains, seriesNeighbors, solveBeltCenterDistance, solveChainCenterDistance,
} from './driveLength.js';
import { DRIVE_COUNT_TOLERANCE, DRIVE_LENGTH_TOLERANCE_MM } from './driveTypes.js';

/**
 * 中心距離の期待値は、閉じた式の長さを Newton 法で解き、式へ戻して差 0 を確かめた値(製品は二分法)。
 * 製品と同じ順の式で二分法を写した計算とも 1.2e-13 以内で合う。9 桁(差 5e-10 未満)で比べる。
 * リンク数・リンク数からの中心距離は閉じた式の値で、10 桁で比べる。
 */
const CENTER_DIGITS = 9;
const COUNT_DIGITS = 10;

/** 歯付き(ピッチ 5.08、歯数 20 と 40)のプーリーの基準半径 z·p/(2π)。 */
const PULLEY_RADII: readonly [number, number] = [20 * 5.08 / (2 * Math.PI), 40 * 5.08 / (2 * Math.PI)];

describe('決めた長さに合う中心距離(ベルト)', () => {
  it('歯付きベルトの歯数 89・90・95 に合う中心距離', () => {
    expect(solveBeltCenterDistance(PULLEY_RADII, false, 89 * 5.08)).toBeCloseTo(148.98159923568625, CENTER_DIGITS);
    expect(solveBeltCenterDistance(PULLEY_RADII, false, 90 * 5.08)).toBeCloseTo(151.53643720417708, CENTER_DIGITS);
    expect(solveBeltCenterDistance(PULLEY_RADII, false, 95 * 5.08)).toBeCloseTo(164.30365385564764, CENTER_DIGITS);
  });

  it('V ベルト(半径 50 と 100)の長さ 1200・1250・1300 に合う中心距離', () => {
    expect(solveBeltCenterDistance([50, 100], false, 1200)).toBeCloseTo(360.9115266650921, CENTER_DIGITS);
    expect(solveBeltCenterDistance([50, 100], false, 1250)).toBeCloseTo(386.13882723633355, CENTER_DIGITS);
    expect(solveBeltCenterDistance([50, 100], false, 1300)).toBeCloseTo(411.3379286102985, CENTER_DIGITS);
  });

  it('十字掛け(半径 50 と 25)の長さ 700 に合う中心距離', () => {
    expect(solveBeltCenterDistance([50, 25], true, 700)).toBeCloseTo(219.2316203559768, CENTER_DIGITS);
  });

  it('解いた中心距離で長さを作り直すと決めた長さに戻る(最短の長さのすぐ上でも)', () => {
    const target = 2 * Math.PI * 50 + 1e-3;
    const center = solveBeltCenterDistance([50, 25], false, target);
    expect(center).not.toBeNull();
    expect(beltPath([50, 25], center ?? 0, false)?.length).toBeCloseTo(target, CENTER_DIGITS);
  });

  it('最短の長さ(開きは大きい方の円の周、十字は 2 つの周の和)以下は null', () => {
    expect(solveBeltCenterDistance([50, 25], false, 2 * Math.PI * 50)).toBeNull();
    expect(solveBeltCenterDistance([50, 25], false, 2 * Math.PI * 50 + DRIVE_LENGTH_TOLERANCE_MM / 2)).toBeNull();
    expect(solveBeltCenterDistance([50, 25], false, 300)).toBeNull();
    expect(solveBeltCenterDistance([50, 25], true, 2 * Math.PI * 75)).toBeNull();
    expect(solveBeltCenterDistance([30, 30], false, 2 * Math.PI * 30)).toBeNull();
  });
});

describe('ローラチェーンのリンク数', () => {
  it('ピッチ 12.7、歯数 15 と 30、中心距離 300 のリンク数', () => {
    expect(chainLinkCount([15, 30], 12.7, 300)).toBeCloseTo(69.98536555673729, COUNT_DIGITS);
  });

  it('リンク数 68・70・71 に合う中心距離と、戻したリンク数', () => {
    expect(solveChainCenterDistance([15, 30], 12.7, 68)).toBeCloseTo(287.32534513709453, COUNT_DIGITS);
    expect(solveChainCenterDistance([15, 30], 12.7, 70)).toBeCloseTo(300.09340557959996, COUNT_DIGITS);
    expect(solveChainCenterDistance([15, 30], 12.7, 71)).toBeCloseTo(306.4752987599843, COUNT_DIGITS);
    expect(chainLinkCount([15, 30], 12.7, 300.09340557959996)).toBeCloseTo(70, COUNT_DIGITS);
  });

  it('リンク数が小さすぎて解が無い時は null(A ≤ 0・判別式が負)', () => {
    // A = 22 − 22.5 = −0.5
    expect(solveChainCenterDistance([15, 30], 12.7, 22)).toBeNull();
    // A = 6.5、A² − 8k = −3.344532639052005
    expect(solveChainCenterDistance([15, 30], 12.7, 29)).toBeNull();
    expect(solveChainCenterDistance([15, 30], 12.7, 30)).toBeCloseTo(34.17656149467748, COUNT_DIGITS);
  });
});

describe('系列の中の近い値', () => {
  it('系列の無い歯付き(全部の整数)は前後の整数、端数が許容以内なら両方ともその整数', () => {
    expect(seriesNeighbors(89.39859265487866, { step: 1, tolerance: DRIVE_COUNT_TOLERANCE })).toEqual({ lower: 89, upper: 90 });
    expect(seriesNeighbors(89.9999999999, { step: 1, tolerance: DRIVE_COUNT_TOLERANCE })).toEqual({ lower: 90, upper: 90 });
    expect(seriesNeighbors(89.999999, { step: 1, tolerance: DRIVE_COUNT_TOLERANCE })).toEqual({ lower: 89, upper: 90 });
  });

  it('系列の無いチェーン(偶数)は前後の偶数', () => {
    expect(seriesNeighbors(69.98536555673729, { step: 2, tolerance: DRIVE_COUNT_TOLERANCE })).toEqual({ lower: 68, upper: 70 });
    expect(seriesNeighbors(71, { step: 2, tolerance: DRIVE_COUNT_TOLERANCE })).toEqual({ lower: 70, upper: 72 });
  });

  it('渡した系列の中で前後の値(順は問わない)。端に無い側は null', () => {
    const rule = { values: [1300, 1200, 1250], step: 0, tolerance: DRIVE_LENGTH_TOLERANCE_MM };
    expect(seriesNeighbors(1220, rule)).toEqual({ lower: 1200, upper: 1250 });
    expect(seriesNeighbors(1250.0000001, rule)).toEqual({ lower: 1250, upper: 1250 });
    expect(seriesNeighbors(1100, rule)).toEqual({ lower: null, upper: 1200 });
    expect(seriesNeighbors(1400, rule)).toEqual({ lower: 1300, upper: null });
  });

  it('系列の無い長さで数える種類は候補を出さない', () => {
    expect(seriesNeighbors(1220, { step: 0, tolerance: DRIVE_LENGTH_TOLERANCE_MM })).toEqual({ lower: null, upper: null });
  });

  it('系列に入るか(系列を渡さない時は真)', () => {
    const rule = { values: [1200, 1250], step: 0, tolerance: DRIVE_LENGTH_TOLERANCE_MM };
    expect(seriesContains(1250, rule)).toBe(true);
    expect(seriesContains(1250.0000005, rule)).toBe(true);
    expect(seriesContains(1260, rule)).toBe(false);
    expect(seriesContains(71, { step: 2, tolerance: DRIVE_COUNT_TOLERANCE })).toBe(true);
  });
});
