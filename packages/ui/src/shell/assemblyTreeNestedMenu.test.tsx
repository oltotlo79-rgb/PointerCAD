import React, { Children, isValidElement, type ReactElement, type ReactNode, type SetStateAction } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expressionValueFromNumber } from '@pointercad/expression';
import {
  createAssemblyDocument, createEmptyPartDocument, embedPart, EMPTY_PART_LIBRARY, resolveAssembly,
  type AssemblyComponent, type AssemblyDocument, type ComponentSource, type JointOccurrenceInputs,
} from '@pointercad/model';
import { t } from '../i18n/t.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { AssemblyTree } from './AssemblyTree.js';
import type * as ImportedReactTypes from 'react';

// Node has no DOM. Keep the tree's local hook state between renders (same harness as FeatureTree.test.tsx) and drive the real
// row controls and menu items. Native focus and pointer dispatch are covered by the screen tests.
const hooks = vi.hoisted(() => ({ values: [] as unknown[], refs: [] as { current: unknown }[], state: 0, ref: 0 }));
vi.mock('react', async importOriginal => {
  const original = await importOriginal<typeof ImportedReactTypes>();
  return {
    ...original,
    useState: <S,>(initial: S | (() => S)) => {
      const index = hooks.state++;
      if (index === hooks.values.length) hooks.values.push(typeof initial === 'function' ? (initial as () => S)() : initial);
      return [hooks.values[index] as S, (next: SetStateAction<S>) => {
        hooks.values[index] = typeof next === 'function' ? (next as (previous: S) => S)(hooks.values[index] as S) : next;
      }];
    },
    useRef: <T,>(initial: T) => {
      const index = hooks.ref++;
      if (index === hooks.refs.length) hooks.refs.push({ current: initial });
      return hooks.refs[index] as { current: T };
    },
    useEffect: vi.fn(),
    useLayoutEffect: vi.fn(),
  };
});

type Element = ReactElement<Record<string, unknown>>;
type Render = (props: Record<string, unknown>) => ReactNode;

/** Renders one function component inside a render pass (its store hooks need one) and returns what it returned. */
function expand(type: Render, props: Record<string, unknown>): ReactNode {
  let tree: ReactNode = null;
  function Probe() { tree = type(props); return null; }
  renderToStaticMarkup(React.createElement(Probe));
  return tree;
}
function elements(node: ReactNode): Element[] {
  const found: Element[] = [];
  Children.forEach(node, child => {
    if (!isValidElement<Record<string, unknown>>(child)) return;
    found.push(child);
    // The nested row menu items are a local component of the tree (props path + close): expand it to reach its buttons.
    if (typeof child.type === 'function' && Array.isArray(child.props.path) && typeof child.props.close === 'function') {
      found.push(...elements(expand(child.type as Render, child.props)));
      return;
    }
    found.push(...elements(child.props.children as ReactNode));
  });
  return found;
}
function render(): Element[] {
  hooks.state = 0;
  hooks.ref = 0;
  let tree: ReactNode = null;
  function Probe() { tree = AssemblyTree(); return null; }
  renderToStaticMarkup(React.createElement(Probe));
  return elements(tree);
}
function one(nodes: Element[], predicate: (element: Element) => boolean): Element {
  const matches = nodes.filter(predicate);
  expect(matches).toHaveLength(1);
  return matches[0];
}
function row(nodes: Element[], key: string): Element {
  return one(nodes, element => element.props['data-name-search-key'] === key);
}
const trigger = (rowElement: Element): Element => one(elements(rowElement), element => element.props['aria-haspopup'] === 'menu');
const menuItems = (nodes: Element[]): Element[] => nodes.filter(element => element.props.role === 'menuitem');
function click(element: Element, currentTarget: object = {}): void {
  (element.props.onClick as (event: { currentTarget: object }) => void)({ currentTarget });
}

function component(id: string, source: ComponentSource): AssemblyComponent {
  return { id, name: id, source, placement: { position: [expressionValueFromNumber(0), expressionValueFromNumber(0),
    expressionValueFromNumber(0)], rotation: [0, 0, 0, 1] }, fixed: false, visible: true, suppressed: false };
}

/** leaf = `arm`; mid = `mid-base` + the leaf as `M`; the parent places mid twice as A and B (one shared definition). */
async function publish(): Promise<void> {
  const embedded = await embedPart(EMPTY_PART_LIBRARY, createEmptyPartDocument(), 'plate.pcad', 'plate.pcad',
    { importedAt: '2026-01-01T00:00:00.000Z' });
  const part = { kind: 'part', partRef: embedded.partRef } as const;
  const leaf: AssemblyDocument = { ...createAssemblyDocument('leaf'), components: [component('arm', part)] };
  const mid: AssemblyDocument = { ...createAssemblyDocument('mid'),
    components: [component('mid-base', part), component('M', { kind: 'subAssembly', assemblyRef: 'leaf' })] };
  const subAssemblies = new Map([['leaf', leaf], ['mid', mid]]);
  const library = { ...embedded.library, assemblies: subAssemblies };
  const document: AssemblyDocument = { ...createAssemblyDocument('parent'), components: [
    component('A', { kind: 'subAssembly', assemblyRef: 'mid' }), component('B', { kind: 'subAssembly', assemblyRef: 'mid' })] };
  useAppStore.getState().openAssembly(document, library);
  const source: JointOccurrenceInputs = { document, library, subAssemblies };
  useAppStore.setState({ isComputing: false, assemblyView: { sourceDocument: document, source,
    resolved: resolveAssembly(document, { library, subAssemblies }), bodies: new Map(), appearances: new Map(), diagnosis: null,
    mateTargetErrors: new Map(), mateTargets: new Map(), jointFrames: new Map() } });
}

/** The component at `path`, walked through the current library. */
function placed(path: readonly string[]): AssemblyComponent | undefined {
  const { assembly, assemblyLibrary } = useAppStore.getState();
  let owner: AssemblyDocument | undefined = assembly ?? undefined;
  let found: AssemblyComponent | undefined;
  for (const id of path) {
    found = owner?.components.find(item => item.id === id);
    owner = found?.source.kind === 'subAssembly' ? assemblyLibrary.assemblies?.get(found.source.assemblyRef) : undefined;
  }
  return found;
}

beforeEach(async () => {
  hooks.values = []; hooks.refs = [];
  resetTestStore();
  vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
  vi.stubGlobal('window', { innerWidth: 1440, innerHeight: 900 });
  await publish();
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); resetTestStore(); });

describe('row menu of a component inside a subassembly (X-07 C)', () => {
  it('puts the menu trigger on nested component rows as well as top-level rows', () => {
    const nodes = render();
    for (const key of ['component:A', 'component:A/M', 'component:A/M/arm', 'component:B/mid-base']) {
      expect(trigger(row(nodes, key)).props.title).toBe(t('featureTree.menuTooltip'));
    }
  });

  it('offers show/hide, suppress and replace only, and hides the part under A only', () => {
    click(trigger(row(render(), 'component:A/M/arm')), { focus: vi.fn(), getBoundingClientRect: () => ({ left: 180, top: 74, width: 20, height: 26 }) });
    const items = menuItems(render());
    expect(items.map(item => item.props.children)).toEqual([t('featureTree.hide'), t('featureTree.suppress'), t('assembly.tool.replacePart')]);
    expect(items.map(item => item.props.title)).toEqual([t('controlGuide.button.assemblyVisible'),
      t('controlGuide.button.assemblySuppress'), t('propertyPanel.assemblyNested.replaceGuide')]);
    // No replacement runner in this store: the replace item is shown but cannot be pressed.
    expect(items[2].props.disabled).toBe(true);
    click(items[0]);
    expect(placed(['A', 'M', 'arm'])?.visible).toBe(false);
    expect(placed(['B', 'M', 'arm'])?.visible).toBe(true);
    expect(render().filter(element => element.props.role === 'menu')).toHaveLength(0);
  });

  it('opens the same menu from a right click on a nested row, selecting that row, with replace ready when idle', () => {
    useAppStore.setState({ assemblyReplacementRunner: { resolve: () => Promise.resolve([]) } });
    const event = { preventDefault: vi.fn(), clientX: 100, clientY: 100, currentTarget: { querySelector: () => null } };
    (row(render(), 'component:A/mid-base').props.onContextMenu as (value: typeof event) => void)(event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(useAppStore.getState().selection).toEqual(['A/mid-base']);
    const items = menuItems(render());
    expect(items).toHaveLength(3);
    expect(items[2].props.disabled).toBe(false);
    click(items[1]);
    expect(placed(['A', 'mid-base'])?.suppressed).toBe(true);
    expect(placed(['B', 'mid-base'])?.suppressed).toBe(false);
  });
});
