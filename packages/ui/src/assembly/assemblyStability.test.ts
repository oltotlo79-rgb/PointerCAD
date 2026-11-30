import {
  createAssemblyDocument, DEFAULT_COMPONENT_PLACEMENT, IDENTITY_QUATERNION, type AssemblyComponent, type AssemblyDocument,
  type ResolvedAssembly, type RigidPlacement, type SolidBody, type SolidEdgeEntry, type SolidFaceEntry, type Vec3,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import {
  componentFloorSteps, componentReachSteps, floorHull, mergeOutline, tippingAngles, type ComponentReach, type FloorPoint,
  type StabilitySteps, type StabilityView,
} from './assemblyStability.js';
import { runAssemblyStability, sameStabilitySource, stabilityScene } from './assemblyStabilityRun.js';

/*
 * N-30 の外形・床に触れる点・転倒の角度。期待は手で解いた値(箱の角・円の最下点・円環の最下点・atan の式)。
 * 箱のボディは 8 つの角の点だけの網(平面だけの形なので、網の頂点が形の上の点そのもの)。
 */
type RunInput = Parameters<typeof runAssemblyStability>[0];
type RunControl = Parameters<typeof runAssemblyStability>[1];
type Measure = RunInput['measure'];

const part = (id: string): AssemblyComponent => ({ id, name: id, source: { kind: 'part', partRef: `part-${id}` },
  placement: DEFAULT_COMPONENT_PLACEMENT, fixed: false, visible: true, suppressed: false });

function body(points: readonly Vec3[], faces: readonly SolidFaceEntry[] = [], edges: readonly SolidEdgeEntry[] = []): SolidBody {
  return { featureId: 'body', mesh: { positions: new Float32Array(points.flat()), normals: new Float32Array(), indices: new Uint32Array(),
    edgePositions: new Float32Array(), triangleCount: 0 }, volume: 1, isValid: true,
  faces: faces.length === 0 ? [{ index: 0, surfaceKind: 'plane', area: 1, centroid: [0, 0, 0], axis: null, radius: null, triangleOffset: 0,
    triangleCount: 0 }] : faces, edges, vertices: [], threadMarks: [] };
}
/** 原点の角から (sx, sy, sz) の箱(z0 だけ下げられる)。 */
const box = (sx: number, sy: number, sz: number, z0 = 0): SolidBody =>
  body([0, sx].flatMap((x) => [0, sy].flatMap((y) => [z0, z0 + sz].map((z): Vec3 => [x, y, z]))));
const at = (x: number, y: number, z: number): RigidPlacement => ({ position: [x, y, z], rotation: IDENTITY_QUATERNION });
/** 床の高さ z と、床に触れるとみなす許容差 1e-6 mm(箱の角は整数の座標)。 */
const floorAt = (z: number): { readonly z: number; readonly tolerance: number } => ({ z, tolerance: 1e-6 });

const RADIUS = 50;
/** 網は 0° から 36° ごと(252°・288° の次が 324° で、真下の 270° に頂点が無い)。円の面は XZ(局所 X と Z)、中心 z = 50。 */
const WHEEL_EDGE: SolidEdgeEntry = { index: 0, curveKind: 'circle', length: 1, midpoint: [0, 0, RADIUS], start: [0, 0, RADIUS], end: [0, 0, RADIUS],
  axis: [0, 1, 0], radius: RADIUS, segmentOffset: 0, segmentCount: 0, circleBasis: { origin: [0, 0, RADIUS], xAxis: [1, 0, 0], yAxis: [0, 0, 1],
    normal: [0, -1, 0], parameterRange: [0, 2 * Math.PI], orientation: 1 } };
const WHEEL = body(Array.from({ length: 10 }, (_, index): Vec3 => {
  const angle = 36 * index * Math.PI / 180;
  return [RADIUS * Math.cos(angle), 0, RADIUS + RADIUS * Math.sin(angle)];
}), [], [WHEEL_EDGE]);

interface Placed { readonly id: string; readonly key: string; readonly placement: RigidPlacement }
function scene(bodies: Readonly<Record<string, SolidBody>>, placed: readonly Placed[]):
{ readonly document: AssemblyDocument; readonly view: StabilityView } {
  const document = { ...createAssemblyDocument('台'), components: placed.map(({ id }) => part(id)) };
  return { document, view: { bodies: new Map(Object.entries(bodies).map(([key, value]) => [key, [value]])),
    resolved: { partKeys: new Map(placed.map(({ id, key }) => [id, key])), placements: new Map(placed.map(({ id, placement }) => [id, placement])) } } };
}

const LEGS = [[0, 0], [380, 0], [380, 280], [0, 280]] as const;
/** 天板 400 × 300 × 20(z 380〜400)と、四隅の脚 20 × 20 × 380 の台。firstLeg で 1 本目の脚の形の鍵を替えられる。 */
function tableScene(extra: Readonly<Record<string, SolidBody>> = {}, firstLeg = 'leg'): ReturnType<typeof scene> {
  return scene({ top: box(400, 300, 20), leg: box(20, 20, 380), ...extra }, [
    { id: 'top', key: 'top', placement: at(0, 0, 380) },
    ...LEGS.map(([x, y], index) => ({ id: `leg-${index + 1}`, key: index === 0 ? firstLeg : 'leg', placement: at(x, y, 0) })),
  ]);
}

/** 止まりながら求める手順を最後まで進め、値と止まった回数を返す。 */
function finish<T>(steps: StabilitySteps<T>): { readonly value: T; readonly stops: number } {
  let stops = 0;
  for (;;) {
    const next = steps.next();
    if (next.done === true) return { value: next.value, stops };
    stops += 1;
  }
}
const floorPointsOf = (...args: Parameters<typeof componentFloorSteps>) => finish(componentFloorSteps(...args)).value;
const reachesOf = ({ document, view }: ReturnType<typeof scene>): ComponentReach[] =>
  document.components.flatMap(({ id }) => { const reach = finish(componentReachSteps(document, view, id)).value; return reach === null ? [] : [reach]; });
const floorOf = ({ document, view }: ReturnType<typeof scene>, floorZ: number): FloorPoint[] =>
  document.components.flatMap(({ id }) => floorPointsOf(document, view, id, floorAt(floorZ)).hull);
const degrees = (value: number): number => value * 180 / Math.PI;

describe('N-30 外形', () => {
  it('台の外形は 400 × 300 × 400 で、最小の角は原点。抑制した部品は入れない', () => {
    const table = tableScene();
    expect(mergeOutline(reachesOf(table))).toEqual({ min: [0, 0, 0], max: [400, 300, 400], size: [400, 300, 400],
      approximate: false, approximateFloor: false });
    const suppressed = { ...table, document: { ...table.document, components: table.document.components.map((component) =>
      component.id === 'top' ? { ...component, suppressed: true } : component) } };
    expect(mergeOutline(reachesOf(suppressed))?.size).toEqual([400, 300, 380]);
    expect(mergeOutline([])).toBeNull();
  });
});

describe('N-30 床に触れる点と転倒の角度', () => {
  it('台の床の点は脚の下の角 16 個で、凸包は 400 × 300 の長方形', () => {
    const points = floorOf(tableScene(), 0);
    expect(points).toHaveLength(16);
    expect(floorHull(points, 1e-6)).toEqual([[0, 0], [400, 0], [400, 300], [0, 300]]);
  });

  it('台の重心(体積の重みで z = (2,400,000 × 390 + 608,000 × 190) / 3,008,000)から、各辺の角度は atan(150 / h)・atan(200 / h)', () => {
    const h = (2_400_000 * 390 + 4 * 152_000 * 190) / 3_008_000;
    const result = tippingAngles(floorHull(floorOf(tableScene(), 0), 1e-6), [200, 150, h], 0, 1e-6);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.height).toBeCloseTo(349.574468, 6);
    expect(result.edges.map((edge) => edge.toward)).toEqual([[0, -1], [1, 0], [0, 1], [-1, 0]]);
    const expected = [150, 200, 150, 200].map((distance) => degrees(Math.atan(distance / h)));
    result.edges.forEach((edge, index) => { expect(edge.angleDegrees).toBeCloseTo(expected[index] ?? NaN, 9); });
    expect(result.minimumIndex).toBe(0);
  });

  it('箱 2 つ(20 角、x = 0 と 40)は外形 60 × 20 × 20、重心の高さ 10 で角度は 45°・71.5651°(atan 3)', () => {
    const pair = scene({ cube: box(20, 20, 20) }, [{ id: 'a', key: 'cube', placement: at(0, 0, 0) }, { id: 'b', key: 'cube', placement: at(40, 0, 0) }]);
    expect(mergeOutline(reachesOf(pair))?.size).toEqual([60, 20, 20]);
    const result = tippingAngles(floorHull(floorOf(pair, 0), 1e-6), [30, 10, 10], 0, 1e-6);
    expect(result.ok && result.edges.map((edge) => Number(edge.angleDegrees.toFixed(4)))).toEqual([45, 71.5651, 45, 71.5651]);
  });

  it('重心が凸包の外なら outside、床の点が 1 本の線か 1 点なら support(凸包は両端の 2 点・1 点)', () => {
    const square: FloorPoint[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
    expect(tippingAngles(floorHull(square, 1e-6), [15, 5, 5], 0, 1e-6)).toEqual({ ok: false, reason: 'outside' });
    expect(floorHull([[0, 0], [5, 0], [10, 0]], 1e-6)).toEqual([[0, 0], [10, 0]]);
    expect(tippingAngles(floorHull([[0, 0], [5, 0], [10, 0]], 1e-6), [5, 0, 5], 0, 1e-6)).toEqual({ ok: false, reason: 'support' });
    expect(floorHull([[3, 3], [3, 3]], 1e-6)).toEqual([[3, 3]]);
    expect(tippingAngles(floorHull([[3, 3], [3, 3]], 1e-6), [3, 3, 5], 0, 1e-6)).toEqual({ ok: false, reason: 'support' });
    // 重心を落とした点が辺の上なら 0°。
    const edge = tippingAngles(floorHull(square, 1e-6), [5, 0, 5], 0, 1e-6);
    expect(edge.ok && edge.edges[0]?.angleDegrees).toBe(0);
  });

  it('立てた円(車輪)の最下点は、網の頂点が無くても円の式から床の点に入る。床に載る水平の円は近い値の印', () => {
    const caster = scene({ wheel: WHEEL }, [{ id: 'w', key: 'wheel', placement: at(100, 200, 0) }]);
    const found = floorPointsOf(caster.document, caster.view, 'w', floorAt(0));
    expect(found.hull).toHaveLength(1);
    expect(found.hull[0]?.[0]).toBeCloseTo(100, 9);
    expect(found.hull[0]?.[1]).toBeCloseTo(200, 9);
    expect(found.approximate).toBe(false);
    const pad: SolidEdgeEntry = { ...WHEEL_EDGE, circleBasis: { origin: [0, 0, 0], xAxis: [1, 0, 0], yAxis: [0, 1, 0], normal: [0, 0, 1],
      parameterRange: [0, 2 * Math.PI], orientation: 1 } };
    const foot = scene({ pad: body([[RADIUS, 0, 0], [-RADIUS, 0, 0], [0, RADIUS, 0], [0, -RADIUS, 0]], [], [pad]) },
      [{ id: 'p', key: 'pad', placement: at(0, 0, 0) }]);
    expect(floorPointsOf(foot.document, foot.view, 'p', floorAt(0)).approximate).toBe(true);
  });

  it('全体の円環: 軸 (0, 0.6, 0.8) なら最下点は 中心 + 40 × (0, 0.8, −0.6) − 10 × Z、軸が縦なら半径 40 の円で触れて近い値の印', () => {
    const torusFace = (axis: Vec3): SolidFaceEntry => ({ index: 0, surfaceKind: 'torus', area: 4 * Math.PI ** 2 * 40 * 10, centroid: [0, 0, 0],
      axis: null, radius: null, triangleOffset: 0, triangleCount: 0,
      analyticSurface: { kind: 'torus', origin: [0, 0, 0], axis, majorRadius: 40, minorRadius: 10 } });
    // 傾いた円環: 局所の最下点 (0, 32, −34)。原点を (100, 200, 34) に置くと床 z = 0 の (100, 232)。網の頂点は床より上だけ。
    const tilted = scene({ ring: body([[50, 0, 0], [0, 50, 10]], [torusFace([0, 0.6, 0.8])]) }, [{ id: 'r', key: 'ring', placement: at(100, 200, 34) }]);
    const lowest = floorPointsOf(tilted.document, tilted.view, 'r', floorAt(0));
    expect(lowest.hull).toHaveLength(1);
    expect(lowest.hull[0]?.[0]).toBeCloseTo(100, 9);
    expect(lowest.hull[0]?.[1]).toBeCloseTo(232, 9);
    expect(lowest.approximate).toBe(false);
    // 床に平らに載る円環: 中心 z = 10 で床 z = 0 に半径 40 の円で触れる。
    const flat = scene({ ring: body([[50, 0, 10]], [torusFace([0, 0, 1])]) }, [{ id: 'r', key: 'ring', placement: at(0, 0, 10) }]);
    const circle = floorPointsOf(flat.document, flat.view, 'r', floorAt(0));
    expect(circle.approximate).toBe(true);
    expect(circle.hull.map(([x, y]) => Number(Math.hypot(x, y).toFixed(9)))).toEqual(Array.from({ length: 64 }, () => 40));
  });

  it('網の頂点 20,000 の部品 1 つは 8,192 点ごとに止まる(外形は 3 向きで 2 回ずつ、床の点は 2 回)。止まっても値は網の最小・最大と全部の床の点の凸包', () => {
    // 頂点の 9 割が床 z = 0(床の点は途中で凸包の頂点へ減らされる)。
    const points = Array.from({ length: 20_000 }, (_, index): Vec3 =>
      [(index * 7919) % 400, (index * 104729) % 300, index % 10 === 0 ? 1 + (index * 31) % 379 : 0]);
    const big = scene({ big: body(points) }, [{ id: 'b', key: 'big', placement: at(0, 0, 0) }]);
    const reach = finish(componentReachSteps(big.document, big.view, 'b'));
    expect(reach.stops).toBe(6);
    expect(reach.value?.min).toEqual([0, 1, 2].map((axis) => Math.min(...points.map((point) => point[axis] ?? NaN))));
    expect(reach.value?.max).toEqual([0, 1, 2].map((axis) => Math.max(...points.map((point) => point[axis] ?? NaN))));
    const floor = finish(componentFloorSteps(big.document, big.view, 'b', floorAt(0)));
    expect(floor.stops).toBe(2);
    expect(floor.value.hull).toEqual(floorHull(points.filter(([, , z]) => z === 0).map(([x, y]): FloorPoint => [x, y]), 1e-6));
  });
});

/** 台の部品の形の鍵ごとのボディの体積と重心(部品の座標。箱の中心・車輪の中心)。 */
const MEASURED: Readonly<Record<string, { readonly volume: number; readonly centroid: Vec3 }>> = {
  'top-step': { volume: 400 * 300 * 20, centroid: [200, 150, 10] },
  'leg-step': { volume: 20 * 20 * 380, centroid: [10, 10, 190] },
  'lowLeg-step': { volume: 20 * 20 * 380, centroid: [10, 10, 190 - 1e-4] },
  'wheel-step': { volume: 1000, centroid: [0, 0, RADIUS] },
};
const steps = (key: string): { readonly liveBodyIds: readonly string[]; readonly steps: readonly { featureId: string; visible: boolean; key: string }[] } =>
  ({ liveBodyIds: ['body'], steps: [{ featureId: 'body', visible: true, key: `${key}-step` }] });

/** 葉の部品だけの組立(展開済み)を流れの入力にする。unresolved は展開できなかった部品の数。 */
function runInput(table: ReturnType<typeof scene>, measure: Measure, unresolved = 0): RunInput {
  const keys = new Set(table.view.resolved.partKeys.values());
  return { scene: { document: table.document, partKeys: table.view.resolved.partKeys, placements: table.view.resolved.placements, unresolved },
    bodies: table.view.bodies, parts: new Map([...keys].map((key) => [key, steps(key)])), documents: new Map(), measure };
}
function control(cancelAfter: () => boolean = () => false): RunControl & { yields: number } {
  let clock = 0;
  const value = { yields: 0, shouldCancel: cancelAfter, now: () => { clock += 20; return clock; },
    yieldNow: () => { value.yields += 1; return Promise.resolve(); } };
  return value;
}
const measured: Measure = (_feature, key) => Promise.resolve(MEASURED[key] ?? null);

describe('N-30 外形・重心・転倒の角度を求める流れ', () => {
  it('同じ形の鍵は 1 回だけ聞き、重心は体積の重みの式と同じ、最小の角度は atan(150 / h)。部品ごとに時間を見て譲る', async () => {
    const calls: string[] = [];
    const steady = control();
    const result = await runAssemblyStability(runInput(tableScene(), (feature, key) => {
      calls.push(key);
      return measured(feature, key);
    }), steady);
    expect(calls).toEqual(['top-step', 'leg-step']);
    expect(result?.outline?.size).toEqual([400, 300, 400]);
    const h = (2_400_000 * 390 + 4 * 152_000 * 190) / 3_008_000;
    const mass = result?.mass, tipping = result?.tipping;
    if (mass?.ok !== true || tipping?.ok !== true) throw new Error('求められなかった');
    [200, 150, h].forEach((value, axis) => { expect(mass.centroid[axis]).toBeCloseTo(value, 9); });
    expect(tipping.edges[tipping.minimumIndex]?.angleDegrees).toBeCloseTo(degrees(Math.atan(150 / h)), 9);
    expect(tipping.approximate).toBe(false);
    expect(steady.yields).toBeGreaterThan(0);
  });

  it('床の高さを決めた網の丸めの幅(1e-4 mm)が大きくても、ほかの部品の床の点を取りこぼさない', async () => {
    // 1 本目の脚だけ局所の網(丸めの幅 1e-4)で、底が 1e-4 下(床 z = −1e-4)。ほかの脚の底 z = 0 も床に触れる点に入る。
    const low: SolidBody = { ...box(20, 20, 380, -1e-4), coordinateFrame: { space: 'local', origin: [0, 0, 0], maximumFloat32ErrorMm: 1e-4 } };
    const result = await runAssemblyStability(runInput(tableScene({ lowLeg: low }, 'lowLeg'), measured), control());
    const tipping = result?.tipping;
    if (tipping?.ok !== true) throw new Error('求められなかった');
    expect(tipping.edges.map((edge) => edge.toward)).toEqual([[0, -1], [1, 0], [0, 1], [-1, 0]]);
  });

  it('車輪 3 つ((0, 0)・(300, 0)・(0, 400))は 1 点ずつ床に触れ、重心 (100, 133.33, 50) から最小は斜めの辺へ atan(80 / 50)', async () => {
    const cart = scene({ wheel: WHEEL }, [[0, 0], [300, 0], [0, 400]].map(([x = 0, y = 0], index) => ({ id: `w${index}`, key: 'wheel', placement: at(x, y, 0) })));
    const result = await runAssemblyStability(runInput(cart, measured), control());
    const tipping = result?.tipping;
    if (tipping?.ok !== true) throw new Error('求められなかった');
    // 斜めの辺 4x + 3y = 1200 までの距離は (1200 − 400 − 400) / 5 = 80。ほかの辺は y = 133.33・x = 100。
    const expected = [400 / 3, 80, 100].map((distance) => degrees(Math.atan(distance / 50)));
    expect(tipping.edges).toHaveLength(3);
    tipping.edges.forEach((edge, index) => { expect(edge.angleDegrees).toBeCloseTo(expected[index] ?? NaN, 9); });
    expect(tipping.minimumIndex).toBe(1);
    expect(tipping.edges[1]?.toward.map((value) => Number(value.toFixed(12)))).toEqual([0.8, 0.6]);
  });

  it('質量が決まらない部品(密度の無い材質・測れない形)が在れば、重心と角度は求めずに数を返し、外形は出す', async () => {
    const table = tableScene();
    const unknown = { ...table, document: { ...table.document, components: table.document.components.map((component) =>
      component.id === 'leg-2' ? { ...component, materialId: 'no-such-material' } : component) } };
    expect(await runAssemblyStability(runInput(unknown, measured), control())).toEqual({
      outline: { min: [0, 0, 0], max: [400, 300, 400], size: [400, 300, 400], approximate: false, approximateFloor: false },
      excluded: 0, mass: { ok: false, reason: 'massUnknown', count: 1 }, tipping: null });
    const legsFail: Measure = (feature, key) => key === 'leg-step' ? Promise.resolve(null) : measured(feature, key);
    expect((await runAssemblyStability(runInput(table, legsFail), control()))?.mass).toEqual({ ok: false, reason: 'massUnknown', count: 4 });
  });

  it('途中で止められたら結果を返さない(古い結果を出さない)', async () => {
    let calls = 0;
    const result = await runAssemblyStability(runInput(tableScene(), (feature, key) => {
      calls += 1;
      return measured(feature, key);
    }), control(() => calls > 0));
    expect(result).toBeNull();
    expect(calls).toBe(1);
  });

  it('表示の所有だけを差し替えた表示は同じ組、解・形・組立の文書・部品の文書が変われば別の組(古い結果を出さない)', () => {
    const { document, view } = tableScene();
    const source: Parameters<typeof sameStabilitySource>[0] = { document, view, documents: new Map(), placements: view.resolved.placements,
      occurrencePlacements: new Map() };
    // 所有の取り直しは { ...表示, meshOwnership: 新しい所有 } で、解と形は同じ物のまま(attachAssembly.ts の refreshOwnership)。
    expect(sameStabilitySource(source, { ...source, view: { ...view } })).toBe(true);
    expect(sameStabilitySource(source, { ...source, view: { ...view, resolved: { ...view.resolved } } })).toBe(false);
    expect(sameStabilitySource(source, { ...source, view: { ...view, bodies: new Map(view.bodies) } })).toBe(false);
    expect(sameStabilitySource(source, { ...source, view: { ...view, sourceDocument: document } })).toBe(false);
    expect(sameStabilitySource(source, { ...source, document: { ...document } })).toBe(false);
    expect(sameStabilitySource(source, { ...source, documents: new Map() })).toBe(false);
    // 関節の操作・動きの再生で画面の配置が変われば別の組(干渉の検査の inputsCurrent と同じ)。入れ子の組の動きの配置も。
    expect(sameStabilitySource(source, { ...source, placements: new Map(view.resolved.placements) })).toBe(false);
    expect(sameStabilitySource(source, { ...source, occurrencePlacements: new Map([['["sub"]', view.resolved.placements]]) })).toBe(false);
    expect(sameStabilitySource({ ...source, occurrencePlacements: new Map([['["sub"]', view.resolved.placements]]) },
      { ...source, occurrencePlacements: new Map([['["sub"]', view.resolved.placements]]) })).toBe(true);
  });
});

/** 入れ子の組の部品(行の id は親からの経路)。 */
const nestedPart = (id: string, key: string): AssemblyComponent => ({ ...part(id), source: { kind: 'part', partRef: key } });
const subAssembly = (id: string): AssemblyComponent => ({ ...part(id), source: { kind: 'subAssembly', assemblyRef: 'legs' } });
const resolvedOf = (partKeys: ReadonlyMap<string, string>, placements: ReadonlyMap<string, RigidPlacement>,
  subAssemblies: ResolvedAssembly['subAssemblies'] = new Map()): ResolvedAssembly =>
  ({ parts: new Map(), placements, partKeys, errors: [], subAssemblies });

/**
 * 天板(根の部品)と、脚 4 本の入れ子の組(根の 'sub')の台。入れ子の組の解いた配置は世界座標(createAssemblyLayer.ts:232 の注)。
 * 入れ子の組を外すと(subAssemblies に無い)、展開できない部品 1 つになる。
 */
function nestedTable(withNested = true): { readonly document: AssemblyDocument; readonly resolved: ResolvedAssembly } {
  const legs = { ...createAssemblyDocument('脚'), components: LEGS.map((_, index) => nestedPart(`leg-${index + 1}`, 'leg')) };
  const legsResolved = resolvedOf(new Map(legs.components.map(({ id }) => [id, 'leg'])),
    new Map(LEGS.map(([x, y], index) => [`leg-${index + 1}`, at(x, y, 0)])));
  const document = { ...createAssemblyDocument('台'), components: [nestedPart('top', 'top'), subAssembly('sub')] };
  const nested = { componentId: 'sub', assemblyRef: 'legs', assembly: legs, placement: at(0, 0, 0), resolved: legsResolved };
  return { document, resolved: resolvedOf(new Map([['top', 'top'], ['sub', 'legs-assembly']]), new Map([['top', at(0, 0, 380)], ['sub', at(0, 0, 0)]]),
    withNested ? new Map([['sub', nested]]) : new Map()) };
}
const TABLE_BODIES = new Map([['top', [box(400, 300, 20)]], ['leg', [box(20, 20, 380)]]]);
function sceneInput(scene: ReturnType<typeof stabilityScene>, measure: Measure): RunInput {
  return { scene, bodies: TABLE_BODIES, parts: new Map([['top', steps('top')], ['leg', steps('leg')]]), documents: new Map(), measure };
}

describe('N-30 入れ子の組・画面の配置・外形に入っていない部品', () => {
  it('入れ子の組の中の脚 4 本も、表示と同じ展開で外形・重心・角度に入る(根の台と同じ 400 × 300 × 400・atan(150 / h))', async () => {
    const { document, resolved } = nestedTable();
    const flat = stabilityScene(document, resolved, resolved.placements, new Map());
    expect(flat.document.components.map(({ id }) => id)).toEqual(['top', 'sub/leg-1', 'sub/leg-2', 'sub/leg-3', 'sub/leg-4']);
    expect(flat.unresolved).toBe(0);
    const result = await runAssemblyStability(sceneInput(flat, measured), control());
    expect(result?.outline?.size).toEqual([400, 300, 400]);
    expect(result?.excluded).toBe(0);
    const h = (2_400_000 * 390 + 4 * 152_000 * 190) / 3_008_000;
    const tipping = result?.tipping;
    if (tipping?.ok !== true) throw new Error('求められなかった');
    expect(tipping.edges[tipping.minimumIndex]?.angleDegrees).toBeCloseTo(degrees(Math.atan(150 / h)), 9);
  });

  it('画面の配置(動きの配置)で求める: 天板を z = 500 へ動かした配置なら高さは 520', async () => {
    const { document, resolved } = nestedTable();
    const moved = new Map([['top', at(0, 0, 500)], ['sub', resolved.placements.get('sub') ?? at(0, 0, 0)]]);
    const result = await runAssemblyStability(sceneInput(stabilityScene(document, resolved, moved, new Map()), measured), control());
    expect(result?.outline?.size).toEqual([400, 300, 520]);
  });

  it('展開できない入れ子の組・形の無い部品は「外形に入っていない部品」として数え、重心と角度は求めない', async () => {
    const { document, resolved } = nestedTable(false);
    const flat = stabilityScene(document, resolved, resolved.placements, new Map());
    expect(flat.unresolved).toBe(1);
    expect(await runAssemblyStability(sceneInput(flat, measured), control())).toEqual({
      outline: { min: [0, 0, 380], max: [400, 300, 400], size: [400, 300, 20], approximate: false, approximateFloor: false },
      excluded: 1, mass: { ok: false, reason: 'excluded', count: 1 }, tipping: null });
    // 形の届いていない部品(表示のボディが無い脚 1 本)も同じ。
    const table = tableScene();
    const shapeless = { ...table, view: { ...table.view, resolved: { ...table.view.resolved,
      partKeys: new Map([...table.view.resolved.partKeys].map(([id, key]) => [id, id === 'leg-3' ? 'missing' : key])) } } };
    const missing = await runAssemblyStability(runInput(shapeless, measured), control());
    expect(missing?.excluded).toBe(1);
    expect(missing?.mass).toEqual({ ok: false, reason: 'excluded', count: 1 });
  });

  it('小さな面と辺が多いボディ(式で測れない面 3,000 枚・辺 3,000 本)も、面と辺をまたいで通しで数えて止まる', () => {
    // 頂点 30、面は 1 枚 1 三角形(角 3)、辺は 1 本 1 区間(点 2)。外形の 1 向きに読む数は 30 + 面 3,000 × (1 + 3) + 辺 3,000 × (1 + 2) = 21,030
    // → 8,192 ごとに 2 回止まる(3 向きで 6 回)。床の点は頂点 30 + 辺 3,000 + 面 3,000 = 6,030 で止まらない。
    const points = Array.from({ length: 30 }, (_, index): Vec3 => [index * 10, (index * 7) % 30, (index * 11) % 40]);
    const faces = Array.from({ length: 3_000 }, (_, index): SolidFaceEntry => ({ index, surfaceKind: 'other', area: 1, centroid: [0, 0, 0],
      axis: null, radius: null, triangleOffset: index, triangleCount: 1 }));
    const edges = Array.from({ length: 3_000 }, (_, index): SolidEdgeEntry => ({ ...WHEEL_EDGE, index, curveKind: 'other', segmentOffset: index,
      segmentCount: 1, circleBasis: undefined }));
    const many: SolidBody = { ...body(points, faces, edges), mesh: { positions: new Float32Array(points.flat()), normals: new Float32Array(),
      indices: new Uint32Array(Array.from({ length: 9_000 }, (_, corner) => corner % 30)),
      edgePositions: new Float32Array(Array.from({ length: 3_000 * 6 }, (_, value) => value % 6 === 0 ? 5 : 1)), triangleCount: 3_000 } };
    const one = scene({ many }, [{ id: 'm', key: 'many', placement: at(0, 0, 0) }]);
    const reach = finish(componentReachSteps(one.document, one.view, 'm'));
    expect(reach.stops).toBe(6);
    expect(reach.value?.min).toEqual([0, 0, 0]);
    expect(reach.value?.max).toEqual([290, 29, 39]);
    expect(finish(componentFloorSteps(one.document, one.view, 'm', floorAt(0))).stops).toBe(0);
  });
});
