import { Children, isValidElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addComponent, appendSolid, createAssemblyDocument, createComponentFor, createEmptyPartDocument, createPrimitiveFeature,
  EMPTY_PART_LIBRARY, resolveAssembly, resolvePart } from '@pointercad/model';
import { addMateTarget, startMate, updateMateSource } from '../assembly/mateActions.js';
import { AssemblyInterferencePanel } from '../assembly/AssemblyInterferencePanel.js';
import type { AssemblyInterferenceRunner } from '../assembly/interferenceActions.js';
import { t, type MessageKey } from '../i18n/t.js';
import { AssemblyGroup } from '../shell/menus/AssemblyGroup.js';
import { StatusBar } from '../shell/StatusBar.js';
import { CombineGroupIcon } from '../shell/icons.js';
import * as menuItem from '../shell/menus/menuItem.js';
import { COMBINE_MENU_ITEMS } from '../shell/menus/solidMenuItems.js';
import { ToolMenu } from '../shell/menus/ToolMenu.js';
import { LABEL_SEPARATOR } from '../shell/menus/toolbarShared.js';
import { solidToolReadiness } from '../solid/solidCommands.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { renderCurrentStore } from '../store/testing/renderCurrentStore.testSupport.js';
import { useAppStore } from '../store/useAppStore.js';
import { dispatchCommandKey, executeCommand } from './commandRegistry.js';
import { validateShortcutAssignments } from './shortcutAssignments.js';
import type * as ImportedJsxRuntimeTypes from 'react/jsx-runtime';
import type * as ImportedJsxDevRuntimeTypes from 'react/jsx-dev-runtime';

interface ButtonProps {
  readonly 'aria-disabled'?: boolean;
  readonly 'aria-expanded'?: boolean;
  readonly 'aria-label'?: string;
  readonly 'data-command-id'?: string;
  readonly 'data-guide-commands'?: string;
  readonly onClick?: () => void;
}

type ObserveHost = (type: string, props: unknown) => void;
const host = vi.hoisted(() => ({ observe: undefined as ObserveHost | undefined }));

vi.mock('react/jsx-runtime', async importOriginal => {
  const runtime = await importOriginal<typeof ImportedJsxRuntimeTypes>();
  const observe = (factory: typeof runtime.jsx): typeof runtime.jsx => (type, props, key) => {
    const element = factory(type, props, key);
    if (typeof type === 'string') host.observe?.(type, props);
    return element;
  };
  return { ...runtime, jsx: observe(runtime.jsx), jsxs: observe(runtime.jsxs) };
});
vi.mock('react/jsx-dev-runtime', async importOriginal => {
  const runtime = await importOriginal<typeof ImportedJsxDevRuntimeTypes>();
  const jsxDEV: typeof runtime.jsxDEV = (type, props, key, isStatic, source, self) => {
    const element = runtime.jsxDEV(type, props, key, isStatic, source, self);
    if (typeof type === 'string') host.observe?.(type, props);
    return element;
  };
  return { ...runtime, jsxDEV };
});

const state = () => useAppStore.getState();

beforeEach(() => {
  resetTestStore();
  // Node has no DOM. These tests invoke real React handlers and the key dispatcher;
  // focus, pointer hit testing and live announcements remain real-screen checks.
  vi.stubGlobal('Element', class {});
  vi.stubGlobal('HTMLElement', class {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); resetTestStore(); });

function openAssembly(count = 2, hidden = false, suppressed = false): void {
  let document = createAssemblyDocument('Command feedback');
  for (let index = 0; index < count; index++) {
    const component = createComponentFor(document, { kind: 'part', partRef: 'part' }, { partName: 'Part' });
    document = addComponent(document, { ...component, visible: index !== 1 || !hidden,
      suppressed: index === 1 && suppressed });
  }
  const library = { ...EMPTY_PART_LIBRARY, parts: new Map([['part', createEmptyPartDocument()]]) };
  state().openAssembly(document, library);
  const resolvedParts = new Map([...library.parts].map(([key, part]) => [key, resolvePart(part)]));
  const resolved = resolveAssembly(document, { library, resolvedParts });
  useAppStore.setState({ isComputing: false, assemblyView: { sourceDocument: document, resolved,
    bodies: new Map(), appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() } });
}

function render(element: React.JSX.Element, observe?: ObserveHost): string {
  host.observe = observe;
  try { return renderCurrentStore(() => element); }
  finally { host.observe = undefined; }
}

function click(button: ButtonProps, id: string): void {
  if (button.onClick === undefined) {
    throw new Error(`No onClick for ${id}`);
  }
  button.onClick();
}

interface ButtonInteraction {
  readonly beforeClick?: (button: ButtonProps) => void;
  readonly recentLabel?: string;
}

function clickCommandButton(element: React.JSX.Element, id: string, interaction?: ButtonInteraction): void {
  let initialTrigger: ButtonProps | undefined;
  let trigger: ButtonProps | undefined;
  let clicked = false;
  const observe: ObserveHost = (type, props) => {
    if (type !== 'button') return;
    const button = props as ButtonProps;
    if (button['data-guide-commands']?.split(' ').includes(id)) {
      trigger = button;
      if (initialTrigger === undefined) {
        expect(button['aria-expanded']).toBe(false);
        initialTrigger = button;
        click(button, `menu trigger for ${id}`);
      }
    }
    if (button['data-command-id'] !== id) return;
    expect(clicked).toBe(false);
    if (trigger !== undefined) expect(trigger['aria-expanded']).toBe(true);
    clicked = true;
    interaction?.beforeClick?.(button);
    click(button, id);
  };
  // In the Node renderer, call each host handler while its owner is rendering.
  // React then applies that owner's state updates before producing the final markup.
  // The active tool can hide the recent tool in the label, so also observe the real update helper.
  const remember = vi.spyOn(menuItem, 'rememberRecentTool');
  try {
    render(element, observe);
    if (interaction?.recentLabel === undefined) expect(remember).not.toHaveBeenCalled();
    else expect(remember).toHaveBeenCalledOnce();
  } finally { remember.mockRestore(); }
  expect(clicked, `command button for ${id}`).toBe(true);
  if (trigger !== undefined) {
    expect(trigger['aria-expanded']).toBe(false);
    expect(trigger['aria-label']).toBe(interaction?.recentLabel ?? initialTrigger?.['aria-label']);
  }
  if (interaction?.recentLabel !== undefined) expect(trigger).toBeDefined();
}

function clickSolidButton(id: string): void {
  clickCommandButton(<ToolMenu items={COMBINE_MENU_ITEMS} groupLabelKey="toolbar.combine.groupLabel"
    groupTooltipKey="toolbar.combine.tooltip" GroupIcon={CombineGroupIcon}
    activeTool={state().activeTool} commandGroup="solidCombine"
    readinessOf={operation => solidToolReadiness(state().document, state().selection, operation, [])} />, id);
}

function partWithBoxes(count: number): void {
  let document = createEmptyPartDocument();
  for (let index = 0; index < count; index++) document = appendSolid(document, createPrimitiveFeature(document, 'box'));
  state().resetDocument(document);
  state().setSelection(document.solids.map(solid => solid.id));
}

function expectStatusText(text: string): void {
  expect(render(<StatusBar />)).toContain(render(<span className="pcad-statusbar__text" title={text}>{text}</span>));
}

interface DetailsProps {
  readonly children?: React.ReactNode;
  readonly onToggle?: (event: { readonly currentTarget: { readonly open: boolean } }) => void;
}

function expectSelectedInterferencePanel(reason: string): void {
  const scope = t('assembly.interference.scopeSelection').replace('{pair}', 'Part:3 × Part:1');
  const summary = t('assembly.interference.failures').replace('{count}', '1');
  const target = render(<p title="component-3 × component-1">{scope}</p>);
  const collapsedDetails = render(<details><summary>{summary}</summary></details>);
  const panel = <AssemblyInterferencePanel />;
  const collapsed = render(panel);
  expect(collapsed).toContain(target);
  expect(collapsed).toContain(t('assembly.interference.incomplete'));
  expect(collapsed).toContain(collapsedDetails);
  expect(collapsed).not.toContain('Part:1 × Part:3');
  expect(collapsed).not.toContain(reason);
  expect(collapsed).not.toContain(t('assembly.interference.none'));

  let toggled = false;
  const expanded = render(panel, (type, props) => {
    if (type !== 'details' || toggled) return;
    const { children, onToggle } = props as DetailsProps;
    const hasFailureSummary = Children.toArray(children).some(child =>
      isValidElement<{ readonly children?: React.ReactNode }>(child)
      && child.type === 'summary' && child.props.children === summary);
    if (!hasFailureSummary) return;
    if (onToggle === undefined) throw new Error('No toggle handler for interference failures');
    toggled = true;
    onToggle({ currentTarget: { open: true } });
  });
  expect(toggled).toBe(true);
  expect(expanded).toContain(target);
  expect(expanded).toContain(render(<div><dt title="component-1 × component-3">Part:1 × Part:3</dt><dd>{reason}</dd></div>));
}

function assignKey(id: string): void {
  const validation = validateShortcutAssignments({ [id]: { key: 'f2', primary: false, shift: false, alt: false } });
  if (!validation.ok) throw new Error(`Invalid assignment: ${id}`);
  state().setDisplaySettings({ ...state().displaySettings, shortcutAssignments: validation.assignments });
}

class CommandKeyEvent extends Event implements KeyboardEvent {
  readonly key = 'F2';
  readonly code = 'F2';
  readonly keyCode = 113;
  readonly which = 113;
  readonly charCode = 0;
  readonly location = 0;
  readonly detail = 0;
  readonly view = null;
  readonly ctrlKey = false;
  readonly metaKey = false;
  readonly altKey = false;
  readonly shiftKey = false;
  readonly repeat = false;
  readonly isComposing = false;
  readonly DOM_KEY_LOCATION_STANDARD = 0;
  readonly DOM_KEY_LOCATION_LEFT = 1;
  readonly DOM_KEY_LOCATION_RIGHT = 2;
  readonly DOM_KEY_LOCATION_NUMPAD = 3;
  getModifierState(): boolean { return false; }
  initKeyboardEvent(): never { throw new Error('Use the event constructor'); }
  initUIEvent(): never { throw new Error('Use the event constructor'); }
}

function keyEvent(): KeyboardEvent {
  return new CommandKeyEvent('keydown', { cancelable: true });
}

function refuseAcrossEntrances(id: string, reasonKey: MessageKey, beforeClick?: ButtonInteraction['beforeClick']): void {
  assignKey(id);
  let before = state();
  clickCommandButton(<AssemblyGroup />, id, { beforeClick: (button) => {
    beforeClick?.(button);
    before = state();
  } });
  const expected = { ...before, fileMessage: { key: reasonKey, failed: true } };
  const result = { status: 'disabled', commandId: id, ready: false, reasonKey };
  expect(state()).toEqual(expected);
  state().setFileMessage(null);
  expect(executeCommand(id)).toEqual(result);
  expect(state()).toEqual(expected);
  expect(render(<StatusBar />)).toContain(t(reasonKey));
  state().setFileMessage(null);
  const event = keyEvent();
  expect(dispatchCommandKey(event, 'bubble')).toEqual(result);
  expect(event.defaultPrevented).toBe(true);
  expect(state()).toEqual(expected);
  expect(render(<StatusBar />)).toContain(t(reasonKey));
}

describe.each([0, 1])('Solid refusals with %i selected bodies', count => {
  it.each(['union', 'subtract', 'intersect'].flatMap(operation =>
    ['command', 'button', 'key'].map(entrance => [operation, entrance] as const),
  ))('%s via %s preserves the complete failure and the document', (operation, entrance) => {
    partWithBoxes(count);
    const id = `toolbar.solidCombine.${operation}`;
    assignKey(id);
    state().setFileMessage({ key: 'command.unavailable.undo', failed: true });
    const before = state();
    const result = { status: 'disabled', commandId: id, ready: false, reasonKey: 'solidError.needTwoBodies' };
    if (entrance === 'button') clickSolidButton(id);
    else if (entrance === 'key') {
      const event = keyEvent();
      expect(dispatchCommandKey(event, 'bubble')).toEqual(result);
      expect(event.defaultPrevented).toBe(true);
    } else expect(executeCommand(id)).toEqual(result);
    expect(state()).toEqual({ ...before, fileMessage: null, solidErrorKey: 'solidError.needTwoBodies' });
    expectStatusText(`${t('statusBar.solidError')} ${t('solidError.needTwoBodies')}`);
  });
});

describe('Existing failure message formats through the command entry point', () => {
  it.each([
    ['toolbar.solidCreate.extrude', 'solidError.noFace'],
    ['toolbar.solidCreate.revolve', 'solidError.noFace'],
    ['toolbar.solidMachining.hole', 'machiningError.noFace'],
  ] as const)('%s keeps the solid prefix while starting target selection', (id, reason) => {
    const before = state();
    expect(executeCommand(id).status).toBe('executed');
    expect(state().document).toBe(before.document);
    expect(state().canUndo).toBe(false);
    expect(state().fileMessage).toBeNull();
    expect(state().solidErrorKey).toBe(reason);
    expectStatusText(`${t('statusBar.solidError')} ${t(reason)}`);
  });

  it('preserves computation when a solid command is refused', () => {
    partWithBoxes(1);
    useAppStore.setState({ isComputing: true });
    const before = state();
    expect(executeCommand('toolbar.solidCombine.subtract').status).toBe('disabled');
    expect(state()).toEqual({ ...before, solidErrorKey: 'solidError.needTwoBodies' });
    expectStatusText(`${t('statusBar.solidError')} ${t('solidError.needTwoBodies')}`);
  });

  it('clears a prior solid refusal when valid targets are combined', () => {
    partWithBoxes(2);
    const selected = state().selection;
    state().setSelection(selected.slice(0, 1));
    expect(executeCommand('toolbar.solidCombine.union').status).toBe('disabled');
    expectStatusText(`${t('statusBar.solidError')} ${t('solidError.needTwoBodies')}`);
    state().setSelection(selected);
    expect(executeCommand('toolbar.solidCombine.union').status).toBe('executed');
    expect(state().document.solids).toHaveLength(3);
    expect(state().document.solids[2]?.kind).toBe('boolean');
    expect(state().canUndo).toBe(true);
    expect(state().solidErrorKey).toBeNull();
    expect(state().fileMessage).toBeNull();
    expect(render(<StatusBar />)).not.toContain(t('statusBar.solidError'));
  });

  it('still explains a document-level refusal before any solid action starts', () => {
    openAssembly();
    const before = state();
    expect(executeCommand('toolbar.solidCombine.subtract')).toEqual({ status: 'disabled',
      commandId: 'toolbar.solidCombine.subtract', ready: false, reasonKey: 'command.unavailable.document' });
    expect(state()).toEqual({ ...before, fileMessage: { key: 'command.unavailable.document', failed: true } });
    expectStatusText(t('command.unavailable.document'));
  });
});

describe('Shared refusal feedback from buttons, menus and assigned keys', () => {
  it.each([0, 1])('interference with %d components explains the missing targets', count => {
    openAssembly(count);
    refuseAcrossEntrances('toolbar.assemblyUtility.interference', 'command.unavailable.interferenceComponents');
  });

  it.each(['hidden', 'suppressed'] as const)('does not count %s components as interference targets', kind => {
    openAssembly(2, kind === 'hidden', kind === 'suppressed');
    refuseAcrossEntrances('toolbar.assemblyUtility.interference', 'command.unavailable.interferenceComponents');
  });

  it.each(['interference', 'explode'] as const)('refusing %s during computation preserves computation and selection', action => {
    openAssembly();
    state().setSelection(['component-1']);
    useAppStore.setState({ isComputing: true });
    refuseAcrossEntrances(`toolbar.assemblyUtility.${action}`, 'command.unavailable.computing');
  });

  it('distinguishes stale geometry from an unavailable interference runner', () => {
    openAssembly();
    useAppStore.setState({ assemblyView: null });
    refuseAcrossEntrances('toolbar.assemblyUtility.interference', 'command.unavailable.geometry');
    openAssembly();
    refuseAcrossEntrances('toolbar.assemblyUtility.interference', 'command.unavailable.interferencePreparing');
  });

  it('an empty BOM suggests placing components without changing the document', () => {
    openAssembly(0);
    refuseAcrossEntrances('toolbar.assemblyUtility.bom', 'command.unavailable.bomComponents');
  });

  it('explains missing explode selection', () => {
    openAssembly();
    refuseAcrossEntrances('toolbar.assemblyUtility.explode', 'assembly.explode.selectComponent');
  });

  it('missing fixed targets change neither inputs nor the recent tool', () => {
    openAssembly();
    refuseAcrossEntrances('toolbar.assembly.toggleFixed', 'assembly.tool.selectOneComponentReason');
  });

  it.each([0, 1])('mating with %d components suggests placement and does not start', count => {
    openAssembly(count);
    refuseAcrossEntrances('toolbar.mate.coincident', 'assembly.mate.notReady');
  });

  it('does not count suppressed components as mate targets', () => {
    openAssembly(2, false, true);
    refuseAcrossEntrances('toolbar.mate.revolute', 'assembly.mate.notReady');
  });

  it('refusing interference during mate input preserves its expression and targets', () => {
    openAssembly(); startMate('distance');
    expect(addMateTarget({ kind: 'origin', componentId: 'component-1', element: 'origin' })).toBe(true);
    updateMateSource('12/3');
    refuseAcrossEntrances('toolbar.assemblyUtility.interference', 'command.unavailable.finishInput');
  });

  it('incompatible mate types preserve the original targets and distance expression', () => {
    openAssembly(); startMate('distance');
    for (const componentId of ['component-1', 'component-2']) {
      expect(addMateTarget({ kind: 'origin', componentId, element: 'origin' })).toBe(true);
    }
    updateMateSource('12/3');
    refuseAcrossEntrances('toolbar.mate.parallel', 'assembly.mate.invalidTargets');
  });

  it('uses current computation state even when the menu was opened earlier', () => {
    openAssembly();
    refuseAcrossEntrances('toolbar.mate.coincident', 'command.unavailable.computing', button => {
      expect(button['aria-disabled']).toBe(false);
      useAppStore.setState({ isComputing: true });
    });
  });

  it('two components allow the mate selection step and update the recent tool', () => {
    openAssembly();
    const before = state();
    clickCommandButton(<AssemblyGroup />, 'toolbar.mate.coincident', {
      recentLabel: `${t('assembly.menu.mate')}${LABEL_SEPARATOR}${t('assembly.tool.mateCoincident')}`,
    });
    expect(state().assemblyMateDraft?.kind).toBe('coincident');
    expect(state().assembly).toBe(before.assembly);
    expect(state().assemblyUndoStack).toBe(before.assemblyUndoStack);
  });

  it('opening a valid BOM clears the previous refusal message', () => {
    openAssembly(1);
    executeCommand('toolbar.assemblyUtility.explode');
    expect(state().fileMessage?.failed).toBe(true);
    expect(executeCommand('toolbar.assemblyUtility.bom')).toEqual({ status: 'executed',
      commandId: 'toolbar.assemblyUtility.bom', ready: true, reasonKey: null });
    expect(state().fileMessage).toBeNull();
    expect(state().selection).toEqual(['bom']);
    expect(render(<StatusBar />)).not.toContain(t('assembly.explode.selectComponent'));
  });

  it.each(['command', 'button', 'key'] as const)('starts interference once via %s for two components', async entrance => {
    openAssembly();
    const check = vi.fn<AssemblyInterferenceRunner['check']>(input => Promise.resolve({
      kind: 'checked', failure: null, requestId: input.requestId, pairs: [], failures: [], skips: [],
      totalPairCount: 1, checkedPairCount: 1, skippedPairCount: 0, pendingPairCount: 0, cancelled: false,
    }));
    state().setAssemblyInterferenceRunner({ check, measureGap: () => Promise.resolve(null) });
    const id = 'toolbar.assemblyUtility.interference';
    assignKey(id);
    const before = state();
    if (entrance === 'button') clickCommandButton(<AssemblyGroup />, id);
    else if (entrance === 'key') expect(dispatchCommandKey(keyEvent(), 'bubble').status).toBe('executed');
    else expect(executeCommand(id).status).toBe('executed');
    expect(check).toHaveBeenCalledOnce();
    expect(state().assemblyInterferenceOpen).toBe(true);
    expect(state().assembly).toBe(before.assembly);
    expect(state().assemblyUndoStack).toBe(before.assemblyUndoStack);
    expect(state().selection).toBe(before.selection);
    expect(state().fileMessage).toBeNull();
    await Promise.resolve();
  });

  it.each(['command', 'button', 'key'] as const)('passes a snapshot of the selected occurrences via %s', async entrance => {
    openAssembly(3);
    const target = ['component-3', 'component-1'];
    const reason = 'ソリッドが未計算です。';
    state().setSelection(target);
    const check = vi.fn<AssemblyInterferenceRunner['check']>(input => Promise.resolve({
      kind: 'checked', failure: null, requestId: input.requestId, pairs: [], skips: [],
      failures: [{ pair: ['component-1', 'component-3'], stage: 'input', code: 'missingBody', message: reason }],
      totalPairCount: 1, checkedPairCount: 0, skippedPairCount: 0, pendingPairCount: 0, cancelled: false,
    }));
    const measureGap = vi.fn(() => Promise.resolve(null));
    state().setAssemblyInterferenceRunner({ check, measureGap });
    const id = 'toolbar.assemblyUtility.interferenceSelection';
    assignKey(id);
    const before = state();
    if (entrance === 'button') clickCommandButton(<AssemblyGroup />, id);
    else if (entrance === 'key') expect(dispatchCommandKey(keyEvent(), 'bubble').status).toBe('executed');
    else expect(executeCommand(id).status).toBe('executed');
    expect(check).toHaveBeenCalledOnce();
    expect(check.mock.calls[0]?.[0].components.map(component => component.id)).toEqual(expect.arrayContaining(target));
    expect(check.mock.calls[0]?.[0].components.map(component => component.source)).toEqual([
      { kind: 'part', partRef: 'part' }, { kind: 'part', partRef: 'part' },
    ]);
    expect(check.mock.calls[0]?.[1]?.pairs).toEqual([target]);
    expect(measureGap).not.toHaveBeenCalled();
    state().setSelection(['component-2']);
    await Promise.resolve();
    expect(state().assemblyInterferenceTarget?.pair).toEqual(target);
    expect(state().assemblyInterferenceResult?.failures[0]?.pair).toEqual(['component-1', 'component-3']);
    expect(state().assemblyUndoStack).toBe(before.assemblyUndoStack);
    expect(state().assembly).toBe(before.assembly);
    expectSelectedInterferencePanel(reason);
    expect(render(<StatusBar />)).not.toContain('干渉している組は 0 件です。');
  });

  it.each([0, 1, 3])(
    'selection interference refuses %d selected items', (count) => {
      openAssembly(3);
      const check = vi.fn<AssemblyInterferenceRunner['check']>();
      state().setAssemblyInterferenceRunner({ check, measureGap: () => Promise.resolve(null) });
      state().setSelection(['component-1', 'component-2', 'component-3'].slice(0, count));
      refuseAcrossEntrances('toolbar.assemblyUtility.interferenceSelection', 'assembly.interference.selectionCount');
      expect(check).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['component-1', 'component-1', 'assembly.interference.sameOccurrence'],
    ['component-1', 'missing', 'assembly.interference.selectionUnavailable'],
    ['component-1', 'component-2', 'assembly.interference.selectionExcluded'],
  ] as const)('refuses unusable occurrences %s and %s for the selected-pair check', (a, b, reasonKey) => {
    openAssembly(2, true);
    const check = vi.fn<AssemblyInterferenceRunner['check']>();
    state().setAssemblyInterferenceRunner({ check, measureGap: () => Promise.resolve(null) });
    useAppStore.setState({ selection: [a, b] });
    refuseAcrossEntrances('toolbar.assemblyUtility.interferenceSelection', reasonKey);
    expect(check).not.toHaveBeenCalled();
  });

  it.each(['command', 'button', 'key'] as const)('starts an explode draft for the selected component via %s', entrance => {
    openAssembly();
    state().setSelection(['component-1']);
    const id = 'toolbar.assemblyUtility.explode';
    assignKey(id);
    const before = state();
    if (entrance === 'button') clickCommandButton(<AssemblyGroup />, id);
    else if (entrance === 'key') expect(dispatchCommandKey(keyEvent(), 'bubble').status).toBe('executed');
    else expect(executeCommand(id).status).toBe('executed');
    expect(state().assemblyExplodeDraft).not.toBeNull();
    expect(state().assembly).toBe(before.assembly);
    expect(state().assemblyUndoStack).toBe(before.assemblyUndoStack);
    expect(state().selection).toBe(before.selection);
  });
});
