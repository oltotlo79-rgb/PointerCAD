/**
 * 掛けたベルト・チェーンと、掛けた輪の組だけを干渉の検査から外す事。輪どうし・ほかの部品・チェーンのコマどうしは調べる。
 * 計算の側は知らない配置 ID の組が在る頼みを断るので、頼む部品に両方が在る組だけを渡す事と、画面の「無視した組」も確かめる。
 */
import {
  addComponent, createAssemblyDocument, createComponentFor, createEmptyPartDocument, EMPTY_PART_LIBRARY, resolveAssembly, resolvePart,
  type AssemblyDocument, type AssemblyInterferenceResult, type ComponentSource, type DriveRecord,
} from '@pointercad/model';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { t } from '../i18n/t.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { renderCurrentStore } from '../store/testing/renderCurrentStore.testSupport.js';
import { useAppStore } from '../store/useAppStore.js';
import { drivenInterferencePairs, interferenceGeometry } from './assemblyInterferenceInput.js';
import { AssemblyInterferencePanel } from './AssemblyInterferencePanel.js';
import type { AssemblyInterferenceRunner } from './interferenceActions.js';

const PART: ComponentSource = { kind: 'part', partRef: 'part' };
const LIBRARY = { ...EMPTY_PART_LIBRARY, parts: new Map([['part', createEmptyPartDocument()]]) };

beforeEach(resetTestStore);
afterEach(resetTestStore);

function withComponents(sources: readonly ComponentSource[]): AssemblyDocument {
  return sources.reduce((document, source) => addComponent(document, createComponentFor(document, source, { partName: '部品' })),
    createAssemblyDocument('組立'));
}

/** component-1・component-2 を輪、その後の count 個を掛けた物、最後の 1 個をほかの部品にした文書。 */
function drivenDocument(kind: DriveRecord['kind'], count: number): AssemblyDocument {
  const document = withComponents(Array.from({ length: count + 3 }, () => PART));
  const record: DriveRecord = { id: 'drive-1', kind, members: [{ componentId: 'component-1' }, { componentId: 'component-2' }],
    designation: { profile: 'test' }, selection: 40, componentIds: Array.from({ length: count }, (_, index) => `component-${String(index + 3)}`) };
  return { ...document, drives: [record] };
}

function resolvedOf(document: AssemblyDocument, subAssemblies?: ReadonlyMap<string, AssemblyDocument>) {
  return resolveAssembly(document, { library: LIBRARY, resolvedParts: new Map([['part', resolvePart(createEmptyPartDocument())]]),
    ...(subAssemblies === undefined ? {} : { subAssemblies }) });
}

/** 店が渡すのと同じ道(頼む部品の一覧 → 外す組)で、文書の全部の部品について出す。 */
function pairsOf(document: AssemblyDocument, subAssemblies?: ReadonlyMap<string, AssemblyDocument>) {
  const resolved = resolvedOf(document, subAssemblies);
  const { components, exactOccurrencePaths } = interferenceGeometry(document, resolved);
  return drivenInterferencePairs(document, resolved, components, exactOccurrencePaths);
}

describe('掛けた組を干渉から外す', () => {
  it.each(['timingBelt', 'vBelt'] as const)('%s: ベルトと 2 つの輪の組だけを返す', (kind) => {
    expect(pairsOf(drivenDocument(kind, 1))).toEqual([['component-3', 'component-1'], ['component-3', 'component-2']]);
  });

  it('rollerChain: コマごとに輪との組を返し、コマどうしは返さない', () => {
    expect(pairsOf(drivenDocument('rollerChain', 2))).toEqual([
      ['component-3', 'component-1'], ['component-3', 'component-2'],
      ['component-4', 'component-1'], ['component-4', 'component-2'],
    ]);
  });

  it('掛けた記録が無い文書は何も外さない', () => {
    expect(pairsOf(withComponents([PART, PART]))).toEqual([]);
  });

  it('頼む部品に片方しか無い組は返さない', () => {
    const document = drivenDocument('vBelt', 1);
    const components = document.components.filter(({ id }) => id !== 'component-2');
    expect(drivenInterferencePairs(document, resolvedOf(document), components, undefined)).toEqual([['component-3', 'component-1']]);
  });

  it('部分組立の中で掛けた組は、置いた場所ごとに外す(別の場所の輪とは組にしない)', () => {
    const nested: ComponentSource = { kind: 'subAssembly', assemblyRef: 'child' };
    expect(pairsOf(withComponents([nested, nested]), new Map([['child', drivenDocument('timingBelt', 1)]]))).toEqual([
      ['component-1/component-3', 'component-1/component-1'], ['component-1/component-3', 'component-1/component-2'],
      ['component-2/component-3', 'component-2/component-1'], ['component-2/component-3', 'component-2/component-2'],
    ]);
  });
});

describe('干渉の検査の入口と画面', () => {
  /** 計算の側と同じに、頼まれた組のうち外す組を skips に入れて返す偽物。 */
  function openWithRunner(document: AssemblyDocument) {
    useAppStore.getState().openAssembly(document, LIBRARY);
    useAppStore.setState({ isComputing: false, assemblyView: { sourceDocument: document, resolved: resolvedOf(document), bodies: new Map(),
      appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() } });
    const check = vi.fn<AssemblyInterferenceRunner['check']>((input, options) => {
      const count = input.components.length;
      const skips = (options?.ignoredPairs ?? []).map((pair) => ({ pair, reason: 'ignored' as const }));
      const totalPairCount = count * (count - 1) / 2;
      const result: AssemblyInterferenceResult = { kind: 'checked', failure: null, requestId: input.requestId, pairs: [], failures: [],
        skips, totalPairCount, checkedPairCount: totalPairCount - skips.length, skippedPairCount: skips.length, pendingPairCount: 0,
        cancelled: false };
      return Promise.resolve(result);
    });
    useAppStore.getState().setAssemblyInterferenceRunner({ check, measureGap: () => Promise.resolve(null) });
    return check;
  }

  it('全体を調べると、外す組を頼みに入れ、無視した組の数を出す', async () => {
    const check = openWithRunner(drivenDocument('timingBelt', 1));
    expect(useAppStore.getState().runAssemblyInterference()).toBeNull();
    expect(check.mock.calls[0]?.[1]?.ignoredPairs).toEqual([['component-3', 'component-1'], ['component-3', 'component-2']]);
    await Promise.resolve();
    const panel = renderCurrentStore(AssemblyInterferencePanel);
    expect(panel).toContain(t('assembly.interference.ignored').replace('{count}', '2'));
    expect(panel).toContain(t('assembly.interference.checked').replace('{count}', '4'));
    expect(panel).toContain(t('assembly.interference.none'));
  });

  it('ベルトとその輪だけを選んで調べると、無視した組しか無い事を知らせる', async () => {
    const check = openWithRunner(drivenDocument('vBelt', 1));
    useAppStore.getState().setSelection(['component-1', 'component-3']);
    expect(useAppStore.getState().runAssemblyInterference('selection')).toBeNull();
    expect(check.mock.calls[0]?.[1]).toMatchObject({ pairs: [['component-1', 'component-3']], ignoredPairs: [['component-3', 'component-1']] });
    await Promise.resolve();
    const panel = renderCurrentStore(AssemblyInterferencePanel);
    expect(panel).toContain(t('assembly.interference.onlyIgnored'));
    expect(panel).toContain(t('assembly.interference.ignored').replace('{count}', '1'));
    expect(panel).not.toContain(t('assembly.interference.incomplete'));
  });
});
