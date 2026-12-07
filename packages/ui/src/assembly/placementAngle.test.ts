/**
 * 置く前に回す角度を数で入れる欄(R-03): 開く(最後に回した軸か Z の 0°)・式で予告・読めない式・360° の倍・決める・やめる・回せない時と、
 * 欄の描画。欄が開いている事は途中の回し(pending)が在る事と同じ(placementAngle.ts)。どの操作も文書と元に戻すの段は変えない。
 */
import { createAssemblyDocument, EMPTY_PART_LIBRARY } from '@pointercad/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { t } from '../i18n/t.js';
import { placementRotationOf } from '../store/componentPickActions.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { renderCurrentStore } from '../store/testing/renderCurrentStore.testSupport.js';
import { useAppStore } from '../store/useAppStore.js';
import { standardPlacedTarget } from './catalogSearch.js';
import { PlacementAngleEntry } from './PlacementAngleEntry.js';
import { closePlacementAngleEntry, commitPlacementAngle, openPlacementAngleEntry, previewPlacementAngle } from './placementAngle.js';
import { DEFAULT_STANDARD_PART_PICKER } from './standardPartPicker.js';

beforeEach(resetTestStore);

const state = () => useAppStore.getState();
const rotation = () => placementRotationOf(state());

/** 組立を開き、規格部品の窓を開いて、六角ボルトを点で置く頼みを開く。 */
function openPointPick(): void {
  state().openAssembly(createAssemblyDocument('組立'), EMPTY_PART_LIBRARY);
  useAppStore.setState({ standardPartPickerOpen: true });
  const { choiceKey, lengthSource, dimensionSeries, threadSeries } = DEFAULT_STANDARD_PART_PICKER;
  state().toggleComponentPick('placementPoint', [], { kind: 'standardPart', category: 'hexBolt', choiceKey, lengthSource,
    dimensionSeries, threadSeries, accessory: undefined,
    recent: standardPlacedTarget('hexBolt', choiceKey, dimensionSeries, { material: 'SS400', shape: null }, lengthSource) });
}

describe('置く前に回す角度を数で入れる欄(R-03)', () => {
  it('回せる頼みが無い時は開かず、今の回しは null', () => {
    expect(openPlacementAngleEntry()).toBe(false);
    state().openAssembly(createAssemblyDocument('組立'), EMPTY_PART_LIBRARY);
    expect(openPlacementAngleEntry()).toBe(false);
    expect(rotation()).toBeNull();
    expect(state().assemblyComponentPick).toBeNull();
  });

  it('開くと最後に回した軸(無ければ Z)のまわりの 0° を途中の回しにし、開いている時に開いても何も変えない', () => {
    openPointPick();
    expect(rotation()).toEqual({ turns: [], pending: null });
    expect(openPlacementAngleEntry()).toBe(true);
    expect(rotation()).toEqual({ turns: [], pending: { axis: 2, angleDeg: 0 } });
    const opened = state().assemblyComponentPick;
    expect(openPlacementAngleEntry()).toBe(true);
    expect(state().assemblyComponentPick).toBe(opened);
    closePlacementAngleEntry();
    expect(state().turnPlacement({ axis: 1, angleDeg: 90 })).toBe(true);
    expect(openPlacementAngleEntry()).toBe(true);
    expect(rotation()).toEqual({ turns: [{ axis: 1, angleDeg: 90 }], pending: { axis: 1, angleDeg: 0 } });
  });

  it('打つたびに式を読んで途中の回しを置き換え、読めない式は 0° にして理由を返す。空は理由なし', () => {
    openPointPick();
    const before = state();
    expect(openPlacementAngleEntry()).toBe(true);
    expect(previewPlacementAngle(0, '15*2')).toBeNull();
    expect(rotation()?.pending).toEqual({ axis: 0, angleDeg: 30 });
    expect(previewPlacementAngle(1, '1 +')).toBe('expression');
    expect(rotation()?.pending).toEqual({ axis: 1, angleDeg: 0 });
    expect(previewPlacementAngle(2, '-45')).toBeNull();
    expect(rotation()?.pending).toEqual({ axis: 2, angleDeg: -45 });
    expect(previewPlacementAngle(2, '  ')).toBeNull();
    expect(rotation()?.pending).toEqual({ axis: 2, angleDeg: 0 });
    expect(state().assembly).toBe(before.assembly);
    expect(state().assemblyUndoStack).toBe(before.assemblyUndoStack);
  });

  it('決めると途中の回しを並びの後ろへ足して閉じ、空・読めない式・360° の倍は断って開いたまま。やめると決めた回しと頼みは残る', () => {
    openPointPick();
    expect(openPlacementAngleEntry()).toBe(true);
    expect(commitPlacementAngle(2, '')).toBe('expression');
    expect(commitPlacementAngle(2, '1 +')).toBe('expression');
    expect(rotation()?.pending).toEqual({ axis: 2, angleDeg: 0 });
    expect(commitPlacementAngle(2, '360')).toBe('noChange');
    expect(rotation()).toEqual({ turns: [], pending: { axis: 2, angleDeg: 360 } });
    expect(commitPlacementAngle(0, '90/2')).toBeNull();
    expect(rotation()).toEqual({ turns: [{ axis: 0, angleDeg: 45 }], pending: null });
    expect(openPlacementAngleEntry()).toBe(true);
    expect(rotation()?.pending).toEqual({ axis: 0, angleDeg: 0 });
    closePlacementAngleEntry();
    expect(rotation()).toEqual({ turns: [{ axis: 0, angleDeg: 45 }], pending: null });
    expect(state().assemblyComponentPick).not.toBeNull();
    expect(state().assembly?.components).toHaveLength(0);
  });

  it('欄は途中の回しが在る間だけ出し、題・軸・角度・回す・やめるの説明と使い方の文を持ち、aria-modal を持たない', () => {
    openPointPick();
    expect(renderCurrentStore(PlacementAngleEntry)).toBe('');
    expect(state().turnPlacement({ axis: 1, angleDeg: 90 })).toBe(true);
    expect(openPlacementAngleEntry()).toBe(true);
    const markup = renderCurrentStore(PlacementAngleEntry);
    expect(markup).toContain('role="dialog"');
    expect(markup).not.toContain('aria-modal');
    expect(markup).toContain(`aria-label="${t('assembly.placeAngle.title')}"`);
    for (const key of ['assembly.placeAngle.axisGuide', 'assembly.placeAngle.angleGuide', 'assembly.placeAngle.commitGuide',
      'assembly.placeAngle.cancelGuide'] as const) {
      expect(markup).toContain(`title="${t(key)}"`);
    }
    expect(markup).toContain(t('assembly.placeAngle.hint'));
    // 軸の初めは開いた時の途中の回しの軸(最後に回した Y)。
    expect(markup).toContain('<option value="1" selected="">');
    closePlacementAngleEntry();
    expect(renderCurrentStore(PlacementAngleEntry)).toBe('');
  });
});
