import { readAssemblyDocument, writeAssemblyDocument } from '@pointercad/io';
import { createAssemblyDocument, neutralWorkerPose, type WorkerPoseRecord } from '@pointercad/model';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { assemblyPlacementNotices } from '../assembly/assemblyPlacementNotices.js';
import { t } from '../i18n/t.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { createWorkerLayer } from './createWorkerLayer.js';
import { LOCAL_DISPLAY_GPU_MESH_BUDGET } from './solidMeshAdmission.js';
import { createViewportLifetime } from './viewportLifetime.js';
import { attachWorkerFigures } from './workerFigureSync.js';

const WORKERS: readonly WorkerPoseRecord[] = [
  { id: 'worker-1', pose: neutralWorkerPose(1500) }, { id: 'worker-2', pose: neutralWorkerPose(1800) }];
/**
 * 3D の画面が共有する表示の予算(512 MiB の定数のまま)を埋める、別の持ち主。形の表示も同じ予算に積む
 * (viewportSceneSolidPublication.ts:293-294)ので、入力の側で予算を超えさせる。
 */
const OCCUPANT = Symbol('displayed-solids');
const REFUSED = [{ id: 'worker-1', reason: 'gpuBudget' }, { id: 'worker-2', reason: 'gpuBudget' }];

/** 作業員 2 人の組立を、保存して開き直した形で開く(作業員を含む組立の形のまま)。 */
function openWorkers(): void {
  const reopened = readAssemblyDocument(writeAssemblyDocument({ ...createAssemblyDocument('組立'), workerPoses: WORKERS },
    { savedAt: '2026-12-13T00:00:00.000Z' }));
  if (!reopened.ok) throw new Error(reopened.error.message);
  useAppStore.getState().openAssembly(reopened.document);
}

/** 予算をほかの持ち主で埋めてから、製品の結線(attachWorkerFigures)へ、作業員の層を描く scene を渡す。 */
function attachFull() {
  expect(LOCAL_DISPLAY_GPU_MESH_BUDGET.reserve(OCCUPANT, LOCAL_DISPLAY_GPU_MESH_BUDGET.limitBytes)).toBe(true);
  const layer = createWorkerLayer(), lifetime = createViewportLifetime();
  const draws = { count: 0 };
  attachWorkerFigures({ setWorkerFigures: (figures) => layer.update(figures) }, lifetime, () => { draws.count += 1; });
  return { layer, lifetime, draws };
}

beforeEach(() => { resetTestStore(); });
afterEach(() => {
  LOCAL_DISPLAY_GPU_MESH_BUDGET.release(OCCUPANT);
  resetTestStore();
});

describe('表示の予算を超えた作業員は、理由つきでストアへ渡り、知らせの文に人数が入る(X-12)', () => {
  it('予算が埋まっていると 2 人とも理由 gpuBudget で描かず、知らせに 2 人と出る。予算が空いた後の更新で描き、知らせを消す', () => {
    const message = t('assembly.worker.refusal.gpuBudget'), lead = message.split('{count}')[0];
    openWorkers();
    const { layer, lifetime, draws } = attachFull();
    expect(useAppStore.getState().workerFigureRefusals).toEqual(REFUSED);
    expect(layer.view()).toEqual({ drawn: [], refused: REFUSED });
    expect(assemblyPlacementNotices(useAppStore.getState())).toContain(message.replace('{count}', '2'));
    expect(draws.count).toBe(1);

    LOCAL_DISPLAY_GPU_MESH_BUDGET.release(OCCUPANT);
    const assembly = useAppStore.getState().assembly;
    if (assembly === null) throw new Error('assembly is not open');
    useAppStore.setState({ assembly: { ...assembly } });
    expect(useAppStore.getState().workerFigureRefusals).toEqual([]);
    expect(layer.view()).toEqual({ drawn: [{ id: 'worker-1', preview: false }, { id: 'worker-2', preview: false }], refused: [] });
    expect(assemblyPlacementNotices(useAppStore.getState())).not.toContain(lead);
    expect(draws.count).toBe(2);
    lifetime.dispose();
    layer.dispose();
  });

  it('断られたまま 3D の画面を閉じると、描けなかった作業員と知らせを残さない', () => {
    const lead = t('assembly.worker.refusal.gpuBudget').split('{count}')[0];
    openWorkers();
    const { layer, lifetime } = attachFull();
    expect(useAppStore.getState().workerFigureRefusals).toEqual(REFUSED);
    lifetime.dispose();
    expect(useAppStore.getState().workerFigureRefusals).toEqual([]);
    expect(assemblyPlacementNotices(useAppStore.getState())).not.toContain(lead);
    layer.dispose();
  });
});
