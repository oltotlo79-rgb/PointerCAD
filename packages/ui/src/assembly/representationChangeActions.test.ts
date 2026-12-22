/**
 * 置いた部品の形の表し方の切り替え(X-15c)の呼び手の検査: 面などを選んでおいた記録(ここではアセンブリの中の参照の元)が指す部品は、
 * 形を計算せずに替えず(組立は同じ物のまま)、組立の全部を替える時は指されていない部品だけを 1 回(Undo 1 段)で替えて、残した数と
 * 記録の種類を返す事。形の計算は検査の中の偽物(平らな体を返す)で置き換える(カーネルは起動しない)。
 */
import {
  componentRepresentation, createAssemblyDocument, createCatalogItemSource, DEFAULT_COMPONENT_PLACEMENT, PRODUCT_CATALOG_REGISTRY,
  type AssemblyComponent, type AssemblyDocument,
} from '@pointercad/model';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { subShapeRefOf } from '../solid/subShapeSelection.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { planeBody } from './filletWeldBodies.testSupport.js';
import { startRepresentationChange } from './replaceActions.js';

// 族の id は registry の族の表(hexBoltMain.ts)。行は族の最初の行(値を推し量らない)。欄が無ければ省いた形。
const HEX = 'hex-bolt-main';
const BODY = planeBody([[0, 0, 0], [20, 0, 0], [20, 20, 0], [0, 20, 0]], [0, 0, 1]);

function bolt(id: string): AssemblyComponent {
  const family = PRODUCT_CATALOG_REGISTRY.loaded(HEX);
  const row = family?.rows[0];
  if (family === undefined || row === undefined) throw new Error('family');
  return { id, name: id, source: createCatalogItemSource(family, row, {}), placement: DEFAULT_COMPONENT_PLACEMENT, fixed: false,
    visible: true, suppressed: false };
}

/** ボルト 2 本。bolt-1 の面を、アセンブリの中の参照が元として選んでいる。 */
function document(): AssemblyDocument {
  const ref = subShapeRefOf([BODY], `${BODY.featureId}#face:0`);
  if (ref === null) throw new Error('ref');
  return { ...createAssemblyDocument('表し方'), components: [bolt('bolt-1'), bolt('bolt-2')],
    contextReferences: [{ id: 'ctx-1', targetComponentId: 'bolt-2', targetReferenceId: 'ref-1', sourceComponentId: 'bolt-1', source: ref }] };
}

const representations = (): readonly (string | null)[] =>
  (useAppStore.getState().assembly?.components ?? []).map((component) => componentRepresentation(component));

beforeEach(async () => {
  resetTestStore();
  await PRODUCT_CATALOG_REGISTRY.ensure([HEX]);
});
afterEach(() => { resetTestStore(); });

describe('形の表し方の切り替えの呼び手', () => {
  it('面を選んでおいた記録が指す部品は、形を計算せずに断り、組立は同じ物のまま', async () => {
    useAppStore.getState().openAssembly(document());
    const resolve = vi.fn(() => Promise.resolve([BODY]));
    useAppStore.setState({ assemblyReplacementRunner: { resolve } });
    const before = useAppStore.getState().assembly;
    expect(await startRepresentationChange(['bolt-1'], 'modeled')).toEqual({ result: 'referenced', held: 1, kinds: ['contextReference'] });
    expect(resolve).not.toHaveBeenCalled();
    expect(useAppStore.getState().assembly).toBe(before);
    expect(useAppStore.getState().assemblyReplacementBusy).toBe(false);
  });

  it('組立の全部を替える時は、指されていない部品だけを 1 回で替え、残した数と記録の種類を返す', async () => {
    useAppStore.getState().openAssembly(document());
    const resolve = vi.fn(() => Promise.resolve([BODY]));
    useAppStore.setState({ assemblyReplacementRunner: { resolve } });
    expect(await startRepresentationChange(null, 'modeled')).toEqual({ result: 'applied', held: 1, kinds: ['contextReference'] });
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(representations()).toEqual(['simplified', 'modeled']);
    useAppStore.getState().undoAssembly();
    expect(representations()).toEqual(['simplified', 'simplified']);
  });
});
