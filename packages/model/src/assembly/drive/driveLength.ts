/**
 * 決めた長さ・リンク数に合う中心距離と、系列の中の近い値(一般の機械設計の式)。
 *
 * - ベルト: 長さ L(C) は C について単調に増えるので、決めた長さの C を二分法で解く。
 * - ローラチェーン: リンク数 Lp = 2C/p + (z0 + z1)/2 + ((z1 − z0)/(2π))²·p/C。
 *   解き戻しは A = Lp − (z0 + z1)/2、k = ((z1 − z0)/(2π))² として C = p/4·(A + √(A² − 8k))。
 */

import { withinMagnitude } from '../../numericTolerance.js';
import { beltPath } from './beltPath.js';
import { DRIVE_LENGTH_TOLERANCE_MM } from './driveTypes.js';

/** 二分法の回数の上限。倍精度の幅は 60 回前後で尽きる(区間の中央が端と同じになった所で止める)。 */
const MAX_BISECTION_STEPS = 200;

/** 系列の決まり。 */
export interface SeriesRule {
  /** 使える値(順は問わない)。無い時は `step` の倍数の正の値。 */
  readonly values?: readonly number[];
  /** 系列の無い時の刻み(1 は全部の整数、2 は偶数)。0 は候補を出さない。 */
  readonly step: number;
  /** この差以内の値を同じ値と読む許容。 */
  readonly tolerance: number;
}

/** 決めた長さ(数える線の上、mm)に合う中心距離。最短の長さ以下の時は null。 */
export function solveBeltCenterDistance(
  radii: readonly [number, number], crossed: boolean, targetLength: number,
): number | null {
  const [radius0, radius1] = radii;
  const shift = crossed ? radius0 + radius1 : Math.abs(radius0 - radius1);
  // C を下限へ近づけた時の長さ(開きは大きい方の円の周、十字は 2 つの周の和)。
  const shortest = 2 * Math.PI * (crossed ? radius0 + radius1 : Math.max(radius0, radius1));
  if (!(targetLength - shortest > DRIVE_LENGTH_TOLERANCE_MM)) return null;
  // 経路の長さは中心距離の 2 倍より長いので、上の端では長さが目標を超える。
  let low = shift;
  let high = targetLength / 2 + shift;
  for (let step = 0; step < MAX_BISECTION_STEPS; step += 1) {
    const middle = (low + high) / 2;
    if (middle <= low || middle >= high) break;
    const path = beltPath(radii, middle, crossed);
    if (path === null || path.length < targetLength) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/** 中心距離でのリンク数(丸めない)。 */
export function chainLinkCount(toothCounts: readonly [number, number], pitch: number, centerDistance: number): number {
  const [teeth0, teeth1] = toothCounts;
  const skew = ((teeth1 - teeth0) / (2 * Math.PI)) ** 2;
  return 2 * centerDistance / pitch + (teeth0 + teeth1) / 2 + skew * pitch / centerDistance;
}

/** リンク数に合う中心距離。リンク数が小さすぎて解が無い時は null。 */
export function solveChainCenterDistance(
  toothCounts: readonly [number, number], pitch: number, linkCount: number,
): number | null {
  const [teeth0, teeth1] = toothCounts;
  const skew = ((teeth1 - teeth0) / (2 * Math.PI)) ** 2;
  const free = linkCount - (teeth0 + teeth1) / 2;
  const discriminant = free * free - 8 * skew;
  if (!(free > 0) || discriminant < 0) return null;
  return pitch / 4 * (free + Math.sqrt(discriminant));
}

/** 系列の中で `raw` 以下の最も近い値と、以上の最も近い値。許容以内の値があれば両方ともその値。 */
export function seriesNeighbors(
  raw: number, rule: SeriesRule,
): { readonly lower: number | null; readonly upper: number | null } {
  if (rule.values !== undefined) {
    const exact = rule.values.find(value => withinMagnitude(value - raw, rule.tolerance));
    if (exact !== undefined) return { lower: exact, upper: exact };
    const below = rule.values.filter(value => value < raw);
    const above = rule.values.filter(value => value > raw);
    return {
      lower: below.length > 0 ? Math.max(...below) : null,
      upper: above.length > 0 ? Math.min(...above) : null,
    };
  }
  if (!(rule.step > 0)) return { lower: null, upper: null };
  const nearest = Math.round(raw / rule.step) * rule.step;
  if (withinMagnitude(nearest - raw, rule.tolerance)) {
    return nearest > 0 ? { lower: nearest, upper: nearest } : { lower: null, upper: rule.step };
  }
  const lower = Math.floor(raw / rule.step) * rule.step;
  return { lower: lower > 0 ? lower : null, upper: Math.ceil(raw / rule.step) * rule.step };
}

/** 渡した系列に入るか。系列を渡さない時は真。 */
export function seriesContains(value: number, rule: SeriesRule): boolean {
  return rule.values === undefined || rule.values.some(item => withinMagnitude(item - value, rule.tolerance));
}
