/**
 * 対称・幅の合致の対象の組(T-03)。resolveMatePair が、平行な 2 面の中間の面を作り、使えない面と収まらない幅を断る事。
 *
 * 面は手で置く。期待は 2 面の点の中点と、面の向きに沿った半分の幅で、どれも手で出した値(製品の計算を写さない)。
 * - 溝(部品 b): z = 0 の面(点 (2, 3, 0)・向き +Z)と、z = 10 の面(点 (6, 1, 10)・向き -Z)。
 *   中間の面は点 (4, 2, 5)・向き +Z(1 面目の向きのまま)。半分の幅は 5。
 * - 板(部品 a): z = 20 の面(点 (0, 0, 20)・向き +Z)と、向かいの面。向かいが z = 26 なら中間は (0, 0, 23)・半分の幅 3。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import type { Vec3 } from '../../sketch/vec3.js';
import { createAssemblyDocument, DEFAULT_COMPONENT_PLACEMENT } from '../createAssemblyDocument.js';
import { IDENTITY_PLACEMENT, type RigidPlacement } from '../placementMath.js';
import type { AssemblyComponent, Mate, MateKind, MateTarget, OriginElement } from '../types.js';
import { buildMateResidualReport, prepareMateResiduals, type MateResidualTarget, type MateResidualTargetPair } from './mateResiduals.js';
import { resolveMatePair, UNUSABLE_FACE_MESSAGE, type MateTargetOutcome, type ResolvedMateTarget } from './mateTargets.js';
import { collectMateVariables } from './mateVariables.js';
import { prepareMateDrag, solveMateDrag } from './solveMates.js';

const UP: Vec3 = [0, 0, 1], DOWN: Vec3 = [0, 0, -1];
const REFUSED: MateTargetOutcome = { ok: false, code: 'unusableFace', message: UNUSABLE_FACE_MESSAGE };

function plane(point: Vec3, direction: Vec3): MateTargetOutcome {
  return { ok: true, target: { kind: 'plane', point, direction, radius: null } };
}
function target(componentId: string, element: OriginElement): MateTarget {
  return { kind: 'origin', componentId, element };
}

/** 部品と基準の名前ごとに、解いた結果を手で置く。置いていない対象を引いたら落とす。 */
function resolverOf(outcomes: Readonly<Record<string, MateTargetOutcome>>): (value: MateTarget) => MateTargetOutcome {
  const table = new Map(Object.entries(outcomes));
  return (value) => {
    const key = value.kind === 'origin' ? `${value.componentId}:${value.element}` : value.componentId;
    const outcome = table.get(key);
    if (outcome === undefined) throw new Error(`置いていない対象: ${key}`);
    return outcome;
  };
}

const SLOT = { 'b:xy': plane([2, 3, 0], UP), 'b:yz': plane([6, 1, 10], DOWN) };
const SLOT_MIDDLE = plane([4, 2, 5], UP);
const TAB_FACE = plane([0, 0, 20], UP);

function mate(kind: MateKind, opposite: { readonly a?: MateTarget; readonly b?: MateTarget }): Mate {
  return { id: 'mate-1', name: 'mate-1', kind, a: target('a', 'xy'), b: target('b', 'xy'),
    ...(opposite.a === undefined ? {} : { oppositeA: opposite.a }),
    ...(opposite.b === undefined ? {} : { oppositeB: opposite.b }),
    flipped: false, suppressed: false };
}

describe('対称: 片方を、もう片方の平行な 2 面の中間へ(T-03)', () => {
  it('B は溝の 2 面の中間の面 (4, 2, 5)・向き +Z になり、A は解いたまま', () => {
    const resolve = resolverOf({ ...SLOT, 'a:xy': TAB_FACE });
    const pair = resolveMatePair(mate('symmetric', { b: target('b', 'yz') }), resolve);
    expect(pair).toEqual({ a: TAB_FACE, b: SLOT_MIDDLE });
    expect(pair.a).toBe(resolve(target('a', 'xy')));
  });

  const unusable: [string, MateTargetOutcome][] = [
    ['向かいの面が平行でない(向きの内積 0.8)', plane([0, 0, 10], [0.6, 0, 0.8])],
    ['向かいの面が直角', plane([0, 0, 10], [1, 0, 0])],
    ['向かいの面が同じ面の上にある(離れていない)', plane([5, 5, 0], DOWN)],
    ['向かいが平面でなく軸', { ok: true, target: { kind: 'axis', point: [0, 0, 10], direction: UP, radius: null } }],
  ];
  it.each(unusable)('%s時は、B を使えない面として断る', (_name, opposite) => {
    const resolve = resolverOf({ 'b:xy': SLOT['b:xy'], 'b:yz': opposite, 'a:xy': TAB_FACE });
    expect(resolveMatePair(mate('symmetric', { b: target('b', 'yz') }), resolve)).toEqual({ a: TAB_FACE, b: REFUSED });
  });

  it('向かいの面が無い時と、別の部品の面の時は、B を断る', () => {
    const resolve = resolverOf({ ...SLOT, 'a:xy': TAB_FACE, 'a:yz': plane([0, 0, 26], DOWN) });
    expect(resolveMatePair(mate('symmetric', {}), resolve)).toEqual({ a: TAB_FACE, b: REFUSED });
    expect(resolveMatePair(mate('symmetric', { b: target('a', 'yz') }), resolve)).toEqual({ a: TAB_FACE, b: REFUSED });
  });
});

describe('幅: 両方の平行な 2 面の中間どうし(T-03)', () => {
  const widthMate = mate('width', { a: target('a', 'yz'), b: target('b', 'yz') });

  it('板の幅 6(半分 3)は溝の幅 10(半分 5)に収まり、A は (0, 0, 23)・B は (4, 2, 5) の中間の面になる', () => {
    const resolve = resolverOf({ ...SLOT, 'a:xy': TAB_FACE, 'a:yz': plane([0, 0, 26], DOWN) });
    expect(resolveMatePair(widthMate, resolve)).toEqual({ a: plane([0, 0, 23], UP), b: SLOT_MIDDLE });
  });

  it('板の幅が溝と同じ 10 なら収まる(中間 (0, 0, 25))', () => {
    const resolve = resolverOf({ ...SLOT, 'a:xy': TAB_FACE, 'a:yz': plane([0, 0, 30], DOWN) });
    expect(resolveMatePair(widthMate, resolve)).toEqual({ a: plane([0, 0, 25], UP), b: SLOT_MIDDLE });
  });

  it('板の幅 12(半分 6)が溝の幅 10 より広い時は、A を断り、B は溝の中間のまま', () => {
    const resolve = resolverOf({ ...SLOT, 'a:xy': TAB_FACE, 'a:yz': plane([0, 0, 32], DOWN) });
    expect(resolveMatePair(widthMate, resolve)).toEqual({ a: REFUSED, b: SLOT_MIDDLE });
  });

  it('板の向かいの面が平行でない時は A を、溝の向かいの面が平行でない時は B を断る', () => {
    const tilted = plane([0, 0, 26], [0.6, 0, 0.8]);
    expect(resolveMatePair(widthMate, resolverOf({ ...SLOT, 'a:xy': TAB_FACE, 'a:yz': tilted })))
      .toEqual({ a: REFUSED, b: SLOT_MIDDLE });
    expect(resolveMatePair(widthMate, resolverOf({ 'b:xy': SLOT['b:xy'], 'b:yz': plane([0, 0, 10], [0.6, 0, 0.8]),
      'a:xy': TAB_FACE, 'a:yz': plane([0, 0, 26], DOWN) })))
      .toEqual({ a: plane([0, 0, 23], UP), b: REFUSED });
  });

  it('板の向かいの面が別の部品の面の時は、A を断る', () => {
    const resolve = resolverOf({ ...SLOT, 'a:xy': TAB_FACE });
    expect(resolveMatePair(mate('width', { a: target('b', 'yz'), b: target('b', 'yz') }), resolve))
      .toEqual({ a: REFUSED, b: SLOT_MIDDLE });
  });
});

describe('中間の面を使わない合致は、解いたまま(T-03)', () => {
  it.each(['coincident', 'perpendicular', 'distance'] as const)('%s は向かいの面を見ない', (kind) => {
    const resolve = resolverOf({ ...SLOT, 'a:xy': TAB_FACE });
    const pair = resolveMatePair(mate(kind, { b: target('a', 'yz') }), resolve);
    expect(pair.a).toBe(TAB_FACE);
    expect(pair.b).toBe(SLOT['b:xy']);
  });
});

/*
 * 解く側の残差(mateResiduals.ts)。中間の面を作った対象の組をそのまま渡し、手で解ける置き方で値を見る。
 * 面どうしは、向きの 2 行(同じ向きで 0)と、中間の面の向き(+Z)に沿った離れの 1 行。点と面は離れの 1 行だけ。
 * 尺度は 1(characteristicLength 1)なので、離れは mm のまま。
 */
function part(id: string): AssemblyComponent {
  return { id, name: id, source: { kind: 'part', partRef: 'part-1' }, placement: DEFAULT_COMPONENT_PLACEMENT,
    fixed: false, visible: true, suppressed: false };
}
const PLACED = new Map<string, RigidPlacement>([['a', IDENTITY_PLACEMENT], ['b', IDENTITY_PLACEMENT]]);
function solved(outcome: MateTargetOutcome): ResolvedMateTarget {
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome.target;
}
/** 残差の値(12 桁で丸める。-0 も 0 にそろう)。準備でも評価でも断られない事を確かめる。 */
function residuals(m: Mate, a: MateResidualTarget, b: MateResidualTarget): readonly number[] {
  const report = prepareMateResiduals({ mates: [m], targets: new Map([[m.id, { a, b }]]), placements: PLACED });
  expect(report.skipped).toEqual([]);
  const built = buildMateResidualReport({ mates: report.mates, placements: PLACED, characteristicLength: 1,
    variableSet: collectMateVariables({ ...createAssemblyDocument('組'), components: [part('a'), part('b')] }) });
  expect(built.skipped).toEqual([]);
  return built.rows.map((row) => Number(row.value.toFixed(12)));
}

describe('対称・幅の残差: 中間の面からの離れ(T-03)', () => {
  const symmetric = mate('symmetric', { b: target('b', 'yz') });
  const heights: [number, number[]][] = [
    [5, [0, 0, 0]],
    [7, [0, 0, 2]],
    [1, [0, 0, -4]],
  ];
  it.each(heights)('対称: 板の面が z = %s なら、溝の中間 z = 5 からの離れで %j', (height, expected) => {
    const pair = resolveMatePair(symmetric, resolverOf({ ...SLOT, 'a:xy': plane([0, 0, height], UP) }));
    expect(residuals(symmetric, solved(pair.a), solved(pair.b))).toEqual(expected);
  });

  it('対称: 点 (1, 2, 8) は、溝の中間 z = 5 から 3 離れた 1 行', () => {
    const point: MateTargetOutcome = { ok: true, target: { kind: 'point', point: [1, 2, 8], direction: null, radius: null } };
    const pointMate: Mate = { ...symmetric, a: target('a', 'origin') };
    const pair = resolveMatePair(pointMate, resolverOf({ ...SLOT, 'a:origin': point }));
    expect(residuals(pointMate, solved(pair.a), solved(pair.b))).toEqual([3]);
  });

  const width = mate('width', { a: target('a', 'yz'), b: target('b', 'yz') });
  const tabs: [number, number, number[]][] = [
    [2, 8, [0, 0, 0]],
    [3.5, 9.5, [0, 0, 1.5]],
  ];
  it.each(tabs)('幅: 板の 2 面が z = %s と %s なら、板の中間と溝の中間 z = 5 の離れで %j', (lower, upper, expected) => {
    const pair = resolveMatePair(width, resolverOf({ ...SLOT, 'a:xy': plane([0, 0, lower], UP), 'a:yz': plane([0, 0, upper], DOWN) }));
    expect(residuals(width, solved(pair.a), solved(pair.b))).toEqual(expected);
  });
});

/*
 * 範囲つきの角度。値の代わりに 30°〜60° の範囲を持つ。残差は 2 面の向きの内積(角度の余弦)で、
 * 範囲の中なら 0、外なら近い端の余弦との差(手で解いた値: 90° は cos 90° − cos 60° = −0.5、0° は cos 0° − cos 30°)。
 */
describe('範囲つきの角度(T-03)', () => {
  const degrees = (value: number): number => value * Math.PI / 180;
  const limited = (min: number, max: number): Mate => ({ ...mate('angle', {}),
    limits: { min: expressionValueFromNumber(min), max: expressionValueFromNumber(max) } });
  const tilted = (angle: number): MateResidualTarget =>
    ({ kind: 'plane', point: [0, 0, 0], direction: [Math.sin(degrees(angle)), 0, Math.cos(degrees(angle))], radius: null });
  const ground: MateResidualTarget = { kind: 'plane', point: [0, 0, 0], direction: UP, radius: null };

  it.each([
    [45, 0],
    [30, 0],
    [60, 0],
    [90, Math.cos(degrees(90)) - Math.cos(degrees(60))],
    [0, Math.cos(degrees(0)) - Math.cos(degrees(30))],
  ])('2 面のなす角 %s° の残差は %s', (angle, expected) => {
    const rows = residuals(limited(30, 60), tilted(angle), ground);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toBeCloseTo(expected, 9);
  });

  it('範囲つきなら 0° と 180° を端に持てるが、下の端が上の端より大きい範囲は断る', () => {
    expect(residuals(limited(0, 180), tilted(90), ground)).toEqual([0]);
    const report = prepareMateResiduals({ mates: [limited(60, 30)], targets: new Map([['mate-1', { a: tilted(45), b: ground }]]),
      placements: PLACED });
    expect(report.mates).toEqual([]);
    expect(report.skipped).toHaveLength(1);
  });
});

/*
 * 範囲の外へ引くと止まる。固定した土台(z = 0 の面)と、動く部品の面の離れを 2〜5 mm の範囲に置き、
 * 動く部品を z = 3 から引く。範囲の中(z = 4)へは届き、範囲の外(z = 10)へは上の端 z = 5 で止まる。
 */
describe('範囲の外へ引くと止まる(T-03)', () => {
  function dragTo(z: number): { readonly position: Vec3; readonly hardSatisfied: boolean; readonly committable: boolean } {
    const limit: Mate = { id: 'limit', name: 'limit', kind: 'distance',
      a: { kind: 'origin', componentId: 'moving', element: 'xy' }, b: { kind: 'origin', componentId: 'ground', element: 'xy' },
      limits: { min: expressionValueFromNumber(2), max: expressionValueFromNumber(5) }, flipped: false, suppressed: false };
    const assembly = { ...createAssemblyDocument('drag'),
      components: [{ ...part('ground'), fixed: true }, part('moving')], mates: [limit] };
    const placements = new Map<string, RigidPlacement>([['ground', IDENTITY_PLACEMENT],
      ['moving', { position: [0, 0, 3], rotation: [0, 0, 0, 1] }]]);
    const targets = new Map<string, MateResidualTargetPair>([['limit', {
      a: { kind: 'plane', point: [0, 0, 3], direction: UP, radius: null },
      b: { kind: 'plane', point: [0, 0, 0], direction: UP, radius: null },
    }]]);
    const preparation = prepareMateDrag(assembly, targets, placements, 'moving');
    if (!preparation.ok) throw new Error(preparation.reason);
    const result = solveMateDrag(preparation.drag, [0, 0, z], { phase: 'release' });
    const moved = result.placements.get('moving');
    if (moved === undefined) throw new Error('動く部品の配置がありません。');
    return { position: moved.position, hardSatisfied: result.hardSatisfied, committable: result.committable };
  }

  it('範囲の中の z = 4 へは届く', () => {
    const inside = dragTo(4);
    expect(inside).toMatchObject({ hardSatisfied: true, committable: true });
    expect(Math.abs(inside.position[2] - 4)).toBeLessThan(1e-9);
  });

  it('範囲の外の z = 10 へ引くと、上の端 z = 5 で止まり、範囲を越えない', () => {
    const outside = dragTo(10);
    expect(outside).toMatchObject({ hardSatisfied: true, committable: true });
    expect(Math.abs(outside.position[2] - 5)).toBeLessThan(1e-6);
    expect(Math.hypot(outside.position[0], outside.position[1])).toBeLessThan(1e-6);
  });
});

/*
 * 直角(T-03)。値を持たず、2 面の向きの内積(なす角の余弦)と cos 90° = 0 との差の 1 行。向きだけを見るので、面の位置は離しておく。
 * 手で解いた値: なす角 90° は 0、60° は cos 60° = 0.5、120° は cos 120° = −0.5。直角でない姿勢では 0 にならない。
 */
describe('直角の残差: 2 面の向きの内積(T-03)', () => {
  const degrees = (value: number): number => value * Math.PI / 180;
  const perpendicular = mate('perpendicular', {});
  const ground: MateResidualTarget = { kind: 'plane', point: [0, 0, 0], direction: UP, radius: null };
  const tilted = (angle: number): MateResidualTarget => ({ kind: 'plane', point: [9, 3, 4],
    direction: [Math.sin(degrees(angle)), 0, Math.cos(degrees(angle))], radius: null });

  it.each([
    [90, 0],
    [60, 0.5],
    [120, -0.5],
  ])('2 面のなす角 %s° の残差は %s', (angle, expected) => {
    const rows = residuals(perpendicular, tilted(angle), ground);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toBeCloseTo(expected, 9);
  });
});
