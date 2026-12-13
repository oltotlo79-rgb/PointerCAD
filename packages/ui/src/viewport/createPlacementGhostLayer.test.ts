import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

import { labelWorldHeight } from './cameraMath.js';
import { createPlacementGhostLayer, type PlacementGhost, type PlacementGhostLayer } from './createPlacementGhostLayer.js';
import { createGpuMeshBudget } from './solidMeshAdmission.js';
import { DEFAULT_THEME_COLORS, type ThemeColors } from './themeColors.js';

type GhostLayer = PlacementGhostLayer;
const HALF = Math.SQRT1_2;

function objectOf<T extends THREE.Object3D>(layer: GhostLayer, name: string, type: new (...args: never[]) => T): T {
  const object = layer.group.getObjectByName(name);
  if (!(object instanceof type)) throw new Error(`${name} がありません`);
  return object;
}

function expectClose(actual: readonly number[], expected: readonly number[]): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, index) => { expect(actual[index]).toBeCloseTo(value, 9); });
}

function worldPosition(object: THREE.Object3D): number[] {
  object.updateWorldMatrix(true, false);
  return object.getWorldPosition(new THREE.Vector3()).toArray();
}

function worldRotation(object: THREE.Object3D): number[] {
  object.updateWorldMatrix(true, false);
  return object.getWorldQuaternion(new THREE.Quaternion()).toArray();
}

function lineMaterial(object: THREE.LineSegments): THREE.LineBasicMaterial {
  const material: unknown = object.material;
  if (!(material instanceof THREE.LineBasicMaterial)) throw new Error('材質');
  return material;
}

/** 層から辿れる形と材質(場面の資源の数の基準 createViewportScene.test.ts の trackSceneResources と同じ辿り方)。 */
function resourcesOf(layer: GhostLayer): { readonly geometries: THREE.BufferGeometry[]; readonly materials: THREE.Material[] } {
  const geometries: THREE.BufferGeometry[] = [], materials: THREE.Material[] = [];
  // 和の型で受けてから分ける(instanceof の絞りの型引数 any を配列へ直に入れない。createViewportScene.test.ts の track と同じ受け方)。
  const keep = (resource: THREE.BufferGeometry | THREE.Material): void => {
    if (resource instanceof THREE.BufferGeometry) geometries.push(resource); else materials.push(resource);
  };
  layer.group.traverse((object) => {
    const geometry: unknown = 'geometry' in object ? object.geometry : undefined;
    if (geometry instanceof THREE.BufferGeometry) keep(geometry);
    const material: unknown = 'material' in object ? object.material : undefined;
    for (const entry of Array.isArray(material) ? material : [material]) if (entry instanceof THREE.Material) keep(entry);
  });
  return { geometries, materials };
}

const AT_ORIGIN: PlacementGhost = { origin: [0, 0, 0], rotation: [0, 0, 0, 1], box: null };

/* R-01: 置く点を選ぶ間の、置く点と置く前の回しの向きの印(と、同じ形が表示に在る時の形の箱)。 */
describe('置く途中の仮の姿の層', () => {
  it('初めは隠す。点と向きを出し、箱が無い時は向きの印だけ。印は部品の X・Y・Z の向きの 3 本', () => {
    const layer = createPlacementGhostLayer();
    expect(layer.group.visible).toBe(false);
    layer.update({ origin: [20, -40, 0], rotation: [HALF, 0, 0, HALF], box: null });
    expect(layer.group.visible).toBe(true);
    const axes = objectOf(layer, 'placement-ghost:axes', THREE.Group);
    expectClose(worldPosition(axes), [20, -40, 0]);
    expectClose(worldRotation(axes), [HALF, 0, 0, HALF]);
    expect(objectOf(layer, 'placement-ghost:box', THREE.LineSegments).visible).toBe(false);
    const ends = [0, 1, 2].map((index) => {
      const axis: THREE.LineSegments = objectOf(layer, `placement-ghost:axis-${String(index)}`, THREE.LineSegments);
      const attribute = axis.geometry.getAttribute('position');
      return [attribute.getX(1), attribute.getY(1), attribute.getZ(1)];
    });
    expect(ends).toEqual([[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
    layer.update(null);
    expect(layer.group.visible).toBe(false);
    layer.dispose();
  });

  it('箱は部品の座標の外接箱を置く向きで回す: 中心 (5, 0, 15) を Z 90° で回して点 (100, 0, 0) へ → (100, 5, 15)、大きさは箱の幅', () => {
    const layer = createPlacementGhostLayer();
    layer.update({ origin: [100, 0, 0], rotation: [0, 0, HALF, HALF], box: { min: [0, -2, 0], max: [10, 2, 30] } });
    const box = objectOf(layer, 'placement-ghost:box', THREE.LineSegments);
    expect(box.visible).toBe(true);
    expectClose(worldPosition(box), [100, 5, 15]);
    expectClose(worldRotation(box), [0, 0, HALF, HALF]);
    expectClose(box.scale.toArray(), [10, 4, 30]);
    // 箱の無い仮の姿に替えると箱を隠す。
    layer.update({ origin: [100, 0, 0], rotation: [0, 0, HALF, HALF], box: null });
    expect(box.visible).toBe(false);
    layer.dispose();
  });

  it('向きの印の長さは画面の上で 48 画素(札と同じ計り方)。出す前に決めた長さも初めて作る線に掛かり、長さが決まらない時は前の長さのまま', () => {
    const layer = createPlacementGhostLayer();
    layer.updateScreenScale(500, 800, 125);
    layer.update(AT_ORIGIN);
    const length = labelWorldHeight(48, 500, 800, 125);
    const axes = objectOf(layer, 'placement-ghost:axes', THREE.Group);
    expectClose(axes.scale.toArray(), [length, length, length]);
    const axisX = objectOf(layer, 'placement-ghost:axis-0', THREE.LineSegments);
    axisX.updateWorldMatrix(true, false);
    expectClose(axisX.localToWorld(new THREE.Vector3(1, 0, 0)).toArray(), [length, 0, 0]);
    layer.updateScreenScale(500, 0, 125);
    layer.updateScreenScale(0, 800, 125);
    expectClose(axes.scale.toArray(), [length, length, length]);
    layer.dispose();
  });

  it('同じ仮の姿の物を渡し直しても何も変えず、別の物なら置き直す', () => {
    const layer = createPlacementGhostLayer();
    const ghost: PlacementGhost = { origin: [1, 2, 3], rotation: [0, 0, 0, 1], box: null };
    layer.update(ghost);
    const set = vi.spyOn(objectOf(layer, 'placement-ghost:pose', THREE.Group).position, 'set');
    layer.update(ghost);
    expect(set).not.toHaveBeenCalled();
    layer.update({ ...ghost });
    expect(set).toHaveBeenCalledTimes(1);
    layer.dispose();
  });

  it('深度を見ずに部品の後ろでも見え、色は軸の色と案内線の色(テーマに従う。出す前に替えた色で線を作る)', () => {
    const layer = createPlacementGhostLayer();
    const other = (value: number): number => (value === 0x123456 ? 0x654321 : 0x123456);
    const colors: ThemeColors = { ...DEFAULT_THEME_COLORS, axisX: other(DEFAULT_THEME_COLORS.axisX), axisY: other(DEFAULT_THEME_COLORS.axisY),
      axisZ: other(DEFAULT_THEME_COLORS.axisZ), track: other(DEFAULT_THEME_COLORS.track) };
    layer.setThemeColors(colors);
    layer.update({ ...AT_ORIGIN, box: { min: [0, 0, 0], max: [1, 1, 1] } });
    const axisMaterials = [0, 1, 2].map((index) => lineMaterial(objectOf(layer, `placement-ghost:axis-${String(index)}`, THREE.LineSegments)));
    const boxMaterial = lineMaterial(objectOf(layer, 'placement-ghost:box', THREE.LineSegments));
    expect([...axisMaterials, boxMaterial].map((material) => material.depthTest)).toEqual([false, false, false, false]);
    expect(axisMaterials.map((material) => material.color.getHex())).toEqual([colors.axisX, colors.axisY, colors.axisZ]);
    expect(boxMaterial.color.getHex()).toBe(colors.track);
    layer.setThemeColors(DEFAULT_THEME_COLORS);
    expect(axisMaterials.map((material) => material.color.getHex()))
      .toEqual([DEFAULT_THEME_COLORS.axisX, DEFAULT_THEME_COLORS.axisY, DEFAULT_THEME_COLORS.axisZ]);
    expect(boxMaterial.color.getHex()).toBe(DEFAULT_THEME_COLORS.track);
    layer.dispose();
  });

  it('出す前は形も材質も置かず、作っていない時の破棄は何もしない(隠す・色・長さを替えても作らない)', () => {
    const layer = createPlacementGhostLayer();
    layer.setThemeColors(DEFAULT_THEME_COLORS);
    layer.updateScreenScale(500, 800, 125);
    layer.update(null);
    expect(resourcesOf(layer)).toEqual({ geometries: [], materials: [] });
    const geometryDispose = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');
    const materialDispose = vi.spyOn(THREE.Material.prototype, 'dispose');
    try {
      layer.dispose();
      expect(geometryDispose).not.toHaveBeenCalled();
      expect(materialDispose).not.toHaveBeenCalled();
    } finally {
      geometryDispose.mockRestore();
      materialDispose.mockRestore();
    }
    expect(objectOf(layer, 'placement-ghost:pose', THREE.Group).children.map((child) => child.name)).toEqual(['placement-ghost:axes']);
    expect(resourcesOf(layer)).toEqual({ geometries: [], materials: [] });
  });

  it('作った後の破棄は、軸の線 3 本と箱の形 4 と材質 4 を 1 回ずつ返して線を外す(隠すだけでは返さない)', () => {
    const layer = createPlacementGhostLayer();
    layer.update(AT_ORIGIN);
    const { geometries, materials } = resourcesOf(layer);
    expect(new Set(geometries).size).toBe(4);
    expect(new Set(materials).size).toBe(4);
    const returns = new Map<object, number>();
    const counter = (resource: object) => (): void => { returns.set(resource, (returns.get(resource) ?? 0) + 1); };
    for (const geometry of geometries) geometry.addEventListener('dispose', counter(geometry));
    for (const material of materials) material.addEventListener('dispose', counter(material));
    layer.update(null);
    expect(returns.size).toBe(0);
    layer.dispose();
    expect([...geometries, ...materials].map((resource) => returns.get(resource) ?? 0)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    expect(resourcesOf(layer)).toEqual({ geometries: [], materials: [] });
  });

  it('見積もりの箱(R-06)は実線の箱と同じ色・不透明度・深度の扱いの破線(1 辺に破線 5 つ)。実線の箱と入れ替わり、初めて要る時に作って破棄で返す', () => {
    const layer = createPlacementGhostLayer();
    layer.update(AT_ORIGIN);
    expect(layer.group.getObjectByName('placement-ghost:estimate-box')).toBeUndefined();
    layer.update({ origin: [100, 0, 0], rotation: [0, 0, HALF, HALF], box: { min: [0, -2, 0], max: [10, 2, 30] }, estimated: true });
    const dashed: THREE.LineSegments = objectOf(layer, 'placement-ghost:estimate-box', THREE.LineSegments);
    const solid = objectOf(layer, 'placement-ghost:box', THREE.LineSegments);
    expect([dashed.visible, solid.visible]).toEqual([true, false]);
    expectClose(worldPosition(dashed), [100, 5, 15]);
    expectClose(worldRotation(dashed), [0, 0, HALF, HALF]);
    expectClose(dashed.scale.toArray(), [10, 4, 30]);
    expect(layer.view()).toEqual({ shown: true, box: 'dashed', center: [5, 0, 15], size: [10, 4, 30], origin: [100, 0, 0],
      rotation: [0, 0, HALF, HALF] });
    const material: unknown = dashed.material;
    if (!(material instanceof THREE.LineDashedMaterial)) throw new Error('破線の材質');
    expect([material.color.getHex(), material.opacity, material.depthTest, material.dashSize, material.gapSize])
      .toEqual([DEFAULT_THEME_COLORS.track, lineMaterial(solid).opacity, false, 0.12, 0.08]);
    // 破線の距離は 1 辺 1 の立方体の辺 12 本を積んだ長さ(箱の大きさを掛けても 1 辺に破線 5 つのまま)。
    const distances = dashed.geometry.getAttribute('lineDistance');
    expect(distances.count).toBe(24);
    expect(distances.getX(23)).toBeCloseTo(12, 9);
    // 表示の網からの箱に替えると実線に戻り、破線は隠す。
    layer.update({ origin: [0, 0, 0], rotation: [0, 0, 0, 1], box: { min: [0, 0, 0], max: [1, 1, 1] } });
    expect([dashed.visible, solid.visible]).toEqual([false, true]);
    expect(layer.view()).toEqual({ shown: true, box: 'solid', center: [0.5, 0.5, 0.5], size: [1, 1, 1], origin: [0, 0, 0],
      rotation: [0, 0, 0, 1] });
    const track = DEFAULT_THEME_COLORS.track === 0x123456 ? 0x654321 : 0x123456;
    layer.setThemeColors({ ...DEFAULT_THEME_COLORS, track });
    expect(material.color.getHex()).toBe(track);
    layer.update(null);
    expect(layer.view()).toEqual({ shown: false, box: 'none', center: null, size: null, origin: null, rotation: null });
    const { geometries, materials } = resourcesOf(layer);
    expect([new Set(geometries).size, new Set(materials).size]).toEqual([5, 5]);
    const returns = new Map<object, number>();
    const counter = (resource: object) => (): void => { returns.set(resource, (returns.get(resource) ?? 0) + 1); };
    for (const geometry of geometries) geometry.addEventListener('dispose', counter(geometry));
    for (const entry of materials) entry.addEventListener('dispose', counter(entry));
    layer.dispose();
    expect([...geometries, ...materials].map((resource) => returns.get(resource) ?? 0)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
    expect(resourcesOf(layer)).toEqual({ geometries: [], materials: [] });
  });
});

it('実三角形の局所原点を確定姿勢で写し、GPU予算不足の時は箱へ戻り、取消時に枠を返す', () => {
  const layer = createPlacementGhostLayer();
  const ghost: PlacementGhost = { origin: [10, 20, 30], rotation: [0, 0, HALF, HALF],
    box: { min: [3, 0, 0], max: [4, 1, 0] }, meshes: [{
      origin: [3, 0, 0], positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2]),
    }] };
  const denied = createGpuMeshBudget(24);
  layer.update(ghost, denied);
  expect(layer.view().box).toBe('solid');
  expect(denied.reservedBytes()).toBe(0);
  const accepted = createGpuMeshBudget(128);
  layer.update({ ...ghost }, accepted);
  const surface = objectOf(layer, 'placement-ghost:surface', THREE.Mesh);
  expectClose(worldPosition(surface), [10, 23, 30]);
  expectClose(worldRotation(surface), [0, 0, HALF, HALF]);
  expect(layer.view().box).toBe('none');
  // 実三角形で出す時も、仮の姿の点と向きは置いた点と向き(X-13)。
  expect([layer.view().origin, layer.view().rotation]).toEqual([[10, 20, 30], [0, 0, HALF, HALF]]);
  expect(accepted.reservedBytes()).toBe(48);
  layer.update(null);
  expect(accepted.reservedBytes()).toBe(0);
  expect(layer.group.getObjectByName('placement-ghost:surface')).toBeUndefined();
  layer.dispose();
});
