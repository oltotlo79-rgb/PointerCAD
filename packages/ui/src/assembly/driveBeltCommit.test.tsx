/**
 * 輪 2 つを選び、ベルト・チェーンの窓の操作(始める・欄を替える・確定)を店で通すと、掛けた部品が組立に置かれる事(Q-04)。
 * 規格の表は製品の口(PRODUCT_DRIVE_CATALOG)。中心距離は同じ大きさの輪 2 つなので、(選んだ長さ − 輪 1 つ分の周) ÷ 2。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import {
  addComponent, buildStandardPartFromSource, CATALOG_FAMILY_ID, createAssemblyDocument, createCatalogItemSource, createComponentFor,
  PRODUCT_CATALOG_REGISTRY, PRODUCT_DRIVE_CATALOG, resolveAssembly, type AssemblyComponent, type AssemblyDocument,
} from '@pointercad/model';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { resetTestStore } from '../store/testing/createTestStore.js';
import { renderCurrentStore } from '../store/testing/renderCurrentStore.testSupport.js';
import { useAppStore } from '../store/useAppStore.js';
import { AssemblyPropertyPanel } from './AssemblyPropertyPanel.js';
import { DriveBeltPopover } from './DriveBeltPopover.js';
import type { DriveBeltDraftPatch } from './driveBeltDraft.js';

interface Wheel {
  readonly family: string;
  readonly item: string;
  readonly values: Readonly<Record<string, string>>;
}

interface HungCase {
  readonly kind: 'timingBelt' | 'vBelt' | 'rollerChain';
  readonly wheel: Wheel;
  /** 2 つ目の輪を置く X。選んだ長さに合う中心距離とは違う値。 */
  readonly placedX: number;
  readonly choice: DriveBeltDraftPatch;
  readonly center: number;
  /** 置かれる部品の名前(連番の前まで)と個数。 */
  readonly names: readonly (readonly [name: string, count: number])[];
}

const TIMING: HungCase = {
  kind: 'timingBelt', placedX: 150,
  wheel: { family: CATALOG_FAMILY_ID.timingPulleyTrapezoidal, item: 'XL-031-20', values: {} },
  choice: { profileKey: 'XL', widthKey: '031', selection: '100' }, center: (100 - 20) * 5.08 / 2, names: [['歯付きベルト XL 歯数100 幅7.9', 1]],
};
/** 溝が 2 本のプーリー。掛けるベルトは 1 本。 */
const V_BELT: HungCase = {
  kind: 'vBelt', placedX: 300,
  wheel: { family: CATALOG_FAMILY_ID.classicalVPulley, item: 'A-2',
    values: { datumDiameter: '100', boreDiameter: '20', mouthRadius: '0.3', grooveRootRadius: '1', edgeRadius: '2' } },
  choice: { profileKey: 'A', selection: '1016' }, center: (1016 - 100 * Math.PI) / 2, names: [['Vベルト A 長さ1016', 1]],
};
/** スプロケットの寸法は、形になる例(規格の歯形ではない)。 */
const CHAIN: HungCase = {
  kind: 'rollerChain', placedX: 260,
  wheel: { family: CATALOG_FAMILY_ID.measuredSprocket, item: 'specified-single-row',
    values: { teeth: '15', pitch: '12.7', tipDiameter: '66', rootDiameter: '50', seatRadius: '4', seatAngle: '110', tipChord: '2',
      faceWidth: '7', boreDiameter: '16' } },
  choice: { profileKey: '40', selection: '56' }, center: (56 - 15) * 12.7 / 2,
  names: [['ローラチェーン 40 内リンク（56リンク）', 28], ['ローラチェーン 40 外リンク（56リンク）', 28]],
};

beforeEach(resetTestStore);
afterEach(resetTestStore);

/** 掛ける物の族の id。製品の表の、選んだ種類・呼びの行から引く。 */
function beltFamilyOf({ kind, choice }: HungCase): string | undefined {
  return PRODUCT_DRIVE_CATALOG.profiles.find((profile) => profile.kind === kind && profile.row.key === choice.profileKey)?.family.id;
}

/** 文書を解いた配置を、今の表示にする(形は持たない)。 */
function showResolved(document: AssemblyDocument): void {
  useAppStore.setState({ isComputing: false, assemblyView: { sourceDocument: document, resolved: resolveAssembly(document), bodies: new Map(),
    appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() } });
}

/** 輪 2 つを置いて選び、窓を開いて種類を選ぶ所まで。 */
async function openWindow(hung: HungCase): Promise<void> {
  const { kind, wheel, placedX } = hung;
  const belt = beltFamilyOf(hung);
  if (belt === undefined) throw new Error(`呼びがありません: ${kind}`);
  await PRODUCT_CATALOG_REGISTRY.ensure([wheel.family, belt]);
  const family = PRODUCT_CATALOG_REGISTRY.loaded(wheel.family);
  const row = family?.rows.find(({ key }) => key === wheel.item);
  if (family === undefined || row === undefined) throw new Error(`行がありません: ${wheel.family} ${wheel.item}`);
  let document = createAssemblyDocument('組立');
  for (const x of [0, placedX]) {
    document = addComponent(document, createComponentFor(document, createCatalogItemSource(family, row, wheel.values), { partName: '輪',
      placement: { position: [expressionValueFromNumber(x), expressionValueFromNumber(0), expressionValueFromNumber(0)], rotation: [0, 0, 0, 1] } }));
  }
  useAppStore.getState().openAssembly(document);
  showResolved(document);
  useAppStore.getState().setSelection(['component-1', 'component-2']);
  expect(useAppStore.getState().beginDriveBelt()).toBe(true);
  useAppStore.getState().updateDriveBeltDraft({ kind });
}

/** 呼びと長さ・動かす輪を選んで確定し、掛けた部品を返す。 */
async function hang(hung: HungCase): Promise<readonly AssemblyComponent[]> {
  await openWindow(hung);
  useAppStore.getState().updateDriveBeltDraft(hung.choice);
  // 中心距離が合わない間は、動かす輪を選ぶまで確定しない。
  expect(useAppStore.getState().commitDriveBelt()).toBe(false);
  expect(useAppStore.getState().assembly?.components).toHaveLength(2);
  useAppStore.getState().updateDriveBeltDraft({ move: '1' });
  expect(useAppStore.getState().commitDriveBelt()).toBe(true);
  return useAppStore.getState().assembly?.components.slice(2) ?? [];
}

describe('輪 2 つを選んでベルト・チェーンを確定する', () => {
  it.each([TIMING, V_BELT, CHAIN])('$kind: 掛けた部品が組立に置かれ、2 つ目の輪が合う中心距離へ動く', async (hung) => {
    const driven = await hang(hung);
    const state = useAppStore.getState();
    expect(driven).toHaveLength(hung.names.reduce((sum, [, count]) => sum + count, 0));
    for (const [name, count] of hung.names) expect(driven.filter((component) => component.name.startsWith(name)), name).toHaveLength(count);
    for (const { source } of driven) expect(source).toMatchObject({ kind: 'standardPart',
      options: { family: beltFamilyOf(hung), item: hung.choice.profileKey } });
    expect(state.assembly?.components[1]?.placement.position[0].value).toBeCloseTo(hung.center, 5);
    expect(state.assembly?.drives).toMatchObject([{ kind: hung.kind, members: [{ componentId: 'component-1' }, { componentId: 'component-2' }],
      selection: Number(hung.choice.selection), componentIds: driven.map(({ id }) => id) }]);
    expect(state.selection).toEqual(driven.map(({ id }) => id));
    expect(state.assemblyDriveBeltDraft).toBeNull();
    // 取り消し 1 回で、掛ける前(輪 2 つ・元の位置)へ戻る。
    state.undoAssembly();
    const undone = useAppStore.getState().assembly;
    expect(undone?.components.map(({ id }) => id)).toEqual(['component-1', 'component-2']);
    expect(undone?.components[1]?.placement.position[0].value).toBe(hung.placedX);
    expect(undone?.drives ?? []).toEqual([]);
  });

  it('rollerChain: 何も選ばない時のコマは、板・ローラ・ピン・穴を持つ実際の形', async () => {
    const driven = await hang(CHAIN);
    const shapes = driven.slice(0, 2).map(({ source }) => {
      if (source.kind !== 'standardPart') throw new Error('規格部品ではない');
      expect(source.options).not.toHaveProperty('representation');
      const solids = buildStandardPartFromSource(source)?.solids ?? [];
      return [source.options.link, solids.filter(({ kind }) => kind === 'primitive').length,
        solids.filter((solid) => solid.kind === 'boolean' && solid.operation === 'subtract').length];
    });
    // 内リンク: 板 2 枚(1 枚は箱 1・円柱 2)＋ローラ 2＋穴 2 = 10、穴あけ 2 回。外リンク: 板 2 枚＋ピン 2 = 8、穴なし。
    expect(shapes).toEqual([['inner', 10, 2], ['outer', 8, 0]]);
  });

  it('rollerChain: 窓に、規格の限度の寸法で描く事を出す', async () => {
    await openWindow(CHAIN);
    expect(renderCurrentStore(DriveBeltPopover)).toContain('規格の限度の寸法で描きます。');
  });

  it.each([
    { hung: TIMING, shown: false }, { hung: V_BELT, shown: false }, { hung: CHAIN, shown: true },
  ])('$hung.kind: 掛けた部品を選んだ部品の画面に、規格の限度の寸法の知らせが出る = $shown', async ({ hung, shown }) => {
    const [part] = await hang(hung);
    const document = useAppStore.getState().assembly;
    if (document === null) throw new Error('組立がありません');
    showResolved(document);
    useAppStore.getState().setSelection([part.id]);
    const html = renderCurrentStore(AssemblyPropertyPanel);
    expect(html).toContain(part.name);
    expect(html.includes('規格の限度の寸法で描きます。')).toBe(shown);
  });
});
