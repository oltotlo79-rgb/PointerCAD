import { readAssemblyDocument, writeAssemblyDocument } from '@pointercad/io';
import {
  createAssemblyDocument, neutralWorkerPose, WORKER_COLORS, WORKER_HEIGHTS_MM, workerMeshes, workerSegmentPlacements,
  type WorkerPose, type WorkerPoseRecord,
} from '@pointercad/model';
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { createWorkerLayer } from './createWorkerLayer.js';
import { createGpuMeshBudget } from './solidMeshAdmission.js';
import { workerFigureViews } from './workerFigureViews.js';

const BUDGET_BYTES = 256 * 1024 * 1024;
const POSE: WorkerPose = { ...neutralWorkerPose(1500), position: [120, -40, 10], rotation: [0, 0, Math.PI / 6],
  upperBody: { bend: 0.3, twist: -0.4 }, lowerBody: { bend: -0.2, twist: 0.25 },
  joints: { ...neutralWorkerPose().joints, leftElbow: [0.5, 0, 0], rightKnee: [-0.6, 0, 0] } };
const RECORD: WorkerPoseRecord = { id: 'worker-1', pose: POSE };

interface DrawnSegment {
  readonly position: readonly number[];
  readonly rotation: readonly number[];
  readonly colors: readonly string[];
}

const hex = (color: string): string => new THREE.Color(color).getHexString();

/** 層が描いた物: 作業員ごとに、部位の組の位置・向きと、その組のメッシュの色。 */
function drawn(layer: ReturnType<typeof createWorkerLayer>): DrawnSegment[][] {
  return layer.group.children.map((figure) => figure.children.map((segment) => ({
    position: segment.position.toArray(), rotation: segment.quaternion.toArray(),
    colors: segment.children.flatMap((child) => child instanceof THREE.Mesh && child.material instanceof THREE.MeshStandardMaterial
      ? [child.material.color.getHexString()] : []),
  })));
}

/** 模型の部位の置き場所と色。部位の組は模型のメッシュに初めて出た順に並ぶ(createWorkerLayer.ts:44-49)。 */
function expected(pose: WorkerPose): DrawnSegment[] {
  const placements = workerSegmentPlacements(pose);
  if (placements === null) throw new Error('invalid worker pose');
  const meshes = workerMeshes(pose.heightMm);
  return [...new Set(meshes.map(({ segment }) => segment))].map((segment) => {
    const placement = placements.get(segment);
    if (placement === undefined) throw new Error(`missing ${segment}`);
    return { position: [...placement.position], rotation: [...placement.rotation],
      colors: meshes.filter((mesh) => mesh.segment === segment).map(({ color }) => hex(color)) };
  });
}

beforeEach(() => { resetTestStore(); });
afterEach(() => { resetTestStore(); });

describe('作業員の描画(X-12)', () => {
  it('青いブルゾンとヘルメットを含む全部の部位を、数値の位置・向き・関節・上下半身の曲げとひねりどおりに描く', () => {
    const layer = createWorkerLayer();
    layer.update([RECORD], createGpuMeshBudget(BUDGET_BYTES));
    expect(drawn(layer)).toEqual([expected(POSE)]);
    const colors = drawn(layer).flat().flatMap((segment) => segment.colors);
    expect(colors).toContain(hex(WORKER_COLORS.jacket));
    expect(colors).toContain(hex(WORKER_COLORS.helmet));
    layer.dispose();
  });

  it('数値を変えると同じ作業員を置き直し、身長を変えると形を作り直す', () => {
    const layer = createWorkerLayer(), budget = createGpuMeshBudget(BUDGET_BYTES);
    layer.update([RECORD], budget);
    const [figure] = layer.group.children;
    const moved: WorkerPose = { ...POSE, position: [-80, 60, 0], rotation: [0.2, 0, -1],
      upperBody: { bend: -0.5, twist: 0.7 }, lowerBody: { bend: 0.4, twist: -0.3 },
      joints: { ...POSE.joints, neck: [0.3, 0, 0.2], leftAnkle: [0, 0.2, 0] } };
    layer.update([{ id: RECORD.id, pose: moved }], budget);
    expect(layer.group.children).toHaveLength(1);
    expect(layer.group.children[0]).toBe(figure);
    expect(drawn(layer)).toEqual([expected(moved)]);
    const taller: WorkerPose = { ...moved, heightMm: 2000 };
    layer.update([{ id: RECORD.id, pose: taller }], budget);
    expect(layer.group.children).toHaveLength(1);
    expect(layer.group.children[0]).not.toBe(figure);
    expect(drawn(layer)).toEqual([expected(taller)]);
    layer.dispose();
  });

  it('21通りの身長それぞれで、直立した作業員のヘルメットの天端を身長の高さに描く', () => {
    const layer = createWorkerLayer(), budget = createGpuMeshBudget(BUDGET_BYTES);
    expect(WORKER_HEIGHTS_MM).toHaveLength(21);
    for (const heightMm of WORKER_HEIGHTS_MM) {
      layer.update([{ id: 'worker', pose: neutralWorkerPose(heightMm) }], budget);
      expect(layer.bounds()?.max[2]).toBeCloseTo(heightMm, 3);
    }
    layer.dispose();
  });

  it('保存して開き直した組立の作業員を、保存前に入れた数値どおりに描く', () => {
    const draft = { ...createAssemblyDocument('組立'), workerPoses: [RECORD] };
    const reopened = readAssemblyDocument(writeAssemblyDocument(draft, { savedAt: '2026-12-13T00:00:00.000Z' }));
    if (!reopened.ok) throw new Error(reopened.error.message);
    useAppStore.getState().openAssembly(reopened.document);
    const figures = workerFigureViews(useAppStore.getState());
    expect(figures).toEqual([RECORD]);
    const layer = createWorkerLayer();
    layer.update(figures, createGpuMeshBudget(BUDGET_BYTES));
    expect(drawn(layer)).toEqual([expected(POSE)]);
    layer.dispose();
  });
  it('表示の予算が足りない作業員は描かずに理由の符号を返し、予算が足りれば次の更新で描く', () => {
    const layer = createWorkerLayer(), small = createGpuMeshBudget(1024);
    expect(layer.update([RECORD, { id: 'worker-2', pose: POSE }], small))
      .toEqual([{ id: RECORD.id, reason: 'gpuBudget' }, { id: 'worker-2', reason: 'gpuBudget' }]);
    expect(layer.group.children).toHaveLength(0);
    expect(small.totalReservedBytes()).toBe(0);
    expect(layer.update([RECORD], createGpuMeshBudget(BUDGET_BYTES))).toEqual([]);
    expect(drawn(layer)).toEqual([expected(POSE)]);
    layer.dispose();
  });

  it('検査専用の口が読む見え方: 描いた作業員の id と予告か、最後の更新で描けなかった作業員と理由の符号を返し、破棄で空にする', () => {
    const layer = createWorkerLayer();
    const figures = [RECORD, { id: 'worker-preview', pose: POSE, preview: true }];
    expect(layer.view()).toEqual({ drawn: [], refused: [] });
    layer.update(figures, createGpuMeshBudget(1024));
    expect(layer.view()).toEqual({ drawn: [],
      refused: [{ id: RECORD.id, reason: 'gpuBudget' }, { id: 'worker-preview', reason: 'gpuBudget' }] });
    layer.update(figures, createGpuMeshBudget(BUDGET_BYTES));
    expect(layer.view()).toEqual({ drawn: [{ id: RECORD.id, preview: false }, { id: 'worker-preview', preview: true }],
      refused: [] });
    layer.dispose();
    expect(layer.view()).toEqual({ drawn: [], refused: [] });
  });
});
