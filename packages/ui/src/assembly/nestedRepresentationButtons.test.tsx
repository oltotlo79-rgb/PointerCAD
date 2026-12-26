/**
 * 「組立の全部を…」の釦を押して、部分組立の中の規格部品の形の表し方も替える(X-20)。useState だけを検査の中で受け取り、本物の釦の
 * onClick を呼ぶ(nestedStandardPartEdit.test.tsx と同じ考え)。釦の前に替わる配置の名前を出し、押した後の姿と、外側の組立の合致が
 * 指す相手が、保存と読み戻しで残る。形の計算は偽物(平らな体を返す)。
 */
import { readDocumentBundle, writeDocumentBundle } from '@pointercad/io';
import {
  componentRepresentation, createAssemblyDocument, createAssemblyDocumentBundle, createCatalogItemSource, DEFAULT_COMPONENT_PLACEMENT,
  EMPTY_PART_LIBRARY, mateTargetForOccurrence, PRODUCT_CATALOG_REGISTRY,
  type AssemblyComponent, type AssemblyDocument, type ComponentSource, type SubShapeRef,
} from '@pointercad/model';
import React, { Children, isValidElement, type ReactElement, type ReactNode, type SetStateAction } from 'react';
import type * as ImportedReactTypes from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { t } from '../i18n/t.js';
import { subShapeRefOf } from '../solid/subShapeSelection.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { ComponentRepresentationControls } from './ComponentRepresentationControls.js';
import { planeBody } from './filletWeldBodies.testSupport.js';

const HEX = 'hex-bolt-main';
const BODY = planeBody([[0, 0, 0], [20, 0, 0], [20, 20, 0], [0, 20, 0]], [0, 0, 1]);

interface HookState { readonly values: unknown[]; index: number }
const hooks = vi.hoisted(() => ({ current: null as HookState | null }));
vi.mock('react', async (importOriginal) => {
  const original = await importOriginal<typeof ImportedReactTypes>();
  return { ...original, useState: <S,>(initial: S | (() => S)) => {
    const state = hooks.current;
    if (state === null) return original.useState(initial);
    const index = state.index++;
    if (index === state.values.length) state.values.push(typeof initial === 'function' ? (initial as () => S)() : initial);
    return [state.values[index] as S, (next: SetStateAction<S>) => {
      state.values[index] = typeof next === 'function' ? (next as (previous: S) => S)(state.values[index] as S) : next;
    }];
  } };
});

type Element = ReactElement<Record<string, unknown>>;
function elements(node: ReactNode): Element[] {
  const found: Element[] = [];
  Children.forEach(node, (child) => {
    if (!isValidElement<Record<string, unknown>>(child)) return;
    found.push(child, ...elements(child.props.children as ReactNode));
  });
  return found;
}
function renderComponent(state: HookState, component: () => ReactNode): Element[] {
  state.index = 0;
  let tree: ReactNode = null;
  function Probe(): null { tree = component(); return null; }
  hooks.current = state;
  try { renderToStaticMarkup(<Probe />); }
  finally { hooks.current = null; }
  return elements(tree);
}

function component(id: string, source: ComponentSource): AssemblyComponent {
  return { id, name: id, source, placement: DEFAULT_COMPONENT_PLACEMENT, fixed: false, visible: true, suppressed: false };
}
function bolt(id: string): AssemblyComponent {
  const family = PRODUCT_CATALOG_REGISTRY.loaded(HEX);
  const row = family?.rows[0];
  if (family === undefined || row === undefined) throw new Error('ボルトの行が必要');
  return component(id, createCatalogItemSource(family, row, {}));
}
function faceRef(): SubShapeRef {
  const ref = subShapeRefOf([BODY], `${BODY.featureId}#face:0`);
  if (ref === null) throw new Error('面の参照が必要');
  return ref;
}

/** 根のボルト bolt-0 と、部分組立 unit(bolt-1・bolt-2)を置いた A・B の組立を開く。 */
function open(change: Partial<AssemblyDocument>): void {
  const unit: AssemblyDocument = { ...createAssemblyDocument('unit'), components: [bolt('bolt-1'), bolt('bolt-2')] };
  const owner: ComponentSource = { kind: 'subAssembly', assemblyRef: 'unit' };
  useAppStore.getState().openAssembly({ ...createAssemblyDocument('parent'),
    components: [bolt('bolt-0'), component('A', owner), component('B', owner)], ...change },
  { ...EMPTY_PART_LIBRARY, assemblies: new Map([['unit', unit]]) });
  // 形の計算が終わった状態にする(計算の途中は釦を押せない)。
  useAppStore.setState({ isComputing: false, assemblyReplacementRunner: { resolve: () => Promise.resolve([BODY]) } });
}
/** 根のボルトの区画を描き直す関数。 */
function controls(): () => Element[] {
  const state: HookState = { values: [], index: 0 };
  return () => {
    const selected = useAppStore.getState().assembly?.components[0];
    if (selected === undefined) throw new Error('根のボルトが必要');
    return renderComponent(state, () => ComponentRepresentationControls({ component: selected }));
  };
}
function pressAllModeled(nodes: Element[]): void {
  const [button] = nodes.filter(({ props }) => props['data-testid'] === 'assembly-representation-all-modeled');
  expect(button?.props).toMatchObject({ disabled: false, children: t('assembly.representation.allModeled') });
  (button?.props.onClick as () => void)();
}
function representations(components: readonly AssemblyComponent[] | undefined): readonly (string | null)[] {
  return (components ?? []).filter(({ source }) => source.kind === 'standardPart').map((item) => componentRepresentation(item));
}
function definition(): AssemblyDocument | undefined {
  return useAppStore.getState().assemblyLibrary.assemblies?.get('unit');
}
async function reopened() {
  const { assembly, assemblyLibrary } = useAppStore.getState();
  if (assembly === null) throw new Error('組立が必要');
  const restored = await readDocumentBundle(await writeDocumentBundle(createAssemblyDocumentBundle(assembly, assemblyLibrary)), 'assembly');
  if (!restored.ok || restored.bundle.kind !== 'assembly') throw new Error('読み戻せない');
  return restored.bundle;
}

beforeEach(async () => {
  resetTestStore();
  vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
  await PRODUCT_CATALOG_REGISTRY.ensure([HEX]);
});
afterEach(() => { vi.restoreAllMocks(); resetTestStore(); });

describe('「組立の全部を実際の形にする」の釦(部分組立の中も)', () => {
  it('替わる配置の名前を先に出し、押すと A・B の中のボルトも替わり、合致の相手とともに保存と読み戻しで残る', async () => {
    open({ mates: [{ id: 'mate-1', name: 'mate-1', kind: 'coincident', a: mateTargetForOccurrence(['A', 'bolt-1'], faceRef()),
      b: { kind: 'origin', componentId: 'B', element: 'origin' }, flipped: false, suppressed: false }] });
    const render = controls(), before = render();
    const notice = t('assembly.representation.allPlacements').replace('{names}', ['A', 'B'].join(t('display.listSeparator')));
    expect(before.some(({ type, props }) => type === 'p' && props.children === notice)).toBe(true);
    pressAllModeled(before);
    await vi.waitFor(() => { expect(representations(definition()?.components)).toEqual(['modeled', 'modeled']); });
    const { assembly, assemblyUndoStack } = useAppStore.getState();
    expect(representations(assembly?.components)).toEqual(['modeled']);
    expect(assembly?.components.slice(1).map(({ source }) => source)).toEqual([{ kind: 'subAssembly', assemblyRef: 'unit' },
      { kind: 'subAssembly', assemblyRef: 'unit' }]);
    expect(assemblyUndoStack?.past).toHaveLength(1);
    expect(render().some(({ props }) => props.role === 'alert')).toBe(false);
    const bundle = await reopened();
    expect(representations(bundle.document.components)).toEqual(['modeled']);
    expect(representations(bundle.embeddedAssemblies.get('unit')?.document.components)).toEqual(['modeled', 'modeled']);
    expect(bundle.document.mates).toEqual(assembly?.mates);
    expect(bundle.document.mates[0]?.a).toMatchObject({ componentId: 'A', path: ['bolt-1'] });
  });

  it('外側の溶接が面を選んだ中のボルトは替えずに、残した数と次にする事を区画に出す', async () => {
    const ref = faceRef();
    open({ jointOccurrenceConnections: [{ kind: 'weld', firstPath: ['A', 'bolt-1'], secondPath: ['bolt-0'], componentIds: [],
      bodyWeld: { shape: 'straight', firstFace: ref, edge: ref, secondFace: ref } }] });
    const render = controls();
    pressAllModeled(render());
    const text = t('assembly.representation.held').replace('{count}', '2').replace('{kinds}', t('assembly.filletWeld.title'));
    await vi.waitFor(() => { expect(render().find(({ props }) => props.role === 'alert')?.props.children).toBe(text); });
    expect(representations(definition()?.components)).toEqual(['simplified', 'modeled']);
  });
});
