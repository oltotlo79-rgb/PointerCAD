import React, { Children, Component, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserCommandEnvironment, executeCommand } from '../commands/commandRegistry.js';
import { t } from '../i18n/t.js';
import { deferredShell } from '../shell/deferredShell.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { HelpLoadFailure } from './HelpLoadFailure.js';

// Node has no DOM: the state and refs live here between renders, and the effects are run by hand. The real top layer
// and focus are checked by e2e/tests/startup-failed-overlay-smoke.spec.ts.
const fake = vi.hoisted(() => ({
  effects: [] as (() => void | (() => void))[], calls: [] as string[], modal: false,
  states: [] as unknown[], refs: [] as { current: unknown }[], state: 0, ref: 0,
}));
vi.mock('react', async importOriginal => {
  const actual = await importOriginal<typeof React>();
  return { ...actual,
    useEffect: (effect: () => void | (() => void)): void => { fake.effects.push(effect); },
    useState: (initial: () => unknown) => {
      const index = fake.state++;
      if (index === fake.states.length) fake.states.push(initial());
      return [fake.states[index], (next: unknown): void => { fake.states[index] = next; }];
    },
    useRef: (initial: unknown) => {
      const index = fake.ref++;
      if (index === fake.refs.length) {
        fake.refs.push({ current: initial === null
          ? { showModal: () => { fake.calls.push('showModal'); }, close: () => { fake.calls.push('close'); } } : initial });
      }
      return fake.refs[index];
    } };
});
vi.mock('../shell/dialogFocus.js', () => ({ rememberDialogOpener: () => {
  fake.calls.push('remember');
  return () => { fake.calls.push('restore'); };
} }));

interface PressedKey {
  readonly key: string; readonly ctrlKey: boolean; readonly metaKey: boolean;
  preventDefault(): void; stopPropagation(): void;
}
interface Control {
  readonly children?: ReactNode;
  readonly role?: string;
  readonly 'data-help-topic'?: string;
  readonly 'data-own-escape'?: string;
  readonly onClick?: () => void;
  readonly onCancel?: (event: { preventDefault(): void }) => void;
  readonly onKeyDown?: (event: PressedKey) => void;
}
type View = (props: object) => ReactNode;
const actions = { onRetry: vi.fn() };

/** Render once more: every element with its handlers. `fake.effects` holds this render's effects, the outer one first. */
function render(): Control[] {
  const controls: Control[] = [];
  fake.effects = []; fake.state = 0; fake.ref = 0;
  function walk(node: ReactNode): void {
    Children.forEach(node, child => {
      if (!isValidElement<Control>(child)) return;
      if (typeof child.type === 'function') { walk((child.type as View)(child.props)); return; }
      controls.push(child.props);
      walk(child.props.children);
    });
  }
  function Probe(): null { walk(<HelpLoadFailure {...actions} />); return null; }
  renderToStaticMarkup(<Probe />);
  return controls;
}
function button(controls: readonly Control[], label: string): Control {
  const matches = controls.filter(control => control.onClick !== undefined && control.children === label);
  expect(matches).toHaveLength(1);
  return matches[0];
}
const followRequest = (): void => { fake.effects[0]?.(); };
/** Press a key inside the notice and report whether it still reaches the editor and the browser. */
function press(control: Control | undefined, key: string, modifier?: 'ctrlKey' | 'metaKey') {
  const preventDefault = vi.fn(), stopPropagation = vi.fn();
  control?.onKeyDown?.({ key, ctrlKey: modifier === 'ctrlKey', metaKey: modifier === 'metaKey', preventDefault, stopPropagation });
  return { editor: stopPropagation.mock.calls.length === 0, browser: preventDefault.mock.calls.length === 0 };
}
const topics = (): readonly (string | null)[] => {
  const state = useAppStore.getState();
  return [state.helpTopicId, state.failedHelpTopicId];
};
/** The save command judged by the product from the real store; only the file dialog behind it is replaced. */
function save(): string {
  const saveFile = vi.fn();
  const result = executeCommand('file.save', { state: browserCommandEnvironment.state,
    actions: { ...browserCommandEnvironment.actions, saveFile } });
  expect(saveFile).toHaveBeenCalledTimes(result.status === 'executed' ? 1 : 0);
  return result.status;
}

beforeEach(() => {
  resetTestStore(); useAppStore.getState().closeHelp();
  fake.calls = []; fake.states = []; fake.refs = []; fake.modal = false;
  actions.onRetry.mockReset();
  vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, get) => get());
  vi.stubGlobal('document', { querySelector: (selector: string) => selector === 'dialog:modal' && fake.modal ? {} : null });
  useAppStore.getState().openHelpTopic('math-input');
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); useAppStore.getState().closeHelp(); resetTestStore(); });

describe('the failed load of help above a modal window (X-27)', () => {
  it('asks in its own modal window, with Retry as the first button, and returns the focus when it closes', () => {
    fake.modal = true;
    const controls = render();
    expect(controls[0]?.role).toBe('alertdialog');
    expect(controls[0]?.['data-help-topic']).toBe('math-input');
    expect(controls.some(control => control.children === t('help.loadFailed'))).toBe(true);
    expect(controls.filter(control => control.onClick !== undefined).map(control => control.children))
      .toEqual([t('help.retry'), t('help.close')]);
    button(controls, t('help.retry')).onClick?.();
    expect(actions.onRetry).toHaveBeenCalledOnce();
    followRequest();
    expect(topics()).toEqual(['math-input', null]);

    const cleanup = fake.effects[1]?.();
    expect(fake.calls).toEqual(['remember', 'showModal']);
    if (typeof cleanup !== 'function') throw new Error('The modal notice must close with its component');
    cleanup();
    expect(fake.calls).toEqual(['remember', 'showModal', 'close', 'restore']);
  });

  it('ends the help request from the close button and from Escape, and keeps its keys from the editor', () => {
    fake.modal = true;
    const controls = render();
    button(controls, t('help.close')).onClick?.();
    expect(topics()).toEqual([null, null]);

    useAppStore.getState().openHelpTopic('math-input');
    const preventDefault = vi.fn();
    controls[0]?.onCancel?.({ preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(topics()).toEqual([null, null]);
    expect(press(controls[0], 's', 'ctrlKey').editor).toBe(false);
  });
});

describe('the failed load of help in the corner (X-27)', () => {
  it('lets the save command through while the notice is shown', () => {
    expect(save()).toBe('disabled');
    render(); followRequest();
    expect(topics()).toEqual([null, 'math-input']);
    expect(render()[0]?.role).toBe('alert');
    expect(save()).toBe('executed');
  });

  it('stays when a modal window opens, and moves above that window only when help is asked for there', () => {
    render(); followRequest();
    fake.modal = true;
    expect(render()[0]?.role).toBe('alert');
    followRequest();
    expect(render()[0]?.role).toBe('alert');
    expect(topics()).toEqual([null, 'math-input']);

    useAppStore.getState().openHelpTopic('math-input');
    render(); followRequest();
    expect(render()[0]?.role).toBe('alertdialog');
    expect(actions.onRetry).not.toHaveBeenCalled();
    expect(topics()).toEqual(['math-input', null]);
  });

  it('loads again when help is asked for without a modal window, and from Retry with the same chapter', () => {
    render(); followRequest();
    button(render(), t('viewport.retry')).onClick?.();
    expect(actions.onRetry).toHaveBeenCalledOnce();
    expect(topics()).toEqual(['math-input', null]);

    useAppStore.getState().setHelpAside(); useAppStore.getState().openHelpTopic('viewport');
    render(); followRequest();
    expect(actions.onRetry).toHaveBeenCalledTimes(2);
    expect(topics()).toEqual(['viewport', null]);
  });

  it('passes the file keys to the editor, and keeps undo, redo and plain keys pressed inside it from the drawing', () => {
    render(); followRequest();
    const [notice] = render();
    for (const modifier of ['ctrlKey', 'metaKey'] as const) {
      expect(press(notice, 's', modifier)).toEqual({ editor: true, browser: true });
      for (const key of ['z', 'Z', 'y']) expect(press(notice, key, modifier)).toEqual({ editor: false, browser: false });
    }
    for (const key of ['Tab', 'Enter', ' ', 'Delete', '3']) expect(press(notice, key)).toEqual({ editor: false, browser: true });
    expect(topics()).toEqual([null, 'math-input']);
  });

  it('closes from its button and from Escape inside it, which it marks as its own', () => {
    render(); followRequest();
    const controls = render();
    // commandRegistry.test.ts checks that this mark keeps Escape from the strength panel and the measurement.
    expect(controls[0]?.['data-own-escape']).toBe('');
    expect(press(controls[0], 'Escape')).toEqual({ editor: false, browser: false });
    expect(topics()).toEqual([null, null]);

    useAppStore.getState().openHelpTopic('math-input'); useAppStore.getState().setHelpAside();
    button(controls, t('help.close')).onClick?.();
    expect(topics()).toEqual([null, null]);
    expect(save()).toBe('executed');
  });
});

describe('deferredShell hands a failed load to its own view', () => {
  const opened = (shell: ReturnType<typeof deferredShell>, failed = true) => {
    const view: unknown = Reflect.construct(shell, [{}]);
    if (!(view instanceof Component)) throw new Error('deferredShell must return a component class');
    const state: unknown = view.state;
    if (typeof state !== 'object' || state === null || !('View' in state)) throw new Error('The shell must hold its lazy panel');
    Object.assign(view, { state: { failed, View: state.View } });
    return { loading: state.View, shown: view.render(), close: () => { view.componentWillUnmount?.(); } };
  };
  const load = (): Promise<never> => Promise.reject(new Error('not loaded in this test'));

  it('keeps the plain notice for the other panels', () => {
    const { shown } = opened(deferredShell(load, true));
    if (!isValidElement<Control>(shown)) throw new Error('A failed panel must show an element');
    expect(shown.props.role).toBe('alert');
    expect(renderToStaticMarkup(shown)).not.toContain(t('help.close'));
  });

  it('loads anew at the next opening after a failure was taken away, as by a change of document', () => {
    const shell = deferredShell(load, true, HelpLoadFailure), first = opened(shell);
    if (!isValidElement(first.shown)) throw new Error('A failed panel must show an element');
    expect(first.shown.type).toBe(HelpLoadFailure);
    expect(opened(shell).loading).toBe(first.loading);
    first.close();
    expect(opened(shell).loading).not.toBe(first.loading);
  });

  it('keeps the same load when nothing failed, and for the other panels', () => {
    const help = deferredShell(load, true, HelpLoadFailure), loaded = opened(help, false);
    loaded.close();
    expect(opened(help).loading).toBe(loaded.loading);
    const panel = deferredShell(load, true), failure = opened(panel);
    failure.close();
    expect(opened(panel).loading).toBe(failure.loading);
  });
});
