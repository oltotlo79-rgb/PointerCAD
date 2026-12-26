/**
 * 接合チェックのベルト・チェーンの行が、合致・ジョイントで解いた後の輪の位置で照らす事。解は文書へ書き戻さないので、保存した位置とは違い得る。
 * 同じ径の V プーリー 2 つに A 形 1016 を掛け、中心距離を合わせた組立で確かめる。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import {
  addComponent, CATALOG_FAMILY_ID, createAssemblyDocument, createCatalogItemSource, createComponentFor, PRODUCT_CATALOG_REGISTRY,
  PRODUCT_DRIVE_CATALOG, resolveAssembly, type AssemblyDocument, type Placement, type RigidPlacement,
} from '@pointercad/model';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { t } from '../i18n/t.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { renderCurrentStore } from '../store/testing/renderCurrentStore.testSupport.js';
import { useAppStore } from '../store/useAppStore.js';
import { assemblyPlacementNotices } from './assemblyPlacementNotices.js';
import { DriveIssueRows } from './DriveIssueRows.js';

/** 中心距離 =(長さ − 輪 1 つ分の周)÷ 2。 */
const CENTER = (1016 - 100 * Math.PI) / 2;
const at = (x: number): Placement => ({ rotation: [0, 0, 0, 1],
  position: [expressionValueFromNumber(x), expressionValueFromNumber(0), expressionValueFromNumber(0)] });

/** `document` を解き、2 つ目の輪だけを x = `wheelX` へ動かした表示にする。 */
function show(document: AssemblyDocument, wheelX: number): void {
  const resolved = resolveAssembly(document), wheel: RigidPlacement = { position: [wheelX, 0, 0], rotation: [0, 0, 0, 1] };
  useAppStore.setState({ isComputing: false, assemblyView: { sourceDocument: document, bodies: new Map(), appearances: new Map(), diagnosis: null,
    mateTargetErrors: new Map(),
    resolved: { ...resolved, placements: new Map([...resolved.placements, ['component-2', wheel]]) } } });
}

/** 窓の操作でベルトを掛けた文書。2 つ目の輪は合う中心距離へ動いている。 */
async function hung(): Promise<AssemblyDocument> {
  const belt = PRODUCT_DRIVE_CATALOG.profiles.find((profile) => profile.kind === 'vBelt' && profile.row.key === 'A')?.family.id;
  if (belt === undefined) throw new Error('呼びが必要');
  await PRODUCT_CATALOG_REGISTRY.ensure([CATALOG_FAMILY_ID.classicalVPulley, belt]);
  const family = PRODUCT_CATALOG_REGISTRY.loaded(CATALOG_FAMILY_ID.classicalVPulley);
  const row = family?.rows.find(({ key }) => key === 'A-2');
  if (family === undefined || row === undefined) throw new Error('輪が必要');
  const source = createCatalogItemSource(family, row,
    { datumDiameter: '100', boreDiameter: '20', mouthRadius: '0.3', grooveRootRadius: '1', edgeRadius: '2' });
  let document = createAssemblyDocument('組立');
  for (const x of [0, 300]) document = addComponent(document, createComponentFor(document, source, { partName: '輪', placement: at(x) }));
  useAppStore.getState().openAssembly(document);
  show(document, 300);
  useAppStore.getState().setSelection(['component-1', 'component-2']);
  expect(useAppStore.getState().beginDriveBelt()).toBe(true);
  useAppStore.getState().updateDriveBeltDraft({ kind: 'vBelt' });
  useAppStore.getState().updateDriveBeltDraft({ profileKey: 'A', selection: '1016' });
  useAppStore.getState().updateDriveBeltDraft({ move: '1' });
  expect(useAppStore.getState().commitDriveBelt()).toBe(true);
  const next = useAppStore.getState().assembly;
  if (next === null) throw new Error('文書が必要');
  return next;
}

const rows = (document: AssemblyDocument): string =>
  renderCurrentStore(() => createElement(DriveIssueRows, { document, nameOf: (id) => id }));
const MISMATCH = 'component-1 × component-2: 今の中心距離 ';

beforeEach(resetTestStore);
afterEach(resetTestStore);

describe('根のジョイントの駆動の間のベルト・チェーン', () => {
  it('輪が動いて見えるのにベルトが元の所に残る間だけ、状態の行に知らせる', async () => {
    const document = await hung(), text = t('assembly.motion.beltsBeforeMotion');
    show(document, CENTER);
    expect(assemblyPlacementNotices(useAppStore.getState())).not.toContain(text);
    const solved = useAppStore.getState().assemblyView?.resolved.placements ?? new Map<string, RigidPlacement>();
    const wheel: RigidPlacement = { position: [0, CENTER, 0], rotation: [0, 0, 0, 1] };
    useAppStore.setState({ assemblyMotionSourceDocument: document, assemblyMotionPlacements: new Map([...solved, ['component-2', wheel]]) });
    expect(assemblyPlacementNotices(useAppStore.getState())).toContain(text);
    useAppStore.setState({ assemblyMotionPlacements: null });
    expect(assemblyPlacementNotices(useAppStore.getState())).not.toContain(text);
  });
});

describe('接合チェックのベルト・チェーンの行', () => {
  it('解いた後の輪が長さに合う間は出さず、解いた後の輪が長さから外れると出す', async () => {
    const document = await hung();
    show(document, CENTER);
    expect(rows(document)).toBe('');
    show(document, CENTER + 20);
    expect(rows(document)).toContain(MISMATCH);
  });

  it('保存した位置が長さに合わなくても、解いた後の輪が合えば出さない。解いた表示がこの文書の物でない間は、保存した位置で照らす', async () => {
    const saved = await hung();
    const document = { ...saved, components: saved.components.map((item) => item.id === 'component-2' ? { ...item, placement: at(CENTER + 20) } : item) };
    useAppStore.getState().openAssembly(document);
    show(document, CENTER);
    expect(rows(document)).toBe('');
    show(saved, CENTER);
    expect(rows(document)).toContain(MISMATCH);
  });
});
