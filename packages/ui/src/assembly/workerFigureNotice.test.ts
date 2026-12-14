import { createAssemblyDocument } from '@pointercad/model';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { t } from '../i18n/t.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { assemblyPlacementNotices } from './assemblyPlacementNotices.js';

beforeEach(() => { resetTestStore(); useAppStore.getState().openAssembly(createAssemblyDocument('組立')); });
afterEach(() => { resetTestStore(); });

describe('表示の予算で描けなかった作業員の知らせ(X-12)', () => {
  it('描けなかった人数を組立の状態の行へ出し、描けたら消す', () => {
    const message = t('assembly.worker.refusal.gpuBudget'), lead = message.split('{count}')[0];
    expect(useAppStore.getState().workerFigureRefusals).toEqual([]);
    expect(assemblyPlacementNotices(useAppStore.getState())).not.toContain(lead);
    useAppStore.setState({ workerFigureRefusals: [{ id: 'worker-1', reason: 'gpuBudget' }, { id: 'worker-2', reason: 'gpuBudget' }] });
    expect(assemblyPlacementNotices(useAppStore.getState()).split(message.replace('{count}', '2'))).toHaveLength(2);
    useAppStore.setState({ workerFigureRefusals: [] });
    expect(assemblyPlacementNotices(useAppStore.getState())).not.toContain(lead);
  });
});
