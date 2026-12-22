/*
 * 選ぶ窓・押した点・締結の道具が置くねじの 4 種の形の表し方(X-15e)。置く時の設定(placementThreadRepresentation)を読み、実際の形の
 * 時だけ保存の元に欄を書く。ほかの種類と、設定を渡さない呼び手は今までの保存の形のまま。
 */
import {
  createAssemblyDocument, DEFAULT_COMPONENT_PLACEMENT, EMPTY_PART_LIBRARY, type AssemblyDocument, type SubShapeRef,
} from '@pointercad/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { standardPartPlacement } from './PlacePointButton.js';
import { commitStandardPartChoice, DEFAULT_STANDARD_PART_PICKER, standardPartChoices } from './standardPartPicker.js';

beforeEach(resetTestStore);

function setPlacementThread(value: 'modeled' | 'simplified'): void {
  const state = useAppStore.getState();
  state.setDisplaySettings({ ...state.displaySettings, placementThreadRepresentation: value });
}

const { choiceKey, lengthSource, dimensionSeries, threadSeries } = DEFAULT_STANDARD_PART_PICKER;

function boltOptions(representation?: 'modeled' | 'simplified'): Readonly<Record<string, string>> | null {
  const committed = commitStandardPartChoice('hexBolt', choiceKey, lengthSource, dimensionSeries, threadSeries, representation);
  return committed.ok ? committed.value.source.options : null;
}

describe('置く時の形の表し方', () => {
  it('選んだ物の元: ねじの 4 種の実際の形だけ欄を書き、省いた形と指定なしは同じ元', () => {
    const plain = boltOptions();
    expect(plain).not.toBeNull();
    expect(boltOptions('simplified')).toEqual(plain);
    expect(boltOptions('modeled')).toEqual({ ...plain, representation: 'modeled' });
    const bearing = standardPartChoices('deepGrooveBallBearing')[0];
    if (bearing === undefined) throw new Error('fixture');
    const withSetting = commitStandardPartChoice('deepGrooveBallBearing', bearing.key, '', 'annexJA', 'coarse', 'modeled');
    const without = commitStandardPartChoice('deepGrooveBallBearing', bearing.key, '', 'annexJA', 'coarse');
    expect(withSetting).toEqual(without);
  });

  it('押した点に置く: 頼んだ時の設定で置き、頼みの間に設定を替えても置く物は替わらない', () => {
    useAppStore.getState().openAssembly(createAssemblyDocument('組立'), EMPTY_PART_LIBRARY);
    useAppStore.setState({ standardPartPickerOpen: true });
    setPlacementThread('modeled');
    const built = standardPartPlacement('hexBolt', choiceKey, lengthSource, dimensionSeries, threadSeries, { material: 'unspecified', shape: null });
    if (!built.ok) throw new Error('fixture');
    expect(built.value).toMatchObject({ kind: 'standardPart', representation: 'modeled' });
    useAppStore.getState().toggleComponentPick('placementPoint', [], built.value);
    setPlacementThread('simplified');
    expect(useAppStore.getState().answerComponentPickPoint([0, 0, 0])).toBe(true);
    const placed = useAppStore.getState().assembly?.components.map(({ source }) => source)
      .find((source) => source.kind === 'standardPart' && source.catalog === 'hexBolt');
    expect(placed?.kind === 'standardPart' ? placed.options.representation : null).toBe('modeled');
  });

  it('締結の道具の打ちかけは開いた時の設定を持つ', () => {
    useAppStore.getState().openAssembly(createAssemblyDocument('締結'), EMPTY_PART_LIBRARY);
    setPlacementThread('simplified');
    expect(useAppStore.getState().beginBoltedJoint([])).toBe(true);
    expect(useAppStore.getState().assemblyBoltedJointDraft?.representation).toBe('simplified');
    useAppStore.getState().cancelBoltedJoint();
    setPlacementThread('modeled');
    expect(useAppStore.getState().beginBoltedJoint([])).toBe(true);
    expect(useAppStore.getState().assemblyBoltedJointDraft?.representation).toBe('modeled');
  });

  it('締結を直す打ちかけも開いた時の設定を持つ(前に在った部品の表し方は確定の時に戻す。withKeptFastenerRepresentations)', () => {
    const committed = commitStandardPartChoice('hexBolt', choiceKey, lengthSource, dimensionSeries, threadSeries, 'modeled');
    if (!committed.ok) throw new Error('fixture');
    const face: SubShapeRef = { bodyFeatureId: 'solid-1', index: 0,
      fingerprint: { kind: 'face', surfaceKind: 'plane', area: 100, position: [5, 5, 0], axis: [0, 0, 1], radius: null } };
    const pick = (componentId: string) => ({ componentId, holeFeatureId: 'hole-1', holeFace: face, matingFace: face });
    const document: AssemblyDocument = { ...createAssemblyDocument('締結'),
      components: [{ id: 'bolt-1', name: 'bolt-1', source: committed.value.source, placement: DEFAULT_COMPONENT_PLACEMENT, fixed: false,
        visible: true, suppressed: false }],
      boltedJoints: [{ id: 'bolted-1', first: pick('plate-a'), second: pick('plate-b'), componentIds: ['bolt-1'],
        choices: { dimensionSeries: 'annexJA', headWashers: [], nutWashers: [] } }] };
    useAppStore.getState().openAssembly(document, EMPTY_PART_LIBRARY);
    setPlacementThread('simplified');
    expect(useAppStore.getState().beginBoltedJoint(['bolt-1'])).toBe(true);
    expect(useAppStore.getState().assemblyBoltedJointDraft?.representation).toBe('simplified');
  });

  it('継手(締結部品の自動判別)で新しく留める打ちかけも開いた時の設定を持ち、開いた後に設定を替えても替わらない', () => {
    useAppStore.getState().openAssembly(createAssemblyDocument('継手'), EMPTY_PART_LIBRARY);
    for (const setting of ['simplified', 'modeled'] as const) {
      setPlacementThread(setting);
      expect(useAppStore.getState().beginJointBracket(['joint-1'])).toBe(true);
      setPlacementThread(setting === 'modeled' ? 'simplified' : 'modeled');
      expect(useAppStore.getState().assemblyJointBracketDraft?.choices.representation).toBe(setting);
    }
  });
});
