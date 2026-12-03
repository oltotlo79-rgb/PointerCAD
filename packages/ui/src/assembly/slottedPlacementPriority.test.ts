import { describe, expect, it } from 'vitest';

import {
  addComponent, ALL_STEEL_PRODUCTS, applyPlacementToPoint, createAssemblyDocument, createComponentFor, IDENTITY_PLACEMENT,
  quaternionFromAxisAngle, type AssemblyDocument, type RigidPlacement,
} from '@pointercad/model';
import { frameMemberSection, frameMembersDocument, frameMembersPreview, type FrameMembersRequest } from './frameMembersPlacement.js';
import { commitStandardPartChoice } from './standardPartPicker.js';
import { seatOnPlacedSlottedMembers, steelPlacementHosts } from './slottedPlacementPriority.js';

type Host = Parameters<typeof seatOnPlacedSlottedMembers>[1][number];
type Member = Parameters<typeof seatOnPlacedSlottedMembers>[4];
const existing: Host = {
  componentId: 'component-1',
  start: [0, 0, 0],
  end: [0, 0, 120],
  xAxis: [1, 0, 0],
  yAxis: [0, 1, 0],
  bounds: { minX: -20, maxX: 20, minY: -30, maxY: 30 },
  slotLines: [],
  slotSpec: { width: 8, positionSimplified: false },
};
// 族の相手は座れる区間を持たないので、新しい材の断面は結果に効かない。
const anyMember: Member = { section: existing.bounds, up: [0, 0, 1], quarterTurns: 0 };

/** 新しい材(鋼材の行)を上の向き +Z・回し quarterTurns で線に沿って置く時の断面と向き(線に沿って並べる時と同じ外形)。 */
function steelMember(choiceKey: string, quarterTurns = 0): Member {
  const section = frameMemberSection({ kind: 'steel', choiceKey });
  if (section === null) throw new Error(`Not a linear steel choice: ${choiceKey}`);
  return { section, up: [0, 0, 1], quarterTurns };
}

describe('seatOnPlacedSlottedMembers', () => {
  it('seats the new perpendicular end on the previously placed face in either draw direction', () => {
    expect(seatOnPlacedSlottedMembers({ start: [0, 0, 40], end: [100, 0, 40] }, [existing], 7, 4, anyMember)).toEqual({
      startSeated: true, endSeated: false, startExtension: -20, endExtension: 4,
    });
    expect(seatOnPlacedSlottedMembers({ start: [0, 100, 40], end: [0, 0, 40] }, [existing], 7, 4, anyMember)).toEqual({
      startSeated: false, endSeated: true, startExtension: 7, endExtension: -30,
    });
    expect(seatOnPlacedSlottedMembers({ start: [0, 0, 140], end: [100, 0, 140] }, [existing], 7, 4, anyMember)).toEqual({
      startSeated: false, endSeated: false, startExtension: 7, endExtension: 4,
    });
  });
});


it('reads the saved flat bar and locates both real side planes without treating its end as a seat', () => {
  const choice = commitStandardPartChoice('structuralSection', 'steel:SS400:flatBar:FB 50×6', '120');
  expect(choice.ok).toBe(true);
  if (!choice.ok) return;
  const initial = createAssemblyDocument('Flat bar seating');
  const component = createComponentFor(initial, choice.value.source);
  const document = addComponent(initial, component);
  const hosts = steelPlacementHosts(document, new Map([[component.id, IDENTITY_PLACEMENT]]));
  expect(hosts).toHaveLength(1);
  const flatBar = steelMember('steel:SS400:flatBar:FB 50×6');
  expect(seatOnPlacedSlottedMembers({ start: [25, 3, 40], end: [125, 3, 40] }, hosts, 0, 0, flatBar))
    .toMatchObject({ startSeated: true, startExtension: -25 });
  expect(seatOnPlacedSlottedMembers({ start: [25, 3, 40], end: [25, 103, 40] }, hosts, 0, 0, flatBar))
    .toMatchObject({ startSeated: true, startExtension: -3 });
  expect(seatOnPlacedSlottedMembers({ start: [25, 3, 120], end: [25, 103, 120] }, hosts, 0, 0, flatBar))
    .toMatchObject({ startSeated: false, startExtension: 0 });
});

/** 鋼材の行を 1 本(長さ 120)足した文書と、足した部品の id。 */
function withSteel(choiceKey: string, document: AssemblyDocument): { readonly document: AssemblyDocument; readonly id: string } {
  const choice = commitStandardPartChoice('structuralSection', choiceKey, '120');
  if (!choice.ok) throw new Error(`Unknown steel choice: ${choiceKey}`);
  const component = createComponentFor(document, choice.value.source);
  return { document: addComponent(document, component), id: component.id };
}

/** 並べた最初の部材の長さの欄(並べられなかった時は null)。 */
function firstLength(result: ReturnType<typeof frameMembersDocument>): string | null {
  if (!result.ok) return null;
  const source = result.document.components.find((component) => component.id === result.componentIds[0])?.source;
  return source?.kind === 'standardPart' ? source.options.length ?? null : null;
}

/**
 * 相手 1 本(原点・回さない・長さ 120)の外形の中心の線 (cx, cy, z) の z = 40 から、局所の向き (dx, dy) へ 100 の線を引いた時、
 * 始点が座る量(座らなければ null。座らない時の始点の伸ばす量 7 はそのまま)。
 */
function startSeat(hostKey: string, [cx, cy]: readonly [number, number], [dx, dy]: readonly [number, number], member: Member): number | null {
  const { document, id } = withSteel(hostKey, createAssemblyDocument('Steel seating'));
  const hosts = steelPlacementHosts(document, new Map([[id, IDENTITY_PLACEMENT]]));
  expect(hosts).toHaveLength(1);
  const result = seatOnPlacedSlottedMembers({ start: [cx, cy, 40], end: [cx + 100 * dx, cy + 100 * dy, 40] }, hosts, 7, 4, member);
  expect([result.endSeated, result.endExtension]).toEqual([false, 4]);
  if (!result.startSeated) {
    expect(result.startExtension).toBe(7);
    return null;
  }
  return -result.startExtension;
}

/** 外形が x 0〜2h・y 0〜6 の箱の新しい材(上の向き +Z・回さない)。線が相手の局所 X・Y に沿う時、局所 X が水平になり、相手の面に沿う広がりが ±h。 */
function boxMember(h: number): Member {
  return { section: { minX: 0, minY: 0, maxX: 2 * h, maxY: 6 }, up: [0, 0, 1], quarterTurns: 0 };
}

const ROUND = 'steel:SS400:roundBar:φ19';
const THIN_FLAT = 'steel:SS400:flatBar:FB 50×6';
const ANGLE = 'steel:SS400:equalAngle:L 50×50×6';
const CHANNEL = 'steel:SS400:channel:[ 100×50×5×7.5';
const HBEAM = 'steel:SS400:hBeam:H 200×100×5.5×8';
/**
 * 開いた断面の先端の面の上の直線の長さ(帯。JIS の寸法と輪郭の作り方から手で出した値。steelSectionProfiles.ts の profile の頂点と丸み):
 * 山形 L 50×50×6(:39・:181-182): 脚の先の内側の角は 90° で丸み r2 = 4.5 なので、先端の面 x = 50・y = 50 の直線は t − r2 = 6 − 4.5。
 * 溝形 [ 100×50×5×7.5(:59・:187-194): つばの内の面の勾配 5°、t2 = 7.5 はつばの出 (B − t1)/2 の中央で測るので、先端の内の角の高さは
 * t2 − tan5°·(B − t1)/2。その角は 90° − 5° = 85° で丸み r2 = 4(既定)なので、直線は角の高さから r2·tan(85°/2) を引いた長さ
 * (先端の面 x = 50 の上下に 1 本ずつ)。H 200×100×5.5×8(:86・:203-206): 先の丸みが無いので、フランジの先端の面 x = 0・x = 100 の直線は
 * フランジの厚さ t2 = 8(上下に 1 本ずつ)。
 */
const ANGLE_BAND = 6 - 4.5;
const CHANNEL_BAND = 7.5 - Math.tan(5 * Math.PI / 180) * (50 - 5) / 2 - 4 * Math.tan(85 / 2 * Math.PI / 180);
const HBEAM_BAND = 8;

describe('N-28 平鋼以外の鋼材の着座', () => {
  /**
   * 閉じた断面と丸い断面の相手(原点・回さない・長さ 120)。外形の中心 (cx, cy) と、局所 X・Y の向きの外形の幅の半分 (halfX, halfY) は
   * JIS の寸法から手で出した値: 平鋼 50×6、角形鋼管 A = 60・B = 30(B が X。外の角の丸み 2t の間の直線は面の中心を含む)、鋼管 15A の外径 21.7、
   * 丸鋼 φ19(丸い断面は原点が中心で、外形の面は円に接する平面)。新しい材は丸鋼 φ19(面に沿う広がり ±9.5)で、どの面でも中心を含む直線の辺か
   * 接する平面に当たる。
   */
  it.each([
    { key: THIN_FLAT, cx: 25, cy: 3, halfX: 25, halfY: 3 },
    { key: 'steel:STKR400:rectTube:□ 60×30×2.3', cx: 15, cy: 30, halfX: 15, halfY: 30 },
    { key: 'steel:SGP:steelPipe:15A', cx: 0, cy: 0, halfX: 10.85, halfY: 10.85 },
    { key: ROUND, cx: 0, cy: 0, halfX: 9.5, halfY: 9.5 },
  ])('$key: 局所 X・Y に沿う端が外形の面に座り、逆向きに描くと終点の側が座り、相手の端では座らない',
    ({ key, cx, cy, halfX, halfY }) => {
      const { document, id } = withSteel(key, createAssemblyDocument('Steel seating'));
      const hosts = steelPlacementHosts(document, new Map([[id, IDENTITY_PLACEMENT]]));
      expect(hosts).toHaveLength(1);
      const round = steelMember(ROUND);
      const alongX = seatOnPlacedSlottedMembers({ start: [cx, cy, 40], end: [cx + 100, cy, 40] }, hosts, 7, 4, round);
      expect([alongX.startSeated, alongX.endSeated, alongX.endExtension]).toEqual([true, false, 4]);
      expect(alongX.startExtension).toBeCloseTo(-halfX, 9);
      const alongY = seatOnPlacedSlottedMembers({ start: [cx, cy + 100, 40], end: [cx, cy, 40] }, hosts, 7, 4, round);
      expect([alongY.startSeated, alongY.endSeated, alongY.startExtension]).toEqual([false, true, 7]);
      expect(alongY.endExtension).toBeCloseTo(-halfY, 9);
      expect(seatOnPlacedSlottedMembers({ start: [cx, cy, 120], end: [cx + 100, cy, 120] }, hosts, 7, 4, round))
        .toEqual({ startSeated: false, endSeated: false, startExtension: 7, endExtension: 4 });
    });

  it.each([
    // 山形: 背の面 x = 0・y = 0 は脚の全長(0〜50)。座る量は外形の幅の半分 25。
    { host: ANGLE, center: [25, 25], toward: [-1, 0], seat: 25 },
    { host: ANGLE, center: [25, 25], toward: [0, -1], seat: 25 },
    // 溝形: 腹板の背 x = 0(0〜100)と、つばの外の面 y = 0・y = 100(0〜50)。
    { host: CHANNEL, center: [25, 50], toward: [-1, 0], seat: 25 },
    { host: CHANNEL, center: [25, 50], toward: [0, -1], seat: 50 },
    { host: CHANNEL, center: [25, 50], toward: [0, 1], seat: 50 },
    // H: フランジの外の面 y = 0・y = 200(0〜100)。
    { host: HBEAM, center: [50, 100], toward: [0, -1], seat: 100 },
    { host: HBEAM, center: [50, 100], toward: [0, 1], seat: 100 },
  ] as const)('$host の背・外の面 $toward には細い材(丸鋼 φ19・平鋼 50×6 を厚さが面に沿う向きに回した物)が座る',
    ({ host, center, toward, seat }) => {
      expect(startSeat(host, center, toward, steelMember(ROUND))).toBeCloseTo(seat, 9);
      expect(startSeat(host, center, toward, steelMember(THIN_FLAT, 1))).toBeCloseTo(seat, 9);
    });

  it.each([
    // half は外形の中心から面に沿って外形の端までの距離。帯は外形の端から内へ band だけなので、帯の内の端は中心から half − band。
    { host: ANGLE, center: [25, 25], toward: [1, 0], half: 25, band: ANGLE_BAND, seat: 25, hit: THIN_FLAT, turns: 0 },
    { host: ANGLE, center: [25, 25], toward: [0, 1], half: 25, band: ANGLE_BAND, seat: 25, hit: THIN_FLAT, turns: 0 },
    { host: CHANNEL, center: [25, 50], toward: [1, 0], half: 50, band: CHANNEL_BAND, seat: 25, hit: 'steel:SS400:flatBar:FB 100×9', turns: 0 },
    { host: HBEAM, center: [50, 100], toward: [1, 0], half: 100, band: HBEAM_BAND, seat: 50, hit: HBEAM, turns: 1 },
    { host: HBEAM, center: [50, 100], toward: [-1, 0], half: 100, band: HBEAM_BAND, seat: 50, hit: HBEAM, turns: 1 },
  ] as const)('$host の先端の辺 $toward: 新しい材の当たる範囲が帯に重なる時だけ座り、帯から外れると座らない',
    ({ host, center, toward, half, band, seat, hit, turns }) => {
      // 細い材(面に沿う広がり ±9.5・±3)は中心の線のまわりだけなので、帯に届かない。
      expect(startSeat(host, center, toward, steelMember(ROUND))).toBeNull();
      expect(startSeat(host, center, toward, steelMember(THIN_FLAT, 1))).toBeNull();
      // 面に沿う広がりが外形の幅の全部の材(平鋼 50×6 の幅・平鋼 100×9 の幅・H を回してせいが面に沿う向き)は帯に当たって座る。
      expect(startSeat(host, center, toward, steelMember(hit, turns))).toBeCloseTo(seat, 9);
      // 広がり ±h の箱の材: 帯の内の端より 0.5 先まで届けば座り、0.5 手前で止まれば座らない。
      expect(startSeat(host, center, toward, boxMember(half - band + 0.5))).toBeCloseTo(seat, 9);
      expect(startSeat(host, center, toward, boxMember(half - band - 0.5))).toBeNull();
    });

  it('相手(溝形)を Y 軸まわりに 90° 回して (10, 0, 0) に置いても、局所の軸に沿う端が同じ量で座る', () => {
    const { document, id } = withSteel(CHANNEL, createAssemblyDocument('Turned channel'));
    const placement: RigidPlacement = { position: [10, 0, 0], rotation: quaternionFromAxisAngle([0, 1, 0], Math.PI / 2) };
    const hosts = steelPlacementHosts(document, new Map([[id, placement]]));
    const round = steelMember(ROUND);
    // 局所 X は世界の -Z、局所 Y は +Y、軸(局所 Z)は +X へ向く。外形の中心の線は (10 + 軸の長さ, 50, -25)。
    // 線の向き +Z は局所 -X(腹板の背 x = 0、0〜100)、端の向き +Y は局所 +Y(つばの外の面 y = 100、0〜50)。丸鋼 φ19 の当たる範囲は
    // 中心 ±9.5 で、どちらも区間の中。
    const towardMinusLocalX = seatOnPlacedSlottedMembers({ start: [50, 50, -25], end: [50, 50, 75] }, hosts, 0, 0, round);
    expect(towardMinusLocalX.startSeated).toBe(true);
    expect(towardMinusLocalX.startExtension).toBeCloseTo(-25, 9);
    const fromLocalY = seatOnPlacedSlottedMembers({ start: [50, 150, -25], end: [50, 50, -25] }, hosts, 0, 0, round);
    expect(fromLocalY.endSeated).toBe(true);
    expect(fromLocalY.endExtension).toBeCloseTo(-50, 9);
    // 線の向き -Z は局所 +X(つばの先端の面 x = 50)で、丸鋼は帯に届かない。
    const towardTips = seatOnPlacedSlottedMembers({ start: [50, 50, -25], end: [50, 50, -125] }, hosts, 0, 0, round);
    expect([towardTips.startSeated, towardTips.startExtension]).toEqual([false, 0]);
  });

  it('山形の相手に山形を並べると、長さは 100 − 25 = 75 で、新しい材の始点の面の中心が相手の外形の面 x = 50 に来て、相手は動かない', () => {
    const { document, id } = withSteel(ANGLE, createAssemblyDocument('Angle on angle'));
    const hosts = steelPlacementHosts(document, new Map([[id, IDENTITY_PLACEMENT]]));
    // 新しい山形は線 +X・上の向き +Z で局所 X が世界 +Y を向き、面に沿う広がりは ±25(外形の中心 y = 25 から 0〜50)。相手の先端の面
    // x = 50 の帯 0〜1.5 に 1.5 重なるので座る。
    const request: FrameMembersRequest = { member: { kind: 'steel', choiceKey: ANGLE },
      lines: [{ start: [25, 25, 40], end: [125, 25, 40] }], up: [0, 0, 1], quarterTurns: 0, startExtension: 0, endExtension: 0,
      corners: 'butt', swapThrough: [], retainPlacedSlottedMembers: true };
    // 相手が無ければ線の長さ 100 のまま。
    expect(firstLength(frameMembersDocument(document, request, []))).toBe('100');
    const placed = frameMembersDocument(document, request, hosts);
    expect(firstLength(placed)).toBe('75');
    if (!placed.ok) return;
    expect(placed.document.components[0]).toBe(document.components[0]);
    const added = placed.document.components.find((component) => component.id === placed.componentIds[0]);
    const [x = NaN, y = NaN, z = NaN] = added?.placement.position.map((value) => value.value) ?? [];
    const placement: RigidPlacement = { position: [x, y, z], rotation: added?.placement.rotation ?? IDENTITY_PLACEMENT.rotation };
    // 新しい山形の外形の中心は局所 (25, 25)。始点の面の中心が相手の外形の面に、終点の面の中心が線の終点に来る。
    const startFace = applyPlacementToPoint(placement, [25, 25, 0]);
    const endFace = applyPlacementToPoint(placement, [25, 25, 75]);
    [50, 25, 40].forEach((value, axis) => { expect(startFace[axis]).toBeCloseTo(value, 6); });
    [125, 25, 40].forEach((value, axis) => { expect(endFace[axis]).toBeCloseTo(value, 6); });
    // 同じ線に丸鋼 φ19 を並べると、当たる範囲 y 15.5〜34.5 は帯 0〜1.5 から外れるので座らず、線の長さ 100 のまま。
    const round: FrameMembersRequest = { ...request, member: { kind: 'steel', choiceKey: ROUND } };
    expect(firstLength(frameMembersDocument(document, round, hosts))).toBe('100');
  });

  it('鋼材の全部の行で、線に沿って並べられる行だけが相手になり、相手の外形は並べる時の外形と同じ(断面の種類で分けない)', () => {
    let document = createAssemblyDocument('All steel rows');
    const expected: [string, NonNullable<ReturnType<typeof frameMemberSection>>][] = [];
    const catalogs = new Map<string, string>();
    for (const row of ALL_STEEL_PRODUCTS) {
      const choiceKey = `steel:${row.key}`;
      const placed = withSteel(choiceKey, document);
      document = placed.document;
      catalogs.set(placed.id, row.catalog);
      const section = frameMemberSection({ kind: 'steel', choiceKey });
      if (section !== null) expected.push([placed.id, section]);
    }
    const hosts = steelPlacementHosts(document, new Map(document.components.map(({ id }) => [id, IDENTITY_PLACEMENT])));
    expect(hosts.map(({ componentId, bounds }) => [componentId, bounds])).toEqual(expected);
    // 断面の種類の全部に、相手になる行がある。
    expect(new Set(hosts.map(({ componentId }) => catalogs.get(componentId)))).toEqual(new Set(ALL_STEEL_PRODUCTS.map(({ catalog }) => catalog)));
    // 座れる区間を持たない(円に接する平面に座る)のは、輪に直線の辺が無い丸鋼と鋼管だけ。
    expect(new Set(hosts.filter(({ seatSpans }) => seatSpans === undefined).map(({ componentId }) => catalogs.get(componentId))))
      .toEqual(new Set(['roundBar', 'steelPipe']));
  });
});

const IBEAM = 'steel:SS400:iBeam:I 100×75×5×8';

function innerRequest(start: FrameMembersRequest['lines'][number]['start'],
  end: FrameMembersRequest['lines'][number]['end'], choiceKey = ROUND): FrameMembersRequest {
  return { member: { kind: 'steel', choiceKey }, lines: [{ start, end }], up: [0, 0, 1], quarterTurns: 0,
    startExtension: 0, endExtension: 0, corners: 'butt', swapThrough: [], retainPlacedSlottedMembers: true };
}

describe('一筆書きの鋼材の内面着座', () => {
  it.each([
    { host: HBEAM, start: [50, 100, 60], end: [150, 100, 60], endpoint: 0, seat: [52.75, 100, 60], length: 97.25 },
    { host: HBEAM, start: [-50, 100, 60], end: [50, 100, 60], endpoint: 1, seat: [47.25, 100, 60], length: 97.25 },
    { host: IBEAM, start: [37.5, 50, 60], end: [137.5, 50, 60], endpoint: 0, seat: [40, 50, 60], length: 97.5 },
    { host: CHANNEL, start: [25, 50, 60], end: [125, 50, 60], endpoint: 0, seat: [5, 50, 60], length: 120 },
    { host: ANGLE, start: [25, 25, 60], end: [25, 125, 60], endpoint: 0, seat: [25, 6, 60], length: 119 },
  ] as const)('$host の端 $endpoint を指定すると予告・長さ欄・配置が一致する',
    ({ host, start, end, endpoint, seat, length }) => {
      const { document, id } = withSteel(host, createAssemblyDocument('Inner seat'));
      const hosts = steelPlacementHosts(document, new Map([[id, IDENTITY_PLACEMENT]]));
      const request = innerRequest(start, end);
      const offered = frameMembersPreview(request, hosts);
      expect(offered).toMatchObject({ ok: true, members: [{ lengthMm: 100 }] });
      const field = offered.innerSeats?.[0];
      expect(field?.endpoint).toBe(endpoint);
      expect(field?.candidates).toHaveLength(1);
      const candidate = field?.candidates[0];
      if (candidate === undefined) throw new Error('Expected the single inner seat');
      const selected = { ...request, innerSeatChoices: [{ endpoint, faceId: candidate.id }] };
      const preview = frameMembersPreview(selected, hosts);
      const placed = frameMembersDocument(document, selected, hosts);
      expect(firstLength(placed)).toBe(String(length));
      expect(preview).toMatchObject({ ok: true, members: [{ lengthMm: length }] });
      if (!preview.ok || !placed.ok) throw new Error('Expected a finished member');
      const member = placed.document.components[1];
      const [x, y, z] = member.placement.position;
      expect(preview.members[0].placement).toEqual({ position: [x.value, y.value, z.value], rotation: member.placement.rotation });
      const endCenter = applyPlacementToPoint(preview.members[0].placement, [0, 0, endpoint === 0 ? 0 : length]);
      seat.forEach((value, axis) => { expect(endCenter[axis]).toBeCloseTo(value, 6); });
      expect(placed.document.components[0]).toBe(document.components[0]);
    });

  it('相手を90度回しても局所 +X の面を選び、配置の世界座標が一致する', () => {
    const { document, id } = withSteel(HBEAM, createAssemblyDocument('Rotated web'));
    const placement: RigidPlacement = { position: [10, 20, 30], rotation: quaternionFromAxisAngle([0, 1, 0], Math.PI / 2) };
    const hosts = steelPlacementHosts(document, new Map([[id, placement]]));
    const request = innerRequest([70, 120, -20], [70, 120, -120]);
    const face = frameMembersPreview(request, hosts).innerSeats?.[0]?.candidates[0];
    expect(face?.face).toMatchObject({ axis: 0, outward: 1, coordinate: 52.75 });
    if (face === undefined) throw new Error('Expected +X web');
    const selected = { ...request, innerSeatChoices: [{ endpoint: 0, faceId: face.id }] };
    expect(frameMembersPreview(selected, hosts)).toMatchObject({ ok: true, members: [{ lengthMm: 97.25,
      placement: { position: [70, 120, -22.75] } }] });
  });

  it('丸み・フランジの遮り、長手端、斜めと共有点は内面候補にせず、断面を回すと隙間に入る場合は候補にする', () => {
    const { document, id } = withSteel(HBEAM, createAssemblyDocument('Web clearance'));
    const hosts = steelPlacementHosts(document, new Map([[id, IDENTITY_PLACEMENT]]));
    // 直線の腹板は y=16 から。φ19 の下端が丸みへ 0.01 mm 入ると遮られる。
    expect(frameMembersPreview(innerRequest([50, 25.49, 60], [150, 25.49, 60]), hosts).innerSeats).toBeUndefined();
    expect(frameMembersPreview(innerRequest([50, 25.5, 60], [150, 25.5, 60]), hosts).innerSeats?.[0]?.candidates).toHaveLength(1);
    expect(frameMembersPreview(innerRequest([50, 100, 120], [150, 100, 120]), hosts).innerSeats).toBeUndefined();
    expect(frameMembersPreview(innerRequest([50, 100, 130], [150, 100, 130]), hosts).innerSeats).toBeUndefined();
    expect(frameMembersPreview(innerRequest([50, 100, 60], [150, 101, 60]), hosts).innerSeats).toBeUndefined();
    const flat = innerRequest([50, 40.5, 60], [150, 40.5, 60], THIN_FLAT);
    expect(frameMembersPreview(flat, hosts).innerSeats).toBeUndefined();
    expect(frameMembersPreview({ ...flat, quarterTurns: 1 }, hosts).innerSeats?.[0]?.candidates).toHaveLength(1);
    const shared = innerRequest([50, 100, 60], [150, 100, 60]);
    expect(frameMembersPreview({ ...shared, lines: [...shared.lines, { start: [50, 100, 60], end: [50, 220, 60] }] }, hosts)
      .innerSeats).toBeUndefined();
  });

  it('相手が複数なら個別に表示し、未指定では既定の長さを保つ。隠れた選択は確定できない', () => {
    const first = withSteel(HBEAM, createAssemblyDocument('Ambiguous webs'));
    const second = withSteel(HBEAM, first.document);
    const placements = new Map([[first.id, IDENTITY_PLACEMENT], [second.id, IDENTITY_PLACEMENT]]);
    const request = innerRequest([50, 100, 60], [150, 100, 60]);
    const view = frameMembersPreview(request, steelPlacementHosts(second.document, placements));
    expect(view).toMatchObject({ ok: true, members: [{ lengthMm: 100 }] });
    expect(view.innerSeats?.[0]?.candidates.map(candidate => candidate.componentId)).toEqual([first.id, second.id]);
    const chosen = view.innerSeats?.[0]?.candidates[1];
    if (chosen === undefined) throw new Error('Expected two independently selectable webs');
    const hidden = { ...second.document, components: second.document.components.map(component =>
      component.id === second.id ? { ...component, visible: false } : component) };
    const selected = { ...request, innerSeatChoices: [{ endpoint: 0, faceId: chosen.id }] };
    expect(frameMembersDocument(hidden, selected, steelPlacementHosts(hidden, placements)))
      .toMatchObject({ ok: false, reason: 'seatUnavailable', lineIndex: 0 });

    const original = second.document.components[1];
    const suppressed = { ...second.document, components: [second.document.components[0], { ...original, suppressed: true }] };
    expect(steelPlacementHosts(suppressed, placements).map(host => host.componentId)).toEqual([first.id]);
    if (original.source.kind !== 'standardPart') throw new Error('Expected steel stock');
    const miter = { ...original, source: { ...original.source, options: { ...original.source.options, startMiter: 'x+' } } };
    const legacy = { ...original, source: { ...original.source, generatorRevision: '2-steel-1' } };
    for (const component of [miter, legacy]) {
      const changed = { ...second.document, components: [second.document.components[0], component] };
      expect(steelPlacementHosts(changed, placements).map(host => host.componentId)).toEqual([first.id]);
    }
  });
});
