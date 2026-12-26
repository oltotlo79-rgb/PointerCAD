/**
 * 部分組立の中の規格部品(X-20): 寸法の欄と「付属の部品を外す」が、選んだ配置だけを変える事と、外側の組立の合致がその部品を指す時は
 * 変えずに理由を出す事。形の計算は偽物(箱を返す)で、カーネルは起動しない。useState だけを検査の中で受け取り、本物の受け口
 * (onClick・onChange・onSubmit)を呼ぶ(measuredSteelStockOptions.test.tsx と同じ考え)。
 */
import {
  accessoryIdsOf, buildStandardPartFromSource, createAssemblyDocument, createCatalogItemSource, DEFAULT_COMPONENT_PLACEMENT, EMPTY_PART_LIBRARY,
  mateTargetForOccurrence, PRODUCT_CATALOG_REGISTRY, resolveAssembly,
  type AssemblyComponent, type AssemblyDocument, type ComponentSource, type JointOccurrenceInputs, type JointOccurrencePath, type SolidBody,
  type StandardPartSource,
} from '@pointercad/model';
import { weldTestBox } from '@pointercad/model/testing/ui-fixtures';
import React, { Children, isValidElement, type ReactElement, type ReactNode, type SetStateAction } from 'react';
import type * as ImportedReactTypes from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { t, type MessageKey } from '../i18n/t.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { AccessoryDetachItem } from './AccessoryDetachItem.js';
import { AssemblyPropertyPanel } from './AssemblyPropertyPanel.js';
import { MeasuredSteelStockOptions } from './MeasuredSpringOptions.js';

const FAMILY = 'steel-stock-rect-tubes';
/** 角の実測値を受ける行(measuredSteelStockOptions.test.tsx の、公表された呼び寸法の行)。 */
const ROW = 'd-ff49790053f16b56';
const BODY: SolidBody = { ...weldTestBox([-15, -25, 0], [15, 25, 50]), bodyKind: 'solid' };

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
function one(nodes: Element[], predicate: (element: Element) => boolean): Element {
  const matches = nodes.filter(predicate);
  expect(matches).toHaveLength(1);
  return matches[0];
}
function button(nodes: Element[], title: MessageKey): Element {
  return one(nodes, (element) => element.type === 'button' && element.props.title === t(title));
}

function component(id: string, source: ComponentSource): AssemblyComponent {
  return { id, name: id, source, placement: DEFAULT_COMPONENT_PLACEMENT, fixed: false, visible: true, suppressed: false };
}

/**
 * 部分組立 unit(角鋼管 tube・付属 cap を付けた本体 host)を A と B に 2 回置いた組立を開く。`mated` が在れば、根の合致がその道の
 * 部品の面を指す。`extend` は unit に足す部品と記録。
 */
function openUnits(mated: JointOccurrencePath | null, extend: Partial<AssemblyDocument> = {}): AssemblyDocument {
  const family = PRODUCT_CATALOG_REGISTRY.loaded(FAMILY);
  const row = family?.rows.find(({ key }) => key === ROW);
  if (family === undefined || row === undefined) throw new Error('Missing tube row');
  const tube = createCatalogItemSource(family, row, { length: '50' });
  const unit: AssemblyDocument = { ...createAssemblyDocument('unit'), ...extend,
    components: [component('tube', tube), component('host', tube), component('cap', tube), ...extend.components ?? []],
    accessorySets: [{ id: 'accessory-1', setId: 'frame-end-caps', hostComponentId: 'host', accessories: [{ componentId: 'cap', role: 'startCap' }],
      choices: { ends: 'start', endReference: 'member', itemKey: ROW } }] };
  const subAssemblies = new Map([['unit', unit]]);
  const library = { ...EMPTY_PART_LIBRARY, assemblies: subAssemblies };
  const document: AssemblyDocument = { ...createAssemblyDocument('parent'),
    components: [component('A', { kind: 'subAssembly', assemblyRef: 'unit' }), component('B', { kind: 'subAssembly', assemblyRef: 'unit' })],
    mates: mated === null ? [] : [{ id: 'mate-1', name: 'mate-1', kind: 'coincident',
      a: mateTargetForOccurrence(mated, { bodyFeatureId: 'body', index: 0, fingerprint: {
        kind: 'face', surfaceKind: 'plane', area: 1, position: [0, 0, 0], axis: [0, 0, 1], radius: null } }),
      b: { kind: 'origin', componentId: 'B', element: 'origin' }, flipped: false, suppressed: false }] };
  useAppStore.getState().openAssembly(document, library);
  const source: JointOccurrenceInputs = { document, library, subAssemblies };
  useAppStore.setState({ isComputing: false, assemblyView: { sourceDocument: document, source,
    resolved: resolveAssembly(document, { library, subAssemblies, standardPart: buildStandardPartFromSource }),
    bodies: new Map(), appearances: new Map(), diagnosis: null, mateTargetErrors: new Map(), mateTargets: new Map(), jointFrames: new Map() } });
  return document;
}

/** 置き場 `root` が今使う部分組立の定義。 */
function unitOf(root: 'A' | 'B'): AssemblyDocument {
  const { assembly, assemblyLibrary } = useAppStore.getState();
  const source = assembly?.components.find(({ id }) => id === root)?.source;
  const unit = source?.kind === 'subAssembly' ? assemblyLibrary.assemblies?.get(source.assemblyRef) : undefined;
  if (unit === undefined) throw new Error(`Missing the unit of ${root}`);
  return unit;
}
function tubeOf(root: 'A' | 'B'): StandardPartSource {
  const source = unitOf(root).components.find(({ id }) => id === 'tube')?.source;
  if (source?.kind !== 'standardPart') throw new Error('Missing the tube');
  return source;
}

beforeEach(async () => {
  resetTestStore();
  vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
  await PRODUCT_CATALOG_REGISTRY.ensure([FAMILY]);
});
afterEach(() => { vi.restoreAllMocks(); resetTestStore(); });

describe('部分組立の中の規格部品の寸法の欄', () => {
  /** A の中の角鋼管を選び、欄を開いて角の実測値を入れ、確定を押す。欄の中身を描き直す関数と、形の計算の偽物を返す。 */
  function enterCorners() {
    const resolvePlacementPreview = vi.fn(() => Promise.resolve([BODY]));
    useAppStore.setState({ selection: ['A/tube'], assemblyReplacementRunner: { resolve: () => Promise.resolve([BODY]), resolvePlacementPreview,
      settlePlacementPreviews: () => Promise.resolve(true) } });
    const state: HookState = { values: [], index: 0 };
    const render = (): Element[] => {
      const panel = renderComponent({ values: [], index: 0 },
        () => MeasuredSteelStockOptions({ componentId: 'tube', source: tubeOf('A'), path: ['A', 'tube'] }));
      const child = one(panel, ({ props }) => props.editor !== undefined);
      return renderComponent(state, () => (child.type as (props: Record<string, unknown>) => ReactNode)(child.props));
    };
    const start = button(render(), 'catalog.steelStock.reedit');
    expect(start.props.disabled).toBe(false);
    (start.props.onClick as () => void)();
    const input = one(render(), ({ type, props }) => type === 'textarea' && props.title === t('catalog.steelStock.rectTubeCornersGuide'));
    (input.props.onChange as (event: { currentTarget: { value: string } }) => void)({ currentTarget: { value: '[4,2]' } });
    const form = one(render(), ({ type }) => type === 'form');
    (form.props.onSubmit as (event: { preventDefault: () => void }) => void)({ preventDefault: () => undefined });
    return { render, resolvePlacementPreview };
  }

  it('中の角鋼管の行の区画に寸法の欄を出す', () => {
    openUnits(null);
    useAppStore.setState({ selection: ['A/tube'] });
    const markup = renderToStaticMarkup(<AssemblyPropertyPanel />);
    expect(markup).toContain('data-nested-path="A/tube"');
    expect(markup).toContain(t('catalog.steelStock.reedit'));
  });

  it('角の実測値を確定すると、選んだ配置の部品だけが 1 回の Undo で替わる', async () => {
    openUnits(null);
    const before = tubeOf('B');
    enterCorners();
    await vi.waitFor(() => {
      expect(tubeOf('A').options).toEqual({ family: FAMILY, item: ROW, length: '50', measurements: '[4,2]' });
    });
    expect(tubeOf('B')).toBe(before);
    expect(useAppStore.getState().selection).toEqual(['A/tube']);
    expect(useAppStore.getState().assemblyUndoStack?.past).toHaveLength(1);
    useAppStore.getState().undoAssembly();
    expect(tubeOf('A')).toBe(before);
  });

  it('外側の組立の合致がその部品の面を指す時は、替えずに理由を出す', async () => {
    const document = openUnits(['A', 'tube']);
    const { render, resolvePlacementPreview } = enterCorners();
    await vi.waitFor(() => {
      const alert = one(render(), ({ props }) => props.role === 'alert');
      expect(renderToStaticMarkup(<>{alert.props.children as ReactNode}</>)).toBe(t('catalog.mechanical.measuredSpring.editReferenced'));
    });
    expect(resolvePlacementPreview).not.toHaveBeenCalled();
    expect(useAppStore.getState().assembly).toBe(document);
  });
});

describe('部分組立の中の部品の「付属の部品を外す」', () => {
  function detachItem(componentId: string, onDone: () => void): Element[] {
    return renderComponent({ values: [], index: 0 }, () => AccessoryDetachItem({ componentId, path: ['A', componentId], onDone }));
  }

  it('付属を付けた本体の行だけに項目を出し、押すと選んだ配置の付属だけが 1 回の Undo で消える', () => {
    openUnits(null);
    useAppStore.setState({ selection: ['A/host', 'A/cap'] });
    const onDone = vi.fn();
    expect(detachItem('tube', onDone)).toEqual([]);
    const item = button(detachItem('host', onDone), 'controlGuide.button.assemblyDetachAccessories');
    expect(item.props.children).toBe(t('assembly.accessory.detach').replace('{count}', '1'));
    (item.props.onClick as () => void)();
    expect(onDone).toHaveBeenCalledOnce();
    expect(unitOf('A').components.map(({ id }) => id)).toEqual(['tube', 'host']);
    expect(accessoryIdsOf(unitOf('A'), 'host')).toEqual([]);
    expect(unitOf('B').components.map(({ id }) => id)).toEqual(['tube', 'host', 'cap']);
    expect(accessoryIdsOf(unitOf('B'), 'host')).toEqual(['cap']);
    expect(useAppStore.getState().selection).toEqual(['A/host']);
    expect(useAppStore.getState().assemblyUndoStack?.past).toHaveLength(1);
  });

  it('付属を元にしていた部分組立の中の参照が外れる時は知らせ、元に戻すと参照が戻る', () => {
    const contextReferences: AssemblyDocument['contextReferences'] = [{ id: 'context-1', targetComponentId: 'arm', targetReferenceId: 'point-1',
      sourceComponentId: 'cap', source: { bodyFeatureId: 'body', index: 0,
        fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1, position: [0, 0, 0], axis: [0, 0, 1], radius: null } } }];
    openUnits(null, { components: [component('arm', { kind: 'part', partRef: 'arm' })], contextReferences });
    (button(detachItem('host', vi.fn()), 'controlGuide.button.assemblyDetachAccessories').props.onClick as () => void)();
    expect([unitOf('A'), unitOf('B')].map((unit) => unit.contextReferences)).toEqual([[], contextReferences]);
    expect(useAppStore.getState().fileMessage).toEqual({ key: 'file.contextLinksLost', failed: false,
      parameters: { count: '1', references: 'arm' } });
    useAppStore.getState().undoAssembly();
    expect(unitOf('A').contextReferences).toEqual(contextReferences);
    expect(useAppStore.getState().fileMessage).toBeNull();
  });

  it('外側の組立の合致が付属を指す時は、外さずに知らせる', () => {
    const document = openUnits(['A', 'cap']);
    (button(detachItem('host', vi.fn()), 'controlGuide.button.assemblyDetachAccessories').props.onClick as () => void)();
    expect(useAppStore.getState().assembly).toBe(document);
    expect(useAppStore.getState().fileMessage).toEqual({ key: 'assembly.accessory.detachReferenced', failed: true });
  });
});
