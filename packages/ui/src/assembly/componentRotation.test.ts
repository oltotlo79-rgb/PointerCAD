import { expressionValueFromNumber, type ExpressionValue } from '@pointercad/expression';
import {
  createAssemblyDocument, DISPLAY_MESH_DEVIATION_MM, type AssemblyComponent, type AssemblyDocument, type ComponentSource, type Mate,
  type Quaternion, type SolidBody, type SolidFaceEntry, type Vec3,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { INITIAL_COMPONENT_ROTATION_DRAFT, previewComponentRotation, type ComponentRotationDraft } from './componentRotation.js';

/*
 * 部品を回す(N-30 の F22)の予告と計画。期待は手で解いた値: 世界の軸 a のまわりに θ 回すと、向きは (a·sin(θ/2), cos(θ/2)) を左から
 * 掛けた四元数、位置は p' = c + R(p − c)(c は回す中心)。Z 軸の 90° は (x, y, z) → (−y, x, z)、X 軸の 90° は (x, y, z) → (x, −z, y)、
 * Y 軸の 90° は (x, y, z) → (z, y, −x)。中心は部品の形を世界の X・Y・Z の向きに沿って測った範囲の中央(partExtentAlong.ts)。
 */
const HALF = Math.SQRT1_2;
const numberValue = (value: number): ExpressionValue => expressionValueFromNumber(value);
const at = (x: ExpressionValue, y: ExpressionValue, z: ExpressionValue, rotation: Quaternion = [0, 0, 0, 1]) =>
  ({ position: [x, y, z] as const, rotation });
const component = (id: string, source: ComponentSource, position: Vec3, overrides: Partial<AssemblyComponent> = {}): AssemblyComponent => ({
  id, name: id, source, placement: at(numberValue(position[0]), numberValue(position[1]), numberValue(position[2])),
  fixed: false, visible: true, suppressed: false, ...overrides });
const standard = (catalog: 'equalAngle' | 'hexBolt' | 'hexNut' | 'catalogItem', size: string,
  options: Readonly<Record<string, string>>): ComponentSource =>
  ({ kind: 'standardPart', catalog, size, options, catalogRevision: '1', generatorRevision: '1' });
const PART: ComponentSource = { kind: 'part', partRef: 'part-box' };
const STEEL = standard('equalAngle', 'L50x50x6', { length: '500' });
const ALUMINUM = standard('catalogItem', 'frame', { family: 'tSlotFrame', item: 'frame-20', length: '300' });
const BOLT = standard('hexBolt', 'M8', { length: '30' });
const NUT = standard('hexNut', 'M8', {});
const SUB_ASSEMBLY: ComponentSource = { kind: 'subAssembly', assemblyRef: 'sub-1' };

/** 部品の座標の箱 [0, 20] × [0, 10] × [0, 40] の 8 頂点(平面だけ。範囲は頂点そのもの)。 */
function boxBody(faceKind: SolidFaceEntry['surfaceKind'] = 'plane', area = 1): SolidBody {
  const points = [0, 20].flatMap((x) => [0, 10].flatMap((y) => [0, 40].map((z) => [x, y, z])));
  const face: SolidFaceEntry = { index: 0, surfaceKind: faceKind, area, centroid: [0, 0, 0], axis: null, radius: faceKind === 'sphere' ? 10 : null,
    ...(faceKind === 'sphere' ? { axisOrigin: [10, 5, 20] as Vec3 } : {}), triangleOffset: 0, triangleCount: 2 };
  return { featureId: 'body', mesh: { positions: new Float32Array(points.flat()), normals: new Float32Array(),
    indices: new Uint32Array([0, 1, 2, 3, 4, 5]), edgePositions: new Float32Array(), triangleCount: 2 }, volume: 1, isValid: true,
  faces: [face], edges: [], vertices: [], threadMarks: [] };
}

/** 部品の配置の数(式の値)。 */
function placedAt(item: AssemblyComponent): { readonly position: Vec3; readonly rotation: Quaternion } {
  const [x, y, z] = item.placement.position;
  return { position: [x.value, y.value, z.value], rotation: item.placement.rotation };
}

/** 文書の配置どおりに解いた表示(形は bodies に在る部品だけ。部分組立には形を持たせない)。bodies は部品 id → 形。 */
function viewOf(document: AssemblyDocument, bodies: ReadonlyMap<string, SolidBody> = new Map()) {
  const shaped = document.components.filter((item) => bodies.has(item.id));
  return { sourceDocument: document, bodies: new Map(shaped.map((item) => [`key-${item.id}`, [bodies.get(item.id) ?? boxBody()]])),
    resolved: { partKeys: new Map(shaped.map((item) => [item.id, `key-${item.id}`])),
      placements: new Map(document.components.map((item) => [item.id, placedAt(item)])) } };
}
const documentOf = (components: readonly AssemblyComponent[], mates: readonly Mate[] = []): AssemblyDocument =>
  ({ ...createAssemblyDocument('組立'), components, mates });
const draftOf = (patch: Partial<ComponentRotationDraft>): ComponentRotationDraft => ({ ...INITIAL_COMPONENT_ROTATION_DRAFT, ...patch });

function okPlan(preview: ReturnType<typeof previewComponentRotation>) {
  const plan = preview.plan;
  if (plan === null || !plan.ok) throw new Error(`計画が通らない: ${JSON.stringify(preview)}`);
  return plan;
}
const sources = (item: AssemblyComponent | undefined): readonly string[] => item?.placement.position.map((value) => value.source) ?? [];
function expectRotation(item: AssemblyComponent | undefined, expected: Quaternion): void {
  expect(item?.placement.rotation).toHaveLength(4);
  expected.forEach((value, index) => { expect(item?.placement.rotation[index]).toBeCloseTo(value, 12); });
}

describe('部品を回す(N-30 の F22)', () => {
  it('初めの欄は Z 軸・部品の中心・90°', () => {
    expect(INITIAL_COMPONENT_ROTATION_DRAFT).toEqual({ axis: 2, pivot: 'center', angle: '90' });
  });

  it('部品の中心で Z 軸のまわりに 90°: 中心 (110, 5, 20)、位置 (100, 0, 0) → (115, −5, 0)、回した後も中心は同じ', () => {
    const document = documentOf([component('a', PART, [100, 0, 0]), component('b', PART, [0, 0, 0])]);
    const bodies = new Map([['a', boxBody()], ['b', boxBody()]]);
    const preview = previewComponentRotation(document, viewOf(document, bodies), 'a', INITIAL_COMPONENT_ROTATION_DRAFT);
    expect(preview.issue).toBeNull();
    expect(preview.center).toEqual({ point: [110, 5, 20], errorMm: 0 });
    const plan = okPlan(preview);
    const [turned, other] = plan.document.components;
    // c = (110, 5, 20)、p − c = (−10, −5, −20) → Z 90° で (5, −10, −20) → p' = (115, −5, 0)。Z は変わらないので式のまま。
    expect(sources(turned)).toEqual(['115', '-5', '0']);
    expect(turned?.placement.position[2]).toBe(document.components[0]?.placement.position[2]);
    expectRotation(turned, [0, 0, HALF, HALF]);
    expect(other).toBe(document.components[1]);
    expect(plan).toMatchObject({ movedIds: ['a'], rewrittenAxes: [0, 1], formulaAxes: [] });
    expect(previewComponentRotation(plan.document, viewOf(plan.document, bodies), 'a', INITIAL_COMPONENT_ROTATION_DRAFT).center?.point
      .map((value) => Math.round(value * 1e6) / 1e6)).toEqual([110, 5, 20]);
  });

  it('アルミフレーム・鋼材・機械要素・部品のファイルのどれでも、同じ欄で同じ値になる', () => {
    for (const source of [PART, STEEL, ALUMINUM, BOLT]) {
      const document = documentOf([component('a', source, [100, 0, 0])]);
      const plan = okPlan(previewComponentRotation(document, viewOf(document, new Map([['a', boxBody()]])), 'a', INITIAL_COMPONENT_ROTATION_DRAFT));
      expect(sources(plan.document.components[0])).toEqual(['115', '-5', '0']);
      expectRotation(plan.document.components[0], [0, 0, HALF, HALF]);
      expect(plan.document.components[0]?.source).toBe(source);
    }
  });

  it('部品の原点で X 軸のまわりに 90°: 位置は変わらず(式も残す)、向きだけが (sin45°, 0, 0, cos45°)', () => {
    const document = documentOf([component('a', STEEL, [0, 50, 10])]);
    const plan = okPlan(previewComponentRotation(document, viewOf(document, new Map([['a', boxBody()]])), 'a', draftOf({ axis: 0, pivot: 'origin' })));
    expect(plan.document.components[0]?.placement.position.every((value, index) => value === document.components[0]?.placement.position[index]))
      .toBe(true);
    expectRotation(plan.document.components[0], [HALF, 0, 0, HALF]);
    expect(plan.rewrittenAxes).toEqual([]);
  });

  it('部分組立は形を持たないので部品の中心は測れず理由を返し、部品の原点なら回せる', () => {
    const document = documentOf([component('s', SUB_ASSEMBLY, [5, 6, 7])]);
    const view = viewOf(document);
    expect(previewComponentRotation(document, view, 's', INITIAL_COMPONENT_ROTATION_DRAFT)).toEqual({ issue: 'noCenter', center: null, plan: null });
    const plan = okPlan(previewComponentRotation(document, view, 's', draftOf({ pivot: 'origin' })));
    expect(sources(plan.document.components[0])).toEqual(['5', '6', '7']);
    expectRotation(plan.document.components[0], [0, 0, HALF, HALF]);
  });

  it('締結で 1 つの組になった部品は、選んだ部品の原点を通る Y 軸のまわりに一緒に回る(ナット (0, 0, 30) → (30, 0, 0))', () => {
    const document = documentOf([component('bolt', BOLT, [0, 0, 0], { rigidGroupId: 'g1' }), component('other', PART, [80, 0, 0]),
      component('nut', NUT, [0, 0, 30], { rigidGroupId: 'g1' })]);
    const plan = okPlan(previewComponentRotation(document, viewOf(document), 'bolt', draftOf({ axis: 1, pivot: 'origin' })));
    const [bolt, other, nut] = plan.document.components;
    expect(plan.movedIds).toEqual(['bolt', 'nut']);
    expect(sources(bolt)).toEqual(['0', '0', '0']);
    expect(sources(nut)).toEqual(['30', '0', '0']);
    expectRotation(bolt, [0, HALF, 0, HALF]);
    expectRotation(nut, [0, HALF, 0, HALF]);
    expect(other).toBe(document.components[1]);
    expect(plan.rewrittenAxes).toEqual([0, 2]);
  });

  it('式を入れていた座標が数に変わる時は、その座標を返す(変わらない座標の式は残す)', () => {
    const formula: ExpressionValue = { source: '40+60', value: 100, display: '100' };
    const height: ExpressionValue = { source: '2*0', value: 0, display: '0' };
    const document = documentOf([{ ...component('a', PART, [0, 0, 0]), placement: at(formula, numberValue(0), height) }]);
    const plan = okPlan(previewComponentRotation(document, viewOf(document, new Map([['a', boxBody()]])), 'a', INITIAL_COMPONENT_ROTATION_DRAFT));
    expect(plan.formulaAxes).toEqual([0]);
    expect(sources(plan.document.components[0])).toEqual(['115', '-5', '2*0']);
  });

  it('前の向きに左から掛ける: Z 90° の部品を、さらに Z 90° 回すと Z 180°(0, 0, 1, 0)', () => {
    const document = documentOf([{ ...component('a', PART, [0, 0, 0]),
      placement: at(numberValue(0), numberValue(0), numberValue(0), [0, 0, HALF, HALF]) }]);
    const plan = okPlan(previewComponentRotation(document, viewOf(document), 'a', draftOf({ pivot: 'origin' })));
    expectRotation(plan.document.components[0], [0, 0, 1, 0]);
  });

  it('負の角度は逆向き: 部品の中心で Z −90° は p − c = (−10, −5, −20) → (−5, 10, −20)、位置 (105, 15, 0)', () => {
    const document = documentOf([component('a', PART, [100, 0, 0])]);
    const bodies = new Map([['a', boxBody()]]);
    const plan = okPlan(previewComponentRotation(document, viewOf(document, bodies), 'a', draftOf({ angle: '-90' })));
    expectRotation(plan.document.components[0], [0, 0, -HALF, HALF]);
    expect(sources(plan.document.components[0])).toEqual(['105', '15', '0']);
    expect(previewComponentRotation(plan.document, viewOf(plan.document, bodies), 'a', INITIAL_COMPONENT_ROTATION_DRAFT).center?.point
      .map((value) => Math.round(value * 1e6) / 1e6)).toEqual([110, 5, 20]);
  });

  it('式で測れない形(一部だけの球の面)を表示の網で測った時は、中心に誤差の上限を添える', () => {
    const document = documentOf([component('a', PART, [0, 0, 0])]);
    const preview = previewComponentRotation(document, viewOf(document, new Map([['a', boxBody('sphere', 1)]])), 'a', INITIAL_COMPONENT_ROTATION_DRAFT);
    expect(preview.center?.errorMm).toBeCloseTo(DISPLAY_MESH_DEVIATION_MM, 9);
  });

  it('W-02(利用者の指示 2026-12-07「アセンブリ内の部品で…制限を私は許容してない」で「断る」から「通る」へ替えた): 固定した部品と、組の中に固定がある組も回し、固定は残す',
    () => {
      const alone = documentOf([component('a', PART, [0, 0, 0], { fixed: true })]);
      const plan = okPlan(previewComponentRotation(alone, viewOf(alone), 'a', draftOf({ pivot: 'origin' })));
      expectRotation(plan.document.components[0], [0, 0, HALF, HALF]);
      expect(plan.document.components[0]?.fixed).toBe(true);
      expect(sources(plan.document.components[0])).toEqual(['0', '0', '0']);
      const group = documentOf([component('a', BOLT, [0, 0, 0], { rigidGroupId: 'g1' }),
        component('n', NUT, [0, 0, 30], { rigidGroupId: 'g1', fixed: true })]);
      const grouped = okPlan(previewComponentRotation(group, viewOf(group), 'a', draftOf({ axis: 1, pivot: 'origin' })));
      expect(grouped.movedIds).toEqual(['a', 'n']);
      expect(sources(grouped.document.components[1])).toEqual(['30', '0', '0']);
      expect(grouped.document.components.map((item) => item.fixed)).toEqual([false, true]);
    });

  it('断る: 合致に指されている・360° の倍・有限でない位置・部品が無い', () => {
    const mate: Mate = { id: 'mate-1', name: '一致', kind: 'coincident', flipped: false, suppressed: false,
      a: { kind: 'origin', componentId: 'a', element: 'origin' }, b: { kind: 'origin', componentId: 'b', element: 'origin' } };
    const reason = (document: AssemblyDocument, id: string, patch: Partial<ComponentRotationDraft> = {}) =>
      previewComponentRotation(document, viewOf(document), id, draftOf({ pivot: 'origin', ...patch })).plan;
    expect(reason(documentOf([component('a', PART, [0, 0, 0]), component('b', PART, [9, 0, 0])], [mate]), 'a'))
      .toEqual({ ok: false, reason: 'referenced', count: 1 });
    for (const angle of ['0', '360', '-720']) {
      expect(reason(documentOf([component('a', PART, [0, 0, 0])]), 'a', { angle })).toEqual({ ok: false, reason: 'noChange', count: 0 });
    }
    const broken = { ...component('a', PART, [0, 0, 0]), placement: at({ source: 'x', value: Number.NaN, display: 'x' }, numberValue(0), numberValue(0)) };
    expect(reason(documentOf([broken]), 'a')).toEqual({ ok: false, reason: 'nonFinite', count: 0 });
    const empty = documentOf([]);
    expect(previewComponentRotation(empty, viewOf(empty), 'missing', INITIAL_COMPONENT_ROTATION_DRAFT))
      .toEqual({ issue: null, center: null, plan: { ok: false, reason: 'unknownComponent', count: 0 } });
  });

  it('入力の理由: 表示が古い・角度が読めない', () => {
    const document = documentOf([component('a', PART, [0, 0, 0])]);
    expect(previewComponentRotation(document, viewOf(documentOf([])), 'a', INITIAL_COMPONENT_ROTATION_DRAFT))
      .toEqual({ issue: 'stale', center: null, plan: null });
    expect(previewComponentRotation(document, viewOf(document), 'a', draftOf({ pivot: 'origin', angle: '角度' })))
      .toEqual({ issue: 'angle', center: { point: [0, 0, 0], errorMm: 0 }, plan: null });
  });
});
