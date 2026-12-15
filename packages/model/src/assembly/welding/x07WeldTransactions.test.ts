import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';
import { joinRigidGroup } from '../rigidGroups.js';
import type { AssemblyDocument, Mate } from '../types.js';
import { applyFilletWeld } from './applyFilletWeld.js';
import { plainTee, TEE_BODIES, teeRequest, WELD_TEST_REVISIONS } from './filletWeld.testSupport.js';
import { planFilletWeld, planFilletWeldEdit } from './planFilletWeld.js';
import { applyWeldConstraintSuspension, planWeldConstraintSuspension, resumeWeldConstraint } from './weldConstraintSuspension.js';

const OWNERS = ['component-1', 'component-2'] as const;

function lineWeld() {
  const document = plainTee();
  const plan = planFilletWeld(document, teeRequest(), WELD_TEST_REVISIONS, TEE_BODIES);
  if (!plan.ok) throw new Error(JSON.stringify(plan.rejections));
  const result = applyFilletWeld(document, plan.plan, WELD_TEST_REVISIONS);
  if (!result.ok) throw new Error(JSON.stringify(result.rejections));
  return result;
}

function explodeStep(componentId: string): AssemblyDocument['presentation'][number] {
  return { id: 'step-1', name: '確認する部品', start: 0, end: 1,
    body: { kind: 'explode', componentIds: [componentId], direction: { kind: 'world', axis: 'z' },
      distance: expressionValueFromNumber(12) } };
}

function revise(document: AssemblyDocument) {
  const plan = planFilletWeldEdit(document, { weldId: 'weld-1', legOnSecond: 6, legOnFirst: 8,
    segments: [{ start: 4, length: 12 }], materialId: 'aluminum' }, WELD_TEST_REVISIONS, TEE_BODIES);
  if (!plan.ok) throw new Error(JSON.stringify(plan.rejections));
  return applyFilletWeld(document, plan.plan, WELD_TEST_REVISIONS);
}

function mate(id: string, element: 'xy' | 'xz', suppressed = false): Mate {
  return { id, name: id, kind: 'parallel', a: { kind: 'origin', componentId: OWNERS[0], element },
    b: { kind: 'origin', componentId: OWNERS[1], element }, flipped: false, suppressed };
}

describe('X-07 溶接の交換と拘束の一時停止', () => {
  it('既存ビードを指す分解の保存値がある交換は未成立にする', () => {
    const welded = lineWeld();
    const document = { ...welded.document, presentation: [explodeStep(welded.componentIds[0])] };
    const before = JSON.stringify(document);
    const result = revise(document);
    expect(result.ok).toBe(false);
    expect(result.document).toBe(document);
    expect(JSON.stringify(document)).toBe(before);
  });

  it('無関係な分解を保持し、古いビードの ID を再利用しない', () => {
    const welded = lineWeld();
    const document = { ...welded.document, presentation: [explodeStep(OWNERS[0])] };
    const result = revise(document);
    if (!result.ok) throw new Error(JSON.stringify(result.rejections));
    expect(result.document.presentation).toEqual(document.presentation);
    expect(result.componentIds.some(id => welded.componentIds.includes(id))).toBe(false);
  });

  it('同じ文書で残りの競合が無い時だけ指定IDを止め、止まっていた拘束に触れない', () => {
    const inactive = mate('mate-3', 'xy', true);
    const document = { ...plainTee(), mates: [mate('mate-1', 'xy'), mate('mate-2', 'xz'), inactive] };
    const plan = planWeldConstraintSuspension(document, OWNERS);
    if (plan === null) throw new Error('Missing weld constraint conflict plan');
    const first = { kind: 'mate', id: 'mate-1' } as const;
    const both = [first, { kind: 'mate', id: 'mate-2' }] as const;
    expect(plan.conflicts.map(({ id }) => id)).toEqual(['mate-1', 'mate-2']);
    const incomplete = applyWeldConstraintSuspension(document, OWNERS, { plan, selected: [first] });
    expect(incomplete.ok).toBe(false);
    expect(incomplete.document).toBe(document);
    const changed = { ...document, name: '別の編集中の版' };
    const stale = applyWeldConstraintSuspension(changed, OWNERS, { plan, selected: both });
    expect(stale.ok).toBe(false);
    expect(stale.document).toBe(changed);
    const accepted = applyWeldConstraintSuspension(document, OWNERS, { plan, selected: both });
    if (!accepted.ok) throw new Error(accepted.reason);
    expect(accepted.document.mates).toEqual(document.mates.map(row => ({ ...row, suppressed: true })));
    expect(accepted.document.mates[2]).toBe(inactive);
    const locked = joinRigidGroup(accepted.document, OWNERS);
    expect(resumeWeldConstraint(locked, first).ok).toBe(false);
    const resumed = resumeWeldConstraint(accepted.document, first);
    if (!resumed.ok) throw new Error(resumed.reason);
    expect(resumed.document.mates.map(row => row.suppressed)).toEqual([false, true, true]);
    expect(resumed.document.mates[2]).toBe(inactive);
  });
});
