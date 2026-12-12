import { describe, expect, it } from 'vitest';
import {
  COMMAND_DEFINITIONS,
  currentShortcutList,
  placementTurnOf,
  resolveShortcut,
  shortcutMatches,
  type CommandKeyContext,
  type CommandKeyInput,
} from './commandDefinitions.js';

const input = (key: string, values: Partial<CommandKeyInput> = {}): CommandKeyInput => ({
  key, ctrl: false, meta: false, alt: false, shift: false, repeat: false, ...values,
});

const context = (values: Partial<CommandKeyContext> = {}): CommandKeyContext => ({
  documentKind: 'part', phase: 'bubble', helpOpen: false, textEntry: false, composing: false,
  activatedBySpace: false, insideMenu: false, insideDialog: false, ...values,
});

describe('command definitions', () => {
  it('has no duplicate command IDs and publishes every binding in the generated list', () => {
    const ids = COMMAND_DEFINITIONS.map((definition) => definition.id);
    expect(new Set(ids).size).toBe(ids.length);
    // B-04(操作の割り当て 1-2)でホーム視点の Home を一覧に足したので 22 → 23。
    // R-02 で置く前に 90° 回すキー(X・Y・Z と、その Shift)を足したので 23 → 29。
    expect(currentShortcutList()).toHaveLength(29);
    expect(currentShortcutList().every((entry) => ids.includes(entry.commandId))).toBe(true);
    for (const definition of COMMAND_DEFINITIONS) {
      for (const binding of definition.shortcuts) {
        expect(binding.documentKinds.every(kind => definition.documentKinds.includes(kind))).toBe(true);
      }
    }
  });

  it('keeps all existing file and history chords and adds Cmd history for parts', () => {
    expect(resolveShortcut(input('s', { ctrl: true }), context())?.commandId).toBe('file.save');
    expect(resolveShortcut(input('S', { meta: true, shift: true }), context({ documentKind: 'drawing' }))?.commandId).toBe('file.saveAs');
    expect(resolveShortcut(input('o', { meta: true }), context())?.commandId).toBe('file.open');
    expect(resolveShortcut(input('n', { ctrl: true }), context())?.commandId).toBe('file.new');
    expect(resolveShortcut(input('z', { ctrl: true }), context())?.commandId).toBe('history.undo');
    expect(resolveShortcut(input('y', { ctrl: true }), context())?.commandId).toBe('history.redo');
    expect(resolveShortcut(input('z', { ctrl: true, shift: true }), context())?.commandId).toBe('history.redo');
    expect(resolveShortcut(input('z', { meta: true }), context())?.commandId).toBe('history.undo');
    expect(resolveShortcut(input('z', { meta: true }), context({ documentKind: 'drawing' }))?.commandId).toBe('history.undo');
  });

  it.each(['part', 'assembly', 'drawing'] as const)('uses Ctrl and Cmd history consistently in %s without taking text editing', documentKind => {
    const chords = [
      { key: 'z', shift: false, commandId: 'history.undo', display: 'Ctrl/Cmd+Z' },
      { key: 'y', shift: false, commandId: 'history.redo', display: 'Ctrl/Cmd+Y' },
      { key: 'y', shift: true, commandId: 'history.redo', display: 'Ctrl/Cmd+Y' },
      { key: 'z', shift: true, commandId: 'history.redo', display: 'Ctrl/Cmd+Shift+Z' },
    ] as const;
    for (const modifier of [{ ctrl: true }, { meta: true }]) {
      for (const chord of chords) {
        const key = input(chord.key, { ...modifier, shift: chord.shift });
        const result = resolveShortcut(key, context({ documentKind }));
        expect(result?.commandId).toBe(chord.commandId);
        expect(result?.binding.display).toBe(chord.display);
        for (const blocked of [{ textEntry: true }, { composing: true }, { insideDialog: true }, { helpOpen: true }]) {
          expect(resolveShortcut(key, context({ documentKind, ...blocked }))).toBeNull();
        }
        expect(resolveShortcut({ ...key, alt: true }, context({ documentKind }))).toBeNull();
      }
    }
    expect(resolveShortcut(input('z'), context({ documentKind }))).toBeNull();
    expect(resolveShortcut(input('y'), context({ documentKind }))).toBeNull();
  });

  it('does not take editing, IME, menu, repeat, or dialog keys', () => {
    const editing = context({ textEntry: true });
    for (const key of ['z', 'y', '1', '2', '3', '4', ' ']) {
      expect(resolveShortcut(input(key, { ctrl: key === 'z' || key === 'y' }), editing)).toBeNull();
    }
    for (const key of ['Enter', 'Delete', 'Backspace']) {
      expect(resolveShortcut(input(key), context({ documentKind: 'drawing', textEntry: true }))).toBeNull();
    }
    expect(resolveShortcut(input('Enter'), context({ documentKind: 'drawing', composing: true }))).toBeNull();
    expect(resolveShortcut(input('Enter', { repeat: true }), context({ documentKind: 'drawing' }))).toBeNull();
    expect(resolveShortcut(input(' '), context({ activatedBySpace: true }))).toBeNull();
    expect(resolveShortcut(input('Escape'), context({ phase: 'capture', insideMenu: true }))).toBeNull();
    expect(resolveShortcut(input('s', { ctrl: true }), context({ insideDialog: true }))).toBeNull();
  });

  it('preserves Ctrl/Cmd+S in text fields and during IME composition', () => {
    const composingInput = context({ textEntry: true, composing: true });
    expect(resolveShortcut(input('s', { ctrl: true }), composingInput)?.commandId).toBe('file.save');
    expect(resolveShortcut(input('s', { meta: true, shift: true }), composingInput)?.commandId).toBe('file.saveAs');
  });

  it('uses capture F1 in every context and blocks ordinary keys while help is open', () => {
    const help = context({ phase: 'capture', helpOpen: true, textEntry: true, composing: true, insideDialog: true });
    expect(resolveShortcut(input('F1'), help)?.commandId).toBe('help.contextual');
    expect(resolveShortcut(input('s', { ctrl: true }), context({ helpOpen: true }))).toBeNull();
  });

  it('keeps drawing-only and part/assembly-only plain keys separate', () => {
    expect(resolveShortcut(input('Enter'), context({ documentKind: 'drawing' }))?.commandId).toBe('drawing.commitDimension');
    expect(resolveShortcut(input('Delete'), context({ documentKind: 'drawing' }))?.commandId).toBe('drawing.deleteSelection');
    expect(resolveShortcut(input('3'), context())?.commandId).toBe('selection.face');
    expect(resolveShortcut(input(' '), context({ documentKind: 'assembly' }))?.commandId).toBe('commandLine.focus');
    expect(resolveShortcut(input('3'), context({ documentKind: 'drawing' }))).toBeNull();
  });
  it.each(['Delete', 'Backspace'])('%sは共通図面削除だけに届き、入力・IME・メニューでは届かない', key => {
    expect(resolveShortcut(input(key), context({ documentKind: 'drawing' }))?.commandId).toBe('drawing.deleteSelection');
    for (const blocked of [{ textEntry: true }, { composing: true }, { insideMenu: true }, { insideDialog: true }]) {
      expect(resolveShortcut(input(key), context({ documentKind: 'drawing', ...blocked }))).toBeNull();
    }
    expect(resolveShortcut(input(key), context({ documentKind: 'part' }))).toBeNull();
  });

  it('位置(code)を持つ束は key ではなく物理の位置だけで合わせる(テンキーの 8 は NumLock によらず同じ)', () => {
    const numpad = { key: '', code: 'Numpad8', display: 'テンキー8', contextLabelKey: 'command.context.assigned', phase: 'bubble',
      primary: 'none', shift: 'forbidden', documentKinds: ['part'], preventDefault: true } as const;
    expect(shortcutMatches(numpad, input('ArrowUp', { code: 'Numpad8' }), context())).toBe(true);
    expect(shortcutMatches(numpad, input('8', { code: 'Numpad8' }), context())).toBe(true);
    expect(shortcutMatches(numpad, input('8', { code: 'Digit8' }), context())).toBe(false);
    expect(shortcutMatches(numpad, input('ArrowUp'), context())).toBe(false);
  });

  it('ホーム視点の既定のキーは Home で、部品・組立のどこでも効き、欄・IME・メニュー・窓・ヘルプ・図面では届かない', () => {
    for (const documentKind of ['part', 'assembly'] as const) {
      const home = resolveShortcut(input('Home'), context({ documentKind }));
      expect(home?.commandId).toBe('toolbar.view.home');
      expect(home?.binding).toMatchObject({ key: 'home', display: 'Home', contextLabelKey: 'command.context.partAssembly',
        phase: 'bubble', preventDefault: true });
    }
    expect(currentShortcutList().filter(entry => entry.commandId === 'toolbar.view.home')).toEqual([{
      commandId: 'toolbar.view.home', labelKey: 'toolbar.home.label', shortcut: 'Home',
      contextKey: 'command.context.partAssembly', helpTopic: 'viewport',
    }]);
    for (const blocked of [{ textEntry: true }, { composing: true }, { insideMenu: true }, { insideDialog: true },
      { helpOpen: true }, { phase: 'capture' as const }, { documentKind: 'drawing' as const }]) {
      expect(resolveShortcut(input('Home'), context(blocked))).toBeNull();
    }
    // 修飾つきの Home と押しっぱなしの繰り返しは取らない(表示どおり Home だけ)。
    for (const modifier of [{ ctrl: true }, { meta: true }, { alt: true }, { shift: true }, { repeat: true }]) {
      expect(resolveShortcut(input('Home', modifier), context())).toBeNull();
    }
  });

  it('置く前に回すキー(X・Y・Z、逆向きは Shift)は、組立で点を選んで置いている間だけ当たり、ほかの時は誰の入力も取らない', () => {
    const placing = context({ documentKind: 'assembly', placing: true });
    const chords = [
      { key: 'x', shift: false, commandId: 'placement.turnXPlus', display: 'X', turn: { axis: 0, angleDeg: 90 } },
      { key: 'X', shift: true, commandId: 'placement.turnXMinus', display: 'Shift+X', turn: { axis: 0, angleDeg: -90 } },
      { key: 'y', shift: false, commandId: 'placement.turnYPlus', display: 'Y', turn: { axis: 1, angleDeg: 90 } },
      { key: 'Y', shift: true, commandId: 'placement.turnYMinus', display: 'Shift+Y', turn: { axis: 1, angleDeg: -90 } },
      { key: 'z', shift: false, commandId: 'placement.turnZPlus', display: 'Z', turn: { axis: 2, angleDeg: 90 } },
      { key: 'Z', shift: true, commandId: 'placement.turnZMinus', display: 'Shift+Z', turn: { axis: 2, angleDeg: -90 } },
    ] as const;
    for (const chord of chords) {
      const key = input(chord.key, { shift: chord.shift });
      const result = resolveShortcut(key, placing);
      expect(result?.commandId).toBe(chord.commandId);
      expect(result?.binding).toMatchObject({ display: chord.display, contextLabelKey: 'command.context.placement', phase: 'bubble',
        preventDefault: true });
      expect(placementTurnOf(chord.commandId)).toEqual(chord.turn);
      expect(resolveShortcut(key, context({ documentKind: 'assembly' }))).toBeNull();
      for (const blocked of [{ placing: false }, { documentKind: 'part' as const }, { documentKind: 'drawing' as const },
        { textEntry: true }, { composing: true }, { helpOpen: true }, { insideMenu: true }, { insideDialog: true },
        { phase: 'capture' as const }]) {
        expect(resolveShortcut(key, { ...placing, ...blocked })).toBeNull();
      }
      // Ctrl/Cmd・Alt つきと押しっぱなしの繰り返しでは回さない(Ctrl/Cmd+Z・Y は今どおり元に戻す・やり直す)。
      for (const modifier of [{ ctrl: true }, { meta: true }, { alt: true }, { repeat: true }]) {
        expect(placementTurnOf(resolveShortcut({ ...key, ...modifier }, placing)?.commandId ?? '')).toBeNull();
      }
    }
    expect(resolveShortcut(input('z', { ctrl: true }), placing)?.commandId).toBe('history.undo');
    expect(placementTurnOf('history.undo')).toBeNull();
    expect(currentShortcutList().filter(entry => placementTurnOf(entry.commandId) !== null)).toEqual(chords.map(chord => ({
      commandId: chord.commandId, labelKey: `command.${chord.commandId}`, shortcut: chord.display,
      contextKey: 'command.context.placement', helpTopic: 'standard-parts',
    })));
  });

  it('置く途中の輪の「角度を数で」と「向きを戻す」は組立だけの命令で、既定のキーを持たず、90° の回しの表に入らない(R-03)', () => {
    for (const id of ['placement.angleInput', 'placement.resetTurns'] as const) {
      const definition = COMMAND_DEFINITIONS.find(item => item.id === id);
      expect(definition).toMatchObject({ documentKinds: ['assembly'], labelKey: `command.${id}`, helpTopic: 'standard-parts',
        enabledBy: 'placementTurn', shortcuts: [] });
      expect(placementTurnOf(id)).toBeNull();
      expect(currentShortcutList().some(entry => entry.commandId === id)).toBe(false);
    }
  });

  it('置いた後の回しを開く命令(R-04)は組立だけで、部品を選んでいる時に使える種類を持ち、既定のキーを持たない', () => {
    const definition = COMMAND_DEFINITIONS.find(item => item.id === 'assembly.rotateComponent');
    expect(definition).toMatchObject({ documentKinds: ['assembly'], labelKey: 'command.assembly.rotateComponent',
      helpTopic: 'assembly-place', enabledBy: 'componentRotation', shortcuts: [] });
    expect(placementTurnOf('assembly.rotateComponent')).toBeNull();
    expect(currentShortcutList().some(entry => entry.commandId === 'assembly.rotateComponent')).toBe(false);
  });

  it('アセンブリと部品を切り替える命令(X-01)は部品と組立の両方に置き(組立の中で部品を直す間は部品の画面)、既定のキーを持たない', () => {
    const definition = COMMAND_DEFINITIONS.find(item => item.id === 'assembly.switchMode');
    expect(definition).toMatchObject({ documentKinds: ['part', 'assembly'], labelKey: 'command.assembly.switchMode',
      helpTopic: 'assembly', enabledBy: 'documentMode', shortcuts: [] });
    expect(currentShortcutList().some(entry => entry.commandId === 'assembly.switchMode')).toBe(false);
  });
});
