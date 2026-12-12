/**
 * R-10 置いた部品の位置と向きを式で打つ: 式を打って確定すると配置が替わり、元に戻す 1 回で戻る。角度は X、Y、Z の順に
 * 世界の軸のまわりに回した向き(R = Rz · Ry · Rx)。期待の四元数は手で解いた値: Z 軸の 90° は (0, 0, sin45°, cos45°)、
 * Y 軸の 90° は (0, sin45°, 0, cos45°)。組(rigidGroupId が同じ)の部品は相対の姿勢のまま一緒に動く(p' = p + 動かした量)。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import {
  createAssemblyDocument, DEFAULT_COMPONENT_PLACEMENT, type AssemblyComponent, type AssemblyDocument, type Mate, type Quaternion,
} from '@pointercad/model';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { commitComponentPose, componentPoseDraft, previewComponentPose, type ComponentPoseDraft } from './componentPose.js';

beforeEach(resetTestStore);
afterEach(resetTestStore);

const HALF = Math.SQRT1_2;
const state = () => useAppStore.getState();
const at = (x: number, y: number, z: number, rotation: Quaternion = [0, 0, 0, 1]) => ({ ...DEFAULT_COMPONENT_PLACEMENT,
  position: [expressionValueFromNumber(x), expressionValueFromNumber(y), expressionValueFromNumber(z)] as const, rotation });
const part = (id: string, overrides: Partial<AssemblyComponent> = {}): AssemblyComponent => ({ id, name: `部品 ${id}`,
  source: { kind: 'part', partRef: 'part-1' }, placement: DEFAULT_COMPONENT_PLACEMENT, fixed: false, visible: true, suppressed: false,
  ...overrides });
/** 組立のパラメータ「幅」= 12 mm。 */
const documentOf = (components: readonly AssemblyComponent[], mates: readonly Mate[] = []): AssemblyDocument => ({
  ...createAssemblyDocument('組立'), components, mates,
  parameters: [{ name: '幅', description: '', value: expressionValueFromNumber(12), unit: 'mm' as const }] });

function only(document: AssemblyDocument, id = 'comp-a'): AssemblyComponent {
  const component = document.components.find((candidate) => candidate.id === id);
  if (component === undefined) throw new Error(`no ${id}`);
  return component;
}

function expectClose(actual: readonly number[], expected: readonly number[]): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, index) => { expect(actual[index]).toBeCloseTo(value, 9); });
}

/** 今の欄の初めから、位置か角度の 1 つだけを替えた入力。 */
function edited(component: AssemblyComponent, field: keyof ComponentPoseDraft, index: 0 | 1 | 2, text: string): ComponentPoseDraft {
  const draft = componentPoseDraft(component);
  const next: [string, string, string] = [...draft[field]];
  next[index] = text;
  return { ...draft, [field]: next };
}

describe('置いた部品の位置と向きを式で打つ(R-10)', () => {
  it('欄の初めは今の位置の式と、X・Y・Z の順に回した角度(真上を向く時は X を 0 にまとめる)', () => {
    const placed = part('comp-a', { placement: { ...at(0, 0, 5, [0, 0, HALF, HALF]),
      position: [{ source: '幅', value: 12, display: '12' }, expressionValueFromNumber(0), expressionValueFromNumber(5)] } });
    expect(componentPoseDraft(placed)).toEqual({ position: ['幅', '0', '5'], angles: ['0', '0', '90'] });
    expect(componentPoseDraft(part('comp-a', { placement: at(0, 0, 0, [HALF, 0, 0, HALF]) })).angles).toEqual(['90', '0', '0']);
    expect(componentPoseDraft(part('comp-a', { placement: at(0, 0, 0, [0, HALF, 0, HALF]) })).angles).toEqual(['0', '90', '0']);
  });

  it('位置に式を打って確定すると、打った式のまま配置が替わり(変えない座標は今の式のまま)、元に戻す 1 回で戻る', () => {
    const document = documentOf([part('comp-a', { placement: at(1, 2, 3) })]);
    state().openAssembly(document);
    const before = only(document);
    expect(commitComponentPose(document, 'comp-a', edited(before, 'position', 0, '幅*2'))).toBe(true);
    const after = only(state().assembly ?? document);
    expect(after.placement.position[0]).toMatchObject({ source: '幅*2', value: 24 });
    expect(after.placement.position[1]).toBe(before.placement.position[1]);
    expect(after.placement.position[2]).toBe(before.placement.position[2]);
    expect(after.placement.rotation).toEqual([0, 0, 0, 1]);
    expect(state().selection).toEqual(['comp-a']);
    expect(state().assemblyUndoStack?.past).toHaveLength(1);
    state().undo();
    expect(state().assembly?.components).toEqual(document.components);
  });

  it('角度を打つと X、Y、Z の順に回した向きになり、その向きの欄の初めは打った角度に戻る', () => {
    const document = documentOf([part('comp-a')]);
    const zTurn = previewComponentPose(document, 'comp-a', edited(only(document), 'angles', 2, '90')).plan;
    if (zTurn === null || !zTurn.ok) throw new Error('plan');
    expectClose(only(zTurn.document).placement.rotation, [0, 0, HALF, HALF]);
    const draft: ComponentPoseDraft = { position: ['0', '0', '0'], angles: ['30', '20', '10'] };
    const turned = previewComponentPose(document, 'comp-a', draft).plan;
    if (turned === null || !turned.ok) throw new Error('plan');
    expect(componentPoseDraft(only(turned.document)).angles).toEqual(['30', '20', '10']);
  });

  it('1 つの角度だけを打ち替えても、触っていない 2 つの角度は表示の 6 桁に丸めず、今の正確な角度のまま使う', () => {
    const plain = documentOf([part('comp-a')]);
    const typed = (angles: readonly [string, string, string]): AssemblyComponent => {
      const plan = previewComponentPose(plain, 'comp-a', { position: ['0', '0', '0'], angles }).plan;
      if (plan === null || !plan.ok) throw new Error('plan');
      return only(plan.document);
    };
    const tilted = typed(['7.654321', '12.345678', '0']);
    expect(componentPoseDraft(tilted).angles).toEqual(['7.65432', '12.3457', '0']);
    const plan = previewComponentPose(documentOf([tilted]), 'comp-a', edited(tilted, 'angles', 2, '90')).plan;
    if (plan === null || !plan.ok) throw new Error('plan');
    const expected = typed(['7.654321', '12.345678', '90']).placement.rotation;
    only(plan.document).placement.rotation.forEach((value, index) => { expect(value).toBeCloseTo(expected[index] ?? Number.NaN, 12); });
  });

  it('組の部品は相対の姿勢のまま一緒に動き、固定した部品そのものは打った数で動かせる(W-02 と同じ)', () => {
    const document = documentOf([part('comp-a', { rigidGroupId: 'g1', fixed: true }), part('comp-c', { placement: at(80, 0, 0) }),
      part('comp-b', { rigidGroupId: 'g1', placement: at(0, 0, 30) })]);
    const plan = previewComponentPose(document, 'comp-a', edited(only(document), 'position', 0, '10')).plan;
    if (plan === null || !plan.ok) throw new Error('plan');
    expect(plan.movedIds).toEqual(['comp-a', 'comp-b']);
    expectClose(only(plan.document, 'comp-b').placement.position.map((value) => value.value), [10, 0, 30]);
    expectClose(only(plan.document, 'comp-c').placement.position.map((value) => value.value), [80, 0, 0]);
  });

  it('組のほかの部品は、動かない座標の式を残し、動く座標に式があった部品の数を予告に出す', () => {
    const formula = { source: '幅', value: 12, display: '12' };
    const follower = part('comp-b', { rigidGroupId: 'g1', placement: { ...at(0, 0, 30),
      position: [expressionValueFromNumber(0), formula, expressionValueFromNumber(30)] } });
    const document = documentOf([part('comp-a', { rigidGroupId: 'g1' }), follower]);
    const kept = previewComponentPose(document, 'comp-a', edited(only(document), 'position', 0, '10')).plan;
    if (kept === null || !kept.ok) throw new Error('plan');
    expect(only(kept.document, 'comp-b').placement.position[1]).toBe(formula);
    expect(only(kept.document, 'comp-b').placement.position[2]).toBe(follower.placement.position[2]);
    expect(kept.formulaCount).toBe(0);
    const lost = previewComponentPose(document, 'comp-a', edited(only(document), 'position', 1, '5')).plan;
    if (lost === null || !lost.ok) throw new Error('plan');
    expect(lost.formulaCount).toBe(1);
    expect(only(lost.document, 'comp-b').placement.position[1].value).toBeCloseTo(17, 9);
  });

  it('部品が無い・何も変わらない(360° も同じ向き)・合致に指されている・組のほかの部品が固定では、理由を返して文書を変えない', () => {
    const mate: Mate = { id: 'mate-1', name: '一致', kind: 'coincident', flipped: false, suppressed: false,
      a: { kind: 'origin', componentId: 'comp-a', element: 'origin' }, b: { kind: 'origin', componentId: 'comp-c', element: 'origin' } };
    const plain = documentOf([part('comp-a'), part('comp-c')]);
    const draft = componentPoseDraft(only(plain));
    expect(previewComponentPose(plain, 'comp-missing', draft)).toEqual({ issue: null,
      plan: { ok: false, reason: 'unknownComponent', count: 0 } });
    expect(previewComponentPose(plain, 'comp-a', draft).plan).toEqual({ ok: false, reason: 'noChange', count: 0 });
    expect(previewComponentPose(plain, 'comp-a', edited(only(plain), 'angles', 2, '360')).plan)
      .toEqual({ ok: false, reason: 'noChange', count: 0 });
    const mated = documentOf([part('comp-a'), part('comp-c')], [mate]);
    expect(previewComponentPose(mated, 'comp-a', edited(only(mated), 'position', 0, '5')).plan)
      .toEqual({ ok: false, reason: 'referenced', count: 1 });
    const grouped = documentOf([part('comp-a', { rigidGroupId: 'g1' }), part('comp-b', { rigidGroupId: 'g1', fixed: true })]);
    expect(previewComponentPose(grouped, 'comp-a', edited(only(grouped), 'position', 0, '5')).plan)
      .toEqual({ ok: false, reason: 'groupFixed', count: 0 });
  });

  it('読めない位置・角度の欄は予告に理由を出し、確定しても文書を入れない。ほかの操作の途中・古い文書でも入れない', () => {
    const document = documentOf([part('comp-a')]);
    state().openAssembly(document);
    const component = only(document);
    expect(previewComponentPose(document, 'comp-a', edited(component, 'position', 1, '未定義の名前'))).toEqual({ issue: 'position', plan: null });
    expect(previewComponentPose(document, 'comp-a', edited(component, 'angles', 0, '1+'))).toEqual({ issue: 'angle', plan: null });
    expect(commitComponentPose(document, 'comp-a', edited(component, 'angles', 0, '1+'))).toBe(false);
    const moved = edited(component, 'position', 0, '5');
    expect(commitComponentPose(documentOf([part('comp-a')]), 'comp-a', moved)).toBe(false);
    useAppStore.setState({ isComputing: true });
    expect(commitComponentPose(document, 'comp-a', moved)).toBe(false);
    expect(state().assembly).toBe(document);
    expect(state().assemblyUndoStack?.past ?? []).toHaveLength(0);
  });

  it('有限の位置を入力しても追従後の位置が非有限なら、組全体を動かさず履歴も増やさない', () => {
    const document = documentOf([part('comp-a', { rigidGroupId: 'g1' }),
      part('comp-b', { rigidGroupId: 'g1', placement: at(1e308, 0, 0) })]);
    state().openAssembly(document);
    const draft = edited(only(document), 'position', 0, '1' + '0'.repeat(308));
    expect(previewComponentPose(document, 'comp-a', draft)).toEqual({ issue: null,
      plan: { ok: false, reason: 'nonFinitePlacement', count: 0 } });
    expect(commitComponentPose(document, 'comp-a', draft)).toBe(false);
    expect(state().assembly).toBe(document);
    expect(state().assemblyUndoStack?.past ?? []).toHaveLength(0);
  });
});
