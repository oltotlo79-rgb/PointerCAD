/**
 * 部品を 3D の画面で押して欄へ入れる頼み(配置の補助 P-A の残り): 頼む道具が開いている時だけ頼め、候補の部品は欄へ入れて閉じ、
 * 候補でない部品は印を立てて開いたままにし、道具を閉じると頼みも閉じる事。3D の画面の押下からの流れは attachAssemblyInteraction.test.ts。
 * 置く前の回し(R-01)と、規格部品以外の置き方の回し(R-05)も、ここで確かめる。
 */
import {
  addComponent, createAssemblyDocument, createComponentFor, createEmptyPartDocument, DEFAULT_APPEARANCE, DEFAULT_COMPONENT_PLACEMENT,
  EMPTY_PART_LIBRARY, emptyEmbeddedPartAttachments, PRODUCT_CATALOG_REGISTRY, resolveAssembly, resolvePart, type SolidBody,
} from '@pointercad/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { standardPlacedTarget } from '../assembly/catalogSearch.js';
import { createDimensionMoveDraft } from '../assembly/dimensionMoveDraft.js';
import { resolveVerifiedCatalogPlacement } from '../assembly/measuredSpringPlacement.js';
import { placementSourceFor } from '../assembly/placementGhost.js';
import type { PlacementPreviewGeometry } from '../assembly/placementPreviewGeometry.js';
import type { AssemblyReplacementRunner } from '../assembly/replaceCommands.js';
import { DEFAULT_STANDARD_PART_PICKER } from '../assembly/standardPartPicker.js';
import { createAssemblyInitialState } from './assemblySlice.js';
import { activeComponentPick, awaitsPlacementShape, canTurnPlacement, componentPickAccepts, type ComponentPickSlice } from './componentPickActions.js';
import { resetTestStore } from './testing/createTestStore.js';
import { useAppStore } from './useAppStore.js';

beforeEach(resetTestStore);

/** 寸法で動かすの打ちかけを開いた状態(部品 comp-b を動かす。基準は原点の面)。 */
function openDimensionMove(): void {
  useAppStore.setState({ assemblyDimensionMoveDraft: createDimensionMoveDraft(useAppStore.getState().activeDocumentId, 'comp-b') });
}

describe('部品を押して欄へ入れる頼み', () => {
  it('初めは頼みが無く、押した部品を渡しても何もしない。頼む道具が開いていない時は頼まない', () => {
    expect(createAssemblyInitialState().assemblyComponentPick).toBeNull();
    expect(useAppStore.getState().answerComponentPick('comp-a')).toBe(false);
    useAppStore.getState().toggleComponentPick('dimensionMoveReference', ['comp-a']);
    expect(useAppStore.getState().assemblyComponentPick).toBeNull();
  });

  it('候補の部品は寸法で動かすの基準へ入れて頼みを閉じる。釦の押し直しと候補が空の時は頼みを閉じる', () => {
    openDimensionMove();
    useAppStore.getState().toggleComponentPick('dimensionMoveReference', ['comp-a', 'comp-c']);
    expect(useAppStore.getState().assemblyComponentPick).toEqual({ documentId: useAppStore.getState().activeDocumentId,
      purpose: 'dimensionMoveReference', candidates: ['comp-a', 'comp-c'], placement: null, notice: null });
    expect(useAppStore.getState().answerComponentPick('comp-c')).toBe(true);
    expect(useAppStore.getState().assemblyComponentPick).toBeNull();
    expect(useAppStore.getState().assemblyDimensionMoveDraft?.reference).toBe('comp-c');
    useAppStore.getState().toggleComponentPick('dimensionMoveReference', ['comp-a']);
    useAppStore.getState().toggleComponentPick('dimensionMoveReference', ['comp-a']);
    expect(useAppStore.getState().assemblyComponentPick).toBeNull();
    useAppStore.getState().toggleComponentPick('dimensionMoveReference', []);
    expect(useAppStore.getState().assemblyComponentPick).toBeNull();
  });

  it('候補でない部品(動かす部品・同じ組)は印を立てて断り、欄を変えず頼みを開いたままにする', () => {
    openDimensionMove();
    useAppStore.getState().toggleComponentPick('dimensionMoveReference', ['comp-a']);
    expect(useAppStore.getState().answerComponentPick('comp-b')).toBe(false);
    expect(useAppStore.getState().assemblyComponentPick?.notice).toBe('notCandidate');
    expect(useAppStore.getState().assemblyDimensionMoveDraft?.reference).toBe('origin');
    expect(useAppStore.getState().answerComponentPick('comp-a')).toBe(true);
    expect(useAppStore.getState().assemblyDimensionMoveDraft?.reference).toBe('comp-a');
  });

  it('道具を閉じると頼みも閉じ、閉じた道具・別の文書の頼みは無いものとして扱う', () => {
    openDimensionMove();
    useAppStore.getState().toggleComponentPick('dimensionMoveReference', ['comp-a']);
    useAppStore.getState().cancelDimensionMove();
    expect(useAppStore.getState().assemblyComponentPick).toBeNull();
    // ほかの道具が寸法で動かすを閉じた(頼みの欄は残った)。
    openDimensionMove();
    useAppStore.getState().toggleComponentPick('dimensionMoveReference', ['comp-a']);
    useAppStore.setState({ assemblyDimensionMoveDraft: null });
    expect(activeComponentPick(useAppStore.getState())).toBeNull();
    expect(useAppStore.getState().answerComponentPick('comp-a')).toBe(false);
    // 別の文書へ移った。
    resetTestStore();
    openDimensionMove();
    useAppStore.getState().toggleComponentPick('dimensionMoveReference', ['comp-a']);
    expect(activeComponentPick(useAppStore.getState())).not.toBeNull();
    useAppStore.setState({ activeDocumentId: 'another-document' });
    expect(activeComponentPick(useAppStore.getState())).toBeNull();
  });

  it('向き(面・辺を受ける頼み)は斜め(成分で)の時だけ頼め、軸へ戻すと無いものになる。向きの取れない物は印を立てて残す', () => {
    openDimensionMove();
    useAppStore.getState().toggleComponentPick('dimensionMoveDirection', []);
    expect(useAppStore.getState().assemblyComponentPick).toBeNull();
    useAppStore.getState().updateDimensionMoveDraft({ direction: 'vector' });
    useAppStore.getState().toggleComponentPick('dimensionMoveDirection', []);
    expect(componentPickAccepts(useAppStore.getState())).toBe('faceOrEdge');
    // 部品を渡しても、面・辺を受ける頼みは受けない。面・辺が拾えなかった(null)時も断りの印。
    expect(useAppStore.getState().answerComponentPick('comp-a')).toBe(false);
    expect(useAppStore.getState().answerComponentPickTarget(null)).toBe(false);
    expect(useAppStore.getState().assemblyComponentPick?.notice).toBe('notDirection');
    expect(useAppStore.getState().assemblyDimensionMoveDraft?.vector).toEqual(['1', '0', '0']);
    useAppStore.getState().updateDimensionMoveDraft({ direction: 1 });
    expect(activeComponentPick(useAppStore.getState())).toBeNull();
    expect(componentPickAccepts(useAppStore.getState())).toBeNull();
    // 寸法で動かすを閉じると、どちらの頼みも閉じる。
    useAppStore.getState().updateDimensionMoveDraft({ direction: 'vector' });
    useAppStore.getState().cancelDimensionMove();
    expect(useAppStore.getState().assemblyComponentPick).toBeNull();
  });

  it('置く点(G1): 選ぶ窓が開いている時だけ頼め、押した点に部品の原点が来るように置いて頼みを閉じる。置く物が無い時は頼まない', () => {
    useAppStore.getState().openAssembly(createAssemblyDocument('組立'), EMPTY_PART_LIBRARY);
    const { category, choiceKey, dimensionSeries, threadSeries } = DEFAULT_STANDARD_PART_PICKER;
    const lengthSource = '2*23';
    const bolt = { kind: 'standardPart' as const, category: 'hexBolt' as const, choiceKey, lengthSource, dimensionSeries, threadSeries,
      accessory: undefined, recent: standardPlacedTarget('hexBolt', choiceKey, dimensionSeries, { material: 'SS400', shape: null }, lengthSource) };
    expect(category).toBe('hexBolt');
    useAppStore.getState().toggleComponentPick('placementPoint', [], bolt);
    expect(useAppStore.getState().assemblyComponentPick).toBeNull();
    useAppStore.setState({ standardPartPickerOpen: true });
    useAppStore.getState().toggleComponentPick('placementPoint', []);
    expect(useAppStore.getState().assemblyComponentPick).toBeNull();
    useAppStore.getState().toggleComponentPick('placementPoint', [], bolt);
    expect(componentPickAccepts(useAppStore.getState())).toBe('point');
    expect(useAppStore.getState().answerComponentPickPoint([20, -40, 0])).toBe(true);
    expect(useAppStore.getState().assemblyComponentPick).toBeNull();
    const placed = useAppStore.getState().assembly?.components ?? [];
    expect(placed).toHaveLength(1);
    expect(placed[0]?.source).toMatchObject({ kind: 'standardPart', catalog: 'hexBolt', options: { length: lengthSource } });
    expect(placed[0]?.placement.position.map((value) => value.value)).toEqual([20, -40, 0]);
    expect(useAppStore.getState().standardPartPickerOpen).toBe(true);
  });

  it('置く点(G1): 置けない指定は印を立てて頼みを残す。部品のファイルは押した点の座標を X・Y・Z の欄へ入れる(確定は今の釦)', () => {
    useAppStore.getState().openAssembly(createAssemblyDocument('組立'), EMPTY_PART_LIBRARY);
    useAppStore.setState({ standardPartPickerOpen: true });
    const { choiceKey, dimensionSeries, threadSeries } = DEFAULT_STANDARD_PART_PICKER;
    const broken = { kind: 'standardPart' as const, category: 'hexBolt' as const, choiceKey: '表に無い呼び', lengthSource: '30', dimensionSeries,
      threadSeries, accessory: undefined, recent: standardPlacedTarget('hexBolt', choiceKey, dimensionSeries, { material: 'SS400', shape: null }, '30') };
    useAppStore.getState().toggleComponentPick('placementPoint', [], broken);
    expect(useAppStore.getState().answerComponentPickPoint([0, 0, 0])).toBe(false);
    expect(useAppStore.getState().assemblyComponentPick?.notice).toBe('notPlaced');
    expect(useAppStore.getState().assembly?.components).toHaveLength(0);
    useAppStore.getState().cancelComponentPick();
    useAppStore.setState({ standardPartPickerOpen: false, assemblyPlacement: { kind: 'ready', requestId: 'request-1',
      documentId: useAppStore.getState().activeDocumentId, fileName: '箱.pcad', document: createEmptyPartDocument(),
      attachments: emptyEmbeddedPartAttachments(), sources: ['幅', '0', '0'] } });
    useAppStore.getState().toggleComponentPick('placementPoint', [], { kind: 'partFile' });
    expect(useAppStore.getState().answerComponentPickPoint([12.5, -3, 0])).toBe(true);
    expect(useAppStore.getState().assemblyPlacement).toMatchObject({ kind: 'ready', sources: ['12.5', '-3', '0'] });
    expect(useAppStore.getState().assembly?.components).toHaveLength(0);
  });
});

/*
 * 置く前の回し(R-01): 点で置く頼みの中に回しを持ち、置く時にその向きで置く。回しを変えても文書と元に戻すの段は変わらず、
 * 頼みと一緒に消える。期待の向きは手で解いた値(世界の軸 a のまわりに θ は (a·sin(θ/2), cos(θ/2))。後の回しを左から掛ける)。
 */
describe('置く前の回し(R-01)', () => {
  const HALF = Math.SQRT1_2;
  const { choiceKey, dimensionSeries, threadSeries } = DEFAULT_STANDARD_PART_PICKER;
  const recent = standardPlacedTarget('hexBolt', choiceKey, dimensionSeries, { material: 'SS400', shape: null }, '30');
  const bolt = { kind: 'standardPart' as const, category: 'hexBolt' as const, choiceKey, lengthSource: '30', dimensionSeries, threadSeries,
    accessory: undefined, recent };
  const state = () => useAppStore.getState();

  /** 組立を開き、選ぶ窓を開いて、置く物を点で置く頼みを開く。 */
  function openPointPick(placement: NonNullable<ComponentPickSlice['assemblyComponentPick']>['placement'] = bolt): void {
    state().openAssembly(createAssemblyDocument('組立'), EMPTY_PART_LIBRARY);
    useAppStore.setState({ standardPartPickerOpen: true });
    state().toggleComponentPick('placementPoint', [], placement);
  }

  /** 最後に置いた部品の向き。 */
  const placedRotation = (): readonly number[] => state().assembly?.components.at(-1)?.placement.rotation ?? [];

  function expectClose(actual: readonly number[], expected: readonly number[]): void {
    expect(actual).toHaveLength(expected.length);
    expected.forEach((value, index) => { expect(actual[index]).toBeCloseTo(value, 12); });
  }

  it('回しは頼みの中だけを変え(文書と元に戻すの段は変えない)、押した点にその向きで置いて頼みを閉じる', () => {
    openPointPick();
    const before = state();
    expect(before.turnPlacement({ axis: 0, angleDeg: 90 })).toBe(true);
    expect(state().assemblyComponentPick?.placementRotation).toEqual({ turns: [{ axis: 0, angleDeg: 90 }], pending: null });
    expect(state().assembly).toBe(before.assembly);
    expect(state().assemblyUndoStack).toBe(before.assemblyUndoStack);
    expect(state().answerComponentPickPoint([20, -40, 0])).toBe(true);
    expect(state().assembly?.components[0]?.placement.position.map((value) => value.value)).toEqual([20, -40, 0]);
    expectClose(placedRotation(), [HALF, 0, 0, HALF]);
    expect(state().assemblyComponentPick).toBeNull();
  });

  it('数で打っている途中の回しも置く向きに入る。決める・1 つ戻す・全部外すも頼みの中だけを変える', () => {
    openPointPick();
    expect(state().previewPlacementTurn({ axis: 2, angleDeg: 90 })).toBe(true);
    expect(state().commitPlacementTurn()).toBe(true);
    expect(state().turnPlacement({ axis: 0, angleDeg: 90 })).toBe(true);
    expect(state().undoPlacementTurn()).toBe(true);
    expect(state().assemblyComponentPick?.placementRotation).toEqual({ turns: [{ axis: 2, angleDeg: 90 }], pending: null });
    expect(state().turnPlacement({ axis: 0, angleDeg: 45 })).toBe(true);
    expect(state().resetPlacementTurns()).toBe(true);
    expect(state().assemblyComponentPick?.placementRotation).toEqual({ turns: [], pending: null });
    expect(state().turnPlacement({ axis: 2, angleDeg: 90 })).toBe(true);
    expect(state().previewPlacementTurn({ axis: 1, angleDeg: 90 })).toBe(true);
    expect(state().assembly?.components).toHaveLength(0);
    // Z 90° の後に Y 90°(途中の回し): 部品の X → 世界の Y、部品の Y → 世界の Z(軸 (1, 1, 1) のまわりの 120°)。
    expect(state().answerComponentPickPoint([0, 0, 0])).toBe(true);
    expectClose(placedRotation(), [0.5, 0.5, 0.5, 0.5]);
  });

  it('Esc(頼みを閉じる)で回しも消え、開き直すと回さずに置く。置けなかった時は回しが残る', () => {
    openPointPick();
    expect(state().turnPlacement({ axis: 0, angleDeg: 90 })).toBe(true);
    state().cancelComponentPick();
    expect(state().assemblyComponentPick).toBeNull();
    state().toggleComponentPick('placementPoint', [], bolt);
    expect(state().assemblyComponentPick?.placementRotation).toBeUndefined();
    expect(state().answerComponentPickPoint([0, 0, 0])).toBe(true);
    expect(placedRotation()).toEqual([0, 0, 0, 1]);
    openPointPick({ ...bolt, choiceKey: '表に無い呼び' });
    expect(state().turnPlacement({ axis: 1, angleDeg: 90 })).toBe(true);
    expect(state().answerComponentPickPoint([0, 0, 0])).toBe(false);
    expect(state().assemblyComponentPick).toMatchObject({ notice: 'notPlaced',
      placementRotation: { turns: [{ axis: 1, angleDeg: 90 }], pending: null } });
  });

  it('回せない時は false で頼みを変えない: 頼みが無い・一回り・戻す物や決める物が無い', () => {
    state().openAssembly(createAssemblyDocument('組立'), EMPTY_PART_LIBRARY);
    expect(state().turnPlacement({ axis: 0, angleDeg: 90 })).toBe(false);
    openPointPick();
    const pick = state().assemblyComponentPick;
    expect(state().turnPlacement({ axis: 1, angleDeg: 360 })).toBe(false);
    expect(state().turnPlacement({ axis: 1, angleDeg: Number.NaN })).toBe(false);
    expect(state().commitPlacementTurn()).toBe(false);
    expect(state().previewPlacementTurn(null)).toBe(false);
    expect(state().undoPlacementTurn()).toBe(false);
    expect(state().resetPlacementTurns()).toBe(false);
    expect(state().assemblyComponentPick).toBe(pick);
  });

  it('回せる頼みがあるか(R-02 のキーと案内が使う)は、点で置く頼みが開いている間だけ true(置く物の種類によらない。R-05)', () => {
    state().openAssembly(createAssemblyDocument('組立'), EMPTY_PART_LIBRARY);
    expect(canTurnPlacement(state())).toBe(false);
    openPointPick();
    expect(canTurnPlacement(state())).toBe(true);
    useAppStore.setState({ standardPartPickerOpen: false });
    expect(canTurnPlacement(state())).toBe(false);
    useAppStore.setState({ standardPartPickerOpen: true });
    expect(canTurnPlacement(state())).toBe(true);
    state().cancelComponentPick();
    expect(canTurnPlacement(state())).toBe(false);
    useAppStore.setState({ standardPartPickerOpen: false, assemblyPlacement: { kind: 'ready', requestId: 'request-1',
      documentId: state().activeDocumentId, fileName: '箱.pcad', document: createEmptyPartDocument(),
      attachments: emptyEmbeddedPartAttachments(), sources: ['0', '0', '0'] } });
    state().toggleComponentPick('placementPoint', [], { kind: 'partFile' });
    expect(state().assemblyComponentPick).not.toBeNull();
    expect(canTurnPlacement(state())).toBe(true);
    // 部品を置く窓を閉じると、頼みは無いものになり回せない。
    useAppStore.setState({ assemblyPlacement: null });
    expect(canTurnPlacement(state())).toBe(false);
  });

  it('族の行も、置く前の回しの向きで置く', async () => {
    await PRODUCT_CATALOG_REGISTRY.ensure(['o-ring-p']);
    openPointPick({ kind: 'catalogItem', familyId: 'o-ring-p', itemKey: 'P22.4', values: {}, accessory: undefined, recent });
    expect(state().turnPlacement({ axis: 1, angleDeg: -90 })).toBe(true);
    expect(state().answerComponentPickPoint([0, 0, 5])).toBe(true);
    expect(state().assembly?.components).toHaveLength(1);
    expectClose(placedRotation(), [0, -HALF, 0, HALF]);
  });
});

/*
 * 規格部品以外の置き方の回し(R-05): 部品のファイル(と組立の中で作る空の部品。同じ置く窓)は、押した時に欄と一緒に回しを置く窓の
 * 状態へ移し、押し直すとそこから続けて回せる(確定の向きは placeComponentActions.test.ts)。複写は、右の欄にその部品の節が出ている間
 * だけ頼め、選択が替わると頼みを店から消す。元の向きに回しを重ねた向きで押した点に同じ部品を足す。期待の向きは手で解いた値。
 */
describe('規格部品以外の置き方の回し(R-05)', () => {
  const HALF = Math.SQRT1_2;
  const state = () => useAppStore.getState();
  const partFile = { kind: 'partFile' as const };

  function expectClose(actual: readonly number[], expected: readonly number[]): void {
    expect(actual).toHaveLength(expected.length);
    expected.forEach((value, index) => { expect(actual[index]).toBeCloseTo(value, 12); });
  }

  /** 組立を開き、部品のファイルの置く窓(欄は 0)を開く。 */
  function openPlacement(): void {
    state().openAssembly(createAssemblyDocument('組立'), EMPTY_PART_LIBRARY);
    useAppStore.setState({ assemblyPlacement: { kind: 'ready', requestId: 'request-1', documentId: state().activeDocumentId,
      fileName: '箱.pcad', document: createEmptyPartDocument(), attachments: emptyEmbeddedPartAttachments(), sources: ['0', '0', '0'] } });
  }

  /** 置く窓に移した回し(窓が無い・欄を受けない時は undefined)。 */
  const movedRotation = () => {
    const placement = state().assemblyPlacement;
    return placement?.kind === 'ready' ? placement.placementRotation : undefined;
  };

  it('部品のファイル: 回して押すと欄と、途中の回しを決めた形の回しが置く窓へ移る。押し直すとその回しから続けて回せる', () => {
    openPlacement();
    state().toggleComponentPick('placementPoint', [], partFile);
    expect(state().assemblyComponentPick?.placementRotation).toBeUndefined();
    expect(state().turnPlacement({ axis: 0, angleDeg: 90 })).toBe(true);
    expect(state().previewPlacementTurn({ axis: 2, angleDeg: -90 })).toBe(true);
    expect(state().answerComponentPickPoint([12.5, -3, 0])).toBe(true);
    expect(state().assemblyComponentPick).toBeNull();
    expect(state().assemblyPlacement).toMatchObject({ kind: 'ready', sources: ['12.5', '-3', '0'] });
    const moved = { turns: [{ axis: 0, angleDeg: 90 }, { axis: 2, angleDeg: -90 }], pending: null };
    expect(movedRotation()).toEqual(moved);
    expect(state().assembly?.components).toHaveLength(0);
    state().toggleComponentPick('placementPoint', [], partFile);
    expect(state().assemblyComponentPick?.placementRotation).toEqual(moved);
    expect(state().undoPlacementTurn()).toBe(true);
    expect(state().answerComponentPickPoint([0, 0, 0])).toBe(true);
    expect(movedRotation()).toEqual({ turns: [{ axis: 0, angleDeg: 90 }], pending: null });
  });

  it('部品のファイル: 回していない頼みは窓へ回しを足さない。途中の回しが一回りの時は捨てて移す', () => {
    openPlacement();
    state().toggleComponentPick('placementPoint', [], partFile);
    expect(state().answerComponentPickPoint([1, 2, 3])).toBe(true);
    expect(movedRotation()).toBeUndefined();
    state().toggleComponentPick('placementPoint', [], partFile);
    expect(state().turnPlacement({ axis: 1, angleDeg: 90 })).toBe(true);
    expect(state().previewPlacementTurn({ axis: 0, angleDeg: 360 })).toBe(true);
    expect(state().answerComponentPickPoint([1, 2, 3])).toBe(true);
    expect(movedRotation()).toEqual({ turns: [{ axis: 1, angleDeg: 90 }], pending: null });
  });

  /** 部品 2 つ(2 つ目は Z 90° の向きで、外観と材質を持つ)の組立を開いて表示を置き、2 つ目を選ぶ。2 つ目の id を返す。 */
  function openTwoParts(): string {
    let document = createAssemblyDocument('組立');
    document = addComponent(document, createComponentFor(document, { kind: 'part', partRef: 'part-1' }));
    const created = createComponentFor(document, { kind: 'part', partRef: 'part-1' },
      { placement: { ...DEFAULT_COMPONENT_PLACEMENT, rotation: [0, 0, HALF, HALF] } });
    const second = { ...created, appearance: { ...DEFAULT_APPEARANCE, color: '#336699' }, materialId: 'steel-ss400' };
    document = addComponent(document, second);
    state().openAssembly(document);
    useAppStore.setState({ assemblyView: { sourceDocument: document, resolved: resolveAssembly(document), bodies: new Map(),
      appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() } });
    state().setSelection([second.id]);
    return second.id;
  }

  it('複写: 右の欄にその部品の節が出ていて、選ぶ窓も置く窓も開いていない時だけ頼めて回せる。置く窓・表示が変わると無いものになる', () => {
    const id = openTwoParts();
    const copy = { kind: 'copy' as const, componentId: id };
    useAppStore.setState({ standardPartPickerOpen: true });
    state().toggleComponentPick('placementPoint', [], copy);
    expect(state().assemblyComponentPick).toBeNull();
    useAppStore.setState({ standardPartPickerOpen: false });
    state().toggleComponentPick('placementPoint', [], copy);
    expect(componentPickAccepts(state())).toBe('point');
    expect(canTurnPlacement(state())).toBe(true);
    useAppStore.setState({ assemblyPlacement: { kind: 'choosing', requestId: 'request-1', documentId: state().activeDocumentId } });
    expect(activeComponentPick(state())).toBeNull();
    expect(canTurnPlacement(state())).toBe(false);
    expect(state().answerComponentPickPoint([0, 0, 0])).toBe(false);
    useAppStore.setState({ assemblyPlacement: null, assemblyView: null });
    expect(activeComponentPick(state())).toBeNull();
    expect(state().assembly?.components).toHaveLength(2);
  });

  it('複写: 選択が替わると頼みを店から消し、元の部品を選び直しても生き返らない。同じ選択の選び直しと、置く途中の回し・角度の欄では消えない', () => {
    const id = openTwoParts();
    const copy = { kind: 'copy' as const, componentId: id };
    const turned = { turns: [{ axis: 0, angleDeg: 90 }, { axis: 2, angleDeg: 30 }], pending: null };
    state().toggleComponentPick('placementPoint', [], copy);
    // 置く途中のキー・右クリックの輪(turnPlacement)と角度の欄(previewPlacementTurn・commitPlacementTurn)は選択を変えない。
    expect(state().turnPlacement({ axis: 0, angleDeg: 90 })).toBe(true);
    expect(state().previewPlacementTurn({ axis: 2, angleDeg: 30 })).toBe(true);
    expect(state().commitPlacementTurn()).toBe(true);
    state().setSelection([id]);
    expect(activeComponentPick(state())?.placementRotation).toEqual(turned);
    // 別の部品を選ぶと消え、元の部品を選び直しても消えたまま(釦は押していない形、回しも無い)。
    state().setSelection(['component-1']);
    expect(state().assemblyComponentPick).toBeNull();
    state().setSelection([id]);
    expect(state().assemblyComponentPick).toBeNull();
    expect(canTurnPlacement(state())).toBe(false);
    // 1 つずつ足す選び方・選ぶ種類を替えて選択を空にする時も消す(部品を置く窓を開く時は placeComponentActions.test.ts)。
    state().toggleComponentPick('placementPoint', [], copy);
    state().toggleSelection('component-1');
    expect(state().assemblyComponentPick).toBeNull();
    state().setSelection([id]);
    state().toggleComponentPick('placementPoint', [], copy);
    state().setSelectionKind(state().selectionKind === 'face' ? 'edge' : 'face');
    expect(state().selection).toEqual([]);
    expect(state().assemblyComponentPick).toBeNull();
    expect(state().assembly?.components).toHaveLength(2);
  });

  it('強さの区画を開く時と閉じた選ぶ窓を開く時は、置く点の頼み(複写・前の窓の残り)を消し、閉じても生き返らない。開いている窓の頼みは残す', () => {
    const id = openTwoParts();
    const copy = { kind: 'copy' as const, componentId: id };
    state().toggleComponentPick('placementPoint', [], copy);
    expect(state().turnPlacement({ axis: 0, angleDeg: 90 })).toBe(true);
    state().toggleStrength();
    expect(state().assemblyComponentPick).toBeNull();
    state().toggleStrength();
    expect(activeComponentPick(state())).toBeNull();
    state().toggleComponentPick('placementPoint', [], copy);
    expect(state().openStandardPartPicker()).toBe(true);
    expect(state().assemblyComponentPick).toBeNull();
    // 頼みごと閉じない所(締結・溶接の道具など)で窓が閉じた後も、複写の頼みは生き返らない。
    useAppStore.setState({ standardPartPickerOpen: false });
    expect(activeComponentPick(state())).toBeNull();
    // 部品のファイルの窓が取り消しを通らずに閉じた残りも、選ぶ窓を開くと消える。
    openPlacement();
    state().toggleComponentPick('placementPoint', [], partFile);
    expect(state().turnPlacement({ axis: 1, angleDeg: 90 })).toBe(true);
    useAppStore.setState({ assemblyPlacement: null });
    expect(state().openStandardPartPicker()).toBe(true);
    expect(state().assemblyComponentPick).toBeNull();
    // 開いている窓の頼み(規格部品)と回しは、開き直しても残る。
    const { choiceKey, dimensionSeries, threadSeries } = DEFAULT_STANDARD_PART_PICKER;
    state().toggleComponentPick('placementPoint', [], { kind: 'standardPart', category: 'hexBolt', choiceKey, lengthSource: '30',
      dimensionSeries, threadSeries, accessory: undefined,
      recent: standardPlacedTarget('hexBolt', choiceKey, dimensionSeries, { material: 'SS400', shape: null }, '30') });
    expect(state().turnPlacement({ axis: 2, angleDeg: 90 })).toBe(true);
    const pick = state().assemblyComponentPick;
    expect(pick).not.toBeNull();
    expect(state().openStandardPartPicker()).toBe(true);
    expect(state().assemblyComponentPick).toBe(pick);
  });

  it('複写: 回して押すと、元の向きに回しを重ねた向きで押した点に同じ部品を足し、選択を移す。外観と材質は元と同じで、元に戻す 1 回で戻る', () => {
    const id = openTwoParts();
    const before = state().assembly;
    state().toggleComponentPick('placementPoint', [], { kind: 'copy', componentId: id });
    expect(state().turnPlacement({ axis: 0, angleDeg: 90 })).toBe(true);
    expect(state().answerComponentPickPoint([20, -40, 0])).toBe(true);
    expect(state().assemblyComponentPick).toBeNull();
    const components = state().assembly?.components ?? [];
    expect(components).toHaveLength(3);
    const [, source, copied] = components;
    expect(source).toEqual(before?.components[1]);
    expect(copied?.source).toEqual(source?.source);
    expect(copied?.fixed).toBe(false);
    expect(copied?.appearance).toEqual(source?.appearance);
    expect(copied?.materialId).toBe('steel-ss400');
    expect(copied?.placement.position.map((value) => value.value)).toEqual([20, -40, 0]);
    // 元の向き Z 90° に X 90° を左から掛ける: (½, −½, ½, ½)。
    expectClose(copied?.placement.rotation ?? [], [0.5, -0.5, 0.5, 0.5]);
    expect(state().selection).toEqual([copied?.id]);
    expect(state().assemblyUndoStack?.past).toHaveLength(1);
    state().undo();
    expect(state().assembly?.components).toEqual(before?.components);
  });
});

/*
 * 確かめた形が無いと置けない族(敷板など)の点で置く頼み: 形の確かめを待つ間は置かず、指定の誤りの文も出さない。
 * 確かめが済めば置け、確かめに失敗した時は今までどおり断った印を立てる。
 */
describe('形の確かめを待つ置く頼み', () => {
  const ROAD_PLATE = { kind: 'catalogItem' as const, familyId: 'steel-road-plate-measured', itemKey: 'road-plate-19-1524-3048',
    values: { holes: '[[0,0,30]]' }, accessory: undefined, recent: { kind: 'family' as const, group: 'steel' as const,
      start: { familyId: 'steel-road-plate-measured', itemKey: 'road-plate-19-1524-3048', material: '', values: {} } } };
  const state = () => useAppStore.getState();

  /** 頼まれた文書の最後の立体を、有効な形として返す計算の口。 */
  const runner: AssemblyReplacementRunner = {
    resolve: () => Promise.resolve([]),
    settlePlacementPreviews: () => Promise.resolve(true),
    resolvePlacementPreview: (document) => Promise.resolve([...resolvePart(document).liveBodyIds].map((featureId): SolidBody => ({
      featureId, bodyKind: 'solid', volume: 1, isValid: true, faces: [], edges: [], vertices: [], threadMarks: [],
      mesh: { positions: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0), normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1),
        indices: Uint32Array.of(0, 1, 2), edgePositions: new Float32Array(), triangleCount: 1 },
    }))),
  };

  /** 組立と選ぶ窓を開き、敷板を点で置く頼みを開く(初めは数値の欄つき)。 */
  async function openRoadPlatePick(adjustable = true): Promise<void> {
    await PRODUCT_CATALOG_REGISTRY.ensure([ROAD_PLATE.familyId]);
    state().openAssembly(createAssemblyDocument('組立'), EMPTY_PART_LIBRARY);
    useAppStore.setState({ standardPartPickerOpen: true, assemblyReplacementRunner: runner });
    state().toggleComponentPick('placementPoint', [], ROAD_PLATE, adjustable);
  }
  function publish(previewGeometry: PlacementPreviewGeometry): void {
    const pick = state().assemblyComponentPick;
    if (pick === null) throw new Error('置く頼みが無い');
    useAppStore.setState({ assemblyComponentPick: { ...pick, previewGeometry } });
  }

  it('確かめを始める前と途中は、数値の確定も 3D の押下も置かず、断った印を立てずに頼みを残す', async () => {
    await openRoadPlatePick();
    expect(awaitsPlacementShape(state())).toBe(true);
    expect(state().confirmAdjustedPlacement()).toBe(false);
    publish({ phase: 'loading' });
    expect(awaitsPlacementShape(state())).toBe(true);
    expect(state().confirmAdjustedPlacement()).toBe(false);
    expect(state().assemblyComponentPick).toMatchObject({ purpose: 'placementPoint', notice: null });
    await openRoadPlatePick(false);
    publish({ phase: 'loading' });
    expect(state().answerComponentPickPoint([20, -40, 0])).toBe(false);
    expect(state().assemblyComponentPick).toMatchObject({ purpose: 'placementPoint', notice: null });
    expect(state().assembly?.components).toHaveLength(0);
  });

  it('確かめた形が届くと待ちが終わり、打った位置に置く', async () => {
    await openRoadPlatePick();
    state().updatePlacementAdjustment('position', 0, '200');
    const source = placementSourceFor(ROAD_PLATE);
    if (source === null) throw new Error('敷板の元が作れない');
    publish({ phase: 'ready', bodies: await resolveVerifiedCatalogPlacement(runner, source, () => true) });
    expect(awaitsPlacementShape(state())).toBe(false);
    expect(state().confirmAdjustedPlacement()).toBe(true);
    expect(state().assembly?.components).toHaveLength(1);
    expect(state().assembly?.components[0]?.placement.position.map((value) => value.value)).toEqual([200, 0, 0]);
  });

  it('確かめに失敗した時・形を作る口が無い時は待たず、置かずに断った印を立てる', async () => {
    await openRoadPlatePick();
    publish({ phase: 'unavailable' });
    expect(awaitsPlacementShape(state())).toBe(false);
    expect(state().confirmAdjustedPlacement()).toBe(false);
    expect(state().assemblyComponentPick?.notice).toBe('notPlaced');
    await openRoadPlatePick();
    useAppStore.setState({ assemblyReplacementRunner: null });
    expect(awaitsPlacementShape(state())).toBe(false);
    expect(state().confirmAdjustedPlacement()).toBe(false);
    expect(state().assemblyComponentPick?.notice).toBe('notPlaced');
    expect(state().assembly?.components).toHaveLength(0);
  });
});
