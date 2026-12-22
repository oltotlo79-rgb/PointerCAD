/**
 * 置いた角鋼管の区画の「鋼材の寸法・実測値を直す」(X-14): 角の実測値を入れて適用すると、形を確かめてから部品の元が替わり、置いた後の
 * 寸法に角の半径が出る事と、ほかの記録が指す部品は替えない事。形の計算は偽物(箱を返す)で、カーネルは起動しない。useState だけを
 * 検査の中で受け取り、本物の受け口(onClick・onChange・onSubmit)を呼ぶ(CatalogFamilyPicker.test.tsx と同じ考え)。
 */
import {
  addComponent, buildStandardPartFromSource, createAssemblyDocument, createCatalogItemSource, createComponentFor,
  PRODUCT_CATALOG_REGISTRY, resolveAssembly, type AssemblyDocument, type SolidBody, type StandardPartSource,
} from '@pointercad/model';
import { weldTestBox } from '@pointercad/model/testing/ui-fixtures';
import React, { Children, isValidElement, type ReactElement, type ReactNode, type SetStateAction } from 'react';
import type * as ImportedReactTypes from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { t, type MessageKey } from '../i18n/t.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { DimensionFigure } from './DimensionFigure.js';
import { familyFigurePart } from './dimensionTable.js';
import { MeasuredSteelStockOptions } from './MeasuredSpringOptions.js';

const FAMILY = 'steel-stock-rect-tubes';
/** 標準の鍵の行(公表された呼び寸法)、規格を参照する行(参考断面)、参考の半径だけの未確認の行。 */
const PUBLISHED = 'd-ff49790053f16b56', REFERENCED = 'd-5f19ca7c2a0482f7', UNVERIFIED = 'd-d2efa0a70be6bc4f';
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
    found.push(child);
    found.push(...elements(child.props.children as ReactNode));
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
const text = (element: Element): string => renderToStaticMarkup(<>{element.props.children as ReactNode}</>);

function loadedRow(item: string) {
  const family = PRODUCT_CATALOG_REGISTRY.loaded(FAMILY);
  const row = family?.rows.find(({ key }) => key === item);
  if (family === undefined || row === undefined) throw new Error(`Missing tube row ${item}`);
  return { family, row };
}

/** 角鋼管 2 本の組立を開いて 1 本目を選ぶ。`mated` の時は 1 本目を合致が指す。 */
function openTubes(item: string, mated: boolean) {
  const { family, row } = loadedRow(item);
  const source = createCatalogItemSource(family, row, { length: '50' });
  const place = (assembly: AssemblyDocument): AssemblyDocument =>
    addComponent(assembly, createComponentFor(assembly, source, { partName: family.partName(row, { length: '50' }) }));
  const placed = place(place(createAssemblyDocument('角の実測')));
  const [first, second] = placed.components;
  const document: AssemblyDocument = !mated ? placed : { ...placed, mates: [{ id: 'mate-1', name: 'mate-1', kind: 'coincident',
    a: { kind: 'origin', componentId: first.id, element: 'origin' }, b: { kind: 'origin', componentId: second.id, element: 'origin' },
    flipped: false, suppressed: false }] };
  const resolvePlacementPreview = vi.fn(() => Promise.resolve([BODY]));
  useAppStore.getState().openAssembly(document);
  const { assembly: opened } = useAppStore.getState();
  if (opened === null) throw new Error('Could not open the tube assembly');
  useAppStore.setState({
    isComputing: false, selection: [first.id],
    assemblyView: { sourceDocument: opened, resolved: resolveAssembly(opened, { standardPart: buildStandardPartFromSource }),
      bodies: new Map(), appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() },
    assemblyReplacementRunner: { resolve: () => Promise.resolve([BODY]), resolvePlacementPreview,
      settlePlacementPreviews: () => Promise.resolve(true) },
  });
  const state: HookState = { values: [], index: 0 };
  const current = (): StandardPartSource => {
    const saved = useAppStore.getState().assembly?.components.find(({ id }) => id === first.id)?.source;
    if (saved?.kind !== 'standardPart') throw new Error('Missing the placed tube');
    return saved;
  };
  /** 区画の中身と、その中の直しの欄の中身。 */
  const render = (): { readonly panel: Element[]; readonly editor: Element[] } => {
    const panel = renderComponent({ values: [], index: 0 }, () => MeasuredSteelStockOptions({ componentId: first.id, source: current() }));
    const child = one(panel, ({ props }) => props.editor !== undefined);
    const inputs = child.type as (props: Record<string, unknown>) => ReactNode;
    return { panel, editor: renderComponent(state, () => inputs(child.props)) };
  };
  return { source, current, render, resolvePlacementPreview };
}

function button(nodes: Element[], title: MessageKey): Element {
  return one(nodes, (element) => element.type === 'button' && element.props.title === t(title));
}
function corners(nodes: Element[]): Element {
  return one(nodes, (element) => element.type === 'textarea' && element.props.title === t('catalog.steelStock.rectTubeCornersGuide'));
}
/** 釦を押して直しの欄を開き、角の実測値を入れて適用を押す。 */
function enterCorners(tube: ReturnType<typeof openTubes>, value: string): void {
  const start = button(tube.render().editor, 'catalog.steelStock.reedit');
  expect(start.props.disabled).toBe(false);
  (start.props.onClick as () => void)();
  const input = corners(tube.render().editor);
  expect(input.props.value).toBe('[]');
  (input.props.onChange as (event: { currentTarget: { value: string } }) => void)({ currentTarget: { value } });
  const { editor } = tube.render();
  expect(corners(editor).props.value).toBe(value);
  expect(button(editor, 'catalog.mechanical.measuredSpring.apply').props.disabled).toBe(false);
  const form = one(editor, (element) => element.type === 'form');
  (form.props.onSubmit as (event: { preventDefault: () => void }) => void)({ preventDefault: () => undefined });
}
/** 置いた後の寸法の一覧(名前と、値・単位)。 */
function savedDimensions(panel: Element[]): (readonly [string, string])[] {
  const names = panel.filter(({ type }) => type === 'dt').map(text);
  const values = panel.filter(({ type }) => type === 'dd').map(text);
  expect(values).toHaveLength(names.length);
  return names.map((name, index) => [name, values[index]]);
}

beforeEach(async () => {
  resetTestStore();
  vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
  await PRODUCT_CATALOG_REGISTRY.ensure([FAMILY]);
});
afterEach(() => { vi.restoreAllMocks(); resetTestStore(); });

it.each([['公表された呼び寸法の行', PUBLISHED, true], ['参考断面の行', REFERENCED, false]] as const)(
  '%s: 置いた後に角の実測値を入れると部品の元が替わり、寸法に角の半径が出る', async (_name, item, listedBefore) => {
    const tube = openTubes(item, false);
    expect(savedDimensions(tube.render().panel).length > 0).toBe(listedBefore);
    enterCorners(tube, '[4,2]');
    await vi.waitFor(() => {
      expect(tube.current().options).toEqual({ family: FAMILY, item, length: '50', measurements: '[4,2]' });
    });
    expect(tube.resolvePlacementPreview).toHaveBeenCalledOnce();
    expect(useAppStore.getState().assembly?.components[1].source).toEqual(tube.source);
    expect(useAppStore.getState().assemblyUndoStack?.past).toHaveLength(1);
    const listed = savedDimensions(tube.render().panel);
    expect(listed).toContainEqual([t('catalog.dimension.outerCornerRadius'), '4 mm']);
    expect(listed).toContainEqual([t('catalog.dimension.innerCornerRadius'), '2 mm']);
  });

it('合致が指す角鋼管は、角の実測値を入れても替えずに理由を出す', async () => {
  const tube = openTubes(PUBLISHED, true);
  const before = useAppStore.getState().assembly;
  const reason = t('catalog.mechanical.measuredSpring.editReferenced');
  expect(tube.render().panel.filter(({ type }) => type === 'p').map(text)).toContain(reason);
  enterCorners(tube, '[4,2]');
  await vi.waitFor(() => {
    expect(text(one(tube.render().editor, ({ props }) => props.role === 'alert'))).toBe(reason);
  });
  expect(tube.resolvePlacementPreview).not.toHaveBeenCalled();
  expect(useAppStore.getState().assembly).toBe(before);
});

it.each([PUBLISHED, REFERENCED, UNVERIFIED])('%s: 但し書きは、作れる角の実測値を入れた時だけ替わる', (item) => {
  const { family, row } = loadedRow(item);
  const rowMark = { kind: row.verified ? 'confirmed' : 'unverified', parts: [row.note] };
  const unchanged: readonly Readonly<Record<string, string>>[] =
    [{}, { measurements: '[]' }, { measurements: ' [ ] ' }, { measurements: '[99,2]' }];
  for (const values of unchanged) {
    expect(familyFigurePart(family, row, { length: '50', ...values }).marks, JSON.stringify(values)).toEqual([rowMark]);
  }
  const part = familyFigurePart(family, row, { length: '50', measurements: ' [ 4 , 2 ] ' });
  expect(part.rows.filter(({ key }) => key.endsWith('CornerRadius')).map(({ value }) => value)).toEqual([4, 2]);
  const shown = renderToStaticMarkup(<DimensionFigure part={part} />);
  expect(shown).toContain(t('catalog.dimensionFigure.measuredCorners').replace('{parts}', ''));
  expect(shown).not.toContain(t('catalog.dimensionFigure.confirmed').replace('{parts}', ''));
  expect(shown).not.toContain('参考形状');
  // 角のほかの寸法が未確認の行は、要確認の印を残す。
  expect(shown.includes(t('catalog.dimensionFigure.unverified').replace('{parts}', ''))).toBe(!row.verified);
});
