import React from 'react';
import {
  absoluteCoordinate, addComponent, appendReference, appendSolid, createAssemblyDocument, createComponentFor, createDrawingDocument,
  createEmptyPartDocument, EMPTY_PART_LIBRARY, resolveAssembly,
} from '@pointercad/model';
import { standardPlacedTarget } from '../assembly/catalogSearch.js';
import { DEFAULT_STANDARD_PART_PICKER } from '../assembly/standardPartPicker.js';
import { t } from '../i18n/t.js';
import { pointReferenceCoordinate } from '../sketch/selectedPointEnds.js';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bodyFor, extrudeFeature, resetTestStore, resultFor } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { RadialCommandMenu } from './RadialCommandMenu.js';
import type * as ImportedReactTypes from 'react';
import type { attachRadialMenuGesture } from './attachRadialMenuGesture.js';

type RadialMenuAttachmentOptions = Parameters<typeof attachRadialMenuGesture>[1];

const effects: Array<() => void | (() => void)> = [];
let onChoose: RadialMenuAttachmentOptions['choose'] | null = null;
let attachment: RadialMenuAttachmentOptions | null = null;
let menuRender: { shown: unknown; states: number; refs: number; cells: Array<{ current: unknown }> } | null = null;

vi.mock('react', async importOriginal => {
  const react = await importOriginal<typeof ImportedReactTypes>();
  return { ...react,
    useEffect: vi.fn((effect: () => void | (() => void)) => { effects.push(effect); }),
    useState: (initial: unknown) => {
      const actual = react.useState(initial), fixture = menuRender;
      if (fixture === null || fixture.states++ !== 0) return actual;
      return [fixture.shown, (next: unknown) => { fixture.shown = next; }];
    },
    useRef: (initial: unknown) => {
      const actual = react.useRef(initial), fixture = menuRender;
      if (fixture === null) return actual;
      const index = fixture.refs++, saved = fixture.cells[index];
      if (saved !== undefined) return saved;
      fixture.cells.push(actual);
      return actual;
    },
  };
});
vi.mock('./attachRadialMenuGesture.js', () => ({
  attachRadialMenuGesture: vi.fn((_surface: HTMLElement, options: RadialMenuAttachmentOptions) => {
    onChoose = options.choose;
    attachment = options;
    return { choose: vi.fn(), cancel: vi.fn(), detach: vi.fn() };
  }),
}));

afterEach(() => {
  effects.length = 0;
  onChoose = null;
  attachment = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetTestStore();
});

describe('Choosing an unavailable radial command', () => {
  it('connects the drawing-only observer and renders its eight existing commands', () => {
    resetTestStore();
    useAppStore.getState().openDrawing(createDrawingDocument('radial drawing', {
      sourceRef: 'source', sourceKind: 'part', fileName: 'box.pcad', path: '', contentHash: 'hash', importedAt: '',
    }));
    class Surface { matches(selector: string): boolean { return selector === '.pcad-drawing-svg'; } }
    vi.stubGlobal('HTMLElement', class {}); vi.stubGlobal('SVGElement', Surface);
    vi.stubGlobal('MutationObserver', class { observe(): void {} disconnect(): void {} });
    vi.stubGlobal('document', { querySelector: () => null });
    const surface = new Surface();
    class Viewport { querySelector(): Surface { return surface; } }
    vi.stubGlobal('HTMLDivElement', Viewport);
    const parent = new Viewport();
    if (!(parent instanceof HTMLDivElement)) throw new Error('viewport element');
    menuRender = { shown: null, states: 0, refs: 0, cells: [] };
    const snapshot = vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
    let dispose: ReturnType<(typeof effects)[number]> = undefined;
    try {
      renderToStaticMarkup(<RadialCommandMenu viewport={{ current: parent }} />);
      dispose = effects[0]?.();
      expect(attachment?.clickOnly).toBe(true); expect(attachment?.observeDrawingDown).toBe(true);
      attachment?.show({ pointerId: 1, armed: true, selected: null,
        geometry: { center: { x: 200, y: 200 }, outerRadius: 152, cancelRadius: 32 } }, true);
      expect(menuRender.shown).not.toBeNull(); menuRender.states = 0; menuRender.refs = 0;
      const markup = renderToStaticMarkup(<RadialCommandMenu viewport={{ current: parent }} />);
      expect([...markup.matchAll(/data-command-id="([^"]+)"/g)].map(match => match[1])).toEqual([
        'toolbar.drawing.baseView', 'toolbar.drawing.dimension', 'toolbar.drawing.note', 'toolbar.drawing.centerMark',
        'toolbar.drawing.export', 'file.save', 'drawing.cancelTool', 'history.undo',
      ]);
    } finally {
      if (typeof dispose === 'function') dispose();
      snapshot.mockRestore(); menuRender = null;
    }
  });
  it.each([false, true])('vertex-only menu uses the shared execution decision, stale=%s', stale => {
    resetTestStore();
    const state = () => useAppStore.getState();
    const document = appendSolid(createEmptyPartDocument(), extrudeFeature('solid-1'));
    const body = { ...bodyFor('solid-1'),
      mesh: { ...bodyFor('solid-1').mesh, positions: new Float32Array([0, 0, 0, 10, 20, 30]) },
      vertices: [{ index: 0, position: [0, 0, 0] as const }, { index: 1, position: [10, 20, 30] as const }] };
    state().resetDocument(document); state().recordRecomputeRequest(1);
    state().applyRecompute(document, { ...resultFor(document), generation: 1, bodies: [body] });
    state().recordRecomputeCompletion(1, 'success');
    state().setSelection(['solid-1#vertex:0', 'solid-1#vertex:1'], { kind: 'pick' });
    class Surface { matches(selector: string): boolean { return selector === '.pcad-viewport__canvas'; } }
    vi.stubGlobal('HTMLElement', Surface); vi.stubGlobal('SVGElement', class {});
    vi.stubGlobal('MutationObserver', class { observe(): void {} disconnect(): void {} });
    vi.stubGlobal('document', { querySelector: () => null });
    const surface = new Surface();
    class Viewport { querySelector(): Surface { return surface; } }
    vi.stubGlobal('HTMLDivElement', Viewport);
    const parent = new Viewport();
    if (!(parent instanceof HTMLDivElement)) throw new Error('viewport element');
    const snapshot = vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
    try { renderToStaticMarkup(<RadialCommandMenu viewport={{ current: parent }} />); }
    finally { snapshot.mockRestore(); }
    const dispose = effects[0]?.();
    try {
      expect(attachment?.allowSelectionModifiers?.()).toBe(true);
      expect(attachment?.clickOnly).toBe(true);
      expect(attachment?.observeDrawingDown).toBe(false);
      attachment?.show({ pointerId: 1, armed: true, selected: 1,
        geometry: { center: { x: 200, y: 200 }, outerRadius: 152, cancelRadius: 32 } }, true);
      const before = state();
      if (stale) state().recordRecomputeRequest(2);
      onChoose?.(1);
      if (stale) {
        expect(state().document).toBe(before.document);
        expect(state().undoStack).toBe(before.undoStack);
        expect(state().fileMessage?.failed).toBe(true);
      } else {
        expect(state().sketch.features.at(-1)).toMatchObject({ kind: 'line', planeId: 'free',
          from: { base: { kind: 'subShape' } }, to: { base: { kind: 'subShape' } } });
        expect(state().undoStack.past).toHaveLength(before.undoStack.past.length + 1);
      }
    } finally { if (typeof dispose === 'function') dispose(); }
  });
  it.each([false, true])('three selected vertices offer the shared face decision in the same slot, stale=%s', stale => {
    resetTestStore();
    const state = () => useAppStore.getState();
    const document = appendSolid(createEmptyPartDocument(), extrudeFeature('solid-1'));
    const body = { ...bodyFor('solid-1'),
      mesh: { ...bodyFor('solid-1').mesh, positions: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]) },
      vertices: [{ index: 0, position: [0, 0, 0] as const }, { index: 1, position: [10, 0, 0] as const },
        { index: 2, position: [0, 10, 0] as const }] };
    state().resetDocument(document); state().recordRecomputeRequest(1);
    state().applyRecompute(document, { ...resultFor(document), generation: 1, bodies: [body] });
    state().recordRecomputeCompletion(1, 'success');
    state().setSelection(['solid-1#vertex:0', 'solid-1#vertex:1', 'solid-1#vertex:2'], { kind: 'pick' });
    class Surface { matches(selector: string): boolean { return selector === '.pcad-viewport__canvas'; } }
    vi.stubGlobal('HTMLElement', Surface); vi.stubGlobal('SVGElement', class {});
    vi.stubGlobal('MutationObserver', class { observe(): void {} disconnect(): void {} });
    vi.stubGlobal('document', { querySelector: () => null });
    const surface = new Surface();
    class Viewport { querySelector(): Surface { return surface; } }
    vi.stubGlobal('HTMLDivElement', Viewport);
    const parent = new Viewport();
    if (!(parent instanceof HTMLDivElement)) throw new Error('viewport element');
    const snapshot = vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
    try { renderToStaticMarkup(<RadialCommandMenu viewport={{ current: parent }} />); }
    finally { snapshot.mockRestore(); }
    const dispose = effects[0]?.();
    try {
      expect(attachment?.allowSelectionModifiers?.()).toBe(true);
      attachment?.show({ pointerId: 1, armed: true, selected: 1,
        geometry: { center: { x: 200, y: 200 }, outerRadius: 152, cancelRadius: 32 } }, true);
      const before = state();
      if (stale) state().recordRecomputeRequest(2);
      onChoose?.(1);
      if (stale) {
        expect(state().document).toBe(before.document);
        expect(state().undoStack).toBe(before.undoStack);
        expect(state().fileMessage).toEqual({ key: 'sketch.facePoints.computing', failed: true });
      } else {
        expect(state().sketch.features.slice(-4).map(feature => feature.kind)).toEqual(['line', 'line', 'line', 'face']);
        expect(state().sketch.features.at(-1)).toMatchObject({ kind: 'face', planeId: 'free' });
        expect(state().undoStack.past).toHaveLength(before.undoStack.past.length + 1);
      }
    } finally { if (typeof dispose === 'function') dispose(); }
  });
  it.each([false, true])('renders and executes the reference-point slot with its real shared decision, unsupported=%s', unsupported => {
    resetTestStore();
    const state = () => useAppStore.getState();
    const document = appendReference(createEmptyPartDocument(), { id: 'reference-1', name: 'P', visible: true,
      kind: 'referencePoint', definition: { kind: 'coordinate',
        at: unsupported ? pointReferenceCoordinate('point-1') : absoluteCoordinate(10, 15, 10) } });
    state().resetDocument(document); state().recordRecomputeRequest(1);
    state().applyRecompute(document, { ...resultFor(document), generation: 1 });
    state().recordRecomputeCompletion(1, 'success');
    state().setSelection(['reference-1']);
    class Surface { matches(selector: string): boolean { return selector === '.pcad-viewport__canvas'; } }
    vi.stubGlobal('HTMLElement', Surface); vi.stubGlobal('SVGElement', class {});
    vi.stubGlobal('MutationObserver', class { observe(): void {} disconnect(): void {} });
    vi.stubGlobal('document', { querySelector: () => null });
    const surface = new Surface();
    class Viewport { querySelector(): Surface { return surface; } }
    vi.stubGlobal('HTMLDivElement', Viewport);
    const parent = new Viewport();
    if (!(parent instanceof HTMLDivElement)) throw new Error('viewport element');
    const fixture = { shown: null, states: 0, refs: 0, cells: [] };
    menuRender = fixture;
    const snapshot = vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
    let dispose: ReturnType<(typeof effects)[number]> = undefined;
    try {
      renderToStaticMarkup(<RadialCommandMenu viewport={{ current: parent }} />);
      dispose = effects[0]?.();
      expect(attachment).not.toBeNull();
      attachment?.show({ pointerId: 1, armed: true, selected: 1,
        geometry: { center: { x: 200, y: 200 }, outerRadius: 152, cancelRadius: 32 } }, true);
      expect(menuRender.shown).not.toBeNull();
      menuRender.states = 0; menuRender.refs = 0;
      const markup = renderToStaticMarkup(<RadialCommandMenu viewport={{ current: parent }} />);
      const tag = markup.match(/<button\b[^>]*data-command-id="sketch\.pointAtReference"[^>]*>/)?.[0];
      expect(tag).toBeDefined();
      expect(tag).toContain('data-radial-slot="1"');
      const label = renderToStaticMarkup(<>{t('command.sketch.pointAtReference')}</>);
      const description = renderToStaticMarkup(<>{t(unsupported ? 'sketch.referencePoint.unsupported' : 'radial.pointAtReferenceHint')}</>);
      expect(tag).toContain(`title="${label}: ${description}"`);
      expect(markup).toContain(`${label}: ${description}`);
      const before = state();
      if (unsupported) expect(tag).toContain('aria-disabled="true"');
      else expect(tag).not.toContain('aria-disabled');
      onChoose?.(1);
      if (unsupported) {
        expect(state().document).toBe(before.document);
        expect(state().undoStack).toBe(before.undoStack);
        expect(state().fileMessage).toEqual({ key: 'sketch.referencePoint.unsupported', failed: true });
      } else {
        expect(state().sketch.features.at(-1)).toMatchObject({ kind: 'point',
          at: { mode: 'relative', base: { kind: 'point', pointId: 'reference-1' } } });
        expect(state().undoStack.past).toHaveLength(before.undoStack.past.length + 1);
      }
    } finally {
      if (typeof dispose === 'function') dispose();
      snapshot.mockRestore();
      menuRender = null;
    }
  });
  it('shows the shared reason and preserves ongoing computation and progress', () => {
    resetTestStore();
    const progress = { featureId: 'feature-1', index: 0, total: 2, label: 'Calculating' };
    useAppStore.setState({ isComputing: true, recomputeProgress: progress });
    class Surface { matches(): boolean { return true; } }
    vi.stubGlobal('HTMLElement', Surface);
    vi.stubGlobal('SVGElement', class {});
    vi.stubGlobal('MutationObserver', class { observe(): void {} disconnect(): void {} });
    const surface = new Surface();
    const parent = { querySelector: () => surface } as unknown as HTMLDivElement;
    const snapshot = vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
    try { renderToStaticMarkup(<RadialCommandMenu viewport={{ current: parent }} />); }
    finally { snapshot.mockRestore(); }
    const dispose = effects[0]?.();
    expect(onChoose).not.toBeNull();
    // Slot 7 is Undo; a fresh document has no action to undo.
    onChoose?.(7);
    expect(useAppStore.getState().fileMessage).toEqual({ key: 'command.unavailable.undo', failed: true });
    expect(useAppStore.getState().isComputing).toBe(true);
    expect(useAppStore.getState().recomputeProgress).toBe(progress);
    expect(useAppStore.getState().errorMessage).toBeNull();
    if (typeof dispose === 'function') dispose();
  });
  it('置く前の回しを持てる頼みの間は、輪を置く途中の 8 つに替えて短い名前で出し、右の項目で Z +90°、右下の項目で数の欄を開く(R-03)', () => {
    resetTestStore();
    const state = () => useAppStore.getState();
    state().openAssembly(createAssemblyDocument('組立'), EMPTY_PART_LIBRARY);
    useAppStore.setState({ standardPartPickerOpen: true });
    const { choiceKey, lengthSource, dimensionSeries, threadSeries } = DEFAULT_STANDARD_PART_PICKER;
    state().toggleComponentPick('placementPoint', [], { kind: 'standardPart', category: 'hexBolt', choiceKey, lengthSource,
      dimensionSeries, threadSeries, accessory: undefined,
      recent: standardPlacedTarget('hexBolt', choiceKey, dimensionSeries, { material: 'SS400', shape: null }, lengthSource) });
    class Surface { matches(selector: string): boolean { return selector === '.pcad-viewport__canvas'; } }
    vi.stubGlobal('HTMLElement', Surface); vi.stubGlobal('SVGElement', class {});
    vi.stubGlobal('MutationObserver', class { observe(): void {} disconnect(): void {} });
    vi.stubGlobal('document', { querySelector: () => null });
    const surface = new Surface();
    class Viewport { querySelector(): Surface { return surface; } }
    vi.stubGlobal('HTMLDivElement', Viewport);
    const parent = new Viewport();
    if (!(parent instanceof HTMLDivElement)) throw new Error('viewport element');
    menuRender = { shown: null, states: 0, refs: 0, cells: [] };
    const snapshot = vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
    let dispose: ReturnType<(typeof effects)[number]> = undefined;
    try {
      renderToStaticMarkup(<RadialCommandMenu viewport={{ current: parent }} />);
      dispose = effects[0]?.();
      attachment?.show({ pointerId: 1, armed: true, selected: null,
        geometry: { center: { x: 200, y: 200 }, outerRadius: 152, cancelRadius: 32 } }, true);
      expect(menuRender.shown).not.toBeNull(); menuRender.states = 0; menuRender.refs = 0;
      const markup = renderToStaticMarkup(<RadialCommandMenu viewport={{ current: parent }} />);
      expect([...markup.matchAll(/data-command-id="([^"]+)"/g)].map(match => match[1])).toEqual([
        'placement.turnXPlus', 'placement.turnYPlus', 'placement.turnZPlus', 'placement.angleInput',
        'placement.turnXMinus', 'placement.turnYMinus', 'placement.turnZMinus', 'placement.resetTurns',
      ]);
      expect(markup).toContain(`>${t('radial.placement.turnZPlus')}</button>`);
      expect(markup).toContain(`>${t('radial.placement.angleInput')}</button>`);
      onChoose?.(2);
      expect(state().assemblyComponentPick?.placementRotation).toEqual({ turns: [{ axis: 2, angleDeg: 90 }], pending: null });
      onChoose?.(3);
      expect(state().assemblyComponentPick?.placementRotation).toEqual({ turns: [{ axis: 2, angleDeg: 90 }],
        pending: { axis: 2, angleDeg: 0 } });
      expect(state().assembly?.components).toHaveLength(0);
    } finally {
      if (typeof dispose === 'function') dispose();
      snapshot.mockRestore(); menuRender = null;
    }
  });
  it('組立で部品を 1 つ選び表示がある時は、輪の右上を「選んだ部品を回す」に替え、押すとその部品の回す欄を開く頼みを出す(R-04)', () => {
    resetTestStore();
    const state = () => useAppStore.getState();
    const empty = createAssemblyDocument('組立');
    const assembly = addComponent(empty, createComponentFor(empty, { kind: 'part', partRef: 'a' }, { partName: 'A' }));
    const componentId = assembly.components[0]?.id;
    if (componentId === undefined) throw new Error('one component is expected');
    state().openAssembly(assembly, EMPTY_PART_LIBRARY);
    useAppStore.setState({ selection: [componentId], assemblyView: { sourceDocument: assembly, resolved: resolveAssembly(assembly),
      bodies: new Map(), appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() } });
    class Surface { matches(selector: string): boolean { return selector === '.pcad-viewport__canvas'; } }
    vi.stubGlobal('HTMLElement', Surface); vi.stubGlobal('SVGElement', class {});
    vi.stubGlobal('MutationObserver', class { observe(): void {} disconnect(): void {} });
    vi.stubGlobal('document', { querySelector: () => null });
    const surface = new Surface();
    class Viewport { querySelector(): Surface { return surface; } }
    vi.stubGlobal('HTMLDivElement', Viewport);
    const parent = new Viewport();
    if (!(parent instanceof HTMLDivElement)) throw new Error('viewport element');
    menuRender = { shown: null, states: 0, refs: 0, cells: [] };
    const snapshot = vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
    let dispose: ReturnType<(typeof effects)[number]> = undefined;
    try {
      renderToStaticMarkup(<RadialCommandMenu viewport={{ current: parent }} />);
      dispose = effects[0]?.();
      attachment?.show({ pointerId: 1, armed: true, selected: null,
        geometry: { center: { x: 200, y: 200 }, outerRadius: 152, cancelRadius: 32 } }, true);
      expect(menuRender.shown).not.toBeNull(); menuRender.states = 0; menuRender.refs = 0;
      const markup = renderToStaticMarkup(<RadialCommandMenu viewport={{ current: parent }} />);
      expect([...markup.matchAll(/data-command-id="([^"]+)"/g)].map(match => match[1])).toEqual([
        'toolbar.assembly.placePart', 'assembly.rotateComponent', 'toolbar.mate.coincident', 'toolbar.mate.distance',
        'toolbar.assembly.toggleFixed', 'toolbar.assemblyUtility.bom', 'toolbar.view.home', 'history.undo',
      ]);
      expect(markup).toContain(`>${t('command.assembly.rotateComponent')}</button>`);
      onChoose?.(1);
      expect(state().focusRequest?.target).toEqual({ kind: 'componentRotation', componentId });
      expect(state().fileMessage).toBeNull();
      expect(state().assembly?.components).toEqual(assembly.components);
    } finally {
      if (typeof dispose === 'function') dispose();
      snapshot.mockRestore(); menuRender = null;
    }
  });
});
