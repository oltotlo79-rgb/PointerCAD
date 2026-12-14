/**
 * 置く前の回し(R-01)の純関数。期待は手で解いた値: 世界の軸 a のまわりに θ 回すと、向きは (a·sin(θ/2), cos(θ/2))。後の回しを左から
 * 掛ける(置いた後に回す componentRotation.ts と同じ順)。X 軸の 90° は (x, y, z) → (x, −z, y)、Z 軸の 90° は (x, y, z) → (−y, x, z)。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import {
  createAssemblyDocument, rotateVector, type AssemblyComponent, type AssemblyDocument, type Quaternion, type RigidPlacement, type SolidBody,
  type Vec3,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { previewComponentRotation, type ComponentRotationAxis } from './componentRotation.js';
import {
  addPlacementTurn, clearedPlacementRotation, commitPendingPlacementTurn, NO_PLACEMENT_ROTATION, placementRotationQuaternion,
  placementRotationWithAngles,
  setPendingPlacementTurn, settledPlacementRotation, withoutLastPlacementTurn, type PlacementRotation, type PlacementRotationUpdate,
  type PlacementTurn,
} from './placementRotation.js';

const HALF = Math.SQRT1_2;
const X90: PlacementTurn = { axis: 0, angleDeg: 90 };
const Z90: PlacementTurn = { axis: 2, angleDeg: 90 };
const NOT_FINITE = { ok: false, reason: 'nonFinite' } as const;
const NO_CHANGE = { ok: false, reason: 'noChange' } as const;

function rotationOf(update: PlacementRotationUpdate): PlacementRotation {
  if (!update.ok) throw new Error(`断られた: ${update.reason}`);
  return update.rotation;
}

/** 決めた回しを順に足した状態。 */
const turned = (...turns: readonly PlacementTurn[]): PlacementRotation =>
  turns.reduce((rotation, turn) => rotationOf(addPlacementTurn(rotation, turn)), NO_PLACEMENT_ROTATION);

function expectClose(actual: readonly number[], expected: readonly number[]): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, index) => { expect(actual[index]).toBeCloseTo(value, 12); });
}

/** 部品の原点で回すための表示(原点で回す時は形を使わないので、形は持たせない)。 */
function originView(assembly: AssemblyDocument) {
  return { sourceDocument: assembly, bodies: new Map<string, readonly SolidBody[]>(),
    resolved: { partKeys: new Map<string, string>(), placements: new Map<string, RigidPlacement>() } };
}

/** 置いた後に、部品の原点で世界の軸のまわりに 90° 回した文書。 */
function turnedAfterPlacing(assembly: AssemblyDocument, axis: ComponentRotationAxis): AssemblyDocument {
  const plan = previewComponentRotation(assembly, originView(assembly), 'a', { axis, pivot: 'origin', angle: '90' }).plan;
  if (plan === null || !plan.ok) throw new Error(`回せない: ${JSON.stringify(plan)}`);
  return plan.document;
}

describe('置く前の回し(R-01)', () => {
  it('回しを並びの後ろへ足す。角度が有限でない・360° の倍(0・360・−720)は断って何も変えない', () => {
    expect(NO_PLACEMENT_ROTATION).toEqual({ turns: [], pending: null });
    const once = rotationOf(addPlacementTurn(NO_PLACEMENT_ROTATION, X90));
    expect(once).toEqual({ turns: [X90], pending: null });
    expect(addPlacementTurn(once, { axis: 1, angleDeg: Number.NaN })).toEqual(NOT_FINITE);
    expect(addPlacementTurn(once, { axis: 1, angleDeg: Number.POSITIVE_INFINITY })).toEqual(NOT_FINITE);
    for (const angleDeg of [0, 360, -720]) expect(addPlacementTurn(once, { axis: 1, angleDeg })).toEqual(NO_CHANGE);
    expect(rotationOf(addPlacementTurn(once, { axis: 2, angleDeg: -90 })).turns).toEqual([X90, { axis: 2, angleDeg: -90 }]);
    expect(once).toEqual({ turns: [X90], pending: null });
  });

  it('回していなければ単位の四元数。X 軸の 90° は (sin45°, 0, 0, cos45°)', () => {
    expect(placementRotationQuaternion(NO_PLACEMENT_ROTATION)).toEqual([0, 0, 0, 1]);
    expectClose(placementRotationQuaternion(turned(X90)), [HALF, 0, 0, HALF]);
  });

  it('後の回しを左から掛ける: X→Z と Z→X で違う向きになる', () => {
    const xThenZ = placementRotationQuaternion(turned(X90, Z90));
    // 部品の X: X 90° で (1, 0, 0) のまま → Z 90° で (0, 1, 0)。部品の Y: X 90° で (0, 0, 1) → Z 90° で (0, 0, 1)。
    expectClose(rotateVector(xThenZ, [1, 0, 0]), [0, 1, 0]);
    expectClose(rotateVector(xThenZ, [0, 1, 0]), [0, 0, 1]);
    const zThenX = placementRotationQuaternion(turned(Z90, X90));
    // 部品の X: Z 90° で (0, 1, 0) → X 90° で (0, 0, 1)。部品の Y: Z 90° で (−1, 0, 0) → X 90° で (−1, 0, 0)。
    expectClose(rotateVector(zThenX, [1, 0, 0]), [0, 0, 1]);
    expectClose(rotateVector(zThenX, [0, 1, 0]), [-1, 0, 0]);
  });

  it('置いた後に部品の原点で同じ順に回した向きと同じ(合成の順と 1 つの回しの式を共有している)', () => {
    const at: Vec3 = [20, -40, 0];
    const component: AssemblyComponent = { id: 'a', name: 'a', source: { kind: 'part', partRef: 'p' },
      placement: { position: [expressionValueFromNumber(at[0]), expressionValueFromNumber(at[1]), expressionValueFromNumber(at[2])],
        rotation: [0, 0, 0, 1] },
      fixed: false, visible: true, suppressed: false };
    const placed: AssemblyDocument = { ...createAssemblyDocument('組立'), components: [component] };
    const after = turnedAfterPlacing(turnedAfterPlacing(placed, 0), 2).components[0];
    const expected: Quaternion = placementRotationQuaternion(turned(X90, Z90));
    expectClose(after?.placement.rotation ?? [], expected);
    expect(after?.placement.position.map((value) => value.value)).toEqual(at);
  });

  it('数で打っている途中の回しは予告と向きに入り、決めると並びの後ろへ足す。0° は予告では受け、決める時に断る', () => {
    const base = turned(X90);
    const typing = rotationOf(setPendingPlacementTurn(base, { axis: 2, angleDeg: 0 }));
    expect(typing).toEqual({ turns: [X90], pending: { axis: 2, angleDeg: 0 } });
    expect(commitPendingPlacementTurn(typing)).toEqual(NO_CHANGE);
    expect(setPendingPlacementTurn(base, { axis: 2, angleDeg: Number.NaN })).toEqual(NOT_FINITE);
    const typed = rotationOf(setPendingPlacementTurn(typing, Z90));
    expectClose(placementRotationQuaternion(typed), placementRotationQuaternion(turned(X90, Z90)));
    // 途中の回しがあっても、キーの回しは並びに足す(途中の回しは最後に掛かる)。
    const keyed = rotationOf(addPlacementTurn(typed, { axis: 1, angleDeg: 90 }));
    expect(keyed).toEqual({ turns: [X90, { axis: 1, angleDeg: 90 }], pending: Z90 });
    expect(rotationOf(commitPendingPlacementTurn(typed))).toEqual({ turns: [X90, Z90], pending: null });
    expect(commitPendingPlacementTurn(base)).toEqual(NO_CHANGE);
    expect(rotationOf(setPendingPlacementTurn(typed, null))).toEqual(base);
    expect(setPendingPlacementTurn(base, null)).toEqual(NO_CHANGE);
  });

  it('1 つ戻す: 途中の回し → 最後に決めた回し → 戻す物が無い時は断る。全部外すと回していない状態、既にそうなら断る', () => {
    const typed = rotationOf(setPendingPlacementTurn(turned(X90, Z90), { axis: 1, angleDeg: 30 }));
    const first = rotationOf(withoutLastPlacementTurn(typed));
    expect(first).toEqual({ turns: [X90, Z90], pending: null });
    const second = rotationOf(withoutLastPlacementTurn(first));
    expect(second).toEqual({ turns: [X90], pending: null });
    expect(rotationOf(withoutLastPlacementTurn(second))).toEqual(NO_PLACEMENT_ROTATION);
    expect(withoutLastPlacementTurn(NO_PLACEMENT_ROTATION)).toEqual(NO_CHANGE);
    expect(rotationOf(clearedPlacementRotation(typed))).toBe(NO_PLACEMENT_ROTATION);
    expect(rotationOf(clearedPlacementRotation({ turns: [], pending: Z90 }))).toBe(NO_PLACEMENT_ROTATION);
    expect(clearedPlacementRotation(NO_PLACEMENT_ROTATION)).toEqual(NO_CHANGE);
  });

  it('頼みの外へ移す回し(R-05): 途中の回しは決めて足し、一回り(決められない)は捨てる。途中が無ければ同じ物。向きは変わらない', () => {
    const typed = rotationOf(setPendingPlacementTurn(turned(X90), Z90));
    const settled = settledPlacementRotation(typed);
    expect(settled).toEqual({ turns: [X90, Z90], pending: null });
    expectClose(placementRotationQuaternion(settled), placementRotationQuaternion(typed));
    const whole = rotationOf(setPendingPlacementTurn(turned(X90), { axis: 1, angleDeg: 360 }));
    expect(settledPlacementRotation(whole)).toEqual({ turns: [X90], pending: null });
    expect(settledPlacementRotation(rotationOf(setPendingPlacementTurn(turned(X90), { axis: 1, angleDeg: 0 }))))
      .toEqual({ turns: [X90], pending: null });
    const plain = turned(X90, Z90);
    expect(settledPlacementRotation(plain)).toBe(plain);
    expect(settledPlacementRotation(NO_PLACEMENT_ROTATION)).toBe(NO_PLACEMENT_ROTATION);
  });

  it('数の角度(X→Y→Z)は R の回しの後から掛ける。角度が全部 0 なら R の回しのまま、360° を超える角度は 360 の余りと同じ', () => {
    // R が無い時の (90, 0, 90) は Rz90·Rx90 = (1/2, 1/2, 1/2, 1/2)。掛ける順が逆なら (1/2, −1/2, 1/2, 1/2) になる。
    expectClose(placementRotationWithAngles(NO_PLACEMENT_ROTATION, [90, 0, 90]), [0.5, 0.5, 0.5, 0.5]);
    // R = X90 に (0, 30, 90): Rz90·Ry30·Rx90 = (√2/4, √6/4, √2/4, √6/4)。
    const rotated = turned(X90);
    const withAngles = placementRotationWithAngles(rotated, [0, 30, 90]);
    expectClose(withAngles, [Math.SQRT2 / 4, Math.sqrt(6) / 4, Math.SQRT2 / 4, Math.sqrt(6) / 4]);
    expectClose(rotateVector(withAngles, [1, 0, 0]), [0, Math.cos(Math.PI / 6), -0.5]);
    expectClose(rotateVector(withAngles, [0, 1, 0]), [0, 0.5, Math.cos(Math.PI / 6)]);
    expect(placementRotationWithAngles(rotated, [0, 0, 0])).toEqual(placementRotationQuaternion(rotated));
    expectClose(placementRotationWithAngles(rotated, [0, 390, 450]), withAngles);
  });
});
