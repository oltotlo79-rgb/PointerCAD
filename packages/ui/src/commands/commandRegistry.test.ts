import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dispatchCommandKey, executeCommand, type CommandRuntimeState } from './commandRegistry.js';
import { validateShortcutAssignments, type ShortcutAssignments } from './shortcutAssignments.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';

type CommandEnvironment = NonNullable<Parameters<typeof executeCommand>[1]>;
type CommandActions = NonNullable<Parameters<typeof executeCommand>[1]>['actions'];

function environment(overrides: Partial<CommandRuntimeState> = {}): {
  readonly value: CommandEnvironment;
  readonly actions: CommandActions;
} {
  const runtime: CommandRuntimeState = {
    documentKind: 'part', helpOpen: false, canUndo: false, canRedo: false,
    strengthOpen: false, measurementOpen: false, drawingTool: 'select', ...overrides,
  };
  const actions: CommandActions = {
    newFile: vi.fn(), openFile: vi.fn(), saveFile: vi.fn(), undo: vi.fn(), redo: vi.fn(),
    setSelectionKind: vi.fn(), focusCommandLine: vi.fn(), cancelDrawingTool: vi.fn(),
    commitDrawingDimension: vi.fn(), commitDrawingDimensionSeries: vi.fn(),
    deleteDrawingSelection: vi.fn(), openContextualHelp: vi.fn(), closeStrength: vi.fn(),
    clearMeasurement: vi.fn(), commandFeedback: vi.fn(),
  };
  return { value: { state: () => runtime, actions }, actions };
}

describe('command execution', () => {
  it('2点接続の共通判定が不可なら実行せず、可でも実行直前の再検証結果を返す', () => {
    const disabled = environment({ connectPointsReason: 'sketch.connect.samePoint' });
    const connectPoints = vi.fn(() => ({ ready: false as const, reasonKey: 'sketch.connect.unresolved' as const }));
    const disabledEnvironment = { ...disabled.value, actions: { ...disabled.actions, connectPoints } };
    expect(executeCommand('sketch.connectPoints', disabledEnvironment)).toMatchObject({
      status: 'disabled', reasonKey: 'sketch.connect.samePoint',
    });
    expect(connectPoints).not.toHaveBeenCalled();
    const enabled = environment({ connectPointsReason: null });
    expect(executeCommand('sketch.connectPoints', { ...enabled.value, actions: { ...enabled.actions, connectPoints } }))
      .toMatchObject({ status: 'disabled', reasonKey: 'sketch.connect.unresolved' });
    expect(connectPoints).toHaveBeenCalledOnce();
    expect(enabled.actions.commandFeedback).toHaveBeenLastCalledWith('sketch.connect.unresolved');
  });
  it('点で面を張る共通判定が不可なら実行せず、可でも実行直前の再検証結果を返す', () => {
    const faceFromPoints = vi.fn(() => ({ ready: false as const, reasonKey: 'sketch.facePoints.notPlanar' as const }));
    const disabled = environment({ faceFromPointsReason: 'sketch.facePoints.collinear' });
    expect(executeCommand('sketch.faceFromPoints', { ...disabled.value, actions: { ...disabled.actions, faceFromPoints } }))
      .toMatchObject({ status: 'disabled', reasonKey: 'sketch.facePoints.collinear' });
    expect(faceFromPoints).not.toHaveBeenCalled();
    expect(disabled.actions.commandFeedback).toHaveBeenLastCalledWith('sketch.facePoints.collinear');
    const unknown = environment();
    expect(executeCommand('sketch.faceFromPoints', { ...unknown.value, actions: { ...unknown.actions, faceFromPoints } }))
      .toMatchObject({ status: 'disabled', reasonKey: 'sketch.facePoints.selectThree' });
    expect(faceFromPoints).not.toHaveBeenCalled();
    const enabled = environment({ faceFromPointsReason: null });
    expect(executeCommand('sketch.faceFromPoints', { ...enabled.value, actions: { ...enabled.actions, faceFromPoints } }))
      .toMatchObject({ status: 'disabled', reasonKey: 'sketch.facePoints.notPlanar' });
    expect(faceFromPoints).toHaveBeenCalledOnce();
    expect(enabled.actions.commandFeedback).toHaveBeenLastCalledWith('sketch.facePoints.notPlanar');
    const created = vi.fn(() => ({ ready: true as const, reasonKey: null }));
    expect(executeCommand('sketch.faceFromPoints', { ...enabled.value, actions: { ...enabled.actions, faceFromPoints: created } }))
      .toEqual({ status: 'executed', commandId: 'sketch.faceFromPoints', ready: true, reasonKey: null });
    const assembly = environment({ documentKind: 'assembly', faceFromPointsReason: null });
    expect(executeCommand('sketch.faceFromPoints', { ...assembly.value, actions: { ...assembly.actions, faceFromPoints: created } }))
      .toMatchObject({ status: 'disabled', reasonKey: 'command.unavailable.document' });
    expect(created).toHaveBeenCalledOnce();
  });
  it('基準点に点を置く共通判定が不可なら実行せず、未判定は1つ選ぶよう案内し、可なら実行直前の再検証結果を返す', () => {
    const pointAtReference = vi.fn(() => ({ ready: false as const, reasonKey: 'sketch.referencePoint.ambiguous' as const }));
    const disabled = environment({ pointAtReferenceReason: 'sketch.referencePoint.unsupported' });
    expect(executeCommand('sketch.pointAtReference', { ...disabled.value, actions: { ...disabled.actions, pointAtReference } }))
      .toMatchObject({ status: 'disabled', reasonKey: 'sketch.referencePoint.unsupported' });
    const unknown = environment();
    expect(executeCommand('sketch.pointAtReference', { ...unknown.value, actions: { ...unknown.actions, pointAtReference } }))
      .toMatchObject({ status: 'disabled', reasonKey: 'sketch.referencePoint.selectOne' });
    expect(pointAtReference).not.toHaveBeenCalled();
    const enabled = environment({ pointAtReferenceReason: null });
    expect(executeCommand('sketch.pointAtReference', { ...enabled.value, actions: { ...enabled.actions, pointAtReference } }))
      .toMatchObject({ status: 'disabled', reasonKey: 'sketch.referencePoint.ambiguous' });
    expect(enabled.actions.commandFeedback).toHaveBeenLastCalledWith('sketch.referencePoint.ambiguous');
    const created = vi.fn(() => ({ ready: true as const, reasonKey: null }));
    expect(executeCommand('sketch.pointAtReference', { ...enabled.value, actions: { ...enabled.actions, pointAtReference: created } }))
      .toEqual({ status: 'executed', commandId: 'sketch.pointAtReference', ready: true, reasonKey: null });
    const assembly = environment({ documentKind: 'assembly', pointAtReferenceReason: null });
    expect(executeCommand('sketch.pointAtReference', { ...assembly.value, actions: { ...assembly.actions, pointAtReference: created } }))
      .toMatchObject({ status: 'disabled', reasonKey: 'command.unavailable.document' });
    expect(created).toHaveBeenCalledOnce();
  });
  it.each(['part', 'assembly'] as const)('図面用の削除を%sから直接呼んでも実行しない', documentKind => {
    const target = environment({ documentKind });
    expect(executeCommand('drawing.deleteSelection', target.value)).toEqual({ status: 'disabled', commandId: 'drawing.deleteSelection',
      ready: false, reasonKey: 'command.unavailable.document' });
    expect(target.actions.commandFeedback).toHaveBeenCalledWith('command.unavailable.document');
    expect(target.actions.deleteDrawingSelection).not.toHaveBeenCalled();
  });

  it('図面から立体の選択種別とコマンド欄へ直接切り替えない', () => {
    const target = environment({ documentKind: 'drawing' });
    expect(executeCommand('selection.face', target.value).status).toBe('disabled');
    expect(executeCommand('commandLine.focus', target.value).status).toBe('disabled');
    expect(target.actions.setSelectionKind).not.toHaveBeenCalled();
    expect(target.actions.focusCommandLine).not.toHaveBeenCalled();
  });

  it('ヘルプを読んでいる間の直接操作でも文書を変えず、ヘルプは呼べる', () => {
    const target = environment({ helpOpen: true, canUndo: true });
    for (const id of ['file.new', 'file.open', 'file.save', 'history.undo']) {
      expect(executeCommand(id, target.value).status).toBe('disabled');
    }
    expect(target.actions.newFile).not.toHaveBeenCalled();
    expect(target.actions.openFile).not.toHaveBeenCalled();
    expect(target.actions.saveFile).not.toHaveBeenCalled();
    expect(target.actions.undo).not.toHaveBeenCalled();
    expect(executeCommand('help.contextual', target.value).status).toBe('executed');
    expect(target.actions.openContextualHelp).toHaveBeenCalledOnce();
  });

  it('returns unregistered instead of silently dropping an unknown command', () => {
    const target = environment();
    expect(executeCommand('missing.command', target.value)).toEqual({ status: 'unregistered', requestedId: 'missing.command' });
    expect(target.actions.newFile).not.toHaveBeenCalled();
  });

  it('does not execute an unavailable registered command', () => {
    const target = environment({ canUndo: false });
    expect(executeCommand('history.undo', target.value)).toEqual({ status: 'disabled', commandId: 'history.undo',
      ready: false, reasonKey: 'command.unavailable.undo' });
    expect(target.actions.commandFeedback).toHaveBeenCalledWith('command.unavailable.undo');
    expect(target.actions.undo).not.toHaveBeenCalled();
  });

  it('uses the same save and Undo actions as toolbar and keyboard callers', () => {
    const target = environment({ canUndo: true });
    expect(executeCommand('file.saveAs', target.value).status).toBe('executed');
    expect(target.actions.saveFile).toHaveBeenCalledWith(true);
    expect(executeCommand('history.undo', target.value).status).toBe('executed');
    expect(target.actions.undo).toHaveBeenCalledOnce();
  });

  it('routes drawing series Enter without executing the ordinary dimension action', () => {
    const target = environment({ documentKind: 'drawing', drawingTool: 'dimensionSeries' });
    expect(executeCommand('drawing.commitDimension', target.value).status).toBe('executed');
    expect(target.actions.commitDrawingDimensionSeries).toHaveBeenCalledOnce();
    expect(target.actions.commitDrawingDimension).not.toHaveBeenCalled();
  });

  it.each([
    ['history.redo', 'command.unavailable.redo'],
    ['workspace.closeStrength', 'command.unavailable.strength'],
    ['workspace.clearMeasurement', 'command.unavailable.measurement'],
  ])('returns and publishes the specific reason for %s', (id, reasonKey) => {
    const target = environment();
    expect(executeCommand(id, target.value)).toEqual({ status: 'disabled', commandId: id, ready: false, reasonKey });
    expect(target.actions.commandFeedback).toHaveBeenCalledWith(reasonKey);
  });

  it('preserves a complete failure already published by the action while returning disabled', () => {
    const target = environment();
    const toolbarCommand = vi.fn(() => ({ ready: false, reasonKey: 'solidError.needTwoBodies' as const,
      feedback: 'handled' as const }));
    const value = { ...target.value, actions: { ...target.actions, toolbarCommand } };
    expect(executeCommand('toolbar.solidCombine.subtract', value)).toEqual({ status: 'disabled',
      commandId: 'toolbar.solidCombine.subtract', ready: false, reasonKey: 'solidError.needTwoBodies' });
    expect(toolbarCommand).toHaveBeenCalledOnce();
    expect(target.actions.commandFeedback).toHaveBeenCalledExactlyOnceWith(null);
  });

  it('passes through the toolbar refusal and does not report an execution', () => {
    const target = environment({ documentKind: 'assembly' });
    const toolbarCommand = vi.fn(() => ({ ready: false, reasonKey: 'assembly.mate.needTwo' as const }));
    const value = { ...target.value, actions: { ...target.actions, toolbarCommand } };
    expect(executeCommand('toolbar.mate.coincident', value)).toEqual({ status: 'disabled',
      commandId: 'toolbar.mate.coincident', ready: false, reasonKey: 'assembly.mate.needTwo' });
    expect(toolbarCommand).toHaveBeenCalledOnce();
    expect(target.actions.commandFeedback).toHaveBeenLastCalledWith('assembly.mate.needTwo');
  });
});

/** Node に DOM は無いので、判定が読む tagName と closest だけを持つ要素で焦点の場所を表す。 */
class FocusedElement {
  readonly isContentEditable = false;
  constructor(readonly tagName: string, private readonly matches: readonly string[] = []) {}
  closest(selector: string): FocusedElement | null {
    return this.matches.some(part => selector.split(',').map(item => item.trim()).includes(part)) ? this : null;
  }
}

/** 印の枠の中の子(印の closest は枠を返す。ほかの選び方は自分の matches で答える)。 */
class FrameChild extends FocusedElement {
  constructor(tagName: string, matches: readonly string[], private readonly frame: FocusedElement) { super(tagName, matches); }
  override closest(selector: string): FocusedElement | null {
    return selector === '[data-scroll-frame]' ? this.frame : super.closest(selector);
  }
}

class HomeKeyEvent extends Event implements KeyboardEvent {
  readonly keyCode = 0;
  readonly which = 0;
  readonly charCode = 0;
  readonly location = 0;
  readonly detail = 0;
  readonly view = null;
  readonly ctrlKey = false;
  readonly metaKey = false;
  readonly altKey = false;
  readonly repeat = false;
  readonly isComposing = false;
  readonly DOM_KEY_LOCATION_STANDARD = 0;
  readonly DOM_KEY_LOCATION_LEFT = 1;
  readonly DOM_KEY_LOCATION_RIGHT = 2;
  readonly DOM_KEY_LOCATION_NUMPAD = 3;
  constructor(readonly key: string, focused: FocusedElement, handledAlready = false, readonly code = '', readonly shiftKey = false) {
    super('keydown', { cancelable: true });
    Object.defineProperty(this, 'target', { value: focused });
    if (handledAlready) this.preventDefault();
  }
  getModifierState(): boolean { return false; }
  initKeyboardEvent(): never { throw new Error('Use the event constructor'); }
  initUIEvent(): never { throw new Error('Use the event constructor'); }
}

describe('ホーム視点の Home キー(全体のキーの入口)', () => {
  beforeEach(() => {
    vi.stubGlobal('Element', FocusedElement);
    vi.stubGlobal('HTMLElement', FocusedElement);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  function homeEnvironment(documentKind: 'part' | 'assembly' = 'part', shortcutAssignments?: ShortcutAssignments) {
    const target = environment({ documentKind, shortcutAssignments });
    const toolbarCommand = vi.fn(() => ({ ready: true as const, reasonKey: null }));
    return { value: { ...target.value, actions: { ...target.actions, toolbarCommand } }, toolbarCommand };
  }

  it.each(['part', 'assembly'] as const)('%sでビューポートの外(ツールバーのボタン・木の行)に焦点があってもホーム視点を実行する', documentKind => {
    for (const focused of [new FocusedElement('BUTTON', ['button']), new FocusedElement('DIV'), new FocusedElement('CANVAS')]) {
      const home = homeEnvironment(documentKind);
      const event = new HomeKeyEvent('Home', focused);
      expect(dispatchCommandKey(event, 'bubble', home.value)).toEqual({ status: 'executed',
        commandId: 'toolbar.view.home', ready: true, reasonKey: null });
      expect(home.toolbarCommand).toHaveBeenCalledExactlyOnceWith('toolbar.view.home');
      expect(event.defaultPrevented).toBe(true);
      expect(dispatchCommandKey(new HomeKeyEvent('Home', focused), 'capture', home.value)).toEqual({ status: 'unmatched' });
      expect(home.toolbarCommand).toHaveBeenCalledOnce();
    }
  });

  it('文字の欄・メニュー・窓の中と、先に欄や一覧が処理した Home は取らない', () => {
    const cases = [
      new HomeKeyEvent('Home', new FocusedElement('INPUT')), new HomeKeyEvent('Home', new FocusedElement('TEXTAREA')),
      new HomeKeyEvent('Home', new FocusedElement('BUTTON', ['button', '.pcad-menu'])),
      new HomeKeyEvent('Home', new FocusedElement('BUTTON', ['button', '.pcad-radial-menu'])),
      new HomeKeyEvent('Home', new FocusedElement('BUTTON', ['button', 'dialog[open]'])),
      new HomeKeyEvent('Home', new FocusedElement('DIV'), true),
    ];
    for (const event of cases) {
      const home = homeEnvironment();
      const prevented = event.defaultPrevented;
      expect(dispatchCommandKey(event, 'bubble', home.value)).toEqual({ status: 'unmatched' });
      expect(home.toolbarCommand).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(prevented);
    }
  });

  it('印(data-scroll-frame)の枠そのものでは修飾の無い送りのキーだけを取らず、Ctrl+Z・Ctrl+Y・印の無い枠・枠の中の釦は今までどおり取る', () => {
    const frame = new FocusedElement('DIV', ['[data-scroll-frame]']);
    for (const key of [' ', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown']) {
      const stopped = homeEnvironment();
      const event = new HomeKeyEvent(key, frame);
      expect(dispatchCommandKey(event, 'bubble', stopped.value)).toEqual({ status: 'unmatched' });
      expect(event.defaultPrevented).toBe(false);
      expect(stopped.toolbarCommand).not.toHaveBeenCalled();
      expect(stopped.value.actions.focusCommandLine).not.toHaveBeenCalled();
    }
    const history = environment({ canUndo: true, canRedo: true });
    for (const [key, commandId, action] of [['z', 'history.undo', history.actions.undo],
      ['y', 'history.redo', history.actions.redo]] as const) {
      const event = new HomeKeyEvent(key, frame);
      Object.defineProperty(event, 'ctrlKey', { value: true });
      expect(dispatchCommandKey(event, 'bubble', history.value)).toEqual({ status: 'executed', commandId, ready: true, reasonKey: null });
      expect(event.defaultPrevented).toBe(true);
      expect(action).toHaveBeenCalledOnce();
    }
    for (const [key, focused] of [['Home', new FocusedElement('DIV')], [' ', new FocusedElement('DIV')],
      ['Home', new FrameChild('BUTTON', ['button'], frame)]] as const) {
      const running = homeEnvironment();
      const event = new HomeKeyEvent(key, focused);
      expect(dispatchCommandKey(event, 'bubble', running.value)).toEqual({ status: 'executed',
        commandId: key === 'Home' ? 'toolbar.view.home' : 'commandLine.focus', ready: true, reasonKey: null });
      expect(event.defaultPrevented).toBe(true);
    }
  });

  it('印の枠そのものでも、修飾つきの送りのキー(Ctrl+Home・Shift+Space)に割り当てた命令は、今までどおり全体の操作として走る', () => {
    const validation = validateShortcutAssignments({
      'toolbar.view.front': { code: 'Home', label: 'Home', primary: true, shift: false, alt: false },
      'toolbar.view.top': { code: 'Space', label: 'Space', primary: false, shift: true, alt: false },
    });
    if (!validation.ok) throw new Error('Ctrl+Home and Shift+Space must be accepted');
    const frame = new FocusedElement('DIV', ['[data-scroll-frame]']);
    const assigned = homeEnvironment('part', validation.assignments);
    const control = new HomeKeyEvent('Home', frame, false, 'Home');
    Object.defineProperty(control, 'ctrlKey', { value: true });
    const shifted = new HomeKeyEvent(' ', frame, false, 'Space', true);
    for (const [event, commandId] of [[control, 'toolbar.view.front'], [shifted, 'toolbar.view.top']] as const) {
      expect(dispatchCommandKey(event, 'bubble', assigned.value)).toEqual({ status: 'executed', commandId, ready: true, reasonKey: null });
      expect(event.defaultPrevented).toBe(true);
    }
    expect(assigned.toolbarCommand.mock.calls).toEqual([['toolbar.view.front'], ['toolbar.view.top']]);
  });

  it('ホーム視点を別のキーへ割り当てると Home では動かず割り当てたキーで動き、ほかの割当は消えない', () => {
    const proposed = {
      'toolbar.view.home': { key: 'h', primary: false, shift: false, alt: false },
      'toolbar.view.front': { key: 'f2', primary: false, shift: false, alt: false },
      'file.open': { key: 'f3', primary: false, shift: false, alt: false },
    };
    const validation = validateShortcutAssignments(proposed);
    expect(validation).toEqual({ ok: true, assignments: {
      'toolbar.view.home': [proposed['toolbar.view.home']], 'toolbar.view.front': [proposed['toolbar.view.front']],
      'file.open': [proposed['file.open']] } });
    if (!validation.ok) return;
    const home = homeEnvironment('part', validation.assignments);
    expect(dispatchCommandKey(new HomeKeyEvent('Home', new FocusedElement('DIV')), 'bubble', home.value)).toEqual({ status: 'unmatched' });
    expect(home.toolbarCommand).not.toHaveBeenCalled();
    expect(dispatchCommandKey(new HomeKeyEvent('h', new FocusedElement('DIV')), 'bubble', home.value)).toMatchObject({
      status: 'executed', commandId: 'toolbar.view.home' });
    expect(dispatchCommandKey(new HomeKeyEvent('F2', new FocusedElement('DIV')), 'bubble', home.value)).toMatchObject({
      status: 'executed', commandId: 'toolbar.view.front' });
    expect(home.toolbarCommand.mock.calls).toEqual([['toolbar.view.home'], ['toolbar.view.front']]);
    // 割当を外す(null)と、ホーム視点はキーを持たない。
    const removed = validateShortcutAssignments({ 'toolbar.view.home': null });
    if (!removed.ok) throw new Error('removing the Home key must be accepted');
    const none = homeEnvironment('part', removed.assignments);
    expect(dispatchCommandKey(new HomeKeyEvent('Home', new FocusedElement('DIV')), 'bubble', none.value)).toEqual({ status: 'unmatched' });
  });

  it('位置の組(テンキー)は押した時の code で合わせ、NumLock の有無によらず同じ命令を動かす', () => {
    const validation = validateShortcutAssignments({
      'toolbar.view.top': { code: 'Numpad8', label: '8', primary: false, shift: false, alt: false },
    });
    if (!validation.ok) throw new Error('numpad assignment must be accepted');
    const top = homeEnvironment('part', validation.assignments);
    for (const [key, code] of [['8', 'Numpad8'], ['ArrowUp', 'Numpad8']] as const) {
      expect(dispatchCommandKey(new HomeKeyEvent(key, new FocusedElement('DIV'), false, code), 'bubble', top.value))
        .toMatchObject({ status: 'executed', commandId: 'toolbar.view.top' });
    }
    expect(dispatchCommandKey(new HomeKeyEvent('8', new FocusedElement('DIV'), false, 'Digit8'), 'bubble', top.value)).toEqual({ status: 'unmatched' });
    expect(top.toolbarCommand.mock.calls).toEqual([['toolbar.view.top'], ['toolbar.view.top']]);
  });
});

describe('置く前に回すキー(R-02。全体のキーの入口)', () => {
  beforeEach(() => {
    vi.stubGlobal('Element', FocusedElement);
    vi.stubGlobal('HTMLElement', FocusedElement);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  /** 組立で点を選んで置いている間(既定)の環境。回しは店が受けた(true)として返す。 */
  function placingEnvironment(overrides: Partial<CommandRuntimeState> = {}) {
    const target = environment({ documentKind: 'assembly', placing: true, ...overrides });
    const turnPlacement = vi.fn<NonNullable<CommandActions['turnPlacement']>>(() => true);
    const toolbarCommand = vi.fn(() => ({ ready: true as const, reasonKey: null }));
    return { value: { ...target.value, actions: { ...target.actions, turnPlacement, toolbarCommand } }, actions: target.actions,
      turnPlacement, toolbarCommand };
  }
  /** 部品の窓(<form role="dialog">。ネイティブの dialog ではない)の中の釦。置く間の焦点はここにある。 */
  const pickerButton = (): FocusedElement => new FocusedElement('BUTTON', ['button', '[role="dialog"]']);

  it('置いている間は、部品の窓の釦・ツールバーの釦・画面のどこに焦点があっても X と Shift+Z で回し、既定の動きを止める', () => {
    for (const focused of [pickerButton(), new FocusedElement('BUTTON', ['button']), new FocusedElement('CANVAS')]) {
      const placing = placingEnvironment();
      const forward = new HomeKeyEvent('x', focused);
      expect(dispatchCommandKey(forward, 'bubble', placing.value)).toEqual({ status: 'executed',
        commandId: 'placement.turnXPlus', ready: true, reasonKey: null });
      expect(forward.defaultPrevented).toBe(true);
      const reverse = new HomeKeyEvent('Z', focused, false, 'KeyZ', true);
      expect(dispatchCommandKey(reverse, 'bubble', placing.value)).toMatchObject({ status: 'executed', commandId: 'placement.turnZMinus' });
      expect(reverse.defaultPrevented).toBe(true);
      expect(dispatchCommandKey(new HomeKeyEvent('x', focused), 'capture', placing.value)).toEqual({ status: 'unmatched' });
      expect(placing.turnPlacement.mock.calls).toEqual([[{ axis: 0, angleDeg: 90 }], [{ axis: 2, angleDeg: -90 }]]);
      expect(placing.toolbarCommand).not.toHaveBeenCalled();
    }
  });

  it('置いていない時・部品の画面・ヘルプ・文字の欄・メニュー・ネイティブの窓では X を取らず、既定の動きも止めない', () => {
    const cases: readonly { readonly overrides: Partial<CommandRuntimeState>; readonly focused: FocusedElement }[] = [
      { overrides: { placing: false }, focused: pickerButton() },
      { overrides: { placing: false }, focused: new FocusedElement('CANVAS') },
      { overrides: { documentKind: 'part' }, focused: new FocusedElement('CANVAS') },
      { overrides: { helpOpen: true }, focused: new FocusedElement('CANVAS') },
      { overrides: {}, focused: new FocusedElement('INPUT') },
      { overrides: {}, focused: new FocusedElement('BUTTON', ['button', '.pcad-menu']) },
      { overrides: {}, focused: new FocusedElement('BUTTON', ['button', 'dialog[open]']) },
    ];
    for (const { overrides, focused } of cases) {
      const placing = placingEnvironment(overrides);
      const event = new HomeKeyEvent('x', focused);
      expect(dispatchCommandKey(event, 'bubble', placing.value)).toEqual({ status: 'unmatched' });
      expect(event.defaultPrevented).toBe(false);
      expect(placing.turnPlacement).not.toHaveBeenCalled();
    }
  });

  it('割り当て直したキーは部品の窓の中でも回し、ほかの命令の割当は今どおり窓の中では取らない', () => {
    const turn = validateShortcutAssignments({ 'placement.turnXPlus': { key: 'q', primary: false, shift: false, alt: false } });
    if (!turn.ok) throw new Error('assigning a placement turn key must be accepted');
    const placing = placingEnvironment({ shortcutAssignments: turn.assignments });
    expect(dispatchCommandKey(new HomeKeyEvent('q', pickerButton()), 'bubble', placing.value)).toMatchObject({
      status: 'executed', commandId: 'placement.turnXPlus' });
    expect(dispatchCommandKey(new HomeKeyEvent('x', pickerButton()), 'bubble', placing.value)).toEqual({ status: 'unmatched' });
    expect(placing.turnPlacement.mock.calls).toEqual([[{ axis: 0, angleDeg: 90 }]]);
    const grid = validateShortcutAssignments({ 'toolbar.view.grid': { key: 'q', primary: false, shift: false, alt: false } });
    if (!grid.ok) throw new Error('assigning a view key must be accepted');
    const other = placingEnvironment({ shortcutAssignments: grid.assignments });
    expect(dispatchCommandKey(new HomeKeyEvent('q', pickerButton()), 'bubble', other.value)).toEqual({ status: 'unmatched' });
    expect(other.toolbarCommand).not.toHaveBeenCalled();
    expect(dispatchCommandKey(new HomeKeyEvent('q', new FocusedElement('CANVAS')), 'bubble', other.value)).toMatchObject({
      status: 'executed', commandId: 'toolbar.view.grid' });
  });

  it('保存済みの素の X が組立の命令にあれば、置いている間も X はその命令を動かし、Shift+X は回す', () => {
    const stored = validateShortcutAssignments({ 'toolbar.view.grid': { key: 'x', primary: false, shift: false, alt: false } }, {
      'toolbar.view.grid': [{ key: 'x', primary: false, shift: false, alt: false }] });
    if (!stored.ok) throw new Error('a stored assignment must stay accepted');
    const placing = placingEnvironment({ shortcutAssignments: stored.assignments });
    expect(dispatchCommandKey(new HomeKeyEvent('x', new FocusedElement('CANVAS')), 'bubble', placing.value)).toMatchObject({
      status: 'executed', commandId: 'toolbar.view.grid' });
    expect(placing.toolbarCommand).toHaveBeenCalledExactlyOnceWith('toolbar.view.grid');
    expect(dispatchCommandKey(new HomeKeyEvent('X', new FocusedElement('CANVAS'), false, 'KeyX', true), 'bubble', placing.value))
      .toMatchObject({ status: 'executed', commandId: 'placement.turnXMinus' });
    expect(placing.turnPlacement).toHaveBeenCalledExactlyOnceWith({ axis: 0, angleDeg: -90 });
  });

  it('マウスの釦や輪から直に呼んでも、置いていない時と店が断った時は理由を出して回さない', () => {
    const idle = placingEnvironment({ placing: false });
    expect(executeCommand('placement.turnYPlus', idle.value)).toEqual({ status: 'disabled', commandId: 'placement.turnYPlus',
      ready: false, reasonKey: 'command.unavailable.placementTurn' });
    expect(idle.turnPlacement).not.toHaveBeenCalled();
    expect(idle.actions.commandFeedback).toHaveBeenLastCalledWith('command.unavailable.placementTurn');
    const refused = placingEnvironment();
    refused.turnPlacement.mockReturnValue(false);
    expect(executeCommand('placement.turnYPlus', refused.value)).toEqual({ status: 'disabled', commandId: 'placement.turnYPlus',
      ready: false, reasonKey: 'command.unavailable.placementTurn' });
    expect(refused.turnPlacement).toHaveBeenCalledExactlyOnceWith({ axis: 1, angleDeg: 90 });
    expect(refused.actions.commandFeedback).toHaveBeenLastCalledWith('command.unavailable.placementTurn');
    const ready = placingEnvironment();
    expect(executeCommand('placement.turnYMinus', ready.value)).toEqual({ status: 'executed', commandId: 'placement.turnYMinus',
      ready: true, reasonKey: null });
    expect(ready.turnPlacement).toHaveBeenCalledExactlyOnceWith({ axis: 1, angleDeg: -90 });
  });

  it('輪や部品の窓の釦から呼ぶ「角度を数で」と「向きを戻す」は置いている間だけ動き、断られた時はそれぞれの理由を出す(R-03)', () => {
    const openPlacementAngle = vi.fn(() => true);
    const resetPlacementTurns = vi.fn(() => false);
    const placing = placingEnvironment();
    const target = { ...placing.value, actions: { ...placing.value.actions, openPlacementAngle, resetPlacementTurns } };
    expect(executeCommand('placement.angleInput', target)).toEqual({ status: 'executed', commandId: 'placement.angleInput',
      ready: true, reasonKey: null });
    expect(executeCommand('placement.resetTurns', target)).toEqual({ status: 'disabled', commandId: 'placement.resetTurns',
      ready: false, reasonKey: 'command.unavailable.placementReset' });
    expect(placing.actions.commandFeedback).toHaveBeenLastCalledWith('command.unavailable.placementReset');
    resetPlacementTurns.mockReturnValue(true);
    openPlacementAngle.mockReturnValue(false);
    expect(executeCommand('placement.resetTurns', target)).toMatchObject({ status: 'executed', commandId: 'placement.resetTurns' });
    expect(executeCommand('placement.angleInput', target)).toMatchObject({ status: 'disabled',
      reasonKey: 'command.unavailable.placementTurn' });
    const idle = placingEnvironment({ placing: false });
    const idleTarget = { ...idle.value, actions: { ...idle.value.actions, openPlacementAngle, resetPlacementTurns } };
    for (const id of ['placement.angleInput', 'placement.resetTurns'] as const) {
      expect(executeCommand(id, idleTarget)).toMatchObject({ status: 'disabled', reasonKey: 'command.unavailable.placementTurn' });
    }
    expect(openPlacementAngle).toHaveBeenCalledTimes(2);
    expect(resetPlacementTurns).toHaveBeenCalledTimes(2);
    expect(placing.turnPlacement).not.toHaveBeenCalled();
  });

  it('「角度を数で」に割り当てたキーは部品の窓の中でも欄を開き、置いていない時は取らない(R-03)', () => {
    const angle = validateShortcutAssignments({ 'placement.angleInput': { key: 'a', primary: false, shift: false, alt: false } });
    if (!angle.ok) throw new Error('assigning the angle entry key must be accepted');
    const assignments = angle.assignments;
    const openPlacementAngle = vi.fn(() => true);
    const withAngle = (overrides: Partial<CommandRuntimeState>): CommandEnvironment => {
      const placing = placingEnvironment({ shortcutAssignments: assignments, ...overrides });
      return { ...placing.value, actions: { ...placing.value.actions, openPlacementAngle } };
    };
    const inPicker = new HomeKeyEvent('a', pickerButton());
    expect(dispatchCommandKey(inPicker, 'bubble', withAngle({}))).toMatchObject({ status: 'executed', commandId: 'placement.angleInput' });
    expect(inPicker.defaultPrevented).toBe(true);
    const idle = new HomeKeyEvent('a', pickerButton());
    expect(dispatchCommandKey(idle, 'bubble', withAngle({ placing: false }))).toEqual({ status: 'unmatched' });
    expect(idle.defaultPrevented).toBe(false);
    expect(openPlacementAngle).toHaveBeenCalledOnce();
  });
});

describe('置いた後の回しを開く命令(R-04)', () => {
  beforeEach(() => {
    vi.stubGlobal('Element', FocusedElement);
    vi.stubGlobal('HTMLElement', FocusedElement);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  /** 組立で回す欄を開ける部品を 1 つ選んでいる(既定)環境。欄を開く動きは開けた(true)として返す。 */
  function rotationEnvironment(overrides: Partial<CommandRuntimeState> = {}) {
    const target = environment({ documentKind: 'assembly', componentSelected: true, ...overrides });
    const openComponentRotation = vi.fn<NonNullable<CommandActions['openComponentRotation']>>(() => true);
    return { value: { ...target.value, actions: { ...target.actions, openComponentRotation } }, actions: target.actions,
      openComponentRotation };
  }

  it('輪から呼ぶと、組立で部品を 1 つ選んでいる時だけ欄を開き、選んでいない時・開けなかった時・部品の画面では理由を出す', () => {
    const ready = rotationEnvironment();
    expect(executeCommand('assembly.rotateComponent', ready.value)).toEqual({ status: 'executed',
      commandId: 'assembly.rotateComponent', ready: true, reasonKey: null });
    expect(ready.openComponentRotation).toHaveBeenCalledOnce();
    const idle = rotationEnvironment({ componentSelected: false });
    expect(executeCommand('assembly.rotateComponent', idle.value)).toEqual({ status: 'disabled',
      commandId: 'assembly.rotateComponent', ready: false, reasonKey: 'command.unavailable.componentRotation' });
    expect(idle.actions.commandFeedback).toHaveBeenLastCalledWith('command.unavailable.componentRotation');
    expect(idle.openComponentRotation).not.toHaveBeenCalled();
    const refused = rotationEnvironment();
    refused.openComponentRotation.mockReturnValue(false);
    expect(executeCommand('assembly.rotateComponent', refused.value)).toMatchObject({ status: 'disabled',
      reasonKey: 'command.unavailable.componentRotation' });
    expect(refused.actions.commandFeedback).toHaveBeenLastCalledWith('command.unavailable.componentRotation');
    const part = rotationEnvironment({ documentKind: 'part' });
    expect(executeCommand('assembly.rotateComponent', part.value)).toMatchObject({ status: 'disabled',
      reasonKey: 'command.unavailable.document' });
    expect(part.openComponentRotation).not.toHaveBeenCalled();
  });

  it('既定のキーは無く、割り当てた R で欄を開いて既定の動きを止める。文字の欄と部品の窓の中では取らない', () => {
    const none = rotationEnvironment();
    expect(dispatchCommandKey(new HomeKeyEvent('r', new FocusedElement('CANVAS')), 'bubble', none.value)).toEqual({ status: 'unmatched' });
    expect(none.openComponentRotation).not.toHaveBeenCalled();
    const assigned = validateShortcutAssignments({ 'assembly.rotateComponent': { key: 'r', primary: false, shift: false, alt: false } });
    if (!assigned.ok) throw new Error('assigning the rotate key must be accepted');
    const withKey = rotationEnvironment({ shortcutAssignments: assigned.assignments });
    const onCanvas = new HomeKeyEvent('r', new FocusedElement('CANVAS'));
    expect(dispatchCommandKey(onCanvas, 'bubble', withKey.value)).toMatchObject({ status: 'executed', commandId: 'assembly.rotateComponent' });
    expect(onCanvas.defaultPrevented).toBe(true);
    for (const focused of [new FocusedElement('INPUT'), new FocusedElement('BUTTON', ['button', '[role="dialog"]'])]) {
      const event = new HomeKeyEvent('r', focused);
      expect(dispatchCommandKey(event, 'bubble', withKey.value)).toEqual({ status: 'unmatched' });
      expect(event.defaultPrevented).toBe(false);
    }
    expect(withKey.openComponentRotation).toHaveBeenCalledOnce();
  });
});

describe('置いた後も X・Y・Z で選んだ部品を 90° 回す(R-07)', () => {
  beforeEach(() => {
    vi.stubGlobal('Element', FocusedElement);
    vi.stubGlobal('HTMLElement', FocusedElement);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  /** 組立で置いた部品を 1 つ選んでいる(既定。置いてはいない)環境。部品の回しは通った(ready)として返す。 */
  function selectedEnvironment(overrides: Partial<CommandRuntimeState> = {}) {
    const target = environment({ documentKind: 'assembly', componentSelected: true, ...overrides });
    const turnComponent = vi.fn<NonNullable<CommandActions['turnComponent']>>(() => ({ ready: true, reasonKey: null }));
    const turnPlacement = vi.fn<NonNullable<CommandActions['turnPlacement']>>(() => true);
    const openComponentRotation = vi.fn(() => true);
    const resetPlacementTurns = vi.fn(() => true);
    const toolbarCommand = vi.fn(() => ({ ready: true as const, reasonKey: null }));
    return { value: { ...target.value, actions: { ...target.actions, turnComponent, turnPlacement, openComponentRotation,
      resetPlacementTurns, toolbarCommand } }, actions: target.actions, turnComponent, turnPlacement, openComponentRotation,
    resetPlacementTurns, toolbarCommand };
  }

  it('部品を 1 つ選んでいる時は、X で世界の X 軸のまわりに +90°、Shift+Y で Y 軸のまわりに −90° 回し、既定の動きを止める', () => {
    const selected = selectedEnvironment();
    const forward = new HomeKeyEvent('x', new FocusedElement('CANVAS'));
    expect(dispatchCommandKey(forward, 'bubble', selected.value)).toEqual({ status: 'executed', commandId: 'placement.turnXPlus',
      ready: true, reasonKey: null });
    expect(forward.defaultPrevented).toBe(true);
    const reverse = new HomeKeyEvent('Y', new FocusedElement('BUTTON', ['button']), false, 'KeyY', true);
    expect(dispatchCommandKey(reverse, 'bubble', selected.value)).toMatchObject({ status: 'executed', commandId: 'placement.turnYMinus' });
    expect(selected.turnComponent.mock.calls).toEqual([[{ axis: 0, angleDeg: 90 }], [{ axis: 1, angleDeg: -90 }]]);
    expect(selected.turnPlacement).not.toHaveBeenCalled();
  });

  it('置いている間は、部品を選んでいても置く前の回しを先にする', () => {
    const both = selectedEnvironment({ placing: true });
    expect(dispatchCommandKey(new HomeKeyEvent('z', new FocusedElement('CANVAS')), 'bubble', both.value))
      .toMatchObject({ status: 'executed', commandId: 'placement.turnZPlus' });
    expect(both.turnPlacement).toHaveBeenCalledExactlyOnceWith({ axis: 2, angleDeg: 90 });
    expect(both.turnComponent).not.toHaveBeenCalled();
  });

  it('部品を選んでいない時・部品の画面・ヘルプ・文字の欄・メニューでは X を取らず、既定の動きも止めない', () => {
    const cases: readonly { readonly overrides: Partial<CommandRuntimeState>; readonly focused: FocusedElement }[] = [
      { overrides: { componentSelected: false }, focused: new FocusedElement('CANVAS') },
      { overrides: { documentKind: 'part' }, focused: new FocusedElement('CANVAS') },
      { overrides: { helpOpen: true }, focused: new FocusedElement('CANVAS') },
      { overrides: {}, focused: new FocusedElement('INPUT') },
      { overrides: {}, focused: new FocusedElement('BUTTON', ['button', '.pcad-menu']) },
    ];
    for (const { overrides, focused } of cases) {
      const selected = selectedEnvironment(overrides);
      const event = new HomeKeyEvent('x', focused);
      expect(dispatchCommandKey(event, 'bubble', selected.value)).toEqual({ status: 'unmatched' });
      expect(event.defaultPrevented).toBe(false);
      expect(selected.turnComponent).not.toHaveBeenCalled();
    }
  });

  it('回しが断った理由を返し、文をまだ出していない時は命令の入口が出し、出し終えた時(合致の数つき)は重ねて出さない', () => {
    const busy = selectedEnvironment();
    busy.turnComponent.mockReturnValue({ ready: false, reasonKey: 'command.unavailable.finishInput' });
    expect(executeCommand('placement.turnXPlus', busy.value)).toEqual({ status: 'disabled', commandId: 'placement.turnXPlus',
      ready: false, reasonKey: 'command.unavailable.finishInput' });
    expect(busy.actions.commandFeedback).toHaveBeenLastCalledWith('command.unavailable.finishInput');
    const referenced = selectedEnvironment();
    referenced.turnComponent.mockReturnValue({ ready: false, reasonKey: 'propertyPanel.assemblyRotate.reason.referenced', feedback: 'handled' });
    expect(executeCommand('placement.turnXPlus', referenced.value)).toMatchObject({ status: 'disabled',
      reasonKey: 'propertyPanel.assemblyRotate.reason.referenced' });
    expect(referenced.actions.commandFeedback).toHaveBeenLastCalledWith(null);
  });

  it('「角度を数で」は選んだ部品の「部品を回す」の欄を開き、「向きを戻す」は置く間だけ(割り当てたキーも部品を選んだだけでは取らない)', () => {
    const selected = selectedEnvironment();
    expect(executeCommand('placement.angleInput', selected.value)).toMatchObject({ status: 'executed', commandId: 'placement.angleInput' });
    expect(selected.openComponentRotation).toHaveBeenCalledOnce();
    expect(executeCommand('placement.resetTurns', selected.value)).toEqual({ status: 'disabled', commandId: 'placement.resetTurns',
      ready: false, reasonKey: 'command.unavailable.placementTurn' });
    expect(selected.resetPlacementTurns).not.toHaveBeenCalled();
    const reset = validateShortcutAssignments({ 'placement.resetTurns': { key: 'b', primary: false, shift: false, alt: false } });
    if (!reset.ok) throw new Error('assigning the reset key must be accepted');
    const withKey = selectedEnvironment({ shortcutAssignments: reset.assignments });
    const event = new HomeKeyEvent('b', new FocusedElement('CANVAS'));
    expect(dispatchCommandKey(event, 'bubble', withKey.value)).toEqual({ status: 'unmatched' });
    expect(event.defaultPrevented).toBe(false);
    expect(withKey.resetPlacementTurns).not.toHaveBeenCalled();
  });

  it('保存済みの素の X が組立の命令にあれば、部品を選んでいる時も X はその命令を動かし、Shift+X は部品を回す', () => {
    const stored = validateShortcutAssignments({ 'toolbar.view.grid': { key: 'x', primary: false, shift: false, alt: false } }, {
      'toolbar.view.grid': [{ key: 'x', primary: false, shift: false, alt: false }] });
    if (!stored.ok) throw new Error('a stored assignment must stay accepted');
    const selected = selectedEnvironment({ shortcutAssignments: stored.assignments });
    expect(dispatchCommandKey(new HomeKeyEvent('x', new FocusedElement('CANVAS')), 'bubble', selected.value)).toMatchObject({
      status: 'executed', commandId: 'toolbar.view.grid' });
    expect(dispatchCommandKey(new HomeKeyEvent('X', new FocusedElement('CANVAS'), false, 'KeyX', true), 'bubble', selected.value))
      .toMatchObject({ status: 'executed', commandId: 'placement.turnXMinus' });
    expect(selected.turnComponent).toHaveBeenCalledExactlyOnceWith({ axis: 0, angleDeg: -90 });
  });
});

describe('アセンブリと部品を切り替える命令(X-01)', () => {
  /** 組立を開いている(既定)環境。切り替えの動きは移れた時の結果を返す。 */
  function modeEnvironment(overrides: Partial<CommandRuntimeState> = {}) {
    const target = environment({ documentKind: 'assembly', assemblyOpen: true, ...overrides });
    const switchDocumentMode = vi.fn<NonNullable<CommandActions['switchDocumentMode']>>(() => ({ ready: true, reasonKey: null }));
    return { value: { ...target.value, actions: { ...target.actions, switchDocumentMode } }, actions: target.actions, switchDocumentMode };
  }

  it('組立を開いている時は組立の画面からも組立の中で部品を直す間(部品の画面)からも切り替え、開いていない時は理由を出す', () => {
    for (const documentKind of ['assembly', 'part'] as const) {
      const ready = modeEnvironment({ documentKind });
      expect(executeCommand('assembly.switchMode', ready.value)).toEqual({ status: 'executed',
        commandId: 'assembly.switchMode', ready: true, reasonKey: null });
      expect(ready.switchDocumentMode).toHaveBeenCalledOnce();
    }
    const closed = modeEnvironment({ documentKind: 'part', assemblyOpen: false });
    expect(executeCommand('assembly.switchMode', closed.value)).toEqual({ status: 'disabled',
      commandId: 'assembly.switchMode', ready: false, reasonKey: 'command.unavailable.assembly' });
    expect(closed.actions.commandFeedback).toHaveBeenLastCalledWith('command.unavailable.assembly');
    expect(closed.switchDocumentMode).not.toHaveBeenCalled();
    const drawing = modeEnvironment({ documentKind: 'drawing' });
    expect(executeCommand('assembly.switchMode', drawing.value)).toMatchObject({ status: 'disabled',
      reasonKey: 'command.unavailable.document' });
    expect(drawing.switchDocumentMode).not.toHaveBeenCalled();
  });

  it('切り替えが断った時は、その理由の文を出す', () => {
    const refused = modeEnvironment();
    refused.switchDocumentMode.mockReturnValue({ ready: false, reasonKey: 'assembly.modeTabs.refusal.noPart' });
    expect(executeCommand('assembly.switchMode', refused.value)).toEqual({ status: 'disabled',
      commandId: 'assembly.switchMode', ready: false, reasonKey: 'assembly.modeTabs.refusal.noPart' });
    expect(refused.actions.commandFeedback).toHaveBeenLastCalledWith('assembly.modeTabs.refusal.noPart');
  });
});

describe('自分の Esc を持つ断り(data-own-escape)の中のキー(X-27)', () => {
  const inNotice = new FocusedElement('BUTTON', ['button', '[data-own-escape]']), elsewhere = new FocusedElement('BUTTON', ['button']);
  beforeEach(() => {
    resetTestStore();
    vi.stubGlobal('Element', FocusedElement);
    vi.stubGlobal('HTMLElement', FocusedElement);
  });
  afterEach(() => { vi.unstubAllGlobals(); resetTestStore(); });

  it('断りの中の Esc は、開いている強度の区画と入れた値を残し、断りの外の Esc は今までどおり閉じる', () => {
    useAppStore.getState().toggleStrength();
    useAppStore.getState().editStrength({ kind: 'source', field: 'force', source: '1kN' });
    const event = new HomeKeyEvent('Escape', inNotice);
    expect(dispatchCommandKey(event, 'capture')).toEqual({ status: 'unmatched' });
    expect(event.defaultPrevented).toBe(false);
    expect(useAppStore.getState().strengthSession?.sources.get('force')).toBe('1kN');
    expect(dispatchCommandKey(new HomeKeyEvent('Escape', elsewhere), 'capture'))
      .toMatchObject({ status: 'executed', commandId: 'workspace.closeStrength' });
    expect(useAppStore.getState().strengthSession).toBeNull();
  });

  it('断りの中の Esc は、出ている測定の結果を残し、断りの外の Esc は今までどおり消す', () => {
    useAppStore.getState().setMeasurement({ result: { kind: 'bodyVolume', value: 12000, unit: 'mm3', segment: null },
      text: '12000.000 mm³', angle: null, anchor: [20, 15, 5] });
    const measured = useAppStore.getState().measurement;
    expect(dispatchCommandKey(new HomeKeyEvent('Escape', inNotice), 'capture')).toEqual({ status: 'unmatched' });
    expect(measured).not.toBeNull();
    expect(useAppStore.getState().measurement).toBe(measured);
    expect(dispatchCommandKey(new HomeKeyEvent('Escape', elsewhere), 'capture'))
      .toMatchObject({ status: 'executed', commandId: 'workspace.clearMeasurement' });
    expect(useAppStore.getState().measurement).toBeNull();
  });

  it('断りの中でも F1 はヘルプを開き、Ctrl+S は保存する', () => {
    const target = environment();
    expect(dispatchCommandKey(new HomeKeyEvent('F1', inNotice), 'capture', target.value))
      .toMatchObject({ status: 'executed', commandId: 'help.contextual' });
    expect(target.actions.openContextualHelp).toHaveBeenCalledOnce();
    const save = new HomeKeyEvent('s', inNotice);
    Object.defineProperty(save, 'ctrlKey', { value: true });
    expect(dispatchCommandKey(save, 'bubble', target.value)).toMatchObject({ status: 'executed', commandId: 'file.save' });
    expect(target.actions.saveFile).toHaveBeenCalledOnce();
  });
});
