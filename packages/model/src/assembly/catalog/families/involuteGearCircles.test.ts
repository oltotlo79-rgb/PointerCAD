/**
 * P-06 の完了条件（docs/次の版の作業一覧.md の P-06 の行）を見る。
 * - 歯数とモジュールから歯先円・ピッチ円が式どおり: 1 つ目の describe。
 *   平歯車は d = m·z、歯先円 da = d + 2·ha、歯底円 df = d − 2·hf（JIS B 1701-1 の基準ラックで ha = m、hf = 1.25·m）。
 *   はすば歯車の JIS の行は歯直角モジュール mn で呼ぶので、ピッチ円は軸直角モジュール mn / cos β で d = z·mn / cos β。
 *   歯末と歯元は歯直角の値のまま。寸法指定のはすば歯車は、入れたモジュールが軸直角（部品名の「軸直角m」）。
 * - 中心距離 m(z1+z2)/2 で歯が重ならない: 2 つ目の describe。2 つの外形（多角形）を中心距離だけ離して置き、
 *   一方の辺の上の点が他方の内側へ入る深さを測る。半ピッチずらすと入らず、同じ位相で歯を向かい合わせると入る。
 *   1 つ目を 1 ピッチの中で 8 点回し、2 つ目を比 −z1/z2 で回しても入らない（かみ合い続ける事、相手の歯先が歯元に当たらない事）。
 * 期待は、入力の歯数・モジュール・ねじれ角と規格の式から手で出した値。製品の計算は写さない。
 */
import { describe, expect, it } from 'vitest';

import { wheelOutline } from '../profiles/involuteGear.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';
import { NORMAL_MODULE_ROWS } from './gearNormalModule.js';
import { HELICAL_GEAR_FAMILY, HELICAL_JIS_GEAR_FAMILY, SPUR_GEAR_FAMILY, SPUR_JIS_GEAR_FAMILY } from './involuteGear.js';

type Values = Readonly<Record<string, string>>;
type Point = readonly [number, number];

function jisRow(size: string): CatalogItemRow {
  const row = NORMAL_MODULE_ROWS.find(entry => entry.size === size);
  if (row === undefined) throw new Error(`行がありません: ${size}`);
  return row;
}

function specifiedRow(family: CatalogFamily): CatalogItemRow {
  const row = family.rows[0];
  if (row === undefined) throw new Error('寸法指定の行がありません');
  return row;
}

/** 作った部品の作図の線のうち、高さ 0 の断面（平歯車は押し出しの断面、はすば歯車はロフトの最初の断面）の頂点の、軸からの距離。 */
function sectionRadii(family: CatalogFamily, row: CatalogItemRow, values: Values): readonly number[] {
  const part = family.build(row, values);
  if (part === null) throw new Error(`形を作れません: ${family.partName(row, values)}`);
  const radii: number[] = [];
  for (const sketch of part.sketches) {
    for (const feature of sketch.features) {
      if (feature.kind !== 'line' || feature.from.mode !== 'absolute' || feature.from.z.value !== 0) continue;
      radii.push(Math.hypot(feature.from.x.value, feature.from.y.value));
    }
  }
  return radii;
}

const JIS: Values = { teeth: '24', width: '12', phase: '0' };
const SPECIFIED: Values = { module: '2', teeth: '24', pressureAngle: '20', addendum: '2', dedendum: '2.5', width: '12', phase: '0' };

describe('歯車の円（P-06）: 歯数とモジュールから、ピッチ円・歯先円・歯底円が式どおり', () => {
  // m=2・z=24: d/2 = 2×24/2 = 24。歯先 24 + 2 = 26、歯底 24 − 2.5 = 21.5。
  // はすば歯車の JIS の行（mn=2・β=15°）: d/2 = 24 / cos 15°。歯先 = d/2 + 2、歯底 = d/2 − 2.5。
  const helicalJisPitch = 24 / Math.cos(15 * Math.PI / 180);
  type Case = [string, CatalogFamily, CatalogItemRow, Values, number];
  const cases: Case[] = [
    ['平歯車 JIS m2', SPUR_JIS_GEAR_FAMILY, jisRow('m2 (I)'), JIS, 24],
    ['平歯車 寸法指定 m2', SPUR_GEAR_FAMILY, specifiedRow(SPUR_GEAR_FAMILY), SPECIFIED, 24],
    ['はすば歯車 JIS 歯直角m2・ねじれ角15°', HELICAL_JIS_GEAR_FAMILY, jisRow('m2 (I)'), { ...JIS, helixAngle: '15' }, helicalJisPitch],
    ['はすば歯車 寸法指定 軸直角m2・ねじれ角15°', HELICAL_GEAR_FAMILY, specifiedRow(HELICAL_GEAR_FAMILY),
      { ...SPECIFIED, helixAngle: '15' }, 24],
  ];

  it.each(cases)('%s: 断面の頂点の最も外が歯先円、最も内が歯底円', (_label, family, row, values, pitchRadius) => {
    const radii = sectionRadii(family, row, values);
    expect(radii.length).toBeGreaterThan(0);
    expect(Math.max(...radii)).toBeCloseTo(pitchRadius + 2, 9);
    expect(Math.min(...radii)).toBeCloseTo(pitchRadius - 2.5, 9);
  });

  type SpurCase = [string, CatalogFamily, CatalogItemRow, Values];
  const spurCases: SpurCase[] = [
    ['JIS m2', SPUR_JIS_GEAR_FAMILY, jisRow('m2 (I)'), JIS],
    ['寸法指定 m2', SPUR_GEAR_FAMILY, specifiedRow(SPUR_GEAR_FAMILY), SPECIFIED],
  ];
  it.each(spurCases)('平歯車 %s: かみ合いに渡す寸法は m=2・z=24・ha=2・hf=2.5 で、ピッチ円の半径は 24', (_label, family, row, values) => {
    const dimensions = family.spurMeshDimensions?.(row, values) ?? null;
    if (dimensions === null) throw new Error('かみ合いの寸法がありません');
    expect(dimensions).toMatchObject({ module: 2, teeth: 24, addendum: 2, dedendum: 2.5 });
    const wheel = wheelOutline(dimensions);
    if (wheel === null) throw new Error('外形を作れません');
    expect(wheel.pitch).toBeCloseTo(24, 12);
    expect(wheel.tip).toBeCloseTo(26, 12);
  });
});

/** JIS m2 の平歯車の外形（歯数と位相〔度〕）。 */
function spurPoints(teeth: string, phase: string): readonly Point[] {
  const dimensions = SPUR_JIS_GEAR_FAMILY.spurMeshDimensions?.(jisRow('m2 (I)'), { teeth, width: '12', phase }) ?? null;
  const wheel = dimensions === null ? null : wheelOutline(dimensions);
  if (wheel === null) throw new Error(`外形を作れません: 歯数${teeth}`);
  return wheel.points;
}

/** 偶奇の規則で、点が多角形の内側か。 */
function inside([x, y]: Point, polygon: readonly Point[]): boolean {
  let result = false;
  polygon.forEach(([xi, yi], index) => {
    const [xj, yj] = polygon[(index + polygon.length - 1) % polygon.length];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) result = !result;
  });
  return result;
}

function distanceToSegment([x, y]: Point, [ax, ay]: Point, [bx, by]: Point): number {
  const dx = bx - ax, dy = by - ay, squared = dx * dx + dy * dy;
  const t = squared === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / squared));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

/** a の辺の上の点（頂点と、辺を 4 等分した点）が b の内側へ入る最も深い量（b の辺までの距離）。入らなければ 0。 */
function penetration(a: readonly Point[], b: readonly Point[]): number {
  let deepest = 0;
  a.forEach(([fromX, fromY], index) => {
    const [toX, toY] = a[(index + 1) % a.length];
    for (let step = 0; step < 4; step += 1) {
      const point: Point = [fromX + (toX - fromX) * step / 4, fromY + (toY - fromY) * step / 4];
      if (!inside(point, b)) continue;
      const depth = Math.min(...b.map((from, edge) => distanceToSegment(point, from, b[(edge + 1) % b.length])));
      deepest = Math.max(deepest, depth);
    }
  });
  return deepest;
}

describe('2 つの歯車を中心距離 m(z1+z2)/2 に置く（P-06）', () => {
  // m=2・z1=20・z2=40: 中心距離 2×(20+40)/2 = 60。z2 の歯の間隔は 360/40 = 9° なので、半ピッチは 4.5°。
  // 1 つ目は位相 0 で歯を +x（相手の方）へ向ける。2 つ目は位相 4.5° で、−x（相手の方）へ歯溝を向ける。
  const first = spurPoints('20', '0');
  const moved = (points: readonly Point[]): readonly Point[] => points.map(([x, y]): Point => [x + 60, y]);

  it('半ピッチずらすと、どちらの外形の辺も相手の内側へ入らない', () => {
    const second = moved(spurPoints('40', '4.5'));
    expect(penetration(first, second)).toBeLessThan(1e-6);
    expect(penetration(second, first)).toBeLessThan(1e-6);
  });

  it('同じ位相で歯を向かい合わせると、相手の内側へ入るのを見つける（上の検査が空振りでない事）', () => {
    const second = moved(spurPoints('40', '0'));
    expect(penetration(first, second)).toBeGreaterThan(0.1);
  });

  // かみ合い続ける事と、相手の歯先が歯元に当たらない事。1 つ目を z1 の 1 ピッチ 360/20 = 18° の中で
  // δ = 0, 2.25, …, 15.75° の 8 点回し、2 つ目を比 −z1/z2 = −1/2 で回す（位相 4.5 − δ/2）。δ = 9° で 2 つ目の歯先が中心線に来る。
  // 手で出した数（基準ラック ha = m・hf = 1.25m、α = 20°、a = 60）: 基礎円 rb1 = 20 cos 20° ≈ 18.794、rb2 = 40 cos 20° ≈ 37.588、
  // a sin α ≈ 20.521。歯先 ra1 = 22・ra2 = 42、歯底 rf1 = 17.5。
  // 2 つ目の歯先が 1 つ目の基礎円より内（半径の線の歯元）で接しない条件 ra2 ≦ √(rb2² + (a sin α)²) ≈ 42.825 を満たす。
  // 2 つ目の歯先が 1 つ目と接する最も内は √(rb1² + (a sin α − √(ra2² − rb2²))²) ≈ √(18.794² + 1.782²) ≈ 18.878 で、基礎円より外。
  // 歯先が最も深く入るのは中心線の上で 60 − 42 = 18 で、歯底 17.5 より外。
  // かみ合い率は (√(ra1² − rb1²) + √(ra2² − rb2²) − a sin α) ÷ (π m cos α) ≈ (11.436 + 18.739 − 20.521) ÷ 5.904 ≈ 1.635。
  // 1 より大きいので、どの δ でも 1 組以上の歯がかみ合っている。
  it.each([0, 2.25, 4.5, 6.75, 9, 11.25, 13.5, 15.75])(
    '1 つ目を %s° 回し、2 つ目を比 −1/2 で回しても、どちらの外形の辺も相手の内側へ入らない',
    (delta) => {
      const turnedFirst = spurPoints('20', String(delta));
      const turnedSecond = moved(spurPoints('40', String(4.5 - delta / 2)));
      expect(penetration(turnedFirst, turnedSecond)).toBeLessThan(1e-6);
      expect(penetration(turnedSecond, turnedFirst)).toBeLessThan(1e-6);
    },
  );
});
